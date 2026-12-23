import type { Client } from '../client/Client.js';
import { ErrorCodes } from '../errors/ErrorCodes.js';
import { StrafeError, StrafeRangeError } from '../errors/StrafeError.js';
import { Routes } from '../rest/Routes.js';
import type {
  APIApplicationCommandOptionChoice,
  APIInteractionMember,
  APIInteractionMessage,
  APIInteractionResponseData,
  GatewayInteractionCreateData,
  RESTPostAPIInteractionCallbackJSONBody,
} from '../types/api/command.js';
import { ApplicationCommandType, InteractionResponseType, InteractionType } from '../types/api/command.js';
import { PermissionsBitField } from '../util/PermissionsBitField.js';
import type { Snowflake } from '../util/Snowflake.js';
import { SnowflakeUtil } from '../util/Snowflake.js';
import { Base } from './Base.js';
import { CommandInteractionOptionResolver } from './CommandInteractionOptionResolver.js';
import type { Message } from './Message.js';
import type { BaseMessageOptions } from './MessagePayload.js';
import { linkEmbedAttachments, resolveMessageCreate, resolveMessageEdit, uploadFiles } from './MessagePayload.js';
import type { TextBasedRoom } from './rooms/index.js';
import type { Space } from './Space.js';
import type { SpaceMember } from './SpaceMember.js';
import type { User } from './User.js';

/** Message flags an answer may carry. */
export const MessageFlags = {
  /** Only the person who used the command sees the answer. The same as `ephemeral: true`. */
  Ephemeral: 1 << 6,
} as const;

/** Who sees an answer. */
export interface InteractionVisibilityOptions {
  /** Only the person who used the command sees it. Such an answer is kept nowhere: it is gone when they reload. */
  ephemeral?: boolean | undefined;
  /** {@link MessageFlags}: `MessageFlags.Ephemeral` is the same as `ephemeral: true`. */
  flags?: number | undefined;
}

/** What `interaction.reply()` and `followUp()` take. An ephemeral answer has no files. */
export interface InteractionReplyOptions extends BaseMessageOptions, InteractionVisibilityOptions {}

/** What `interaction.deferReply()` takes. */
export type InteractionDeferReplyOptions = InteractionVisibilityOptions;

/** What `interaction.editReply()` takes. Files only when it answers a `deferReply()` that was not ephemeral. */
export type InteractionEditReplyOptions = BaseMessageOptions;

function isEphemeral(options: string | InteractionVisibilityOptions): boolean {
  return typeof options === 'object' && (options.ephemeral === true || ((options.flags ?? 0) & MessageFlags.Ephemeral) !== 0);
}

/** What every interaction has: who, where, and which command. Emitted as `interactionCreate`. */
export abstract class BaseInteraction extends Base {
  /** The interaction id. */
  declare public readonly id: Snowflake;
  /** A command, or an autocomplete. */
  declare public readonly type: InteractionType;
  /** The bot's application. */
  declare public readonly applicationId: Snowflake;
  /** The room it was used in. */
  declare public readonly room: TextBasedRoom;
  /** Who used it. */
  declare public readonly user: User;
  /** Their membership; `null` in a PM. */
  declare public readonly member: SpaceMember | null;
  /** What they may do in the room; `null` in a PM. */
  declare public readonly memberPermissions: Readonly<PermissionsBitField> | null;
  /** What the bot may do in the room; `null` in a PM. */
  declare public readonly appPermissions: Readonly<PermissionsBitField> | null;
  /** The command's id. */
  declare public readonly commandId: Snowflake;
  /** The command's name, without its subcommand. */
  declare public readonly commandName: string;
  /** Slash, person menu or message menu. */
  declare public readonly commandType: ApplicationCommandType;

  /**
   * @param client - The client.
   * @param data - Wire data.
   * @param room - The room.
   */
  public constructor(client: Client, data: GatewayInteractionCreateData, room: TextBasedRoom) {
    super(client);
    const permissions = (bits: string | undefined): Readonly<PermissionsBitField> | null =>
      bits === undefined ? null : new PermissionsBitField(BigInt(bits)).freeze();
    const user = client.users._add(data.user);
    Object.defineProperty(this, 'room', { value: room, enumerable: false });
    Object.assign(this, {
      id: data.id,
      type: data.type,
      applicationId: data.application_id,
      user,
      member: this._member(user.id, data.member),
      memberPermissions: permissions(data.member?.permissions),
      appPermissions: permissions(data.app_permissions),
      commandId: data.data.id,
      commandName: data.data.name,
      commandType: data.data.type,
    });
  }

