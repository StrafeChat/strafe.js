// A bot without a gateway connection: its instance sends every command to this server as a signed
// HTTP request, so the program may sleep between them.
//
//   STRAFE_INSTANCE=app.strafe.chat STRAFE_TOKEN=... STRAFE_PUBLIC_KEY=... node examples/http-endpoint.ts
//
// Put it behind an https address and save that address under Settings, Developers, your bot,
// HTTP endpoint. The public key is shown there.
import { createServer } from 'node:http';
import { Client, Events, SlashCommandBuilder, createEndpoint, toNodeListener } from '@strafechat/strafe.js';

const publicKey = process.env.STRAFE_PUBLIC_KEY;
if (publicKey === undefined) throw new Error('Set STRAFE_PUBLIC_KEY');

const client = new Client({ instance: process.env.STRAFE_INSTANCE });

client.on(Events.InteractionCreate, async (interaction) => {
  if (interaction.isChatInputCommand() && interaction.commandName === 'coin') {
    await interaction.reply(Math.random() < 0.5 ? 'Heads.' : 'Tails.');
  }
});

// Only when "Added to a space" is ticked for the endpoint.
client.on(Events.SpaceCreate, (space) => {
  console.log(`Added to ${space.name}`);
});

client.on(Events.Error, (error) => {
  console.error(error);
});

await client.login(process.env.STRAFE_TOKEN, { gateway: false });
await client.application?.commands.set([new SlashCommandBuilder().setName('coin').setDescription('Flip a coin')]);

createServer(toNodeListener(createEndpoint(client, { publicKey }))).listen(3000, () => {
  console.log('Listening on port 3000');
});
