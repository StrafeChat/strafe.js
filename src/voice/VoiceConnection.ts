import { randomBytes } from 'node:crypto';
import type { AudioSource, LocalAudioTrack, Room } from '@livekit/rtc-node';
import type { Client } from '../client/Client.js';
import { Events } from '../client/ClientEvents.js';
import { ErrorCodes } from '../errors/ErrorCodes.js';
import { StrafeError } from '../errors/StrafeError.js';
import { Routes } from '../rest/Routes.js';
import { GatewayOpcodes } from '../types/api/gateway.js';
import type { APIVoiceState } from '../types/api/voice.js';
import { TypedEmitter } from '../util/EventEmitter.js';
import type { Snowflake } from '../util/Snowflake.js';
import { AudioPlayer } from './AudioPlayer.js';
import { E2EEDevice, type DecryptedToDevice } from './E2EEDevice.js';
import {
  MEDIA_KEY_BYTES,
  MEDIA_KEY_RING_SIZE,
  TO_DEVICE_CALL_KEY,
  encryptionOptions,
  setParticipantKey,
  useKeyIndex,
} from './keys.js';
import { loadFfiBindings, loadLiveKit, type LiveKit } from './optional.js';

/** Sample rate of everything a connection plays: 48 kHz, what the media server and every client use. */
export const VOICE_SAMPLE_RATE = 48_000;
/** A connection publishes stereo. */
const STEREO = 2;

/** How long membership changes are gathered before the media key rotates once for all of them. */
const ROTATE_DEBOUNCE_MS = 300;
/** How often undelivered to-device messages are fetched, on top of the gateway's live pushes. */
const TO_DEVICE_POLL_MS = 5_000;
const KEY_RETRY_BASE_MS = 2_000;
const KEY_RETRY_MAX_MS = 30_000;
/**
 * When to send the current key again to a participant no device of whom could be reached: their
 * own instance may not have heard yet that the bot is in the call. After the last one they are
 * taken to have no encryption device.
 */
const KEY_RESEND_MS = [1_000, 3_000, 8_000, 20_000];

/** Where a {@link VoiceConnection} is. */
export enum VoiceConnectionStatus {
  /** Joining: device, token, media connection, first key. */
  Connecting = 'connecting',
  /** In the call. */
  Ready = 'ready',
  /** The media connection dropped and is coming back. */
  Reconnecting = 'reconnecting',
  /** Left, disconnected by a moderator, or failed. Final. */
  Destroyed = 'destroyed',
}

/** Options for {@link joinVoiceRoom}. */
export interface JoinVoiceOptions {
  /** Join muted. Default `false`. */
  selfMute?: boolean;
  /** Join deafened: the bot does not hear anyone. Default `true`, which suits a music bot. */
  selfDeaf?: boolean;
}

/** Events a {@link VoiceConnection} emits. */
export interface VoiceConnectionEvents {
  /** The status changed. */
  stateChange: [oldStatus: VoiceConnectionStatus, newStatus: VoiceConnectionStatus];
  /** The bot may send audio now, or no longer: brought on stage, or moved to the audience. */
  speaking: [canSpeak: boolean];
  /** The media key rotated (someone joined or left). */
  keyRotated: [keyIndex: number];
  /** Something went wrong that the connection recovers from by itself (a key send, a reconnect). */
  warn: [message: string];
  /** The connection failed or was destroyed with an error. */
  error: [error: Error];
}

interface JoinResult {
  url: string;
  token: string;
  room_name: string;
  state: APIVoiceState | null;
  states: APIVoiceState[];
  bitrate: number;
}

interface GatewayPacket {
  op?: GatewayOpcodes;
  t?: string;
  d?: { d?: unknown; room_id?: Snowflake } | null;
}

/**
 * The bot in a voice room: an end-to-end encrypted media connection it can play audio into.
 *
 * Get one from {@link joinVoiceRoom}. Every call on Strafe is end-to-end encrypted with a key per
 * participant, so the connection does what a person's client does: it has its own encryption device,
 * sends its media key to everyone in the room over Olm, installs the keys they send back, and rotates
 * its key whenever someone joins or leaves. There is no unencrypted mode.
 *
 * @example
 * ```ts
 * import { joinVoiceRoom, createAudioResource } from '@strafechat/strafe.js/voice';
 *
 * const connection = await joinVoiceRoom(client, roomId);
 * connection.player.play(createAudioResource('./song.mp3'));
 * connection.player.once('idle', () => connection.destroy());
 * ```
 */