  /** Interactions do not change. @internal */
  public _patch(): void {
    // Nothing to apply.
  }

  /** Caches a member an interaction describes. @internal */
  public _member(id: Snowflake, data: APIInteractionMember | undefined): SpaceMember | null {
    if (!data || !this.space) return null;
    return this.space.members._add({ id, role_ids: data.role_ids, nick: data.nickname });
  }

  /** The room's id. */
  public get roomId(): Snowflake {
    return this.room.id;
  }

  /** The space, or `null` in a PM. */
  public get space(): Space | null {
    return 'space' in this.room ? this.room.space : null;
  }

  /** The space's id, or `null` in a PM. */
  public get spaceId(): Snowflake | null {
    return this.space?.id ?? null;
  }

  /** When it was used (Unix ms). The bot can answer for 15 minutes. */
  public get createdTimestamp(): number {
    return SnowflakeUtil.timestampFrom(this.id);
  }

  /** When it was used. */
  public get createdAt(): Date {
    return new Date(this.createdTimestamp);
  }

  /** Whether it was used in a space, not a PM. */
  public inSpace(): this is this & { readonly space: Space; readonly spaceId: Snowflake; readonly member: SpaceMember } {
    return this.space !== null;
  }

  /** Whether it is a command (slash or menu), not an autocomplete. */
  public isCommand(): this is ChatInputCommandInteraction | UserContextMenuCommandInteraction | MessageContextMenuCommandInteraction {
    return this.type === InteractionType.ApplicationCommand;
  }

  /** Whether it is a slash command. */
  public isChatInputCommand(): this is ChatInputCommandInteraction {
    return this.isCommand() && this.commandType === ApplicationCommandType.ChatInput;
  }

  /** Whether it is a menu command, on a person or a message. */
  public isContextMenuCommand(): this is UserContextMenuCommandInteraction | MessageContextMenuCommandInteraction {
    return this.isCommand() && this.commandType !== ApplicationCommandType.ChatInput;
  }

  /** Whether it is a command from a person's menu. */
  public isUserContextMenuCommand(): this is UserContextMenuCommandInteraction {
    return this.isCommand() && this.commandType === ApplicationCommandType.User;
  }

  /** Whether it is a command from a message's menu. */
  public isMessageContextMenuCommand(): this is MessageContextMenuCommandInteraction {
    return this.isCommand() && this.commandType === ApplicationCommandType.Message;
  }

  /** Whether someone is typing an option with autocomplete. */
  public isAutocomplete(): this is AutocompleteInteraction {
    return this.type === InteractionType.ApplicationCommandAutocomplete;
  }

  /** Whether it can be answered with a message ({@link CommandInteraction.reply}). */
  public isRepliable(): this is ChatInputCommandInteraction | UserContextMenuCommandInteraction | MessageContextMenuCommandInteraction {
    return this.isCommand();
  }
}

/**
 * Someone used a command. Answer within a few seconds with {@link CommandInteraction.reply}, or
 * say it takes longer with {@link CommandInteraction.deferReply} and answer within 15 minutes.
 */
export abstract class CommandInteraction extends BaseInteraction {
  /** Whether the bot said it is working on it. */
  public deferred = false;
  /** Whether the bot answered. */
  public replied = false;
  /** Whether only the person sees the first answer; `null` before there is one. */
  public ephemeral: boolean | null = null;

  /**
   * Answers.
   *
   * @param options - The text, or a message.
   * @returns The answer. An ephemeral one is not cached, and is changed only through this interaction.
   * @throws {@link StrafeError} `InteractionAlreadyReplied` after an answer or a deferral.
   * @example
   * ```ts
   * await interaction.reply({ content: 'Done.', ephemeral: true });
   * ```
   */
  public async reply(options: string | InteractionReplyOptions): Promise<Message> {
    const ephemeral = isEphemeral(options);
    return this.answer(ephemeral, async () => {
      const data = await this.prepare(options, ephemeral);
      return this.receive(await this.callback(InteractionResponseType.RoomMessageWithSource, { ...data, ephemeral }));
    });
  }

