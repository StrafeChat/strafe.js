import type { AudioFrame, AudioSource } from '@livekit/rtc-node';
import { TypedEmitter } from '../util/EventEmitter.js';
import type { AudioResource } from './AudioResource.js';
import { loadLiveKit } from './optional.js';

/** 20 ms of 48 kHz audio (per side of the stereo pair): the frame size the media connection is fed in. */
const SAMPLES_PER_FRAME = 960;
/** Stereo: a left and a right sample per instant, interleaved. */
const STEREO = 2;
const FRAME_BYTES = SAMPLES_PER_FRAME * STEREO * 2;
const FRAME_MS = 20;

/** What an {@link AudioPlayer} is doing. */
export enum AudioPlayerStatus {
  /** Nothing to play. */
  Idle = 'idle',
  /** Waiting for the connection to be ready before it starts. */
  Buffering = 'buffering',
  /** Playing. */
  Playing = 'playing',
  /** Paused by {@link AudioPlayer.pause}. */
  Paused = 'paused',
}

/** Events an {@link AudioPlayer} emits. */
export interface AudioPlayerEvents {
  /** The status changed. */
  stateChange: [oldStatus: AudioPlayerStatus, newStatus: AudioPlayerStatus];
  /** A resource started playing. */
  playing: [resource: AudioResource];
  /** Nothing is playing any more: the resource ended, failed or was stopped. Queue the next one here. */
  idle: [resource: AudioResource | null];
  /** A resource could not be played (ffmpeg failed, the stream errored). `idle` follows. */
  error: [error: Error, resource: AudioResource];
}

/**
 * Plays {@link AudioResource}s into a voice connection, one at a time, at real-time speed. A queue
 * is a few lines on top: play the next track on `idle`.
 *
 * @example
 * ```ts
 * const queue = ['a.mp3', 'b.mp3'];
 * connection.player.on('idle', () => {
 *   const next = queue.shift();
 *   if (next) connection.player.play(createAudioResource(next));
 * });
 * connection.player.play(createAudioResource(queue.shift()!));
 * ```
 */
export class AudioPlayer extends TypedEmitter<AudioPlayerEvents> {
  /** The current status. */
  public status: AudioPlayerStatus = AudioPlayerStatus.Idle;
  /** What is playing (or paused), if anything. */
  public resource: AudioResource | null = null;

  private generation = 0;
  private resumeWaiter: (() => void) | null = null;

  /** @internal */
  public constructor(private readonly source: () => AudioSource | null) {
    super();
  }

  private setStatus(status: AudioPlayerStatus): void {
    if (this.status === status) return;
    const old = this.status;
    this.status = status;
    this.emit('stateChange', old, status);
  }

  /**
   * Plays a resource, replacing whatever was playing (which is destroyed, without an `idle` for it).
   *
   * @param resource - From {@link createAudioResource}.
   */
  public play(resource: AudioResource): void {
    const previous = this.resource;
    const generation = ++this.generation;
    if (previous && previous !== resource) previous.destroy();
    this.resource = resource;
    this.source()?.clearQueue();
    this.wake();
    void this.run(resource, generation);
  }

  /** Pauses. The bot goes silent; {@link resume} carries on where it was. Returns whether it paused. */
  public pause(): boolean {
    if (this.status !== AudioPlayerStatus.Playing && this.status !== AudioPlayerStatus.Buffering) return false;
    this.setStatus(AudioPlayerStatus.Paused);
    this.source()?.clearQueue();
    return true;
  }

  /** Resumes after {@link pause}. Returns whether it was paused. */
  public resume(): boolean {
    if (this.status !== AudioPlayerStatus.Paused) return false;
    this.setStatus(AudioPlayerStatus.Playing);
    this.wake();
    return true;
  }

  /** Stops and destroys the current resource; `idle` follows. Returns whether anything was playing. */
  public stop(): boolean {
    const resource = this.resource;
    if (!resource) return false;
    this.generation++;
    this.resource = null;
    resource.destroy();
    this.source()?.clearQueue();
    this.wake();
    this.setStatus(AudioPlayerStatus.Idle);
    this.emit('idle', resource);
    return true;
  }

  private wake(): void {
    const waiter = this.resumeWaiter;
    this.resumeWaiter = null;
    waiter?.();
  }

  private async run(resource: AudioResource, generation: number): Promise<void> {
    const live = () => generation === this.generation;
    const { AudioFrame } = await loadLiveKit();
    let failure: Error | null = null;
    try {
      this.setStatus(AudioPlayerStatus.Buffering);
      while (live() && !this.source()) await delay(FRAME_MS * 5);
      if (!live()) return;
      this.setStatus(AudioPlayerStatus.Playing);
      this.emit('playing', resource);

      let pending = Buffer.alloc(0);
      for await (const chunk of resource.stream) {
        if (!live()) return;
        pending = pending.length === 0 ? Buffer.from(chunk) : Buffer.concat([pending, chunk]);
        while (pending.length >= FRAME_BYTES) {
          const frame = pending.subarray(0, FRAME_BYTES);
          pending = pending.subarray(FRAME_BYTES);
          if (!(await this.send(AudioFrame, frame, resource, live))) return;
        }
      }
      if (!live()) return;
      if (pending.length > 0) {
        const tail = Buffer.alloc(FRAME_BYTES);
        pending.copy(tail, 0, 0, pending.length - (pending.length % (STEREO * 2)));
        if (!(await this.send(AudioFrame, tail, resource, live))) return;
      }
      await this.source()?.waitForPlayout();
    } catch (error) {
      if (!live()) return;
      failure = error instanceof Error ? error : new Error(String(error));
    }
    if (!live()) return;
    resource.ended = true;
    resource.destroy();
    this.resource = null;
    this.setStatus(AudioPlayerStatus.Idle);
    if (failure) this.emit('error', failure, resource);
    this.emit('idle', resource);
  }

  /** Sends one 20 ms frame, waiting while paused. Resolves false once this playback was replaced. */
  private async send(
    Frame: typeof AudioFrame,
    bytes: Buffer,
    resource: AudioResource,
    live: () => boolean,
  ): Promise<boolean> {
    while (this.status === AudioPlayerStatus.Paused && live()) await new Promise<void>((resolve) => (this.resumeWaiter = resolve));
    const source = this.source();
    if (!live() || !source) return false;
    const samples = new Int16Array(SAMPLES_PER_FRAME * STEREO);
    const volume = Math.min(2, Math.max(0, resource.volume));
    for (let i = 0; i < samples.length; i++) {
      const value = bytes.readInt16LE(i * 2);
      samples[i] = volume === 1 ? value : Math.max(-32768, Math.min(32767, Math.round(value * volume)));
    }
    // Resolves once the frame is queued; the queue holds about a second, which paces playback.
    await source.captureFrame(new Frame(samples, 48_000, STEREO, SAMPLES_PER_FRAME));
    resource.playbackDuration += FRAME_MS;
    return live();
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
