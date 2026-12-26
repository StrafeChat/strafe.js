# Buttons, menus and forms

A bot's message can carry buttons and select menus, and a bot can ask someone to fill in a form. What
people do with them comes as `Events.InteractionCreate`, like [commands](./commands.md).

They need an instance that supports them. In an end-to-end encrypted room they only come with an answer to
an interaction, since a bot can post nothing else there.

## Buttons

```ts
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, Events } from '@strafechat/strafe.js';

const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
  new ButtonBuilder().setCustomId('rsvp:yes').setLabel('Going').setEmoji('✅').setStyle(ButtonStyle.Success),
  new ButtonBuilder().setCustomId('rsvp:no').setLabel('Not this time'),
  new ButtonBuilder().setLabel('Rules').setStyle(ButtonStyle.Link).setURL('https://example.com/rules'),
);
await room.send({ content: 'Saturday in the garden: who is coming?', components: [row] });

client.on(Events.InteractionCreate, async (interaction) => {
  if (interaction.isButton() && interaction.customId === 'rsvp:yes') {
    await interaction.reply({ content: 'See you there.', ephemeral: true });
  }
});
```

A message has up to five rows. A row holds one to five buttons, or a single menu. They go beside a text,
embeds or files, never alone.

The custom id is yours: it comes back when the button is pressed, also after your bot restarted, so put
what you need to know in it. A link button has a URL instead, and your bot does not hear of it.

Everyone who can read the message can press its buttons. If one is only for some, look at
`interaction.user` or `interaction.memberPermissions` and answer the others with an ephemeral message.

## Answer

Everything a command can do (`reply()`, `deferReply()`, `followUp()`…), and:

| Method | What it does |
| --- | --- |
| `update()` | Changes the message that was pressed, as the answer |
| `deferUpdate()` | Says the press was seen; `editReply()` can change the message later |
| `showModal()` | Opens a [form](#forms) |

Answer within a few seconds, or the person is told the bot didn't answer.

```ts
await interaction.update({ content: 'Closed.', components: [] }); // [] removes them, leaving it out keeps them
```

## Menus

```ts
const menu = new StringSelectMenuBuilder()
  .setCustomId('days')
  .setPlaceholder('Which days?')
  .setMaxValues(2)
  .addOptions({ label: 'Saturday', value: 'sat', description: 'From ten' }, { label: 'Sunday', value: 'sun' });
await room.send({ content: 'When can you help?', components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu)] });
```

`interaction.isStringSelectMenu()` then has `interaction.values`. `UserSelectMenuBuilder`,
`RoleSelectMenuBuilder`, `MentionableSelectMenuBuilder` and `RoomSelectMenuBuilder` list what the space
has; `interaction.isAnySelectMenu()` covers them all, with what was picked in `users`, `members`, `roles`
and `rooms`.

## Wait for an answer

```ts
const question = await interaction.reply({ content: 'Delete everything?', components: [row], ephemeral: true });
try {
  const press = await question.awaitMessageComponent({ time: 30_000 });
  await press.update({ content: press.customId === 'yes' ? 'Deleted.' : 'Left as it was.', components: [] });
} catch {
  await interaction.editReply({ content: 'Too late.', components: [] });
}
```

`message.createMessageComponentCollector()` collects every press until a time or a limit. Both only work
while your bot runs; for a panel that stays, handle `Events.InteractionCreate`.

A button on an ephemeral message works for a day, or until the person reloads. Of such a message
`interaction.message` has only the id and the components: the instance does not store it.

## Forms

A form is a window with up to five text fields. It has to be the first answer, so do not defer.

```ts
const form = new ModalBuilder()
  .setCustomId('report')
  .setTitle('Report a problem')
  .addComponents(
    new ActionRowBuilder<TextInputBuilder>().addComponents(new TextInputBuilder().setCustomId('what').setLabel('What is wrong?').setMaxLength(100)),
    new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder().setCustomId('more').setLabel('Tell us more').setStyle(TextInputStyle.Paragraph).setRequired(false),
    ),
  );
await interaction.showModal(form);
```

```ts
if (interaction.isModalSubmit() && interaction.customId === 'report') {
  await interaction.reply(`Thanks: ${interaction.fields.getTextInputValue('what')}`);
}
```

When the form came from a button or menu, `interaction.isFromMessage()` is true and `update()` changes
that message. You do not hear of a form that is closed; `interaction.awaitModalSubmit({ time })` stops
waiting after the time you give it.

Never ask for passwords or other secrets in a form. People are told not to give any.
