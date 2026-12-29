import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Client } from '../src/client/Client.js';
import { Routes } from '../src/rest/Routes.js';
import { AudioPlayer, AudioPlayerStatus } from '../src/voice/AudioPlayer.js';
import { createAudioResource, StreamType } from '../src/voice/AudioResource.js';
import { E2EEDevice } from '../src/voice/E2EEDevice.js';
import { TO_DEVICE_CALL_KEY } from '../src/voice/keys.js';

describe('voice routes', () => {
  it('builds the join, leave and device routes', () => {
    expect(Routes.roomVoiceJoin('123')).toBe('/rooms/123/voice/join');
    expect(Routes.voiceLeave()).toBe('/voice/leave');
    expect(Routes.deviceKeysUpload('9')).toBe('/devices/9/keys/upload');
    expect(Routes.sendToDevice('m.room.encrypted', 'tx 1')).toBe('/devices/send_to_device/m.room.encrypted/tx%201');
  });

  it('refuses an event type or transaction id that would move up the path', () => {
    expect(() => Routes.sendToDevice('..', 'a')).toThrow();
    expect(() => Routes.sendToDevice('a', '.')).toThrow();
    expect(() => Routes.roomVoiceJoin('../1')).toThrow();
  });
});

/** An audio source that records what it is given instead of sending it. */
function fakeSource(paceMs = 0) {
  const frames: { samples: Int16Array; sampleRate: number; stereo: number; perSide: number }[] = [];
  let cleared = 0;
  return {
    frames,
    get cleared() {
      return cleared;
    },
    source: {
      // terms-ok: LiveKit's AudioFrame names the stereo pair this way.
      captureFrame: (frame: { data: Int16Array; sampleRate: number; channels: number; samplesPerChannel: number }) => { // terms-ok
        frames.push({ samples: frame.data, sampleRate: frame.sampleRate, stereo: frame.channels, perSide: frame.samplesPerChannel }); // terms-ok
        // A real source holds about a second and then makes the caller wait; this one can too.
        return paceMs > 0 ? new Promise<void>((resolve) => setTimeout(resolve, paceMs)) : Promise.resolve();
      },
      clearQueue: () => {
        cleared++;
      },
      waitForPlayout: () => Promise.resolve(),
    },
  };
}

/** `ms` of 48 kHz stereo PCM where every sample is `value`. */
function pcm(ms: number, value: number): Buffer {
  const samples = (48_000 * ms) / 1000;
  const buffer = Buffer.alloc(samples * 2 * 2);
  for (let i = 0; i < samples * 2; i++) buffer.writeInt16LE(value, i * 2);
  return buffer;
}

