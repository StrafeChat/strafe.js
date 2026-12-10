// Public exports of @strafechat/strafe.js/voice: bots in end-to-end encrypted voice rooms.
// Needs the optional peer dependencies @livekit/rtc-node and @matrix-org/matrix-sdk-crypto-wasm,
// and Node.js (the media connection is a native module).

export {
  joinVoiceRoom,
  getVoiceConnection,
  VoiceConnection,
  VoiceConnectionStatus,
  VOICE_SAMPLE_RATE,
  type JoinVoiceOptions,
  type VoiceConnectionEvents,
} from './VoiceConnection.js';
export { AudioPlayer, AudioPlayerStatus, type AudioPlayerEvents } from './AudioPlayer.js';
export { AudioResource, createAudioResource, StreamType, type CreateAudioResourceOptions } from './AudioResource.js';
