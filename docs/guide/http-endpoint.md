# Bots without a gateway connection

A bot normally keeps a connection to its instance open. A bot that only answers commands does not need
one: give it an **HTTP endpoint**, and its instance sends each command there as a signed request. The
program can run on a serverless platform, or sleep until someone uses it.

The instance has to support endpoints. Look for **HTTP endpoint** under Settings, Developers, your bot.

## Set it up

```ts
import { createServer } from 'node:http';
import { Client, Events, createEndpoint, toNodeListener } from '@strafechat/strafe.js';

const client = new Client({ instance: 'app.strafe.chat' });

client.on(Events.InteractionCreate, async (interaction) => {
  if (interaction.isChatInputCommand()) await interaction.reply('Hello!');
});

await client.login(process.env.STRAFE_TOKEN, { gateway: false });

const endpoint = createEndpoint(client, { publicKey: process.env.STRAFE_PUBLIC_KEY! });
createServer(toNodeListener(endpoint)).listen(3000);
```

1. Copy the public key from Settings, Developers, your bot, HTTP endpoint.
2. Run the program behind an `https` address.
3. Save that address in the same place. The instance checks at once that the program answers and that it
   refuses a request with a wrong signature. `createEndpoint()` does both.

With an endpoint saved, commands, buttons, menus, forms and autocomplete go there and no longer to the
gateway, even if the bot is connected as well.

`login()` with `gateway: false` checks the token and reads the bot's own user, and `ClientReady` is
emitted. It opens no connection.

## Serverless

`createEndpoint()` returns a function from `Request` to `Response`, which is what most platforms want:

```ts
export default { fetch: createEndpoint(client, { publicKey }) };
```

The response is sent once your listeners are done, or after 2.5 seconds, whichever comes first. If the
platform stops the program after the response, pass its `waitUntil` so that longer work can finish:

```ts
createEndpoint(client, { publicKey, waitUntil: (work) => ctx.waitUntil(work) });
```

A collector or `awaitModalSubmit()` waits inside one running program. On a platform that may start a new
one for the next request, handle the button or form in `Events.InteractionCreate` by its `customId`
instead.

## Events

Tick the events you want beside the address:

| In the settings | Client event |
| --- | --- |
| Added to a space | `SpaceCreate` |
| Removed from a space | `SpaceDelete`; when the program had not seen the space before, only its `id` is known |
| Someone joined | `SpaceMemberAdd` |
| Someone left | `SpaceMemberRemove` |
| Messages | `MessageCreate`, for PMs to the bot and messages that mention it |

An event that could not be delivered is sent again, up to five times over about 36 minutes. The same one
can arrive twice; `createEndpoint()` drops a repeat it has already seen, but a program that was restarted
in between has not seen it. Commands are sent once.

Everything else (presence, typing, reactions, voice, all messages of a room) needs the gateway.

## What is different

- The caches hold only what requests brought or you fetched. The space and the room of a request are
  there; other spaces, rooms and members are not. Use `fetch()`.
- A space is read again after a minute, since nothing tells the program when it changes.
- Voice, presence and `client.ws` need the gateway.

## Check a request yourself

`verifyEndpointRequest(body, signature, timestamp, publicKey)` is the check alone, for a program that
handles the requests without a client. Give it the body as it came, not parsed and written again.

If something does not work, the last deliveries with their errors are listed under the address in the
settings.