export class VoiceConnection extends TypedEmitter<VoiceConnectionEvents> {
  /** Plays audio into the call. One per connection. */
  public readonly player: AudioPlayer;
  /** The current status. */
  public status: VoiceConnectionStatus = VoiceConnectionStatus.Connecting;
  /** This connection's media identity (`<user id>.<session id>`, or `@<id>:<domain>.<session id>` in a federated space). */
  public identity = '';
  /** The current media key's slot. */
  public keyIndex = 0;

  /** Everyone in the room, by user id, as the instance sees it (the bot included). */
  public readonly states = new Map<Snowflake, APIVoiceState>();

  private room: Room | null = null;
  private source: AudioSource | null = null;
  private track: LocalAudioTrack | null = null;
  private device: E2EEDevice | null = null;
  private mediaKey: Uint8Array = randomBytes(MEDIA_KEY_BYTES);
  private keyedSignature = '';
  private keyRetries = 0;
  private rotation: Promise<void> = Promise.resolve();
  private rotateTimer: ReturnType<typeof setTimeout> | undefined;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private pollTimer: ReturnType<typeof setInterval> | undefined;
  private refreshTimer: ReturnType<typeof setTimeout> | undefined;
  private resendTimer: ReturnType<typeof setTimeout> | undefined;
  private bitrate = 0;
  private publishing: Promise<void> = Promise.resolve();
  private pendingKeys: { identity: string; key: Uint8Array; index: number }[] = [];
  private readonly disposers: (() => void)[] = [];

  /** @internal Use {@link joinVoiceRoom}. */
  public constructor(
    /** The client. */
    public readonly client: Client,
    /** The voice room. */
    public readonly roomId: Snowflake,
  ) {
    super();
    this.player = new AudioPlayer(() => this.source);
  }

  /** Whether {@link destroy} ran (read through a getter so a check after an await is not narrowed away). */
  public get destroyed(): boolean {
    return this.status === VoiceConnectionStatus.Destroyed;
  }

  /** The bot's own user id. */
  private get me(): Snowflake {
    return this.client.user?.id ?? '';
  }

  /**
   * Whether the bot may send audio. `false` in a stage's audience, until a moderator brings the bot
   * up (`speaking` says when), and without the Speak permission. What the player plays meanwhile is
   * not heard.
   */
  public get canSpeak(): boolean {
    return this.states.get(this.me)?.suppress !== true;
  }

  private setStatus(status: VoiceConnectionStatus): void {
    if (this.status === status || this.status === VoiceConnectionStatus.Destroyed) return;
    const old = this.status;
    this.status = status;
    this.emit('stateChange', old, status);
  }

  private debug(message: string): void {
    this.client.emit(Events.Debug, `[voice ${this.roomId}] ${message}`);
  }

