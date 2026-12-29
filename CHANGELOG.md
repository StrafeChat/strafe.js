# Changelog

All notable changes to `@strafechat/strafe.js`. The project follows
[semantic versioning](https://semver.org): the public API is what the package root exports and the
documentation describes; members starting with `_` or marked `@internal` are not covered.

## Unreleased

### Message retention

- `space.retentionDays` and `room.retentionDays`, also in `space.edit()` and `room.edit()`: messages are
  deleted once they are that many days old. On a room `0` follows the space and `-1` keeps everything.
- `messageDelete` has a second argument: `{ expired }` is true when that is what deleted the message, and
  not a person.

### Edit history

- `message.fetchEdits()` and `room.messages.fetchEdits()`: what a message said before each edit, in a
  space that keeps it. `space.editHistory` says whether it does, also in `space.edit()`. Elsewhere it
  is refused with the error code `NoEditHistory` (`no_edit_history`).

### Age-restricted rooms and spaces

- `room.ageRestricted` and `space.ageRestricted`, also in `space.rooms.create()`, `room.edit()` and
  `space.edit()`. Nobody under 18 sees such a room or joins such a space. A bot
  does. They exist only on instances whose operator allows them. Following an
  age-restricted announcement room, or publishing from it, is refused with the error code
  `AgeRestricted` (`age_restricted`).

### Spoiler rooms

- `room.spoiler`, also in `space.rooms.create()` and `room.edit()`. People are asked before one opens
  and are not shown what is said there until then. A bot is not: leave its messages out of what you
  repeat elsewhere.

### Which instances a space lets in

- `space.federationPolicy` (`SpaceFederationPolicy`) and `space.federationInstances`, also in
  `space.edit()`. A bot of an instance the space keeps out cannot be added to it.

### Accounts an instance has blocked

- Error code `RecipientSuspended` (`recipient_suspended`): a PM with someone the bot's instance has
  blocked.
- Audit log actions `bot_blocked` and `member_blocked`.

### Automod rules on words and links

- `automod_blocked` errors can carry `rule: 'words' | 'links'`, `notice` and `until`.
- Audit log actions `automod_rule_create`, `automod_rule_update`, `automod_rule_delete`,
  `automod_warn`, `automod_block` and `automod_timeout`.

### Timeouts and temporary bans

Both need an instance that supports them.

- `member.timeout(ms, reason)` and `space.members.timeout()`: for a while the member can only read.
  `null` ends it early.
- `duration` (in milliseconds) when banning, and `SpaceBan.expiresAt`.
- `PermissionFlagsBits.TimeoutMembers` (`1n << 34n`).

### Stages

Stages need an instance that supports them.

- `VoiceRoom.stage`, and `stage` when creating a voice room: everyone arrives in the audience and
  moderators bring people up to speak.
- `VoiceState.speaker`, `handRaisedTimestamp` and `invitedToSpeak`; `setSpeaker()` and `lowerHand()`.
- `VoiceConnection.canSpeak` and its `speaking` event. Joining a room where the bot may not speak (a
  stage's audience, or no Speak permission) no longer fails: the bot starts sending audio when it may.

## 2.1.1-beta.3 (2026-12-26)

Commands need an instance that supports them.

### Commands

- `SlashCommandBuilder` and `ContextMenuCommandBuilder`, with typed options, choices, autocomplete,
  subcommands and default permissions; `client.application.commands` (`set()`, `create()`, `fetch()`,
  `delete()`).
- `Events.InteractionCreate` with `ChatInputCommandInteraction`, `UserContextMenuCommandInteraction`,
  `MessageContextMenuCommandInteraction` (`reply()`, `deferReply()`, `editReply()`, `deleteReply()`,
  `followUp()`) and `AutocompleteInteraction` (`respond()`). `ephemeral: true` answers only the person
  who asked.
- `message.interaction`: the command a message answers.
- `PermissionFlagsBits.ManageEvents` (`1n << 33n`).
- `client.application` has `commands` beside `id`.
- The commands example and guide.
- Commands, buttons and forms work in end-to-end encrypted rooms on instances that allow it, and
  `message.edit()` changes the bot's own answers there. The bot still reads no messages.

### Buttons, menus and forms

- `components` on `send()`, `reply()`, `edit()` and every answer to an interaction, and
  `message.components`; `ActionRowBuilder`, `ButtonBuilder`, `StringSelectMenuBuilder`,
  `UserSelectMenuBuilder`, `RoleSelectMenuBuilder`, `MentionableSelectMenuBuilder` and
  `RoomSelectMenuBuilder`.
- `ButtonInteraction` and `SelectMenuInteraction` (`update()`, `deferUpdate()`), and
  `ModalSubmitInteraction` with `fields`; `interaction.showModal()` with `ModalBuilder` and
  `TextInputBuilder`.
- `message.createMessageComponentCollector()`, `message.awaitMessageComponent()` and
  `interaction.awaitModalSubmit()`.
- The buttons example.

### Bots without a gateway connection

- `createEndpoint(client, { publicKey })` answers the signed HTTP requests an instance sends to a bot's
  endpoint and emits the same events as the gateway; `toNodeListener()` serves it with `node:http`, and
  `verifyEndpointRequest()` is the signature check alone.
- `client.login(token, { gateway: false })` checks the token and connects to nothing.
- A guide page and the HTTP endpoint example.

### Bridges

- `Bridge.fetchBacklogPage()` returns messages and a continuation cursor. `Bridge.backlog()` follows
  that cursor even when every message on a page was filtered out.

## 2.1.1-beta.2 (2026-12-23)

### Voice

- Voice rooms of spaces hosted on another instance, when the bot's own instance runs equinox from
  2026-12-23 or later: keys name the room and the people as every instance does, and a key that
  reached none of someone's devices is sent again for a while.

## 2.1.1-beta.1

- Refresh development dependency resolutions and validate the candidate package.

## Unreleased

Voice needs an instance running equinox from 2026-12-09 or later: older servers refuse a bot's
voice join and do not let people's clients exchange keys with a bot.

### Voice

- `@strafechat/strafe.js/voice`, a new entry point: `joinVoiceRoom()`, `getVoiceConnection()`,
  `VoiceConnection` (`destroy()`, `setSelfState()`, `stateChange`/`keyRotated`/`warn`/`error`
  events), `AudioPlayer` (`play()`, `pause()`, `resume()`, `stop()`, `idle`/`playing`/`error`
  events) and `createAudioResource()` (ffmpeg-decoded files and streams, or raw 48 kHz PCM, with
  live volume). Bots join space voice rooms and play audio, end-to-end
  encrypted like every call: the connection has its own Olm device, sends its per-sender media key
  to everyone in the room, installs theirs, and rotates its key whenever someone joins or leaves.
- Optional peer dependencies `@livekit/rtc-node` and `@matrix-org/matrix-sdk-crypto-wasm`, needed
  only by the voice entry point; the main package still has no runtime dependencies.
- `Routes.roomVoiceJoin()`, `voiceLeave()`, `voiceState()` and the `/devices` routes.
- Error codes `VoiceDependencyMissing`, `VoiceConnectionDestroyed`, `AudioResourceInvalid`.
- The music bot example and the "Voice and music bots" guide.

## 2.1.0 (2026-11-26)

Webhooks, bridges and permission writes need an instance running equinox from 2026-11-26 or later:
older servers read permissions only as numbers and refuse the string form.

### Permissions

- `PermissionFlagsBits.ManageWebhooks` (`1n << 31n`) and `PermissionFlagsBits.Masquerade`
  (`1n << 32n`). Permission writes (roles, room overrides, any `bigint` in a request body) are now
  sent as decimal strings, the server's full form, so bits past 30 survive;
  `PermissionsBitField.toWire()` gives that string for hand-built bodies.

### Webhooks

- `room.createWebhook()`, `room.fetchWebhooks()` (text rooms and voice-room chats),
  `space.fetchWebhooks()`, `client.fetchWebhook(id, token?)`, and the `Webhook` structure: `edit()`
  (name, avatar, `massMentions`, moving to another room), `delete()`, `resetToken()`, `send()`,
  `fetchMessage()`, `editMessage()` and `deleteMessage()`. Tokens are kept out of `toJSON()` and come
  back only from create and token resets, as on the server.
- `WebhookClient({ id, token } | { url })` with no bot token, login or gateway, and
  `parseWebhookURL()`. It sends `Authorization: Webhook <token>` by default (`tokenInURL: true` for
  Discord's path form), and each webhook's `429`s wait in their own queue.
- `allowedMentions` on webhook sends (`parse`, `users`, `roles`, `repliedUser`), checked locally;
  `WebhookMessageFlags`.
- `message.webhookId`, `message.isWebhook`, `message.isBridged` and `message.masquerade` (name,
  avatar, colour, bridge, `via`). A webhook's or bridged user's `author` is never put in
  `client.users`.
- `Events.WebhooksUpdate`, and `WebhookAPIError` (with `permission`, `nameReason`, `field`, `max`,
  `scope`) for webhook routes.

### Bridges

- `room.createBridge()`, `room.fetchBridges()`, `room.bridges` and `room.bridged`, and
  `client.bridges` (the bridges the bot drives, from `READY` and `BRIDGE_CREATE` / `BRIDGE_UPDATE`
  / `BRIDGE_DELETE`, with `bridgeCreate`, `bridgeUpdate` and `bridgeDelete`).
- `Bridge`: `send({ externalUser, externalMessageId, part, content, embeds, files, replyTo,
  repliedUser })` (idempotent, retried after timeouts and `send_in_progress`), `editMessage()`,
  `deleteMessage()`, `react()` and `unreact()` by the other platform's message ids, `link()` and
  `lookup()` for the id map, `backlog()` and `fetchBacklog()`, `pause()`, `resume()`, `edit()`,
  `setSettings()` and `delete()`; `bridge.puppets` (fetch, edit, forget) and `bridge.blocks`.
- The bridge feed as events with `Message` objects and external ids: `bridgeMessageCreate`,
  `bridgeMessageUpdate`, `bridgeMessageDelete`, `bridgeReactionAdd`, `bridgeReactionRemove`,
  `bridgeOptOut`, `bridgePuppetBlock` and `bridgePuppetUnblock`. Reactions by another bridge's users
  (`MESSAGE_REACTION_ADD` with `puppet`) never put them in `client.users`.
- `space.fetchBridgeConsentMode()` and `space.setBridgeConsentMode()`.
- `BridgeAPIError` (a `WebhookAPIError`, adding `state`, `stateReason` and `audience`), the bridge
  codes in `APIErrorCodes`, and the local `BridgeSendInvalid` refusal. A bridged user's slowmode
  (`429 slowmode`, `scope: "puppet"`) is waited out in the bridge's queue.

### Users

- Default avatars as in the web client: `user.defaultAvatarURL` (`<web>/avatars/default/<0-7>.png`,
  from the user's home id), `calculateUserDefaultAvatarIndex()` and `buildDefaultAvatarURL()`;
  `displayAvatarURL()` on users, members and `OAuth2User` falls back to it.

### Documentation

- Guide pages for webhooks and for bridging another platform, with a complete Discord bridge.

## 2.0.0 (2026-11-11)

A ground-up rewrite for the current Strafe server, modelled on discord.js v14. **Breaking:** nothing
from 1.x carries over. Versions 1.x spoke to the retired pre-2026 backend (msgpack over the old
gateway) and do not work with current instances.

### Package

- ESM only, with TypeScript declarations, and no runtime dependencies (the platform's `fetch`,
  `WebSocket`, `FormData` and `Blob`). `require()` works on Node.js 22.12 and newer.
- Supports Node.js 22.12 or newer, Bun, and Deno 2.5 or newer.

### Client and gateway

- `Client` with `login()` (falls back to `STRAFE_TOKEN`; checks the token before connecting),
  `destroy()`, `[Symbol.asyncDispose]`, `isReady()`, `generateInvite()`, `fetchInvite()`,
  `fetchInstance()` and `client.application` (`{ id }`: the bot's id is its application's id).
- A required instance (`instance` option or `STRAFE_INSTANCE`): a domain or URL, with the API,
  gateway, web and CDN addresses derived and individually overridable, plus `discoverInstance()`.
- `WebSocketManager` (`client.ws`): the `Bot` header on the handshake, latency pings
  (`client.ws.ping`), reconnects with exponential backoff and jitter, and cache reconciliation
  after each reconnect (Strafe has no resume).
- `Events` and typed `ClientEvents`, with old and new objects on updates and partial objects for
  uncached messages, reactions and members.

### Structures and managers

- `User`, `ClientUser`, `Space`, `SpaceMember`, `Role`, `Message`, `MessageReaction`, `Emoji`,
  `SpaceEmoji`, `Invite`, `Attachment`, `Embed`, `VoiceState`, `SpaceBan`, `AuditLogEntry`,
  `ThreadMember`, `Presence`, and the rooms `TextRoom`, `VoiceRoom`, `SectionRoom`, `ThreadRoom`,
  `PMRoom` and `GroupPMRoom` with type guards (`isTextBased()`, `isSendable()`, `isEncrypted()`...).
- Managers with `cache`, `fetch()`, `resolve()` and `resolveId()`, plus create, edit and delete where
  the API allows: spaces, rooms, users, emojis, members, member roles, roles, bans, invites,
  messages, reactions, permission overrides, threads, thread members and voice states.
- Federation: `user.handle` (`name@domain`), `user.homeDomain`, `user.isRemote`, mirrored spaces
  (`space.federated`), and `code@domain` invites.
- Cache limits through `makeCache` and `Options.cacheWithLimits()` (200 messages per room by
  default).

### Messages

- `room.send()` and `message.reply()` with content, embeds, files (two-step uploads) and replies;
  `attachment://<name>` in embeds; edit, delete, react, pin, unpin, `bulkDelete()` (one request per
  message), `sendTyping()`, history paging, pins and search.
- Local refusals with typed errors before any request: end-to-end encrypted rooms
  (`RoomEncrypted`), PMs (`PMsEncrypted`), empty or oversized messages, and embeds over Strafe's
  limits (with the server's error path).
- `EmbedBuilder`, `AttachmentBuilder`, `Colors`, and `Formatters` (mentions, timestamps, Markdown,
  `escapeMarkdown()`, `escapeMentions()`).
- Collectors in discord.js's shape: `room.createMessageCollector()` and `awaitMessages()`,
  `message.createReactionCollector()` and `awaitReactions()`.
- Files are bytes, a `Blob`, a stream, an `http(s)` URL, or a local file as a `file:` `URL`. Unlike
  discord.js, a string is never read as a local path, since it may be user input.

### Permissions

- `PermissionsBitField` and `PermissionFlagsBits` with Strafe's 31 bits.
- `member.permissions`, `member.permissionsIn(room)` and `room.permissionsFor(memberOrRole)`,
  computed with the server's algorithm (owner, Administrator, overrides, synced sections, threads,
  private threads, implicit rules), and the Discord-style role hierarchy helpers (`manageable`,
  `kickable`, `bannable`, `editable`).

### REST

- `REST`, usable on its own with `Routes`: per-route rate-limit budgets from `X-RateLimit-*`,
  in-order queues per room, `429` and slowmode handling, `rejectOnRateLimit` and `maxRetryAfter`,
  retries for idempotent requests only, timeouts, abort signals, multipart uploads, and the
  `rateLimited`, `response` and `debug` events.
- Errors: `StrafeAPIError`, `HTTPError`, `RateLimitError`, `StrafeError` with `ErrorCodes`, and
  `APIErrorCodes`.
- Every id that goes into a request path is checked (a snowflake or `@me`, else `IdInvalid`), so
  user input such as `../rooms/1` cannot reach another endpoint.
- Wire types for every route, payload and gateway event.

### OAuth2

- `OAuth2Client`: `generateAuthURL()` with PKCE (`createPKCE()`, S256) and `createState()`,
  `parseCallback()` (the expected state is required: a missing one fails the check),
  `exchangeCode()`, `refreshToken()`, `revokeToken()`, `fetchUser()`, `fetchSpaces()`,
  `fetchCurrentAuthorization()`, and bot install links. Works without a `Client`.
- `space.members.add(user, { accessToken })` for the `spaces.join` scope.

### Documentation

- A VitePress guide in `docs/` (getting started, events, messages and embeds, spaces and members,
  permissions, OAuth2, instances and federation, errors and rate limits, limits and differences,
  coming from discord.js), the TypeDoc API reference, and runnable examples in `examples/`.
