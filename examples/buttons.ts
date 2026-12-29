// Buttons, a menu and a form: `/signup` posts a sign-up whose buttons count, `/bed` asks one person
// which bed they look after, and "Report" opens a form.
//
//   STRAFE_INSTANCE=app.strafe.chat STRAFE_TOKEN=... node examples/buttons.ts
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  Client,
  Events,
  ModalBuilder,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
} from '@strafechat/strafe.js';

const client = new Client({ instance: process.env.STRAFE_INSTANCE });

/** Who is coming, by message id. A real bot keeps this somewhere that outlives it. */
const signups = new Map<string, Set<string>>();

const panel = (going: number) => [
  new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId('signup').setLabel(`Going: ${String(going)}`).setEmoji('✅').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('report').setLabel('Report').setStyle(ButtonStyle.Secondary),
  ),
];

const beds = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
  new StringSelectMenuBuilder()
    .setCustomId('bed')
    .setPlaceholder('Pick a bed')
    .addOptions({ label: 'North', value: 'north', description: 'Tomatoes' }, { label: 'South', value: 'south', description: 'Carrots' }),
);

const report = new ModalBuilder()
  .setCustomId('report')
  .setTitle('Report a problem')
  .addComponents(
    new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder().setCustomId('what').setLabel('What is wrong?').setStyle(TextInputStyle.Paragraph).setMaxLength(500),
    ),
  );

client.once(Events.ClientReady, async (ready) => {
  await ready.application.commands.set([
    new SlashCommandBuilder().setName('signup').setDescription('Ask who is coming'),
    new SlashCommandBuilder().setName('bed').setDescription('Look after a bed'),
  ]);
  console.log(`Logged in as ${ready.user.tag ?? ready.user.id}`);
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (interaction.isChatInputCommand() && interaction.commandName === 'signup') {
    await interaction.reply({ content: 'Saturday in the garden: who is coming?', components: panel(0) });
  } else if (interaction.isChatInputCommand() && interaction.commandName === 'bed') {
    const question = await interaction.reply({ content: 'Which bed?', components: [beds], ephemeral: true });
    try {
      const picked = await question.awaitMessageComponent({ time: 60_000 });
      if (picked.isStringSelectMenu()) await picked.update({ content: `The ${picked.values[0] ?? ''} bed is yours.`, components: [] });
    } catch {
      await interaction.editReply({ content: 'Never mind, then.', components: [] });
    }
  } else if (interaction.isButton() && interaction.customId === 'signup') {
    const going = signups.get(interaction.message.id) ?? new Set<string>();
    signups.set(interaction.message.id, going);
    if (!going.delete(interaction.user.id)) going.add(interaction.user.id);
    await interaction.update({ components: panel(going.size) });
  } else if (interaction.isButton() && interaction.customId === 'report') {
    await interaction.showModal(report);
  } else if (interaction.isModalSubmit() && interaction.customId === 'report') {
    console.log(`${interaction.user.username ?? ''}: ${interaction.fields.getTextInputValue('what')}`);
    await interaction.reply({ content: 'Thank you, somebody will look at it.', ephemeral: true });
  }
});

client.on(Events.Error, (error) => {
  console.error(error);
});

await client.login();
