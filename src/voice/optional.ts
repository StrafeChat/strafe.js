import { createRequire } from 'node:module';
import { ErrorCodes } from '../errors/ErrorCodes.js';
import { StrafeError } from '../errors/StrafeError.js';

// The voice module's two dependencies are optional peers, so a bot that never joins a call
// installs neither. They are loaded on first use, with an error that names what to install.

import type * as LiveKitModule from '@livekit/rtc-node';
import type * as CryptoModule from '@matrix-org/matrix-sdk-crypto-wasm';
import type * as FfiModule from '@livekit/rtc-ffi-bindings';

export type LiveKit = typeof LiveKitModule;
export type Crypto = typeof CryptoModule;
export type FfiBindings = typeof FfiModule;

let liveKit: Promise<LiveKit> | null = null;
let crypto: Promise<Crypto> | null = null;
let ffi: FfiBindings | null = null;

function missing(pkg: string, cause: unknown): StrafeError {
  const error = new StrafeError(ErrorCodes.VoiceDependencyMissing, pkg);
  (error as Error & { cause?: unknown }).cause = cause;
  return error;
}

/** `@livekit/rtc-node`, the media connection. */
export function loadLiveKit(): Promise<LiveKit> {
  liveKit ??= import('@livekit/rtc-node').catch((error: unknown) => {
    liveKit = null;
    throw missing('@livekit/rtc-node', error);
  });
  return liveKit;
}

/** `@matrix-org/matrix-sdk-crypto-wasm`, the Olm engine that carries media keys. */
export function loadCrypto(): Promise<Crypto> {
  crypto ??= import('@matrix-org/matrix-sdk-crypto-wasm')
    .then(async (mod) => {
      // The Node build loads its WebAssembly lazily; initAsync is a no-op once it has.
      const init = (mod as { initAsync?: () => Promise<void> }).initAsync;
      if (init) await init();
      return mod;
    })
    .catch((error: unknown) => {
      crypto = null;
      throw missing('@matrix-org/matrix-sdk-crypto-wasm', error);
    });
  return crypto;
}

/**
 * The protocol messages under `@livekit/rtc-node`, resolved from its own location (it depends on
 * them, so they are always beside it). Needed to set a participant's media key: see `keys.ts`.
 */
export function loadFfiBindings(): FfiBindings {
  if (ffi) return ffi;
  const require = createRequire(import.meta.url);
  const fromLiveKit = createRequire(require.resolve('@livekit/rtc-node'));
  ffi = fromLiveKit('@livekit/rtc-ffi-bindings') as FfiBindings;
  return ffi;
}
