import { describe, expect, it } from 'vitest';
import { ContextMenuCommandBuilder, SlashCommandBuilder } from '../src/builders/CommandBuilders.js';
import { ErrorCodes } from '../src/errors/ErrorCodes.js';
import type { AutocompleteInteraction, ChatInputCommandInteraction, MessageContextMenuCommandInteraction, UserContextMenuCommandInteraction } from '../src/structures/Interaction.js';
import { MessageFlags, createInteraction } from '../src/structures/Interaction.js';
import type { TextRoom } from '../src/structures/rooms/TextRoom.js';
import type { GatewayInteractionCreateData } from '../src/types/api/command.js';
import { ApplicationCommandType } from '../src/types/api/command.js';
import { PermissionFlagsBits } from '../src/util/PermissionsBitField.js';
import { BOT_ID, MOD_ROLE_ID, OWNER_ID, PM_ID, SPACE_ID, TEXT_ID, message, role, setup } from './helpers.js';

const ID = '1320000000000000001';
const USER = '1000000000000000007';
const alice = { ...message('1').author!, id: USER, username: 'alice', display_name: 'Alice' };

/** Wire data is written as it arrives, plain numbers included. */
type Wire = Record<string, unknown>;

function use(data: Wire, extra: Wire & { room_id?: string } = {}) {
  const value = setup();
  const room = value.client.rooms.cache.get(extra.room_id ?? TEXT_ID) as TextRoom;
  const wire: Wire = {
    id: ID,
    type: 2,
    application_id: BOT_ID,
    room_id: TEXT_ID,
    space_id: SPACE_ID,
    user: alice,
    member: { role_ids: [MOD_ROLE_ID], nickname: 'Ali', permissions: '8589934595' },
    app_permissions: '3',
    data: { id: '77', name: 'roll', type: 1, ...data },
    ...extra,
  };
  const interaction = createInteraction(value.client, wire as unknown as GatewayInteractionCreateData, room);
  return { ...value, room, interaction };
}
const slash = (data: Wire = {}) => {
  const value = use(data);
  return { ...value, interaction: value.interaction as ChatInputCommandInteraction };
};
const answer = (extra: Wire = {}) =>
  message('1320000000000000002', { sender_id: BOT_ID, plaintext: 'hi', interaction: { id: ID, type: ApplicationCommandType.ChatInput, name: 'roll', user_id: USER, user: alice }, ...extra });

describe('command builders', () => {
  it('builds a slash command with options', () => {
    const json = new SlashCommandBuilder()
      .setName('roll')
      .setDescription('Roll dice')
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageEvents)
      .setPMPermission(false)
      .addIntegerOption((o) => o.setName('sides').setDescription('Sides').setRequired(true).setMinValue(2).setMaxValue(100))
      .addStringOption((o) => o.setName('mood').setDescription('Mood').addChoices({ name: 'Good', value: 'g' }, { name: 'Bad', value: 'b' }))
      .toJSON();
    expect(json).toEqual({
      type: 1,
      name: 'roll',
      description: 'Roll dice',
      default_member_permissions: '8589934592',
      pm_permission: false,
      options: [
        { type: 4, name: 'sides', description: 'Sides', required: true, min_value: 2, max_value: 100 },
        { type: 3, name: 'mood', description: 'Mood', required: false, choices: [{ name: 'Good', value: 'g' }, { name: 'Bad', value: 'b' }] },
      ],
    });
    expect(new SlashCommandBuilder().setName('a').setDescription('b').setDefaultMemberPermissions(0).toJSON().default_member_permissions).toBe('0');
  });

  it('nests subcommands, and builds menu commands', () => {
    const json = new SlashCommandBuilder()
      .setName('notes')
      .setDescription('Notes')
      .addSubcommandGroup((g) => g.setName('old').setDescription('Old ones').addSubcommand((s) => s.setName('clear').setDescription('Clear them')))
      .toJSON();
    expect(json.options).toEqual([{ type: 2, name: 'old', description: 'Old ones', options: [{ type: 1, name: 'clear', description: 'Clear them', options: [] }] }]);
    expect(new ContextMenuCommandBuilder().setName('Save as quote').setType(ApplicationCommandType.Message).toJSON()).toEqual({
      type: 3,
      name: 'Save as quote',
      default_member_permissions: null,
      pm_permission: true,
    });
  });

  it('refuses what the server would', () => {
    expect(() => new SlashCommandBuilder().setName('Roll Dice')).toThrow();
    expect(() => new SlashCommandBuilder().setName('roll').toJSON()).toThrow(/description/);
    expect(() =>
      new SlashCommandBuilder()
        .setName('a')
        .setDescription('b')
        .addStringOption((o) => o.setName('c').setDescription('d').setAutocomplete(true).addChoices({ name: 'x', value: 'x' }))
        .toJSON(),
    ).toThrow(/not both/);
  });
});