describe('AudioPlayer', () => {
  it('plays raw PCM in 20 ms stereo frames, pads the last one, and goes idle', async () => {
    const fake = fakeSource();
    const player = new AudioPlayer(() => fake.source as never);
    const resource = createAudioResource(Readable.from([pcm(50, 1000)]), { inputType: StreamType.Raw });
    const idle = new Promise((resolve) => player.once('idle', resolve));
    player.play(resource);
    await idle;
    expect(fake.frames).toHaveLength(3);
    for (const frame of fake.frames) {
      expect(frame).toMatchObject({ sampleRate: 48_000, stereo: 2, perSide: 960 });
      expect(frame.samples).toHaveLength(1920);
    }
    expect(fake.frames[0]?.samples[0]).toBe(1000);
    // 10 ms of audio in the last frame, silence after it.
    expect(fake.frames[2]?.samples[959]).toBe(1000);
    expect(fake.frames[2]?.samples[960]).toBe(0);
    expect(player.status).toBe(AudioPlayerStatus.Idle);
    expect(resource.ended).toBe(true);
    expect(resource.playbackDuration).toBe(60);
  });

  it('applies the volume and clips instead of wrapping', async () => {
    const fake = fakeSource();
    const player = new AudioPlayer(() => fake.source as never);
    const idle = new Promise((resolve) => player.once('idle', resolve));
    player.play(createAudioResource(Readable.from([Buffer.concat([pcm(20, 20_000)])]), { inputType: StreamType.Raw, volume: 2 }));
    await idle;
    expect(fake.frames[0]?.samples[0]).toBe(32_767);
  });

  it('replaces the current resource on play and reports stop as idle', async () => {
    const fake = fakeSource(1);
    const player = new AudioPlayer(() => fake.source as never);
    const endless = createAudioResource(
      Readable.from(
        (function* () {
          for (;;) yield pcm(20, 5);
        })(),
      ),
      { inputType: StreamType.Raw },
    );
    player.play(endless);
    await new Promise((resolve) => setTimeout(resolve, 20));
    const idle = new Promise((resolve) => player.once('idle', resolve));
    expect(player.stop()).toBe(true);
    await expect(idle).resolves.toBe(endless);
    expect(endless.ended).toBe(true);
    expect(player.stop()).toBe(false);
  });

  it('refuses a path as raw PCM', () => {
    expect(() => createAudioResource('song.pcm', { inputType: StreamType.Raw })).toThrow(/stream/);
  });

  it('reports ffmpeg that cannot start as an error, then idle', async () => {
    const fake = fakeSource();
    const player = new AudioPlayer(() => fake.source as never);
    const errors: Error[] = [];
    player.on('error', (error) => errors.push(error));
    const idle = new Promise((resolve) => player.once('idle', resolve));
    player.play(createAudioResource('missing.mp3', { ffmpegPath: '/nonexistent/ffmpeg' }));
    await idle;
    expect(errors[0]?.message).toMatch(/ffmpeg/);
  });
});

/**
 * Just enough of the instance's `/devices` API, in memory, for two devices to set up an Olm session
 * and exchange to-device messages the way they would through a real instance.
 */
function keyServer() {
  const domain = 'test.local';
  let nextId = 100;
  const keys = new Map<string, Map<string, unknown>>();
  const otks = new Map<string, Map<string, unknown>>();
  const inbox = new Map<string, { id: string; type: string; sender_user_id: string; sender_device_id: string; sender_fid: string; content: unknown }[]>();
  const owner = new Map<string, string>();

  function client(userId: string): Client {
    const fid = `@${userId}:${domain}`;
    const handle = (method: string, route: string, options: { body?: unknown; query?: Record<string, string> } = {}): unknown => {
      const body = (options.body ?? {}) as Record<string, Record<string, unknown>>;
      if (route === '/') return { federation: { enabled: true, domain } };
      if (method === 'POST' && route === '/devices') {
        const id = String(nextId++);
        owner.set(id, fid);
        return { device_id: id };
      }
      let m = /^\/devices\/(\d+)\/keys\/upload$/.exec(route);
      if (m) {
        const device = m[1] ?? '';
        if (body.device_keys) (keys.get(fid) ?? keys.set(fid, new Map()).get(fid))?.set(device, body.device_keys);
        const pool = otks.get(device) ?? new Map<string, unknown>();
        for (const [keyId, key] of Object.entries({ ...body.one_time_keys, ...body.fallback_keys })) pool.set(keyId, key);
        otks.set(device, pool);
        return { one_time_key_counts: { signed_curve25519: pool.size } };
      }
      if (route === '/devices/keys/query') {
        const out: Record<string, Record<string, unknown>> = {};
        for (const user of Object.keys(body.device_keys ?? {})) out[user] = Object.fromEntries(keys.get(user) ?? []);
        return { device_keys: out, failures: {} };
      }
      if (route === '/devices/keys/claim') {
        const out: Record<string, Record<string, Record<string, unknown>>> = {};
        for (const [user, devices] of Object.entries(body.one_time_keys ?? {})) {
          for (const device of Object.keys(devices as object)) {
            const pool = otks.get(device);
            const keyId = pool?.keys().next().value;
            if (!pool || keyId === undefined) continue;
            ((out[user] ??= {})[device] ??= {})[keyId] = pool.get(keyId);
            pool.delete(keyId);
          }
        }
        return { one_time_keys: out, failures: {} };
      }
      m = /^\/devices\/send_to_device\/([^/]+)\/[^/]+$/.exec(route);
      if (m) {
        for (const devices of Object.values(body.messages ?? {})) {
          for (const [device, content] of Object.entries(devices as object)) {
            const list = inbox.get(device) ?? [];
            list.push({ id: String(nextId++), type: decodeURIComponent(m[1] ?? ''), sender_user_id: userId, sender_device_id: options.query?.sender_device_id ?? '', sender_fid: fid, content });
            inbox.set(device, list);
          }
        }
        return undefined;
      }
      m = /^\/devices\/(\d+)\/to_device$/.exec(route);
      if (m) return [...(inbox.get(m[1] ?? '') ?? [])];
      m = /^\/devices\/(\d+)\/to_device\/ack$/.exec(route);
      if (m) {
        const acked = new Set((body as { message_ids?: string[] }).message_ids);
        inbox.set(m[1] ?? '', (inbox.get(m[1] ?? '') ?? []).filter((msg) => !acked.has(msg.id)));
        return undefined;
      }
      if (method === 'DELETE') return undefined;
      throw new Error(`unexpected ${method} ${route}`);
    };
    const rest = {
      get: (route: string, o?: object) => Promise.resolve(handle('GET', route, o)),
      post: (route: string, o?: object) => Promise.resolve(handle('POST', route, o)),
      put: (route: string, o?: object) => Promise.resolve(handle('PUT', route, o)),
      delete: (route: string, o?: object) => Promise.resolve(handle('DELETE', route, o)),
    };
    return { user: { id: userId }, rest, emit: () => true } as unknown as Client;
  }
  return { client };
}

