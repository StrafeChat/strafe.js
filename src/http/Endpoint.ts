import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Client } from '../client/Client.js';
import { StrafeAPIError } from '../errors/APIErrors.js';
import { ErrorCodes } from '../errors/ErrorCodes.js';
import { StrafeError } from '../errors/StrafeError.js';
import { handlePacket } from '../gateway/handlers/index.js';
import type { GatewayInteractionCreateData } from '../types/api/command.js';
import type { GatewayEnvelope, GatewayReceivePayload } from '../types/api/gateway.js';
import { GatewayOpcodes } from '../types/api/gateway.js';
import type { Snowflake } from '../util/Snowflake.js';

/** Options of {@link createEndpoint}. */
export interface EndpointOptions {
  /** The bot's public key, from Settings, Developers. */
  publicKey: string;
  /**
   * Keeps the process alive for work that goes on after the response, where the platform stops it
   * otherwise (`ctx.waitUntil` on Cloudflare, `waitUntil` from `@vercel/functions`).
   */
  waitUntil?: (work: Promise<unknown>) => void;
}

/** Answers one request of the instance. */
export type EndpointHandler = (request: Request) => Promise<Response>;

/** The instance waits three seconds for an interaction and ten for an event. */
const INTERACTION_MS = 2_500;
const EVENT_MS = 9_000;
/** How far a request's time may be off: an old one was recorded and sent again. */
const MAX_AGE_S = 5 * 60;
/** A space is asked for again after this long: nothing says when it changes. */
const SPACE_MS = 60_000;
const MAX_SEEN = 1_000;
/** More than any request of an instance. */
const MAX_BODY_BYTES = 1024 * 1024;

interface EndpointEvent {
  type: string;
  space_id?: Snowflake;
  room_id?: Snowflake;
  data: unknown;
}

/** What the instance sends: `0` an event, `1` a ping, anything else an interaction. */
type EndpointBody = { type: 0; id: Snowflake; event: EndpointEvent } | { type: 1 } | GatewayInteractionCreateData;

function bytes(hex: string): Uint8Array<ArrayBuffer> | null {
  if (hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) return null;
  return Uint8Array.from(hex.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));
}

/**
 * Whether a request to a bot's endpoint was signed by its instance, and lately.
 *
 * @param body - The body exactly as it came.
 * @param signature - The `X-Signature-Ed25519` header.
 * @param timestamp - The `X-Signature-Timestamp` header.
 * @param publicKey - The bot's public key, from Settings, Developers.
 */
export async function verifyEndpointRequest(body: string, signature: string | null, timestamp: string | null, publicKey: string): Promise<boolean> {
  const sig = bytes(signature ?? '');
  const raw = bytes(publicKey);
  if (sig?.length !== 64 || raw?.length !== 32 || timestamp === null || !(Math.abs(Date.now() / 1000 - Number(timestamp)) <= MAX_AGE_S)) return false;
  const key = await crypto.subtle.importKey('raw', raw, 'Ed25519', false, ['verify']);
  return crypto.subtle.verify('Ed25519', key, sig, new TextEncoder().encode(timestamp + body));
}

/**
 * Runs a bot without a gateway connection: the returned function answers the requests its instance
 * makes to the address set under Settings, Developers. Interactions and events reach the client's
 * listeners as they do from the gateway.
 *
 * Log in with `client.login(token, { gateway: false })` first.
 *
 * @param client - The client.
 * @param options - The bot's public key.
 * @returns A `fetch` handler; {@link toNodeListener} makes one for `node:http`.
 * @example
 * ```ts
 * await client.login(process.env.STRAFE_TOKEN, { gateway: false });
 * export default { fetch: createEndpoint(client, { publicKey: process.env.STRAFE_PUBLIC_KEY }) };
 * ```
 */
