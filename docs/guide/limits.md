# Limits and differences

What Strafe cannot do, or does differently, with the discord.js name beside each. Where the server
would refuse, the library refuses first with a typed error.

## Encryption and what a bot can see

- 1:1 PMs between people are always end-to-end encrypted. A PM with a bot is plaintext.
- Group PMs are encrypted by default. The creator can turn it off.
- Space rooms are plain by default and can opt in.

A bot has no encryption keys, so it reads nothing people write in an encrypted room. Messages there
still arrive, with `message.encrypted === true` and `content === null`. `room.send()` and `message.reply()`
reject with `RoomEncrypted` before any request. Check `room.isEncrypted()` or `room.isSendable()` first.

People can use the bot there all the same: slash commands, commands on a person, buttons, menus and
forms work, and `interaction.reply()`, `followUp()` and `editReply()` answer them. A few things differ:

- Commands on a message are not offered, because they would hand the bot the message.
- Answers are not encrypted, and people see that beside them. They cannot have files.
- `message.edit()` works on the bot's own answers.
- What another bot answered arrives without its text (`content === ''`).

### Bots and PMs

A bot can PM people, as with discord.js: `user.send()` and `member.send()` open the PM and post in it,
and `user.createPM()` returns the room. A PM with a bot is plaintext, so the person's client marks it
not end-to-end encrypted. The instance lets a bot start a PM only with someone it shares a space with,
who has not turned off "Allow PMs from bots", and never with another bot; otherwise `createPM()`
rejects with a 403 whose message says why. Someone from another instance is asked for there: a 502
means that instance could not be reached, or is too old to take PMs with bots from other instances.
Anyone may open a PM with a bot, and the bot can always answer there. A PM with the bot opened before the instance supported bot PMs is
still encrypted until either side opens it again (`createPM({ force: true })`); until then sending
rejects with `PMsEncrypted`. Bots are never in group PMs.

## Things that do not exist

| discord.js | Strafe |
| --- | --- |
| Gateway intents, `partials` | Not needed. A bot gets every event about what it can see; uncached objects arrive as [partial objects](./events.md#partial-objects). Passing either emits a warning. |
| Sharding, `ShardingManager`, `shards` | Not needed. One connection carries everything. |
| Per-space commands | Commands are the same in every space; each space decides who uses them. |
| Outgoing webhooks, followed announcements | Only incoming webhooks exist ([Webhooks](./messages.md#webhooks)). A webhook token is never returned by a list or a fetch, only by create and `resetToken()`. |
| `allowedMentions` (outside webhook sends) | Every mention notifies. Use `escapeMentions()` on text you did not write. Passing the option emits a warning. |
| Session resume | Every reconnect is a fresh `READY` ([Reconnects](./events.md#reconnects)). |
| `client.users.fetch(id)` | Only the bot's own user. `space.members.fetch(id)` brings a member's user along. |
| Removing others' reactions, or all reactions | Only the bot's own reaction. |
| Bulk delete endpoint | `room.bulkDelete()` sends one `DELETE` per message (at most 100). |
| Audit log reasons | Only bans record a reason. Other `reason` arguments are ignored. |
| Message links | `message.url` is the room's URL. |
| `space.memberCount` | Use `space.members.cache.size` after `space.members.fetch()`, or `invite.memberCount`. |
| `client.application.fetch()`, owner | `client.application` is `{ id, commands }`; the id is the bot's user id. |
| Crossposting, stickers, polls, scheduled events, stage rooms, forum rooms | Not on Strafe. |
| Voice in PM calls, video, receiving audio | A bot joins voice rooms of spaces and plays audio ([Voice and music bots](./voice.md)). |

## Things that work differently

- `space.members.cache` starts empty, and after a reconnect it may have missed changes. Call
  `space.members.fetch()` when you need it.
- Only the author can edit, and only text and embeds: files cannot be added or removed. Text cannot be
  cleared.
- Embeds are bot-only, need Embed Links, and in encrypted rooms only go with an answer to a command or button. Their limits count
  code points, not UTF-16 units.
- Messages: at most 4000 code points, 10 files, 10 embeds and 20 different reaction emoji. Rooms:
  at most 50 pins.
- Bots are exempt from verification levels, not from automod.
- `POST` requests are not retried after a timeout or a non-`503` `5xx`
  ([Retries](./errors.md#retries-and-timeouts)).
- There is no default instance ([Instances](./instances.md)).

## Gateway limits

- The server buffers at most 512 unsent frames per connection and drops events past that.
  strafe.js reads frames as they arrive, so a slow listener never blocks the socket.
- A connection holds at most 5000 subscriptions. Past that, events for further spaces, rooms and
  threads do not arrive.
- An account may hold at most 25 connections. Logging in twice opens two connections that both
  receive everything.