  /** @internal */
  public async connect(options: JoinVoiceOptions): Promise<void> {
    const lk = await loadLiveKit();
    this.device = await E2EEDevice.create(this.client);
    this.disposers.push(this.device.onDecrypted((event) => { this.onDecrypted(event); }));

    // Keys name the room as its host does. Without that the others would drop the bot's key.
    const { federation } = await this.client.rooms.fetch(this.roomId);
    this.device.learnRoom(this.roomId, federation?.originDomain, federation?.originId);

    // Gateway: membership changes and to-device pushes for our device.
    const onRaw = (packet: unknown) => { this.onGatewayPacket(packet as GatewayPacket); };
    this.client.on(Events.Raw, onRaw);
    this.disposers.push(() => this.client.off(Events.Raw, onRaw));
    this.pollTimer = setInterval(() => void this.device?.drain().catch((e: unknown) => { this.debug(`to-device poll failed: ${String(e)}`); }), TO_DEVICE_POLL_MS);

    const join = await this.client.rest.post<JoinResult>(Routes.roomVoiceJoin(this.roomId), {
      body: { self_mute: options.selfMute ?? false, self_deaf: options.selfDeaf ?? true },
    });
    if (this.status === VoiceConnectionStatus.Destroyed) throw new StrafeError(ErrorCodes.VoiceConnectionDestroyed);
    this.replaceStates(join.states);
    if (join.state) this.states.set(this.me, join.state);
    this.bitrate = join.bitrate;
    this.identity = join.state?.identity ?? `${this.me}.${join.state?.session_id ?? ''}`;

    const room = new lk.Room();
    this.room = room;
    room.on(lk.RoomEvent.Disconnected, () => {
      if (this.status !== VoiceConnectionStatus.Destroyed) void this.destroy(new Error('the media connection closed'));
    });
    room.on(lk.RoomEvent.Reconnecting, () => { this.setStatus(VoiceConnectionStatus.Reconnecting); });
    room.on(lk.RoomEvent.Reconnected, () => { this.setStatus(VoiceConnectionStatus.Ready); });
    room.on(lk.RoomEvent.ParticipantConnected, () => { this.scheduleRefresh(); });
    room.on(lk.RoomEvent.ParticipantDisconnected, () => { this.scheduleRefresh(); });
    room.on(lk.RoomEvent.EncryptionError, (error: Error) => this.emit('warn', `frame encryption: ${error.message}`));

    await room.connect(join.url, join.token, { autoSubscribe: !(options.selfDeaf ?? true), dynacast: false, encryption: encryptionOptions(lk) });
    if (this.destroyed) throw new StrafeError(ErrorCodes.VoiceConnectionDestroyed);
    if (room.localParticipant?.identity) this.identity = room.localParticipant.identity;

    // Our key goes to everyone before a single frame is encrypted with it.
    setParticipantKey(room, this.identity, this.mediaKey, this.keyIndex);
    this.flushPendingKeys();
    await this.device.drain().catch(() => undefined);
    if (this.canSpeak && !(await this.distribute(this.mediaKey, this.keyIndex))) this.scheduleRetry();

    this.source = new lk.AudioSource(VOICE_SAMPLE_RATE, STEREO);
    this.track = lk.LocalAudioTrack.createAudioTrack('strafe.js', this.source);
    const spoke = this.canSpeak;
    if (spoke) await this.publish(lk);
    this.setStatus(VoiceConnectionStatus.Ready);
    // A moderator was quicker than the connection.
    if (this.canSpeak !== spoke) this.onSpeakChange();
  }

  private async publish(lk: LiveKit): Promise<void> {
    const { room, track } = this;
    if (!room || !track || !this.canSpeak) return;
    const publishOptions = new lk.TrackPublishOptions({ source: lk.TrackSource.SOURCE_MICROPHONE, dtx: false, red: false });
    if (this.bitrate > 0) publishOptions.audioEncoding = new (loadFfiBindings().AudioEncoding)({ maxBitrate: BigInt(this.bitrate) });
    await room.localParticipant?.publishTrack(track, publishOptions);
    useKeyIndex(room, this.identity, this.trackSids(), this.keyIndex);
  }

  /**
   * Brought on stage: everyone gets the bot's key, then the track is published. Moved to the
   * audience: the track goes, and with it any need for the others to have the key.
   */
  private onSpeakChange(): void {
    this.emit('speaking', this.canSpeak);
    this.keyedSignature = '';
    this.publishing = this.publishing
      .then(async () => {
        const local = this.room?.localParticipant;
        if (!local || this.destroyed) return;
        const sids = this.trackSids();
        if (!this.canSpeak) {
          for (const sid of sids) await local.unpublishTrack(sid, false);
          return;
        }
        if (sids.length > 0) return;
        this.rotation = this.rotation.then(() => this.rotate());
        await this.rotation;
        await this.publish(await loadLiveKit());
      })
      .catch((e: unknown) => {
        this.emit('warn', `could not ${this.canSpeak ? 'start' : 'stop'} sending audio: ${String(e)}`);
      });
  }

