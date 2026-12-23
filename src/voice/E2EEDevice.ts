import type { OlmMachine, RequestType } from '@matrix-org/matrix-sdk-crypto-wasm';
import type { Client } from '../client/Client.js';
import { Routes } from '../rest/Routes.js';
import type { Snowflake } from '../util/Snowflake.js';
import { loadCrypto, type Crypto } from './optional.js';

/** The name a pre-federation instance gives its users and rooms in the crypto engine. */
const LEGACY_SERVER = 'strafe.internal';

/** How often a tracked user's device list is asked for again (a new device must get our key). */
const DEVICE_LIST_REFRESH_MS = 15_000;

/** A to-device message as the instance stores and relays it. */
interface ToDeviceMessage {
  id: string;
  type: string;
  sender_user_id: string;
  sender_device_id: string;
  sender_fid?: string;
  content: unknown;
}

/** A to-device event the engine decrypted, with the sender taken from the decryption. */
export interface DecryptedToDevice {
  /** The inner event type, e.g. `chat.strafe.call_key`. */
  type: string;
  /** The sender as the engine names them (`@id:domain`). Authenticated, unlike anything in `content`. */
  senderFid: string;
  content: Record<string, unknown>;
}

/**
 * The bot's end-to-end encryption device, for one voice connection.
 *
 * Calls on Strafe are end-to-end encrypted: every participant has their own media key and sends it to
 * the others Olm-encrypted, device to device. A bot in a call is a participant like anyone else, so
 * it needs a device of its own: this registers one, keeps its keys published, and moves to-device
 * messages in and out. The instance lets people reach a bot's device only while they share a voice
 * room with it, and clients never share text-room keys with bots, so the device carries call keys
 * and nothing else.
 *
 * The engine keeps its state in memory, so each connection makes a new device and deletes it when
 * it ends.
 *
 * @internal
 */
export class E2EEDevice {
  /** Engine-side ids (`@id:domain`) of users the instance names by a local shadow id. */
  private readonly fids = new Map<Snowflake, string>();
  /** Engine-side ids (`!id:domain`) of rooms hosted on another instance. */
  private readonly roomFids = new Map<Snowflake, string>();
  private readonly handlers = new Set<(event: DecryptedToDevice) => void>();
  private otkCounts = new Map<string, number>();
  private lastDeviceListRefresh = 0;
  private sending: Promise<void> | null = null;
  private queued: Promise<void> | null = null;
  private draining: Promise<void> | null = null;
  private closed = false;

  private constructor(
    private readonly client: Client,
    private readonly lib: Crypto,
    private readonly machine: OlmMachine,
    /** This device's id. */
    public readonly deviceId: Snowflake,
    /** The domain the engine names this instance's users and rooms by. */
    public readonly server: string,
  ) {}

  /**
   * Registers a device for the bot and publishes its keys.
   *
   * @param client - A logged-in client.
   */
  public static async create(client: Client): Promise<E2EEDevice> {
    const lib = await loadCrypto();
    const me = client.user?.id;
    if (!me) throw new Error('the client is not ready');
    const index = await client.rest.get<{ federation?: { enabled?: boolean; domain?: string } }>(Routes.instance());
    const server = index.federation?.enabled && index.federation.domain ? index.federation.domain : LEGACY_SERVER;
    const { device_id: deviceId } = await client.rest.post<{ device_id: Snowflake }>(Routes.devices());
    const machine = await lib.OlmMachine.initialize(new lib.UserId(`@${me}:${server}`), new lib.DeviceId(deviceId));
    const device = new E2EEDevice(client, lib, machine, deviceId, server);
    await device.flush();
    return device;
  }

  /** The engine's name for a user: their home instance's when they are from another one. */
  public fidOf(userId: Snowflake): string {
    return this.fids.get(userId) ?? `@${userId}:${this.server}`;
  }

  /** The engine's name for a room: its host's, when the space is on another instance. */
  public roomFid(roomId: Snowflake): string {
    return this.roomFids.get(roomId) ?? `!${roomId}:${this.server}`;
  }