describe('client.application.commands', () => {
  it('sets, creates, fetches and deletes', async () => {
    const { api, client } = setup();
    const wire = { id: '77', application_id: BOT_ID, type: 1, name: 'ping', description: 'Ping', default_member_permissions: null, pm_permission: true, version: '78' };
    api.on('PUT /applications/:id/commands', [wire]).on('GET /applications/:id/commands', [wire]).on('POST /applications/:id/commands', { ...wire, id: '79', name: 'pong' }).on('DELETE /applications/:id/commands/:id', undefined);
    const { commands } = client.application;
    expect(client.application.commands).toBe(commands);
    const set = await commands.set([new SlashCommandBuilder().setName('ping').setDescription('Ping')]);
    expect(api.last()).toMatchObject({ method: 'PUT', path: `/applications/${BOT_ID}/commands`, body: [{ name: 'ping', type: 1 }] });
    expect(set.first()?.name).toBe('ping');
    const pong = await commands.create({ name: 'pong', description: 'Pong' });
    expect(commands.cache.size).toBe(2);
    await pong.delete();
    expect(api.last().path).toBe(`/applications/${BOT_ID}/commands/79`);
    expect([...(await commands.fetch()).keys()]).toEqual(['77']);
    expect(commands.cache.size).toBe(1);
  });
});