describe('E2EEDevice', () => {
  it('Olm-encrypts a call key to another device, which decrypts it with the real sender', async () => {
    const server = keyServer();
    const bot = await E2EEDevice.create(server.client('1'));
    const person = await E2EEDevice.create(server.client('2'));
    const received: { type: string; senderFid: string; content: Record<string, unknown> }[] = [];
    person.onDecrypted((event) => received.push(event));

    const content = { room: bot.roomFid('55'), room_id: '55', identity: '@1:test.local.abc', key_index: 3, key: 'a2V5' };
    const sent = await bot.sendEncrypted(TO_DEVICE_CALL_KEY, content, ['2']);
    expect(sent).toEqual({ devices: 1, unreached: [] });
    await person.drain();

    expect(received).toEqual([{ type: TO_DEVICE_CALL_KEY, senderFid: '@1:test.local', content }]);
    expect(bot.roomFid('55')).toBe('!55:test.local');
    await bot.destroy();
    await person.destroy();
  }, 30_000);

  it('names someone from another instance by their home id once their voice state taught it', async () => {
    const bot = await E2EEDevice.create(keyServer().client('1'));
    expect(bot.fidOf('7')).toBe('@7:test.local');
    bot.learn('7', 'other.example', '999');
    expect(bot.fidOf('7')).toBe('@999:other.example');
    await bot.destroy();
  });

  it('names a room of a space hosted elsewhere as its host does', async () => {
    const bot = await E2EEDevice.create(keyServer().client('1'));
    bot.learnRoom('55', 'host.example', '888');
    expect(bot.roomFid('55')).toBe('!888:host.example');
    bot.learnRoom('56', undefined, undefined);
    expect(bot.roomFid('56')).toBe('!56:test.local');
    await bot.destroy();
  });

  it('says who a key did not reach, and reaches them once their devices can be seen', async () => {
    const server = keyServer();
    const bot = await E2EEDevice.create(server.client('1'));
    const content = { room_id: '55', identity: '@1:test.local.abc', key_index: 0, key: 'a2V5' };
    expect(await bot.sendEncrypted(TO_DEVICE_CALL_KEY, content, ['2'])).toEqual({ devices: 0, unreached: ['2'] });
    const person = await E2EEDevice.create(server.client('2'));
    expect(await bot.sendEncrypted(TO_DEVICE_CALL_KEY, content, ['2'], true)).toEqual({ devices: 1, unreached: [] });
    await bot.destroy();
    await person.destroy();
  }, 30_000);
});
