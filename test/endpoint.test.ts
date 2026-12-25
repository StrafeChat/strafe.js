import type { webcrypto } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { Events } from '../src/client/ClientEvents.js';
import { ErrorCodes } from '../src/errors/ErrorCodes.js';
import { createEndpoint, toNodeListener, verifyEndpointRequest } from '../src/http/Endpoint.js';
import { BOT_ID, SPACE_ID, TEXT_ID, message, setup } from './helpers.js';

const hex = (data: ArrayBuffer): string => Buffer.from(data).toString('hex');
let publicKey = '';
let privateKey: webcrypto.CryptoKey;
beforeAll(async () => {
  const pair = (await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify'])) as webcrypto.CryptoKeyPair;
  publicKey = hex(await crypto.subtle.exportKey('raw', pair.publicKey));
  privateKey = pair.privateKey;
});

async function signed(body: unknown, age = 0) {
  const raw = JSON.stringify(body);
  const timestamp = String(Math.floor(Date.now() / 1000) - age);
  const signature = hex(await crypto.subtle.sign('Ed25519', privateKey, new TextEncoder().encode(timestamp + raw)));
  return { raw, headers: { 'x-signature-ed25519': signature, 'x-signature-timestamp': timestamp } };
}
async function request(body: unknown, age = 0): Promise<Request> {
  const { raw, headers } = await signed(body, age);
  return new Request('http://bot.test/', { method: 'POST', body: raw, headers });
}

const command = {
  id: '1320000000000000001',
  type: 2,
  application_id: BOT_ID,
  token: 't',
  room_id: TEXT_ID,
  space_id: SPACE_ID,
  user: { ...message('1').author!, id: '1000000000000000007', username: 'alice' },
  data: { id: '77', name: 'roll', type: 1 },
};
const event = (type: string, data: unknown, extra: object = {}) => ({ type: 0, id: '9', application_id: BOT_ID, attempt: 1, event: { type, created_at: '2026-12-24T00:00:00Z', space_id: SPACE_ID, data, ...extra } });

function start() {
  const value = setup();
  const space = value.client.spaces.cache.get(SPACE_ID)!;
  value.api.on('GET /spaces/:id', { id: SPACE_ID, name: space.name, owner_id: space.ownerId });
  const errors: Error[] = [];
  value.client.on(Events.Error, (error) => errors.push(error));
  return { ...value, errors, handle: createEndpoint(value.client, { publicKey }) };
}

describe('createEndpoint', () => {
  it('answers a ping, and refuses what the instance did not sign', async () => {
    const { handle } = start();
    const pong = await handle(await request({ type: 1 }));
    expect([pong.status, await pong.json()]).toEqual([200, { type: 1 }]);

    const good = await signed({ type: 1 });
    const send = (headers: Record<string, string>, body = good.raw) => handle(new Request('http://bot.test/', { method: 'POST', body, headers }));
    expect((await send({})).status).toBe(401);
    expect((await send(good.headers, '{"type":1 }')).status).toBe(401);
    expect((await send({ ...good.headers, 'x-signature-ed25519': 'ab'.repeat(64) })).status).toBe(401);
    expect((await send({ ...good.headers, 'x-signature-timestamp': 'soon' })).status).toBe(401);
    expect((await handle(await request({ type: 1 }, 600))).status).toBe(401);
    expect((await handle(new Request('http://bot.test/'))).status).toBe(405);
    expect(await verifyEndpointRequest(good.raw, good.headers['x-signature-ed25519'], good.headers['x-signature-timestamp'], '00')).toBe(false);
  });

  it('needs a public key', () => {
    const { client } = setup();
    expect(() => createEndpoint(client, { publicKey: 'nope' })).toThrow(expect.objectContaining({ code: ErrorCodes.InvalidPublicKey }));
  });

  it('gives an interaction to the listeners and waits for them', async () => {
    const { client, handle } = start();
    let done = false;
    client.on(Events.InteractionCreate, async (interaction) => {
      expect(interaction.isChatInputCommand() && interaction.commandName).toBe('roll');
      await new Promise((resolve) => setTimeout(resolve, 20));
      done = true;
    });
    expect((await handle(await request(command))).status).toBe(204);
    expect(done).toBe(true);
  });

  it('does not wait longer than the instance does, and hands on the rest', async () => {
    const { client, handle: _, ...rest } = start();
    const work: Promise<unknown>[] = [];
    const handle = createEndpoint(client, { publicKey, waitUntil: (promise) => work.push(promise) });
    let finish = (): void => undefined;
    let done = false;
    client.on(Events.InteractionCreate, async () => {
      await new Promise<void>((resolve) => (finish = resolve));
      done = true;
    });
    const sent = await request(command);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const answered = handle(sent);
      await vi.waitFor(() => {
        expect(work).toHaveLength(1);
      });
      await vi.advanceTimersByTimeAsync(2_500);
      expect((await answered).status).toBe(204);
    } finally {
      vi.useRealTimers();
    }
    expect(done).toBe(false);
    finish();
    await work[0];
    expect([done, rest.errors]).toEqual([true, []]);
  });

  it('keeps requests that come together apart', async () => {
    const { client, handle } = start();
    let release = (): void => undefined;
    client.on(Events.InteractionCreate, async (interaction) => {
      if (interaction.id === '1') await new Promise<void>((resolve) => (release = resolve));
    });
    let first = false;
    const slow = handle(await request({ ...command, id: '1' })).then(() => (first = true));
    expect((await handle(await request({ ...command, id: '2' }))).status).toBe(204);
    expect(first).toBe(false);
    release();
    await slow;
  });

  it('emits an event once, however often it comes', async () => {
    const { client, handle } = start();
    const texts: (string | null)[] = [];
    client.on(Events.MessageCreate, (m) => texts.push(m.content));
    const body = event('MESSAGE_CREATE', message('1320000000000000009', { plaintext: 'hello' }), { room_id: TEXT_ID });
    expect((await handle(await request(body))).status).toBe(204);
    expect((await handle(await request({ ...body, attempt: 2 }))).status).toBe(204);
    expect(texts).toEqual(['hello']);
  });

  it('tells of a space it never saw', async () => {
    const { client, handle } = start();
    const gone: string[] = [];
    client.on(Events.SpaceDelete, (space) => gone.push(space.id));
    await handle(await request(event('SPACE_LEAVE', { space_id: '2000000000000000099' }, { space_id: '2000000000000000099' })));
    expect(gone).toEqual(['2000000000000000099']);
  });

  it('asks for an event again only when that can help', async () => {
    const { api, handle, errors } = start();
    const status = async (code: number) => {
      api.on('GET /spaces/:id', () => new Response('{"error":"no"}', { status: code, headers: { 'content-type': 'application/json' } }));
      return (await handle(await request(event('SPACE_MEMBER_REMOVE', { space_id: SPACE_ID, user_id: '7' })))).status;
    };
    expect(await status(500)).toBe(500);
    expect(errors).toHaveLength(1);
    expect(await status(403)).toBe(204);
  });

  it('reports a listener that throws and still answers', async () => {
    const { client, handle, errors } = start();
    client.on(Events.InteractionCreate, async () => {
      await Promise.resolve();
      throw new Error('oops');
    });
    expect((await handle(await request(command))).status).toBe(204);
    expect(errors.map((e) => e.message)).toEqual(['oops']);
  });

  it('runs on node:http', async () => {
    const { handle } = start();
    const server = createServer(toNodeListener(handle));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
      const { raw, headers } = await signed({ type: 1, note: 'ünï' });
      const pong = await fetch(url, { method: 'POST', body: raw, headers });
      expect([pong.status, await pong.json()]).toEqual([200, { type: 1 }]);
      expect((await fetch(url)).status).toBe(405);
      expect((await fetch(url, { method: 'POST', body: 'x'.repeat(1024 * 1024 + 1) }).catch(() => ({ status: 413 }))).status).toBe(413);
    } finally {
      server.close();
    }
  });
});

describe('login without a gateway', () => {
  it('checks the token and is ready', async () => {
    const { api, client } = setup();
    api.on('GET /users/@me', { id: BOT_ID, username: 'bot', bot: true });
    const ready = vi.fn();
    client.on(Events.ClientReady, ready);
    const connect = vi.spyOn(client.ws, 'connect');
    await client.login('token', { gateway: false });
    expect([client.isReady(), client.user.id, ready.mock.calls.length, connect.mock.calls.length]).toEqual([true, BOT_ID, 1, 0]);
  });
});
