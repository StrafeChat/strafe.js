# Commands

A command is something your bot declares: people find it by typing `/` or in the menu of a person or a
message, the client checks what they fill in, and the bot gets typed values. The bot does not need to
read any messages for it.

Commands need an instance that supports them. On an older one `commands.set()` rejects with a 404.

## Declare commands

```ts
import { ApplicationCommandType, ContextMenuCommandBuilder, Events, SlashCommandBuilder } from '@strafechat/strafe.js';

const commands = [
  new SlashCommandBuilder()
    .setName('roll')
    .setDescription('Roll some dice')
    .addIntegerOption((option) => option.setName('sides').setDescription('Sides per die').setMinValue(2).setRequired(true)),
  new ContextMenuCommandBuilder().setName('Save as quote').setType(ApplicationCommandType.Message),
];

client.once(Events.ClientReady, async (ready) => {
  await ready.application.commands.set(commands);
});
```

`set()` declares exactly this list, so you can call it at every start. A command that keeps its name and
type keeps its id, and with it the settings spaces made for it. `create()` adds or replaces one,
`fetch()` lists them and `delete()` removes one.

Commands are the same in every space: there are no per-space commands. A bot has at most 100 slash
commands, 5 commands for people and 5 for messages.

### Options

`addStringOption`, `addIntegerOption`, `addNumberOption`, `addBooleanOption`, `addUserOption`,
`addRoomOption`, `addRoleOption` and `addMentionableOption`. Required options come first. Text and
numbers can have up to 25 choices, or autocomplete. `addSubcommand` and `addSubcommandGroup` split a
command (`/notes add`); a command with subcommands has no options of its own.

### Who can use them

- `setDefaultMemberPermissions(PermissionFlagsBits.BanMembers)` is what a member needs until the space
  decides otherwise; `0` means administrators only.
- `setPMPermission(false)` keeps a command out of PMs with the bot.
- People with Manage Space can switch a command off, or limit it to roles and rooms, in Space settings,
  Bots. The instance enforces this; the bot never gets a use that is not allowed.

## Answer

```ts
client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.isChatInputCommand()) return;
  if (interaction.commandName === 'roll') {
    const sides = interaction.options.getInteger('sides', true);
    await interaction.reply(`You rolled ${1 + Math.floor(Math.random() * sides)}.`);
  }
});
```

Answer within a few seconds, or the person is told the bot didn't answer. If it takes longer, call
`deferReply()` and then `editReply()` within 15 minutes.

| Method | What it does |
| --- | --- |
| `reply()` | The first answer |
| `deferReply()` | "Working on it…"; `editReply()` gives the answer |
| `editReply()` | Changes the first answer |
| `deleteReply()` | Takes the first answer back |
| `followUp()` | Another message |

### Only for the person who asked

`reply({ content: 'Done.', ephemeral: true })` shows the answer to that person alone (`flags:
MessageFlags.Ephemeral` works too). It is stored nowhere and is gone when they reload, it cannot have
files, and it is changed only with `editReply()` and `deleteReply()`, not with `message.edit()`. After
`deferReply({ ephemeral: true })` the answer is ephemeral as well.

An answer can have [buttons and menus](./components.md), and a command can open a [form](./components.md#forms).

## Autocomplete

```ts
if (interaction.isAutocomplete()) {
  const typed = interaction.options.getFocused();
  await interaction.respond(names.filter((name) => name.startsWith(typed)).slice(0, 25).map((name) => ({ name, value: name })));
}
```

What is typed is only a suggestion: the person can send something else, so check the value again when the
command comes.

## Menu commands

`interaction.isUserContextMenuCommand()` has `targetUser` and `targetMember`;
`interaction.isMessageContextMenuCommand()` has `targetMessage`, with its text.

## Without a gateway connection

A bot that only answers commands can get them over HTTP instead of keeping a connection open:
[Bots without a gateway connection](./http-endpoint.md).

## In encrypted rooms

Commands work in end-to-end encrypted rooms too, except the ones on a message, which would hand the bot
its text. What people fill in and what the bot answers is not encrypted, and Strafe tells them so.
Answers there cannot have files. See [Limits](./limits.md#encryption-and-what-a-bot-can-see).

## Across instances

Someone on another instance needs both instances to support commands.