  private onGatewayPacket(packet: GatewayPacket): void {
    if (packet.op !== GatewayOpcodes.Dispatch || !packet.t) return;
    const payload = (packet.d?.d ?? packet.d) as Record<string, unknown> | null;
    if (!payload) return;
    if (packet.t === 'TO_DEVICE') {
      // The push does not say which of the bot's devices it is for; fetching our own queue does.
      void this.device?.drain().catch((e: unknown) => { this.debug(`to-device drain failed: ${String(e)}`); });
      return;
    }
    if (packet.t !== 'VOICE_STATE_UPDATE') return;
    const state = payload as unknown as APIVoiceState;
    this.debug(`voice state: ${state.user_id} in ${state.room_id}${state.left ? ' (left)' : ''}`);
    const userId = state.user_id as Snowflake | undefined;
    if (!userId) return;
    const here = state.room_id === this.roomId && !state.left && !state.moved_to;
    if (userId === this.me) {
      // A moderator disconnected or moved the bot: the call is over for this connection.
      if (!here && this.status !== VoiceConnectionStatus.Connecting) void this.destroy();
      else {
        const spoke = this.canSpeak;
        this.states.set(userId, state);
        if (this.canSpeak !== spoke && this.status !== VoiceConnectionStatus.Connecting) this.onSpeakChange();
      }
      return;
    }
    if (here) this.states.set(userId, state);
    else if (this.states.has(userId)) this.states.delete(userId);
    else return;
    this.learn(state);
    this.scheduleRotate();
  }

  private learn(state: APIVoiceState): void {
    if (state.user) this.device?.learn(state.user_id, state.user.home_domain, state.user.origin_id);
  }

  private replaceStates(states: readonly APIVoiceState[]): void {
    this.states.clear();
    for (const state of states) {
      this.states.set(state.user_id, state);
      this.learn(state);
    }
  }

