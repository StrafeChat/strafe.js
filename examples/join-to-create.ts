// STRAFE_INSTANCE=app.strafe.chat STRAFE_TOKEN=... LOBBY_ID=... node examples/join-to-create.ts
// The bot needs Manage Rooms and Move Members. For a multi-worker bot, claim entryId
// in a shared durable store instead of the short-lived, single-process cache below.
import { Client, Events, RoomType } from '@strafechat/strafe.js';

const lobby = process.env.LOBBY_ID;
if (!lobby) throw new Error('Set LOBBY_ID to a space voice room id');
const client = new Client({ instance: process.env.STRAFE_INSTANCE });
const claimed = new Set<string>();

client.on(Events.VoiceStateUpdate, async (_old, state, change) => {
  const { entryId } = change;
  if (!entryId || !state.space || state.roomId !== lobby || claimed.has(entryId)) return;
  claimed.add(entryId); // claim before the first await: repeated deliveries may overlap
  setTimeout(() => claimed.delete(entryId), 5 * 60_000).unref();
  const room = await state.space.rooms.create({ name: `Voice room for ${state.id}`, type: RoomType.SpaceVoice });
  // They may have left or re-entered while the room was being created.
  const current = state.space.voiceStates.cache.get(state.id);
  if (!current || current.roomId !== lobby || current.joinId !== entryId) {
    await room.delete();
    return;
  }
  await current.setRoom(room);
});

await client.login();