describe('interactions', () => {
  it('says who used what, where', () => {
    const { interaction, client, space } = slash();
    expect(interaction.isChatInputCommand() && interaction.isRepliable() && !interaction.isAutocomplete()).toBe(true);
    expect(interaction.user).toBe(client.users.cache.get(USER));
    expect(interaction.member?.nickname).toBe('Ali');
    expect(interaction.member?.roles.cache.has(MOD_ROLE_ID)).toBe(true);
    expect(interaction.memberPermissions?.has(PermissionFlagsBits.ManageEvents)).toBe(true);
    expect(interaction.space).toBe(space);
    expect(interaction.appPermissions?.toArray()).toEqual(['ViewRoom', 'SendMessages']);
  });

  it('reads options of a subcommand', () => {
    const { interaction, client } = slash({
      options: [
        {
          name: 'add',
          type: 1,
          options: [
            { name: 'text', type: 3, value: 'x' },
            { name: 'n', type: 4, value: 0 },
            { name: 'on', type: 5, value: false },
            { name: 'who', type: 6, value: OWNER_ID },
            { name: 'what', type: 9, value: MOD_ROLE_ID },
            { name: 'where', type: 7, value: '4999' },
          ],
        },
      ],
      resolved: {
        users: { [OWNER_ID]: { ...alice, id: OWNER_ID } },
        members: { [OWNER_ID]: { role_ids: [], nickname: '', permissions: '1' } },
        roles: { [MOD_ROLE_ID]: role(MOD_ROLE_ID, 2, 0) },
        rooms: { '4999': { id: '4999', name: 'hidden', type: 3 } },
      },
    });
    const { options } = interaction;
    expect(options.getSubcommand()).toBe('add');
    expect(options.getSubcommandGroup()).toBeNull();
    expect([options.getString('text', true), options.getInteger('n'), options.getBoolean('on'), options.getNumber('none')]).toEqual(['x', 0, false, null]);
    expect(options.getUser('who')).toBe(client.users.cache.get(OWNER_ID));
    expect(options.getMember('who')?.id).toBe(OWNER_ID);
    expect(options.getMentionable('what')).toBe(options.getRole('what'));
    expect(options.getRoom('where')).toEqual({ id: '4999', name: 'hidden', type: 3 });
    expect(() => options.getString('none', true)).toThrow(expect.objectContaining({ code: ErrorCodes.CommandOptionInvalid }));
    expect(() => options.getString('n')).toThrow(/Integer/);
  });

  it('replies once, and caches what everyone sees', async () => {
    const { api, interaction, room } = slash();
    api.on('POST /interactions/:id/callback', answer());
    const sent = await interaction.reply('hi');
    expect(api.last()).toMatchObject({ path: `/interactions/${ID}/callback`, body: { type: 4, data: { plaintext: 'hi', ephemeral: false } } });
    expect(room.messages.cache.get(sent.id)).toBe(sent);
    expect(sent.interaction).toMatchObject({ id: ID, commandName: 'roll', user: { id: USER } });
    await expect(interaction.reply('again')).rejects.toMatchObject({ code: ErrorCodes.InteractionAlreadyReplied });
    api.on('PATCH /interactions/:id/messages/@original', answer({ plaintext: 'new' }));
    expect((await interaction.editReply({ embeds: [] })).content).toBe('new');
    expect(api.last().body).toEqual({ embeds: [] });
  });

  it('keeps an ephemeral answer out of the cache, and refuses files in it', async () => {
    const { api, interaction, room } = slash();
    await expect(interaction.reply({ files: [Buffer.from('x')], ephemeral: true })).rejects.toThrow(/files/);
    expect(interaction.replied).toBe(false);
    api.on('POST /interactions/:id/callback', { ...answer(), ephemeral: true });
    const sent = await interaction.reply({ content: 'hi', flags: MessageFlags.Ephemeral });
    expect((api.last().body as { data: unknown }).data).toEqual({ plaintext: 'hi', ephemeral: true });
    expect(sent.ephemeral).toBe(true);
    expect(room.messages.cache.has(sent.id)).toBe(false);
  });

  it('can be answered again when the server refused the first answer', async () => {
    const { api, interaction } = slash();
    api.on('POST /interactions/:id/callback', () => new Response('{"error":"no"}', { status: 400 }));
    await expect(interaction.reply('hi')).rejects.toMatchObject({ status: 400 });
    api.on('POST /interactions/:id/callback', answer());
    await interaction.reply('hi');
    expect(interaction.replied).toBe(true);
  });

  it('defers, then answers and follows up', async () => {
    const { api, interaction } = slash();
    await expect(interaction.editReply('x')).rejects.toMatchObject({ code: ErrorCodes.InteractionNotReplied });
    await expect(interaction.followUp('x')).rejects.toMatchObject({ code: ErrorCodes.InteractionNotReplied });
    api.on('POST /interactions/:id/callback', undefined);
    await interaction.deferReply({ ephemeral: true });
    expect(api.last().body).toEqual({ type: 5, data: { ephemeral: true } });
    api.on('POST /interactions/:id/messages', answer()).on('PATCH /interactions/:id/messages/@original', { ...answer(), ephemeral: true }).on('DELETE /interactions/:id/messages/@original', undefined);
    await interaction.editReply('done');
    expect(api.last().body).toEqual({ plaintext: 'done' });
    await interaction.followUp('more');
    expect(api.last().body).toEqual({ plaintext: 'more', ephemeral: false });
    await interaction.deleteReply();
    expect(api.last()).toMatchObject({ method: 'DELETE', path: `/interactions/${ID}/messages/@original` });
  });

  it('gives menu commands their target', () => {
    const person = use({ type: 2, target_id: OWNER_ID, resolved: { users: { [OWNER_ID]: { ...alice, id: OWNER_ID } }, members: { [OWNER_ID]: { role_ids: [], nickname: 'Boss', permissions: '1' } } } });
    const user = person.interaction as UserContextMenuCommandInteraction;
    expect(user.isUserContextMenuCommand() && user.isContextMenuCommand() && !user.isChatInputCommand()).toBe(true);
    expect([user.targetUser.id, user.targetMember?.nickname]).toEqual([OWNER_ID, 'Boss']);
    const text = use({ type: 3, target_id: '55', resolved: { messages: { '55': message('55') } } }).interaction as MessageContextMenuCommandInteraction;
    expect(text.isMessageContextMenuCommand() && text.targetMessage.content).toBe('hello');
  });

  it('suggests values', async () => {
    const { api, interaction } = use({ options: [{ name: 'seed', type: 3, value: 't', focused: true }] }, { type: 4 });
    const typing = interaction as AutocompleteInteraction;
    expect(typing.isAutocomplete() && !typing.isRepliable()).toBe(true);
    expect(typing.options.getFocused()).toBe('t');
    expect(typing.options.getFocused(true)).toEqual({ name: 'seed', value: 't', type: 3 });
    api.on('POST /interactions/:id/callback', undefined);
    await typing.respond([{ name: 'Tomato', value: 'tomato' }]);
    expect(api.last().body).toEqual({ type: 8, data: { choices: [{ name: 'Tomato', value: 'tomato' }] } });
    await expect(typing.respond([])).rejects.toMatchObject({ code: ErrorCodes.InteractionAlreadyReplied });
  });

  it('works in a PM, and ignores kinds it does not know', () => {
    const { interaction } = use({}, { room_id: PM_ID, space_id: undefined, member: undefined, app_permissions: undefined });
    expect([interaction?.member, interaction?.space, interaction?.memberPermissions]).toEqual([null, null, null]);
    expect(use({}, { type: 3 }).interaction).toBeNull();
  });
});