  /**
   * Shows "Working on it…" to the person. {@link CommandInteraction.editReply} then gives the answer.
   *
   * @param options - Whether only the person sees the answer (it cannot be changed later).
   * @throws {@link StrafeError} `InteractionAlreadyReplied` after an answer or a deferral.
   */
  public async deferReply(options: InteractionDeferReplyOptions = {}): Promise<void> {
    if (this.deferred || this.replied) throw new StrafeError(ErrorCodes.InteractionAlreadyReplied);
    const ephemeral = isEphemeral(options);
    this.deferred = true;
    try {
      await this.callback(InteractionResponseType.DeferredRoomMessageWithSource, { ephemeral });
      this.ephemeral = ephemeral;
    } catch (error) {
      this.deferred = false;
      throw error;
    }
  }

  /**
   * Changes the first answer, or gives the one a deferral promised. An ephemeral answer is
   * replaced as a whole; of any other what is left out stays as it is.
   *
   * @param options - The text, or a message.
   * @throws {@link StrafeError} `InteractionNotReplied` before an answer or a deferral.
   */
  public async editReply(options: string | InteractionEditReplyOptions): Promise<Message> {
    this.assertAnswered();
    const first = !this.replied;
    const ephemeral = this.ephemeral === true;
    const body = first || ephemeral ? await this.prepare(options, ephemeral) : resolveMessageEdit(this.client, options);
    const data = await this.client.rest.patch<APIInteractionMessage>(Routes.interactionOriginal(this.id), { body });
    this.replied = true;
    return this.receive(data);
  }

  /** Takes the first answer back, or ends a deferral without one. */
  public async deleteReply(): Promise<void> {
    this.assertAnswered();
    await this.client.rest.delete(Routes.interactionOriginal(this.id));
    this.replied = true;
  }

  /**
   * Sends another message about the same command. After a deferral the first one is the answer that
   * was waited for, seen by whom the deferral said.
   *
   * @param options - The text, or a message.
   * @throws {@link StrafeError} `InteractionNotReplied` before an answer or a deferral.
   */
  public async followUp(options: string | InteractionReplyOptions): Promise<Message> {
    this.assertAnswered();
    const ephemeral = this.replied ? isEphemeral(options) : this.ephemeral === true;
    const body = { ...(await this.prepare(options, ephemeral)), ephemeral };
    const data = await this.client.rest.post<APIInteractionMessage>(Routes.interactionMessages(this.id), { body });
    this.replied = true;
    return this.receive(data);
  }

  private assertAnswered(): void {
    if (!this.deferred && !this.replied) throw new StrafeError(ErrorCodes.InteractionNotReplied);
  }

  /** Marks the interaction answered while `run` sends the answer, and open again if it fails. */
  private async answer<T>(ephemeral: boolean, run: () => Promise<T>): Promise<T> {
    if (this.deferred || this.replied) throw new StrafeError(ErrorCodes.InteractionAlreadyReplied);
    this.replied = true;
    this.ephemeral = ephemeral;
    try {
      return await run();
    } catch (error) {
      this.replied = false;
      this.ephemeral = null;
      throw error;
    }
  }

  private async prepare(options: string | BaseMessageOptions, ephemeral: boolean): Promise<APIInteractionResponseData> {
    const { body, files } = resolveMessageCreate(this.client, typeof options === 'string' ? options : { ...options, reply: undefined });
    const out: APIInteractionResponseData = {};
    if (body.plaintext !== undefined) out.plaintext = body.plaintext;
    if (body.embeds !== undefined) out.embeds = body.embeds;
    if (files.length > 0) {
      if (ephemeral) throw new StrafeRangeError(ErrorCodes.InvalidArgument, 'An answer only one person sees cannot have files.');
      const uploads = await uploadFiles(this.client, this.room.id, files);
      out.attachments = uploads.map((upload) => upload.attachment.id);
      if (out.embeds) linkEmbedAttachments(out.embeds, uploads);
    }
    return out;
  }

  private callback(type: InteractionResponseType, data: APIInteractionResponseData): Promise<APIInteractionMessage> {
    const body: RESTPostAPIInteractionCallbackJSONBody = { type, data };
    return this.client.rest.post<APIInteractionMessage>(Routes.interactionCallback(this.id), { body });
  }

  private receive(data: APIInteractionMessage): Message {
    return this.room.messages._add(data, data.ephemeral !== true);
  }
}

/** Someone used a slash command. */
export class ChatInputCommandInteraction extends CommandInteraction {
  /** What they filled in. */
  declare public readonly options: CommandInteractionOptionResolver;

