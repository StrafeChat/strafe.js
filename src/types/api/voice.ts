import type { Snowflake } from '../../util/Snowflake.js';
import type { ISO8601Timestamp } from './common.js';

/** Why a gateway voice event was emitted. A sync is not an entry. */
export type VoiceChangeReason = 'joined' | 'left' | 'moved' | 'updated' | 'synced';

/** Voice flags and connection fields named by an in-place update. */
export type VoiceChangedField =
  | 'self_mute' | 'self_deaf' | 'mute' | 'deaf' | 'self_video' | 'self_stream'
  | 'connected' | 'suppress' | 'priority_speaker' | 'speaker' | 'invited_to_speak'
  | 'hand_raised_at' | 'session_id';

/**
 * Someone's state in a voice room. Bots can read these, moderate (mute, deafen, move, disconnect),
 * and join space voice rooms through `@strafechat/strafe.js/voice`.
 */
export interface APIVoiceState {
  /** User id. */
  user_id: Snowflake;
  /** The voice room (or PM call room). */
  room_id: Snowflake;
  /** The space, for space voice rooms. */
  space_id?: Snowflake;
  /** Connection session. */
  session_id: string;
  /** Media identity. */
  identity?: string;
  /** Muted themselves. */
  self_mute: boolean;
  /** Deafened themselves. */
  self_deaf: boolean;
  /** Server-muted. */
  mute: boolean;
  /** Server-deafened. */
  deaf: boolean;
  /** Camera on. */
  self_video: boolean;
  /** Sharing their screen. */
  self_stream: boolean;
  /** Suppressed. */
  suppress: boolean;
  /** Priority speaker. */
  priority_speaker: boolean;
  /** Whether media is connected. */
  connected: boolean;
  /** When they joined. */
  joined_at: ISO8601Timestamp;
  /** When their media token was issued. */
  token_issued_at: ISO8601Timestamp;
  /** The user. */
  user?: { id: Snowflake; username: string; display_name: string; avatar?: string; home_domain?: string; origin_id?: Snowflake; bot?: boolean };
  /** Gateway only; absent on older servers. */
  reason?: VoiceChangeReason;
  /** Gateway only: fields whose values changed. */
  changed_fields?: VoiceChangedField[];
  /** Destination-side move event, only when disclosing the source is permitted. */
  previous_room_id?: Snowflake;
  /** `VOICE_STATE_UPDATE` only: they left. */
  left?: true;
  /** `VOICE_STATE_UPDATE` only: they were moved to this room. */
  moved_to?: Snowflake;
}

/** A PM call. */
export interface APICall {
  /** The PM room. */
  room_id: Snowflake;
  /** Who started it. */
  started_by: Snowflake;
  /** When. */
  started_at: ISO8601Timestamp;
  /** User ids still being rung. */
  ringing: Snowflake[];
  /** Set when the call was rung again. */
  rerung?: boolean;
}
