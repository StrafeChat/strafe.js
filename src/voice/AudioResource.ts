import { spawn, type ChildProcessByStdio } from 'node:child_process';
import { Readable } from 'node:stream';
import type { Writable } from 'node:stream';
import { ErrorCodes } from '../errors/ErrorCodes.js';
import { StrafeError } from '../errors/StrafeError.js';

/** What an {@link AudioResource} is made from. */
export enum StreamType {
  /** Anything ffmpeg can read (a file, a URL, an encoded stream): decoded with ffmpeg. The default. */
  Arbitrary = 'arbitrary',
  /** Raw signed 16-bit little-endian PCM, 48 kHz, stereo, interleaved. Played as is; no ffmpeg needed. */
  Raw = 'raw',
}

/** Options for {@link createAudioResource}. */
export interface CreateAudioResourceOptions {
  /** What the input is. Default {@link StreamType.Arbitrary}. */
  inputType?: StreamType;
  /** Starting volume, 0 (silent) to 2 (double). Default 1. Change it later with `resource.volume`. */
  volume?: number;
  /** The ffmpeg binary. Default `ffmpeg` on the `PATH`, or the `FFMPEG_PATH` environment variable. */
  ffmpegPath?: string;
  /** Extra ffmpeg arguments placed before `-i` (such as `['-ss', '30']` to start 30 s in). */
  ffmpegInputArgs?: string[];
  /** Extra ffmpeg arguments placed after the input (filters such as `['-af', 'loudnorm']`). */
  ffmpegOutputArgs?: string[];
  /** Anything to keep with the resource (a track title, who asked for it). */
  metadata?: unknown;
}

/**
 * Audio ready to be played by an {@link AudioPlayer}: a stream of 48 kHz stereo 16-bit PCM, decoded
 * by ffmpeg unless it already is that. Play it once; make a new one to play the same file again.
 */
export class AudioResource<Metadata = unknown> {
  /** Volume, 0 (silent) to 2 (double). Takes effect within a frame. */
  public volume: number;
  /** Whatever was passed as `metadata`. */
  public readonly metadata: Metadata;
  /** Milliseconds played so far. */
  public playbackDuration = 0;
  /** Whether the stream has ended (or the resource was destroyed). */
  public ended = false;

  /** @internal */
  public constructor(
    /** @internal */
    public readonly stream: AsyncIterable<Uint8Array>,
    private readonly cleanup: () => void,
    volume: number,
    metadata: Metadata,
  ) {
    this.volume = volume;
    this.metadata = metadata;
  }

  /** Stops decoding and frees the stream. The player calls this when it moves on. */
  public destroy(): void {
    if (this.ended) return;
    this.ended = true;
    this.cleanup();
  }
}

type FfmpegProcess = ChildProcessByStdio<Writable | null, Readable, Readable>;

/**
 * Makes an {@link AudioResource} from a file path, URL, stream or async iterable of bytes.
 *
 * Anything that is not raw PCM goes through ffmpeg, which must be installed (`apt install ffmpeg`,
 * `brew install ffmpeg`, or the `ffmpeg-static` package passed as `ffmpegPath`). A string is handed
 * to ffmpeg as its input, so only pass paths and URLs you trust: ffmpeg follows network URLs and
 * playlists.
 *
 * @param input - A path or URL (Arbitrary only), a readable stream, or an async iterable of bytes.
 * @param options - Input type, volume, ffmpeg settings.
 *
 * @example
 * ```ts
 * player.play(createAudioResource('./music/track.opus', { volume: 0.5, metadata: { title: 'Track' } }));
 * player.play(createAudioResource(pcmStream, { inputType: StreamType.Raw }));
 * ```
 */
export function createAudioResource<Metadata = unknown>(
  input: string | Readable | AsyncIterable<Uint8Array>,
  options: CreateAudioResourceOptions & { metadata?: Metadata } = {},
): AudioResource<Metadata> {
  const volume = options.volume ?? 1;
  const metadata = options.metadata as Metadata;
  if ((options.inputType ?? StreamType.Arbitrary) === StreamType.Raw) {
    if (typeof input === 'string') throw new StrafeError(ErrorCodes.AudioResourceInvalid, 'raw PCM must be a stream, not a path');
    return new AudioResource(input, () => (input instanceof Readable ? input.destroy() : undefined), volume, metadata);
  }

  const ffmpegPath = options.ffmpegPath ?? process.env.FFMPEG_PATH ?? 'ffmpeg';
  const fromStream = typeof input !== 'string';
  const args = [
    '-hide_banner',
    '-loglevel',
    'error',
    '-nostdin',
    ...(options.ffmpegInputArgs ?? []),
    '-i',
    fromStream ? 'pipe:0' : input,
    '-vn',
    ...(options.ffmpegOutputArgs ?? []),
    '-f',
    's16le',
    '-ar',
    '48000',
    '-ac',
    '2',
    'pipe:1',
  ];
  let child: FfmpegProcess;
  try {
    child = spawn(ffmpegPath, args, { stdio: [fromStream ? 'pipe' : 'ignore', 'pipe', 'pipe'] }) as FfmpegProcess;
  } catch (error) {
    throw new StrafeError(ErrorCodes.AudioResourceInvalid, `could not start ffmpeg (${String(error)})`);
  }
  let stderr = '';
  child.stderr.on('data', (chunk: Buffer) => {
    if (stderr.length < 2000) stderr += chunk.toString();
  });
  let spawnError: Error | null = null;
  child.on('error', (error) => {
    spawnError = error;
  });
  if (fromStream && child.stdin) {
    const source = input instanceof Readable ? input : Readable.from(input);
    child.stdin.on('error', () => undefined); // ffmpeg may close its input early (it read enough).
    source.on('error', () => child.kill('SIGKILL'));
    source.pipe(child.stdin);
  }

  async function* decoded(): AsyncGenerator<Uint8Array> {
    for await (const chunk of child.stdout) yield chunk as Buffer;
    if (spawnError) throw new StrafeError(ErrorCodes.AudioResourceInvalid, `ffmpeg failed to start (${spawnError.message}); is it installed?`);
    const exited = child.exitCode !== null || child.signalCode !== null;
    const code = exited ? child.exitCode : await new Promise<number | null>((resolve) => child.once('exit', resolve));
    if (code !== 0 && code !== null && child.signalCode === null)
      throw new StrafeError(ErrorCodes.AudioResourceInvalid, `ffmpeg exited with ${code}${stderr ? `: ${stderr.trim().split('\n').pop() ?? ''}` : ''}`);
  }

  return new AudioResource(decoded(), () => child.kill('SIGKILL'), volume, metadata);
}