export function createEndpoint(client: Client, options: EndpointOptions): EndpointHandler {
  if (bytes(options.publicKey)?.length !== 32) throw new StrafeError(ErrorCodes.InvalidPublicKey);
  const seen = new Set<Snowflake>();
  const fetched = new Map<Snowflake, number>();

  /** Listeners find the space and room cached, as after a READY. */
  async function prepare(space: Snowflake | undefined, room: Snowflake | undefined): Promise<void> {
    if (space !== undefined && Date.now() - (fetched.get(space) ?? 0) > SPACE_MS) {
      await client.spaces.fetch({ space, force: true });
      fetched.set(space, Date.now());
    }
    if (room !== undefined && !client.rooms.cache.has(room)) await client.rooms.fetch(room);
  }

  async function dispatch(t: string, data: unknown, space?: Snowflake, room?: Snowflake): Promise<unknown> {
    if (t === 'SPACE_LEAVE') {
      // It cannot be asked for any more: the listener gets a space with only its id.
      if (space !== undefined && !client.spaces.cache.has(space)) client.spaces._add({ id: space });
    } else if (t !== 'SPACE_CREATE') {
      await prepare(space, room);
    }
    const envelope: GatewayEnvelope = { t, d: data };
    if (space !== undefined) envelope.space_id = space;
    if (room !== undefined) envelope.room_id = room;
    return client._collect(() => handlePacket(client, { op: GatewayOpcodes.Dispatch, t, d: envelope } as GatewayReceivePayload, client.ws));
  }

  return async (request) => {
    if (request.method !== 'POST') return new Response(null, { status: 405, headers: { allow: 'POST' } });
    const raw = await request.text();
    if (!(await verifyEndpointRequest(raw, request.headers.get('x-signature-ed25519'), request.headers.get('x-signature-timestamp'), options.publicKey))) {
      return new Response('invalid signature', { status: 401 });
    }
    const body = JSON.parse(raw) as EndpointBody;
    if (body.type === 1) return Response.json({ type: 1 });

    let work: Promise<unknown>;
    if (body.type === 0) {
      // An event can come twice, when the instance did not hear that it arrived.
      if (seen.has(body.id)) return new Response(null, { status: 204 });
      const { event } = body;
      work = dispatch(event.type, event.data, event.space_id, event.room_id)
        .catch((error: unknown) => {
          // The bot is no longer there: sending the event again would not help.
          if (!(error instanceof StrafeAPIError) || (error.status !== 403 && error.status !== 404)) throw error;
        })
        .then(() => {
          seen.add(body.id);
          if (seen.size > MAX_SEEN) seen.delete(seen.values().next().value ?? '');
        });
    } else {
      work = dispatch('INTERACTION_CREATE', body, body.space_id, body.room_id);
    }
    // What the listeners answer goes to the instance by itself; the response only says that the
    // request arrived. It waits for them, since some platforms stop once it is sent.
    const settled = work.then(
      () => 204,
      (error: unknown) => {
        client._emitError(error);
        return 500; // the space or room could not be read: an event is then sent again
      },
    );
    options.waitUntil?.(settled);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<number>((resolve) => {
      timer = setTimeout(resolve, body.type === 0 ? EVENT_MS : INTERACTION_MS, 204);
    });
    const status = await Promise.race([settled, late]);
    clearTimeout(timer);
    return new Response(null, { status });
  };
}

/**
 * Serves an {@link EndpointHandler} with `node:http`.
 *
 * @param handler - From {@link createEndpoint}.
 * @example
 * ```ts
 * createServer(toNodeListener(createEndpoint(client, { publicKey }))).listen(3000);
 * ```
 */
export function toNodeListener(handler: EndpointHandler): (req: IncomingMessage, res: ServerResponse) => void {
  const answer = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of req as AsyncIterable<Uint8Array>) {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        res.writeHead(413, { connection: 'close' }).end();
        return;
      }
      chunks.push(chunk);
    }
    const headers = new Headers();
    for (const [name, value] of Object.entries(req.headers)) if (typeof value === 'string') headers.set(name, value);
    const init: RequestInit = { method: req.method ?? 'GET', headers };
    if (init.method !== 'GET' && init.method !== 'HEAD') init.body = Buffer.concat(chunks).toString('utf8');
    const response = await handler(new Request('http://endpoint.invalid/', init));
    res.writeHead(response.status, Object.fromEntries(response.headers)).end(await response.text());
  };
  return (req, res) => {
    answer(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  };
}
