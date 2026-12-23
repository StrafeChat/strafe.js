// Slash and menu commands: `/roll` with typed options, `/seed` with suggestions, an answer only
// one person sees, and a command in the menu of a message.
//
//   STRAFE_INSTANCE=app.strafe.chat STRAFE_TOKEN=... node examples/commands.ts
//
// People find the commands by typing "/". Commands work without the bot reading any messages.
import { ApplicationCommandType, Client, ContextMenuCommandBuilder, Events, SlashCommandBuilder } from '@strafechat/strafe.js';

const seeds = ['Basil', 'Carrot', 'Parsley', 'Thyme', 'Tomato', 'Turnip'];

const commands = [
  new SlashCommandBuilder()
    .setName('roll')
    .setDescription('Roll some dice')
    .addIntegerOption((option) => option.setName('sides').setDescription('Sides per die').setMinValue(2).setMaxValue(1000).setRequired(true))
    .addBooleanOption((option) => option.setName('secret').setDescription('Show the result only to you')),
  new SlashCommandBuilder()
    .setName('seed')
    .setDescription('When to plant something')
    .addStringOption((option) => option.setName('name').setDescription('What to plant').setAutocomplete(true).setRequired(true)),
  new ContextMenuCommandBuilder().setName('Count words').setType(ApplicationCommandType.Message),
];

const client = new Client({ instance: process.env.STRAFE_INSTANCE });

client.once(Events.ClientReady, async (ready) => {
  // Declares exactly these commands; unchanged ones keep their id, so this is safe at every start.
  await ready.application.commands.set(commands);
  console.log(`Logged in as ${ready.user.tag ?? ready.user.id}`);
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (interaction.isAutocomplete()) {
    const typed = interaction.options.getFocused().toLowerCase();
    await interaction.respond(seeds.filter((seed) => seed.toLowerCase().startsWith(typed)).map((seed) => ({ name: seed, value: seed })));
  } else if (interaction.isMessageContextMenuCommand()) {
    const words = (interaction.targetMessage.content ?? '').split(/\s+/).filter(Boolean).length;
    await interaction.reply({ content: `${String(words)} words.`, ephemeral: true });
  } else if (interaction.isChatInputCommand() && interaction.commandName === 'roll') {
    const sides = interaction.options.getInteger('sides', true);
    const ephemeral = interaction.options.getBoolean('secret') ?? false;
    await interaction.reply({ content: `You rolled ${String(1 + Math.floor(Math.random() * sides))}.`, ephemeral });
  } else if (interaction.isChatInputCommand() && interaction.commandName === 'seed') {
    // Anything slow: say so first, then answer within 15 minutes.
    await interaction.deferReply();
    await interaction.editReply(`Plant ${interaction.options.getString('name', true)} in spring.`);
  }
});

client.on(Events.Error, (error) => {
  console.error(error);
});

await client.login();