  /** Asks the instance who is in the room (the media server saw a change the gateway may not have yet). */
  private scheduleRefresh(): void {
    clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => {
      void this.client.rest
        .get<{ states?: APIVoiceState[] }>(Routes.roomVoiceStates(this.roomId))
        .then(({ states }) => {
          if (!Array.isArray(states)) return;
          const spoke = this.canSpeak;
          this.replaceStates(states);
          if (this.canSpeak !== spoke && this.status !== VoiceConnectionStatus.Connecting) this.onSpeakChange();
          this.scheduleRotate();
        })
        .catch((e: unknown) => { this.debug(`voice states refresh failed: ${String(e)}`); });
    }, ROTATE_DEBOUNCE_MS);
  }

  private trackSids(): string[] {
    const sids: string[] = [];
    for (const publication of this.room?.localParticipant?.trackPublications.values() ?? []) if (publication.sid) sids.push(publication.sid);
    return sids;
  }

  private others(): Snowflake[] {
    return [...this.states.keys()].filter((id) => id !== this.me).sort();
  }

  /**
   * Who is in the call, by session: someone who leaves and comes back has a new media identity
   * that needs the key, so a rejoin is a change even though the set of people is not.
   */
  private signature(): string {
    const sessions: string[] = [];
    for (const [userId, state] of this.states) if (userId !== this.me) sessions.push(state.identity ?? `${userId}.${state.session_id}`);
    return sessions.sort().join(',');
  }

  private scheduleRotate(): void {
    if (this.status === VoiceConnectionStatus.Connecting || this.status === VoiceConnectionStatus.Destroyed) return;
    // Nothing is encrypted with the key of someone who cannot speak, so nobody needs it.
    if (!this.canSpeak || this.signature() === this.keyedSignature) return;
    clearTimeout(this.rotateTimer);
    this.rotateTimer = setTimeout(() => {
      this.rotation = this.rotation
        .then(() => (this.signature() === this.keyedSignature ? undefined : this.rotate()))
        .catch((e: unknown) => {
          this.emit('warn', `key rotation failed: ${String(e)}`);
        });
    }, ROTATE_DEBOUNCE_MS);
  }

  /**
   * Moves to a fresh key on the next slot. It goes to everyone first and is used only once it
   * arrived, so nobody loses the bot's audio while it travels; if it could not be sent, the bot
   * stays on the old key and tries again shortly.
   */
  private async rotate(): Promise<void> {
    const room = this.room;
    if (!room || this.status === VoiceConnectionStatus.Destroyed) return;
    const key = randomBytes(MEDIA_KEY_BYTES);
    const index = (this.keyIndex + 1) % MEDIA_KEY_RING_SIZE;
    if (!(await this.distribute(key, index))) {
      this.scheduleRetry();
      return;
    }
    if (this.room !== room) return;
    this.mediaKey = key;
    this.keyIndex = index;
    setParticipantKey(room, this.identity, key, index);
    useKeyIndex(room, this.identity, this.trackSids(), index);
    this.emit('keyRotated', index);
  }

  /** Sends a key to everyone else in the room. Resolves with whether it went out. */
  private async distribute(key: Uint8Array, index: number): Promise<boolean> {
    const device = this.device;
    if (!device) return false;
    const targets = this.others();
    const signature = this.signature();
    clearTimeout(this.resendTimer);
    if (targets.length > 0) {
      try {
        const unreached = await this.sendKey(device, key, index, targets);
        if (unreached.length > 0) this.scheduleResend(key, index, unreached, 0);
      } catch (error) {
        this.emit('warn', `could not send the media key: ${String(error)}`);
        return false;
      }
    }
    this.keyedSignature = signature;
    this.keyRetries = 0;
    clearTimeout(this.retryTimer);
    return true;
  }

  /** Sends a key to these participants. Resolves with those none of whose devices got it. */
  private async sendKey(device: E2EEDevice, key: Uint8Array, index: number, targets: Snowflake[], fresh = false): Promise<Snowflake[]> {
    const { devices, unreached } = await device.sendEncrypted(
      TO_DEVICE_CALL_KEY,
      {
        room: device.roomFid(this.roomId),
        room_id: this.roomId,
        identity: this.identity,
        key_index: index,
        key: Buffer.from(key).toString('base64'),
      },
      targets,
      fresh,
    );
    this.debug(`media key ${index} sent to ${devices} device(s) of ${targets.length} participant(s), ${unreached.length} not reached`);
    return unreached;
  }

  /** Sends the same key again, later, to whoever it did not reach and who is still here. */
  private scheduleResend(key: Uint8Array, index: number, missed: Snowflake[], attempt: number): void {
    const delay = KEY_RESEND_MS[attempt];
    if (delay === undefined) return;
    clearTimeout(this.resendTimer);
    this.resendTimer = setTimeout(() => {
      const device = this.device;
      const targets = missed.filter((id) => this.states.has(id));
      if (!device || this.destroyed || targets.length === 0) return;
      // A rotation since then sent everyone a newer key and looks after its own misses. While
      // connecting, the key in use is still the first one.
      if (key !== this.mediaKey) return;
      this.sendKey(device, key, index, targets, true)
        .catch((e: unknown) => {
          this.debug(`key resend failed: ${String(e)}`);
          return targets;
        })
        .then((unreached) => {
          if (unreached.length > 0 && !this.destroyed && key === this.mediaKey) this.scheduleResend(key, index, unreached, attempt + 1);
        })
        .catch(() => undefined);
    }, delay);
  }

  private scheduleRetry(): void {
    this.keyedSignature = '';
    const delay = Math.min(KEY_RETRY_MAX_MS, KEY_RETRY_BASE_MS * 2 ** this.keyRetries);
    this.keyRetries++;
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => { this.scheduleRotate(); }, delay);
  }

  /** A key from someone in the call. The sender comes from the Olm decryption, never the payload. */
  private onDecrypted(event: DecryptedToDevice): void {
    if (event.type !== TO_DEVICE_CALL_KEY || !this.device) return;
    const c = event.content;
    const room = typeof c.room === 'string' ? c.room : null;
    if (room ? room !== this.device.roomFid(this.roomId) : c.room_id !== this.roomId) return;
    const identity = typeof c.identity === 'string' ? c.identity : '';
    const index = typeof c.key_index === 'number' ? c.key_index : -1;
    if (!identity || index < 0 || index >= MEDIA_KEY_RING_SIZE || typeof c.key !== 'string') return;
    // Someone may only set the key for their own identity: otherwise one participant could
    // garble another's audio by installing a wrong key for them.
    if (this.ownerOf(identity) !== event.senderFid) {
      this.debug(`dropped a media key for ${identity} sent by ${event.senderFid}`);
      return;
    }
    if (identity === this.identity) return;
    const key = Buffer.from(c.key, 'base64');
    if (key.length !== MEDIA_KEY_BYTES) return;
    if (!this.room) {
      this.pendingKeys = this.pendingKeys.filter((k) => k.identity !== identity).concat({ identity, key, index });
      if (this.pendingKeys.length > 64) this.pendingKeys.shift();
      return;
    }
    setParticipantKey(this.room, identity, key, index);
  }

  private flushPendingKeys(): void {
    const pending = this.pendingKeys;
    this.pendingKeys = [];
    for (const { identity, key, index } of pending) if (this.room) setParticipantKey(this.room, identity, key, index);
  }

  /** The engine's name for whoever owns a media identity (`<id>.<session>` or `@id:domain.<session>`). */
  private ownerOf(identity: string): string | null {
    if (identity.startsWith('@')) {
      const dot = identity.lastIndexOf('.');
      return dot > 0 ? identity.slice(0, dot) : null;
    }
    const dot = identity.indexOf('.');
    return dot > 0 && this.device ? this.device.fidOf(identity.slice(0, dot)) : null;
  }

  /**
   * Mutes or deafens the bot (what others see in the room list).
   *
   * @param state - The fields to change.
   */
  public async setSelfState(state: { selfMute?: boolean; selfDeaf?: boolean }): Promise<void> {
    await this.client.rest.patch(Routes.voiceState(), {
      body: { self_mute: state.selfMute, self_deaf: state.selfDeaf },
    });
  }

  /**
   * Leaves the call: stops playback, closes the media connection, tells the instance, and deletes
   * the encryption device with its keys. Safe to call more than once.
   *
   * @param error - Why, if it failed; emitted as `error`.
   */
  public async destroy(error?: Error): Promise<void> {
    if (this.status === VoiceConnectionStatus.Destroyed) return;
    const old = this.status;
    this.status = VoiceConnectionStatus.Destroyed;
    clearTimeout(this.rotateTimer);
    clearTimeout(this.retryTimer);
    clearTimeout(this.resendTimer);
    clearTimeout(this.refreshTimer);
    clearInterval(this.pollTimer);
    for (const dispose of this.disposers.splice(0)) dispose();
    this.player.stop();
    const room = this.room;
    this.room = null;
    try {
      await this.source?.close();
    } catch {
      // Already closed.
    }
    this.source = null;
    try {
      await room?.disconnect();
    } catch (e) {
      this.debug(`disconnect failed: ${String(e)}`);
    }
    try {
      await this.client.rest.post(Routes.voiceLeave());
    } catch (e) {
      this.debug(`leave failed: ${String(e)}`);
    }
    await this.device?.destroy();
    this.device = null;
    this.mediaKey.fill(0);
    this.emit('stateChange', old, VoiceConnectionStatus.Destroyed);
    if (error) this.emit('error', error);
    connections.get(this.client)?.delete(this.roomId);
  }
}

