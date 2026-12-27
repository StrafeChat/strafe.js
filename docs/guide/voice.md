# Voice and music bots

A bot can join a voice room and play audio into it: music, a soundboard, text to speech. Like every
call on Strafe, the bot's audio is end-to-end encrypted. The library does the encryption for you.

## Install

Voice lives in its own entry point, `@strafechat/strafe.js/voice`, so bots that never join a call
install nothing extra. A bot that does needs two more packages and ffmpeg:

```sh
npm install @strafechat/strafe.js @livekit/rtc-node @matrix-org/matrix-sdk-crypto-wasm
```

- `@livekit/rtc-node` is the media connection. It is a native module, so voice needs Node.js
  (Linux, macOS or Windows, x64 or arm64). Bun and Deno are not supported for voice.
- `@matrix-org/matrix-sdk-crypto-wasm` is the Olm engine that carries the bot's media keys.
- [ffmpeg](https://ffmpeg.org) decodes files and streams. Install it with your package manager, or
  pass a path (from `ffmpeg-static`, for example) as `ffmpegPath`. Raw PCM needs no ffmpeg.

## Joining and playing

```ts
import { Client, Events } from '@strafechat/strafe.js';
import { createAudioResource, joinVoiceRoom } from '@strafechat/strafe.js/voice';

const client = new Client({ instance: process.env.STRAFE_INSTANCE });

client.on(Events.MessageCreate, async (message) => {
  if (message.content !== '!play' || !message.space) return;
  const roomId = message.space.voiceStates.cache.get(message.author.id)?.roomId;
  if (!roomId) return void message.reply('Join a voice room first.');

  const connection = await joinVoiceRoom(client, roomId);
  connection.player.play(createAudioResource('./music/track.mp3'));
  connection.player.once('idle', () => connection.destroy());
});

await client.login();
```

`joinVoiceRoom()` resolves once the bot is in the call and its key has gone out, so it can play
straight away. `connection.destroy()` leaves: it stops playback, closes the media connection, tells
the instance, and deletes the bot's encryption device.

A bot is in one voice room at a time, like a person. Joining another room leaves the first.
`getVoiceConnection(client, roomId)` returns the connection for a room, if there is one.

### Options

| Option | Default | |
| --- | --- | --- |
| `selfDeaf` | `true` | The bot hears nobody, which suits a music bot and saves bandwidth. Others see the deafened icon. |
| `selfMute` | `false` | Shows the bot as muted. It can still publish. |

Change them later with `connection.setSelfState({ selfMute, selfDeaf })`.

## The player

Every connection has one `AudioPlayer`, `connection.player`. It plays one `AudioResource` at a time,
at real-time speed.

| Method | |
| --- | --- |
| `play(resource)` | Plays it, replacing whatever was playing. |
| `pause()`, `resume()` | The bot goes silent and carries on where it was. |
| `stop()` | Stops and destroys the current resource. `idle` follows. |

Events: `playing` (a resource started), `idle` (nothing is playing: it ended, failed or was
stopped), `error` (it failed; `idle` follows) and `stateChange`. A queue is a few lines: play the next
track on `idle`. See the [music bot example](../examples.md#music-bot).

`player.resource` is what is playing. Its `volume` (0 to 2) can change while it plays, and
`playbackDuration` counts milliseconds played.

## Audio resources

```ts
createAudioResource('./music/track.opus');                      // a file, decoded by ffmpeg
createAudioResource(someReadableStream);                        // encoded audio from a stream
createAudioResource(pcm, { inputType: StreamType.Raw });        // 48 kHz stereo s16le, no ffmpeg
createAudioResource('./a.mp3', { volume: 0.5, metadata: { title: 'A' } });
createAudioResource('./a.mp3', { ffmpegInputArgs: ['-ss', '30'] }); // start 30 seconds in
```

ffmpeg opens whatever it is given, network URLs and playlists included. Never pass a path or URL
straight from chat: map what people type to files you chose, as the example does.

A resource plays once. Make a new one to play the same file again.

## Encryption

Every call on Strafe is end-to-end encrypted, and there is no unencrypted mode for bots. A voice
connection does what a person's client does:

1. It registers an encryption device for the bot (`POST /devices`) and publishes its keys.
2. It makes a random media key and sends it, Olm-encrypted, to every device of everyone in the room.
3. It installs the keys the others send it, after checking that each sender owns the participant
   the key is for.
4. When someone joins or leaves, it makes a new key, sends it, and switches to it once it went out.

The media server only ever forwards ciphertext. The instance lets people's clients reach a bot's
device only while they share a voice room with it, and clients never give a bot the keys of an
encrypted text room, so the device carries call keys and nothing else. It is deleted when the
connection ends.

## Where a bot can join

- Voice rooms of any space it is in, if its roles allow **Connect** (and **Speak**, to be heard). The
  bot counts toward the room's user limit.
- For a space hosted on another instance, the call runs on that instance's media server and the bot
  connects to it directly, so its address must be reachable from where the bot runs. This needs the
  bot's own instance to run equinox from 2026-12-23 or later.
- Stages, where everyone arrives in the audience: see below.
- Not PM calls (the instance answers `403` with code `bot_voice_room`).

A moderator can mute, deafen, move or disconnect a bot like anyone else. When the bot is
disconnected or moved, the connection is destroyed (`stateChange` to `destroyed`).

## Stages

A stage is a voice room with `room.stage` set: everyone arrives in the audience, and moderators
(Mute Members) bring people up to speak. A bot arrives in the audience too. `connection.canSpeak` is
`false` there and what the player plays is not heard, until a moderator brings the bot up; a bot goes
straight up, without an invitation to answer.

```ts
const connection = await joinVoiceRoom(client, stageId);
connection.on('speaking', (canSpeak) => {
  if (canSpeak) connection.player.play(createAudioResource('./music/intro.mp3'));
  else connection.player.stop();
});
```

With Mute Members in the room a bot can also run a stage. It needs no media connection for that:

```ts
const stage = await space.rooms.create({ name: 'Town hall', type: RoomType.SpaceVoice, stage: true });

client.on(Events.VoiceStateUpdate, async (_old, state) => {
  if (state.roomId === stage.id && state.handRaisedTimestamp !== null) await state.setSpeaker();
});
```

`state.setSpeaker()` brings up someone who raised a hand and invites someone who did not
(`state.invitedToSpeak`), `state.setSpeaker(false)` moves them to the audience, and
`state.lowerHand()` takes a hand down. Stages need an instance that supports them; on an older one,
`stage` is ignored and you get an ordinary voice room.

## Errors

| Code | When |
| --- | --- |
| `VoiceDependencyMissing` | `@livekit/rtc-node` or `@matrix-org/matrix-sdk-crypto-wasm` is not installed. |
| `AudioResourceInvalid` | ffmpeg is missing, exited with an error, or raw PCM was given as a path. Emitted as the player's `error`. |
| `VoiceConnectionDestroyed` | The connection was destroyed while joining. |

Refusals from the instance (no Connect permission, a full room, not a voice room) are
`StrafeAPIError`s, as for any request.