  /** @internal */
  public constructor(client: Client, data: GatewayInteractionCreateData, room: TextBasedRoom) {
    super(client, data, room);
    Object.defineProperty(this, 'options', { value: new CommandInteractionOptionResolver(this, data.data.options ?? [], data.data.resolved ?? {}), enumerable: false });
  }
}

/** Someone used a command from a person's menu. */
export class UserContextMenuCommandInteraction extends CommandInteraction {
  /** The person's id. */
  declare public readonly targetId: Snowflake;
  /** The person. */
  declare public readonly targetUser: User;
  /** Their membership; `null` in a PM. */
  declare public readonly targetMember: SpaceMember | null;

  /** @internal */
  public constructor(client: Client, data: GatewayInteractionCreateData, room: TextBasedRoom) {
    super(client, data, room);
    const id = data.data.target_id ?? '';
    const { users, members } = data.data.resolved ?? {};
    Object.assign(this, { targetId: id, targetUser: client.users._add(users?.[id] ?? { id }), targetMember: this._member(id, members?.[id]) });
  }
}

/** Someone used a command from a message's menu. */
export class MessageContextMenuCommandInteraction extends CommandInteraction {
  /** The message's id. */
  declare public readonly targetId: Snowflake;
  /** The message: the bot gets this one even where it cannot read the others. */
  declare public readonly targetMessage: Message;

  /** @internal */
  public constructor(client: Client, data: GatewayInteractionCreateData, room: TextBasedRoom) {
    super(client, data, room);
    const id = data.data.target_id ?? '';
    Object.assign(this, { targetId: id, targetMessage: room.messages._add(data.data.resolved?.messages?.[id] ?? { id }) });
  }
}

/** Someone is typing an option with autocomplete: suggest values with {@link AutocompleteInteraction.respond}. */
export class AutocompleteInteraction extends BaseInteraction {
  /** What they filled in so far; `getFocused()` is the option being typed. */
  declare public readonly options: CommandInteractionOptionResolver;
  /** Whether the bot answered. */
  public responded = false;

  /** @internal */
  public constructor(client: Client, data: GatewayInteractionCreateData, room: TextBasedRoom) {
    super(client, data, room);
    Object.defineProperty(this, 'options', { value: new CommandInteractionOptionResolver(this, data.data.options ?? [], {}), enumerable: false });
  }

  /**
   * Suggests values.
   *
   * @param choices - At most 25; `[]` for none.
   * @throws {@link StrafeError} `InteractionAlreadyReplied` the second time.
   * @example
   * ```ts
   * const typed = interaction.options.getFocused();
   * await interaction.respond(names.filter((n) => n.startsWith(typed)).slice(0, 25).map((n) => ({ name: n, value: n })));
   * ```
   */
  public async respond(choices: readonly APIApplicationCommandOptionChoice[]): Promise<void> {
    if (this.responded) throw new StrafeError(ErrorCodes.InteractionAlreadyReplied);
    if (choices.length > 25) throw new StrafeRangeError(ErrorCodes.InvalidArgument, 'At most 25 suggestions.');
    this.responded = true;
    const body: RESTPostAPIInteractionCallbackJSONBody = {
      type: InteractionResponseType.ApplicationCommandAutocompleteResult,
      data: { choices: choices.map(({ name, value }) => ({ name, value })) },
    };
    try {
      await this.client.rest.post(Routes.interactionCallback(this.id), { body });
    } catch (error) {
      this.responded = false;
      throw error;
    }
  }
}

/** Any interaction: narrow it with `isChatInputCommand()`, `isAutocomplete()`... */
export type Interaction = ChatInputCommandInteraction | UserContextMenuCommandInteraction | MessageContextMenuCommandInteraction | AutocompleteInteraction;

/** The interaction an `INTERACTION_CREATE` describes; `null` for a kind this version does not know. @internal */
export function createInteraction(client: Client, data: GatewayInteractionCreateData, room: TextBasedRoom): Interaction | null {
  if (data.type === InteractionType.ApplicationCommandAutocomplete) return new AutocompleteInteraction(client, data, room);
  // A newer instance may send kinds this version has no class for.
  const kind: number = data.type;
  if (kind !== 2) return null;
  switch (data.data.type) {
    case ApplicationCommandType.ChatInput:
      return new ChatInputCommandInteraction(client, data, room);
    case ApplicationCommandType.User:
      return new UserContextMenuCommandInteraction(client, data, room);
    case ApplicationCommandType.Message:
      return new MessageContextMenuCommandInteraction(client, data, room);
    default:
      return null;
  }
}