const connections = new WeakMap<Client, Map<Snowflake, VoiceConnection>>();

/**
 * The bot's connection to a voice room, if it has one.
 *
 * @param client - The client.
 * @param roomId - The voice room.
 */
export function getVoiceConnection(client: Client, roomId: Snowflake): VoiceConnection | undefined {
  return connections.get(client)?.get(roomId);
}

/**
 * Joins a voice room. Resolves once the bot is in the call with its media key sent, ready to play.
 *
 * A bot can join a voice room of any space it is in, if its roles allow Connect (and Speak, to be
 * heard). For a space hosted on another instance the call runs on that instance's media server, which
 * the bot connects to directly. A bot cannot join a PM call. A bot is in one voice room at a time,
 * like a person: joining another leaves the first.
 *
 * Needs the optional packages `@livekit/rtc-node` and `@matrix-org/matrix-sdk-crypto-wasm`.
 *
 * @param client - A logged-in, ready client.
 * @param roomId - The voice room.
 * @param options - Mute and deafen on join.
 * @throws `StrafeError` `VoiceDependencyMissing` when a package is missing;
 *   `StrafeAPIError` when the instance refuses (no permission, room full, not a voice room).
 */
export async function joinVoiceRoom(client: Client, roomId: Snowflake, options: JoinVoiceOptions = {}): Promise<VoiceConnection> {
  if (!client.user) throw new StrafeError(ErrorCodes.ClientNotReady, 'join a voice room');
  let byRoom = connections.get(client);
  if (!byRoom) connections.set(client, (byRoom = new Map<Snowflake, VoiceConnection>()));
  // One call at a time: the instance moves the bot anyway, so close the old media connection first.
  await Promise.all([...byRoom.values()].map((c) => c.destroy()));
  const connection = new VoiceConnection(client, roomId);
  byRoom.set(roomId, connection);
  try {
    await connection.connect(options);
  } catch (error) {
    await connection.destroy();
    throw error;
  }
  return connection;
}
