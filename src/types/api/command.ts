import type { Snowflake } from '../../util/Snowflake.js';
import type { APIActionRow, APIModal, APITextInputComponent, ComponentType } from './component.js';
import type { APIEmbed, APIMessage } from './message.js';
import type { APIRole } from './space.js';
import type { APIUser } from './user.js';

/** Where a command is used (Discord's numbers). */
export enum ApplicationCommandType {
  /** Typed: `/name`. */
  ChatInput = 1,
  /** In a person's menu. */
  User = 2,
  /** In a message's menu. */
  Message = 3,
}

/** What an option of a slash command takes (Discord's numbers). */
export enum ApplicationCommandOptionType {
  /** A subcommand, with options of its own. */
  Subcommand = 1,
  /** A group of subcommands. */
  SubcommandGroup = 2,
  /** Text. */
  String = 3,
  /** A whole number. */
  Integer = 4,
  /** Yes or no. */
  Boolean = 5,
  /** A person. */
  User = 6,
  /** A room. */
  Room = 7,
  /** A role. */
  Role = 8,
  /** A person or a role. */
  Mentionable = 9,
  /** Any number. */
  Number = 10,
}

/** What an interaction is (Discord's numbers). */
export enum InteractionType {
  /** Someone used a command. */
  ApplicationCommand = 2,
  /** Someone pressed a button or used a menu. */
  MessageComponent = 3,
  /** Someone is typing an option with autocomplete. */
  ApplicationCommandAutocomplete = 4,
  /** Someone sent a form. */
  ModalSubmit = 5,
}

/** How a bot answers an interaction (Discord's numbers). */
export enum InteractionResponseType {
  /** A message. */
  RoomMessageWithSource = 4,
  /** "Working on it": the message follows within 15 minutes. */
  DeferredRoomMessageWithSource = 5,
  /** A press was seen; the message it was on may change later. */
  DeferredMessageUpdate = 6,
  /** Change the message that was pressed. */
  UpdateMessage = 7,
  /** Suggestions for an option. */
  ApplicationCommandAutocompleteResult = 8,
  /** Open a form. */
  Modal = 9,
}

/** One value an option can take. */
export interface APIApplicationCommandOptionChoice<T extends string | number = string | number> {
  /** What people see (1-100 characters). */
  name: string;
  /** What the bot gets. */
  value: T;
}

/** An option of a slash command. */
export interface APIApplicationCommandOption {
  /** {@link ApplicationCommandOptionType}. */
  type: ApplicationCommandOptionType;
  /** 1-32 letters, digits, `-` or `_`; lower case. */
  name: string;
  /** 1-100 characters. */
  description: string;
  /** Whether it must be given (required options come first). */
  required?: boolean;
  /** The only values it takes (at most 25; text and numbers). */
  choices?: APIApplicationCommandOptionChoice[];
  /** A subcommand's or group's own options. */
  options?: APIApplicationCommandOption[];
  /** The smallest number. */
  min_value?: number;
  /** The largest number. */
  max_value?: number;
  /** The shortest text. */
  min_length?: number;
  /** The longest text. */
  max_length?: number;
  /** Whether the bot suggests values while someone types. */
  autocomplete?: boolean;
  /** The room types it takes. */
  room_types?: number[];
}

/** A command as an application declares it. */
export interface RESTPostAPIApplicationCommandJSONBody {
  /** {@link ApplicationCommandType} (default a slash command). */
  type?: ApplicationCommandType;
  /** The name. */
  name: string;
  /** What it does (slash commands only). */
  description?: string;
  /** Its options (slash commands only). */
  options?: APIApplicationCommandOption[];
  /** What a member needs until the space decides otherwise: a decimal string; `null` everyone, `"0"` administrators only. */
  default_member_permissions?: string | null;
  /** Whether it also works in a PM with the bot (default true). */
  pm_permission?: boolean;
}

/** A declared command. */
export interface APIApplicationCommand {
  /** The command id. */
  id: Snowflake;
  /** The application. */
  application_id: Snowflake;
  /** {@link ApplicationCommandType}. */
  type: ApplicationCommandType;
  /** The name. */
  name: string;
  /** What it does (`""` for menu commands). */
  description: string;
  /** Its options. */
  options?: APIApplicationCommandOption[];
  /** What a member needs by default. */
  default_member_permissions: string | null;
  /** Whether it works in a PM with the bot. */
  pm_permission: boolean | null;
  /** Changes with the definition. */
  version: Snowflake;
}

