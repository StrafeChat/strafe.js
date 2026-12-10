// A music bot: joins your voice room and plays tracks from a folder, with a queue.
//
//   npm install @strafechat/strafe.js @livekit/rtc-node @matrix-org/matrix-sdk-crypto-wasm
//   STRAFE_INSTANCE=app.strafe.chat STRAFE_TOKEN=... MUSIC_DIR=./music node examples/music-bot.ts
//
// Needs ffmpeg on the PATH. Commands: !play <file>, !skip, !pause, !resume, !volume <0-200>,
// !queue, !stop. The bot needs Connect and Speak in the voice room.
import { readdir } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { Client, Events, type Message } from '@strafechat/strafe.js';
import {
  AudioPlayerStatus,
  createAudioResource,
  getVoiceConnection,
  joinVoiceRoom,
  VoiceConnectionStatus,
  type VoiceConnection,
} from '@strafechat/strafe.js/voice';

const client = new Client({ instance: process.env.STRAFE_INSTANCE });
const musicDir = resolve(process.env.MUSIC_DIR ?? './music');

/** Queued tracks per voice room. */
const queues = new Map<string, string[]>();

/**
 * A track name from chat, as a path inside the music folder. Anything else is refused: ffmpeg opens
 * whatever it is given, URLs and other files on this machine included.
 */
function trackPath(name: string): string | null {
  const path = resolve(musicDir, name);
  return path.startsWith(musicDir + sep) ? path : null;
}

function playNext(connection: VoiceConnection): void {
  const next = queues.get(connection.roomId)?.shift();
  if (next) connection.player.play(createAudioResource(next, { metadata: { title: next.slice(musicDir.length + 1) } }));
}

async function connectionFor(message: Message): Promise<VoiceConnection | null> {
  const space = message.space;
  if (!space) return null;
  const roomId = space.voiceStates.cache.get(message.author.id)?.roomId;
  if (!roomId) {
    await message.reply('Join a voice room first.');
    return null;
  }
  const existing = getVoiceConnection(client, roomId);
  if (existing) return existing;
  const connection = await joinVoiceRoom(client, roomId);
  queues.set(roomId, []);
  connection.player.on('idle', () => {
    playNext(connection);
  });
  connection.player.on('error', (error) => {
    console.error('Playback failed:', error.message);
  });
  connection.on('stateChange', (_old, status) => {
    if (status === VoiceConnectionStatus.Destroyed) queues.delete(roomId);
  });
  return connection;
}

client.on(Events.MessageCreate, async (message) => {
  if (message.author.bot === true || !message.content?.startsWith('!')) return;
  const [command, ...args] = message.content.slice(1).trim().split(/\s+/);
  const roomId = message.space?.voiceStates.cache.get(message.author.id)?.roomId;
  const current = roomId ? getVoiceConnection(client, roomId) : undefined;

  switch (command) {
    case 'play': {
      const name = args.join(' ');
      const path = name ? trackPath(name) : null;
      if (!path) {
        const files = await readdir(musicDir).catch(() => []);
        await message.reply(`Usage: !play <file>. In the folder: ${files.slice(0, 20).join(', ') || 'nothing'}`);
        return;
      }
      const connection = await connectionFor(message);
      if (!connection) return;
      queues.get(connection.roomId)?.push(path);
      if (connection.player.status === AudioPlayerStatus.Idle) playNext(connection);
      else await message.reply(`Queued ${name}.`);
      return;
    }
    case 'skip':
      current?.player.stop(); // `idle` follows and plays the next track.
      return;
    case 'pause':
      current?.player.pause();
      return;
    case 'resume':
      current?.player.resume();
      return;
    case 'volume': {
      const percent = Number(args[0]);
      if (current?.player.resource && percent >= 0 && percent <= 200) current.player.resource.volume = percent / 100;
      return;
    }
    case 'queue': {
      const queue = current ? (queues.get(current.roomId) ?? []) : [];
      await message.reply(queue.length ? queue.map((path, i) => `${String(i + 1)}. ${path.slice(musicDir.length + 1)}`).join('\n') : 'The queue is empty.');
      return;
    }
    case 'stop':
      await current?.destroy();
      return;
    case undefined:
    default:
      return;
  }
});

client.once(Events.ClientReady, () => {
  console.log(`Ready. Playing from ${join(musicDir)}`);
});

await client.login();