  /**
   * Remembers what a mirrored room is called where it is hosted, the name every instance's
   * clients put in a call key.
   *
   * @param roomId - This instance's id for it.
   * @param originDomain - The hosting instance.
   * @param originId - Its id there.
   */
  public learnRoom(roomId: Snowflake, originDomain?: string, originId?: Snowflake): void {
    if (originDomain && originId) this.roomFids.set(roomId, `!${originId}:${originDomain}`);
  }

  /**
   * Remembers how the engine names someone from another instance (their voice state carries it).
   *
   * @param userId - This instance's id for them.
   * @param homeDomain - Their home instance.
   * @param originId - Their id there.
   */
  public learn(userId: Snowflake, homeDomain?: string, originId?: Snowflake): void {
    if (homeDomain && originId) this.fids.set(userId, `@${originId}:${homeDomain}`);
  }

  /**
   * Listens for decrypted to-device events.
   *
   * @returns A function that removes the listener.
   */
  public onDecrypted(handler: (event: DecryptedToDevice) => void): () => void {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }

  /** Sends whatever the engine has queued, one run at a time. */
  public flush(): Promise<void> {
    if (!this.sending) {
      this.sending = this.sendQueued().finally(() => {
        this.sending = null;
      });
      return this.sending;
    }
    this.queued ??= this.sending.then(() => {
      this.queued = null;
      return this.flush();
    });
    return this.queued;
  }

  private async sendQueued(): Promise<void> {
    if (this.closed) return;
    const types = this.lib.RequestType;
    for (const req of (await this.machine.outgoingRequests()) as { id: string; type: RequestType; body: string; event_type?: string; txn_id?: string }[]) {
      let response: unknown = {};
      try {
        const body = JSON.parse(req.body) as Record<string, unknown>;
        switch (req.type) {
          case types.KeysUpload: {
            const res = await this.client.rest.post<{ one_time_key_counts?: Record<string, number> }>(Routes.deviceKeysUpload(this.deviceId), { body });
            this.otkCounts = new Map(Object.entries(res.one_time_key_counts ?? {}));
            response = res;
            break;
          }
          case types.KeysQuery:
            response = await this.client.rest.post(Routes.devicesKeysQuery(), { body: { device_keys: body.device_keys ?? {} } });
            break;
          case types.KeysClaim:
            response = await this.client.rest.post(Routes.devicesKeysClaim(), { body: { one_time_keys: body.one_time_keys ?? {} } });
            break;
          case types.ToDevice:
            await this.client.rest.put(Routes.sendToDevice(req.event_type ?? '', req.txn_id ?? txnId()), {
              body: { messages: body.messages ?? {} },
              query: { sender_device_id: this.deviceId },
            });
            break;
          case types.SignatureUpload:
          case types.RoomMessage:
          case types.KeysBackup:
            // Cross-signing, backups and room messages are not part of a call.
            break;
        }
      } catch (error) {
        this.client.emit('debug', `[voice] E2EE request ${req.type} failed: ${String(error)}`);
        continue;
      }
      await this.machine.markRequestAsSent(req.id, req.type, JSON.stringify(response));
    }
  }

  /** Fetches, decrypts and acknowledges to-device messages waiting for this device. */
  public drain(): Promise<void> {
    this.draining ??= this.drainOnce().finally(() => {
      this.draining = null;
    });
    return this.draining;
  }

  private async drainOnce(): Promise<void> {
    if (this.closed) return;
    const pending = await this.client.rest.get<ToDeviceMessage[]>(Routes.deviceToDevice(this.deviceId));
    if (!Array.isArray(pending) || pending.length === 0) return;
    const events = pending.map((m) => ({
      type: m.type,
      sender: m.sender_fid ?? this.fidOf(m.sender_user_id),
      content: m.content,
    }));
    const processed = (await this.machine.receiveSyncChanges(
      JSON.stringify(events),
      new this.lib.DeviceLists(),
      this.otkCounts,
      new Set(),
    )) as unknown[];
    for (const entry of processed) this.dispatch(entry);
    await this.client.rest.post(Routes.deviceToDeviceAck(this.deviceId), { body: { message_ids: pending.map((m) => m.id) } });
    await this.flush();
  }