/** One option as someone filled it in. */
export interface APIInteractionDataOption {
  /** The option's name. */
  name: string;
  /** {@link ApplicationCommandOptionType}. */
  type: ApplicationCommandOptionType;
  /** The value; people, rooms and roles are ids. */
  value?: string | number | boolean;
  /** A subcommand's own options. */
  options?: APIInteractionDataOption[];
  /** The option being typed (autocomplete). */
  focused?: boolean;
}

/** A member as an interaction describes one. */
export interface APIInteractionMember {
  /** Their role ids. */
  role_ids: Snowflake[];
  /** Their nickname (`""` for none). */
  nickname: string;
  /** What they may do in the room, a decimal string. */
  permissions: string;
}

/** A room as an interaction describes one. */
export interface APIInteractionRoom {
  /** The room id. */
  id: Snowflake;
  /** Its name. */
  name: string;
  /** Its type. */
  type: number;
  /** Its section, or a thread's room. */
  parent_id?: Snowflake;
}

/** What the ids in an interaction stand for. */
export interface APIInteractionResolved {
  /** People. */
  users?: Record<Snowflake, APIUser>;
  /** Their memberships. */
  members?: Record<Snowflake, APIInteractionMember>;
  /** Roles. */
  roles?: Record<Snowflake, APIRole>;
  /** Rooms. */
  rooms?: Record<Snowflake, APIInteractionRoom>;
  /** The message a menu command was used on. */
  messages?: Record<Snowflake, APIMessage>;
}

/** `INTERACTION_CREATE`. */
export interface GatewayInteractionCreateData {
  /** The interaction id. */
  id: Snowflake;
  /** {@link InteractionType}. */
  type: InteractionType;
  /** The application. */
  application_id: Snowflake;
  /** The room it was used in. */
  room_id: Snowflake;
  /** Its space (absent in a PM). */
  space_id?: Snowflake;
  /** Who used it. */
  user: APIUser;
  /** Their membership (in a space). */
  member?: APIInteractionMember;
  /** What the bot may do in the room, a decimal string (in a space). */
  app_permissions?: string;
  /** What was used and filled in; which fields it has depends on the type of the interaction. */
  data: APIInteractionData;
  /**
   * The message a button or menu was on. Of an ephemeral one only its id, room and components, and
   * with a form only its id and room.
   */
  message?: Partial<APIInteractionMessage> & { id: Snowflake };
}

/** `data` of an interaction. */
export interface APIInteractionData {
  /** The command's id. */
  id?: Snowflake;
  /** The command's name. */
  name?: string;
  /** What kind of command. */
  type?: ApplicationCommandType;
  /** What was filled in. */
  options?: APIInteractionDataOption[];
  /** What a menu command was used on. */
  target_id?: Snowflake;
  /** What the ids stand for. */
  resolved?: APIInteractionResolved;
  /** Of the button, menu or form. */
  custom_id?: string;
  /** What was used: a button, or which kind of menu. */
  component_type?: ComponentType;
  /** What was picked in a menu. */
  values?: string[];
  /** What was written in a form: each input's `custom_id` and `value`. */
  components?: { type: ComponentType.ActionRow; components: Pick<APITextInputComponent, 'type' | 'custom_id' | 'value'>[] }[];
}

/** `interaction` on a message that answers a command. */
export interface APIMessageInteraction {
  /** The interaction id. */
  id: Snowflake;
  /** {@link ApplicationCommandType} of the command. */
  type: ApplicationCommandType;
  /** The command, with its subcommand (`notes add`). */
  name: string;
  /** Who used it. */
  user_id: Snowflake;
  /** Who used it (best effort). */
  user?: APIUser;
}

/** The message of an answer. */
export interface APIInteractionResponseData {
  /** The text. */
  plaintext?: string;
  /** Embeds. */
  embeds?: APIEmbed[];
  /** Buttons and menus. */
  components?: APIActionRow[];
  /** Uploaded attachment ids (not on an ephemeral answer). */
  attachments?: Snowflake[];
  /** Only the person who used the command sees it. */
  ephemeral?: boolean;
}

/** `POST /interactions/:id/callback`. */
export interface RESTPostAPIInteractionCallbackJSONBody {
  /** {@link InteractionResponseType}. */
  type: InteractionResponseType;
  /** The message, the suggestions or the form. */
  data?: (APIInteractionResponseData & { choices?: APIApplicationCommandOptionChoice[] }) | APIModal;
}

/** An answer as the bot gets it back. */
export type APIInteractionMessage = APIMessage & { ephemeral?: true };
