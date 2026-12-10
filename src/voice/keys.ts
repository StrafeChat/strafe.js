import type { Room } from '@livekit/rtc-node';
import { loadFfiBindings, type LiveKit } from './optional.js';

/** 32 bytes of key material per participant; the frame key is derived from it with HKDF. */
export const MEDIA_KEY_BYTES = 32;
/** Key-ring slots per participant. A rotation moves to the next one, so the old key still works meanwhile. */
export const MEDIA_KEY_RING_SIZE = 16;
/** The inner type of a media-key announcement sent device to device. */
export const TO_DEVICE_CALL_KEY = 'chat.strafe.call_key';

/**
 * The frame-encryption settings every Strafe client uses: per-participant keys (no shared key),
 * HKDF over the raw key with LiveKit's standard salt, a 16-slot key ring, AES-GCM. A different
 * derivation would encrypt frames nobody else in the call could read.
 */
export function encryptionOptions(lk: LiveKit, ffi = loadFfiBindings()) {
  return {
    keyProviderOptions: {
      ratchetSalt: new TextEncoder().encode('LKFrameEncryptionKey'),
      ratchetWindowSize: 16,
      failureTolerance: -1,
      keyRingSize: MEDIA_KEY_RING_SIZE,
      keyDerivationFunction: ffi.KeyDerivationFunction.HKDF,
    },
    encryptionType: ffi.EncryptionType.GCM,
  } satisfies NonNullable<Parameters<InstanceType<LiveKit['Room']>['connect']>[2]>['encryption'];
}

interface FfiClientLike {
  request(req: unknown): unknown;
}

/**
 * Installs a participant's media key in a key-ring slot.
 *
 * `KeyProvider.setKey()` in `@livekit/rtc-node` 1.2 sends the identity and slot but not the key
 * itself, so the request is built here with the key in it, on the same native client the SDK uses.
 *
 * @param room - The connected room (encryption on).
 * @param identity - The participant's identity.
 * @param key - The key material.
 * @param keyIndex - The slot.
 */
export function setParticipantKey(room: Room, identity: string, key: Uint8Array, keyIndex: number): void {
  const ffi = loadFfiBindings();
  const handle = roomHandle(room);
  const client = ffiClient();
  if (!client || handle === undefined) throw new Error('the media connection is not open');
  client.request(
    new ffi.FfiRequest({
      message: {
        case: 'e2ee',
        value: new ffi.E2eeRequest({
          roomHandle: handle,
          message: {
            case: 'setKey',
            value: new ffi.SetKeyRequest({ participantIdentity: identity, key, keyIndex }),
          },
        }),
      },
    }),
  );
}

/** The room's native handle (the room keeps it privately; the key provider has a copy). */
function roomHandle(room: Room): bigint | undefined {
  const own = (room as unknown as { ffiHandle?: { handle?: bigint } }).ffiHandle?.handle;
  if (own !== undefined) return own;
  return (room.e2eeManager as unknown as { keyProvider?: { roomHandle?: bigint } } | undefined)?.keyProvider?.roomHandle;
}

/** The SDK's native client: one per process, kept on `globalThis` by the SDK itself. */
function ffiClient(): FfiClientLike | undefined {
  return (globalThis as { _ffiClientInstance?: FfiClientLike })._ffiClientInstance;
}

/**
 * Switches which slot this participant's own media is encrypted with. Done after the new key
 * was sent to everyone, so nobody misses frames while it travels.
 *
 * Built by hand for the same reason as {@link setParticipantKey}: the SDK's
 * `FrameCryptor.setKeyIndex()` leaves out the track id the request requires.
 *
 * @param room - The connected room.
 * @param identity - The local participant's identity.
 * @param trackSids - The local participant's published tracks.
 * @param keyIndex - The slot.
 */
export function useKeyIndex(room: Room, identity: string, trackSids: readonly string[], keyIndex: number): void {
  const ffi = loadFfiBindings();
  const handle = roomHandle(room);
  const client = ffiClient();
  if (!client || handle === undefined) return;
  for (const trackSid of trackSids) {
    client.request(
      new ffi.FfiRequest({
        message: {
          case: 'e2ee',
          value: new ffi.E2eeRequest({
            roomHandle: handle,
            message: {
              case: 'cryptorSetKeyIndex',
              value: new ffi.FrameCryptorSetKeyIndexRequest({ participantIdentity: identity, trackSid, keyIndex }),
            },
          }),
        },
      }),
    );
  }
}