  private dispatch(entry: unknown): void {
    const event = entry as { type?: number; rawEvent?: string; encryptionInfo?: { sender: { toString(): string } } };
    if (event.type !== this.lib.ProcessedToDeviceEventType.Decrypted || !event.rawEvent || !event.encryptionInfo) return;
    let raw: { type?: unknown; content?: unknown };
    try {
      raw = JSON.parse(event.rawEvent) as { type?: unknown; content?: unknown };
    } catch {
      return;
    }
    if (typeof raw.type !== 'string') return;
    const decrypted: DecryptedToDevice = {
      type: raw.type,
      senderFid: event.encryptionInfo.sender.toString(),
      content: raw.content && typeof raw.content === 'object' ? (raw.content as Record<string, unknown>) : {},
    };
    for (const handler of this.handlers) {
      try {
        handler(decrypted);
      } catch (error) {
        this.client.emit('debug', `[voice] to-device handler failed: ${String(error)}`);
      }
    }
  }

  /**
   * Olm-encrypts an event to every device of these users and sends it. A device that cannot be
   * reached is skipped: that participant cannot hear the bot until a later send reaches it.
   *
   * @param type - The inner event type.
   * @param content - The event content.
   * @param userIds - Local user ids of the recipients.
   * @param fresh - Ask for everyone's device list again, however recently that was done.
   * @returns How many devices it went to, and the recipients none of whose devices got it.
   */
  public async sendEncrypted(
    type: string,
    content: Record<string, unknown>,
    userIds: readonly Snowflake[],
    fresh = false,
  ): Promise<{ devices: number; unreached: Snowflake[] }> {
    if (this.closed || userIds.length === 0) return { devices: 0, unreached: [] };
    const { UserId, RequestType } = this.lib;
    const fids = [...new Set(userIds.map((u) => this.fidOf(u)))];
    if (fresh || Date.now() - this.lastDeviceListRefresh > DEVICE_LIST_REFRESH_MS) {
      this.lastDeviceListRefresh = Date.now();
      await this.machine.markAllTrackedUsersAsDirty();
    }
    await this.machine.updateTrackedUsers(fids.map((f) => new UserId(f)));
    await this.flush();
    const claim = await this.machine.getMissingSessions(fids.map((f) => new UserId(f)));
    if (claim) {
      const body = JSON.parse(claim.body) as { one_time_keys?: Record<string, Record<string, string>> };
      const res = await this.client.rest.post(Routes.devicesKeysClaim(), { body: { one_time_keys: body.one_time_keys ?? {} } });
      await this.machine.markRequestAsSent(claim.id, RequestType.KeysClaim, JSON.stringify(res));
    }
    const messages: Record<string, Record<string, unknown>> = {};
    let count = 0;
    for (const fid of fids) {
      const devices = await this.machine.getUserDevices(new UserId(fid));
      for (const device of devices.devices()) {
        const id = device.deviceId.toString();
        if (fid === this.machine.userId.toString() && id === this.deviceId) continue;
        try {
          const encrypted: unknown = JSON.parse(await device.encryptToDeviceEvent(type, content));
          (messages[fid] ??= {})[id] = encrypted;
          count++;
        } catch (error) {
          this.client.emit('debug', `[voice] could not encrypt to ${fid} ${id}: ${String(error)}`);
        }
      }
    }
    const unreached = userIds.filter((u) => messages[this.fidOf(u)] === undefined);
    if (count === 0) return { devices: 0, unreached };
    await this.client.rest.put(Routes.sendToDevice('m.room.encrypted', txnId()), {
      body: { messages },
      query: { sender_device_id: this.deviceId },
    });
    return { devices: count, unreached };
  }

  /** Deletes the device and frees the engine. Safe to call twice. */
  public async destroy(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.handlers.clear();
    try {
      await this.client.rest.delete(Routes.device(this.deviceId));
    } catch (error) {
      this.client.emit('debug', `[voice] could not delete E2EE device ${this.deviceId}: ${String(error)}`);
    }
    this.machine.close();
  }
}

function txnId(): string {
  return `sjs_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}
