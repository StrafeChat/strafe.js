import { ErrorCodes } from '../errors/ErrorCodes.js';
import { StrafeTypeError } from '../errors/StrafeError.js';
import type { APIInteractionDataOption, APIInteractionResolved, APIInteractionRoom } from '../types/api/command.js';
import { ApplicationCommandOptionType } from '../types/api/command.js';
import type { Snowflake } from '../util/Snowflake.js';
import type { BaseInteraction } from './Interaction.js';
import type { Role } from './Role.js';
import type { AnyRoom } from './rooms/index.js';
import type { SpaceMember } from './SpaceMember.js';
import type { User } from './User.js';

/** A room someone picked that the bot cannot see: all it gets to know. */
export type InteractionRoom = APIInteractionRoom;

type Value = string | number | boolean;

/**
 * What someone filled in (discord.js's `CommandInteractionOptionResolver`). Every getter returns
 * `null` for an option that was left out, or throws when called with `required = true`.
 *
 * @example
 * ```ts
 * const sides = interaction.options.getInteger('sides', true);
 * ```
 */
export class CommandInteractionOptionResolver {
  /** The options of the command, or of the subcommand used, in wire form. */
  public readonly data: readonly APIInteractionDataOption[];
  readonly #interaction: BaseInteraction;
  readonly #resolved: APIInteractionResolved;
  readonly #group: string | null;
  readonly #subcommand: string | null;

  /**
   * @param interaction - The interaction.
   * @param options - Its options.
   * @param resolved - What the ids in them stand for.
   */
  public constructor(interaction: BaseInteraction, options: readonly APIInteractionDataOption[], resolved: APIInteractionResolved) {
    let level = options;
    let group: string | null = null;
    let subcommand: string | null = null;
    if (level[0]?.type === ApplicationCommandOptionType.SubcommandGroup) {
      group = level[0].name;
      level = level[0].options ?? [];
    }
    if (level[0]?.type === ApplicationCommandOptionType.Subcommand) {
      subcommand = level[0].name;
      level = level[0].options ?? [];
    }
    this.data = level;
    this.#interaction = interaction;
    this.#resolved = resolved;
    this.#group = group;
    this.#subcommand = subcommand;
  }

  #get(name: string, types: readonly ApplicationCommandOptionType[], required: boolean): Value | null {
    const option = this.data.find((o) => o.name === name);
    if (option && !types.includes(option.type)) {
      throw new StrafeTypeError(ErrorCodes.CommandOptionInvalid, name, `is of type ${ApplicationCommandOptionType[option.type]}`);
    }
    const value = option?.value ?? null;
    if (value === null && required) throw new StrafeTypeError(ErrorCodes.CommandOptionInvalid, name, 'was not given');
    return value;
  }

  /** The subcommand used. Throws when there is none, unless `required` is false. */
  public getSubcommand(required?: true): string;
  public getSubcommand(required: boolean): string | null;
  public getSubcommand(required = true): string | null {
    if (this.#subcommand === null && required) throw new StrafeTypeError(ErrorCodes.CommandOptionInvalid, 'subcommand', 'was not given');
    return this.#subcommand;
  }

  /** The group of the subcommand used, or `null`. */
  public getSubcommandGroup(): string | null {
    return this.#group;
  }

  /** A text option. */
  public getString(name: string, required: true): string;
  public getString(name: string, required?: boolean): string | null;
  public getString(name: string, required = false): string | null {
    return this.#get(name, [ApplicationCommandOptionType.String], required) as string | null;
  }

  /** A whole-number option. */
  public getInteger(name: string, required: true): number;
  public getInteger(name: string, required?: boolean): number | null;
  public getInteger(name: string, required = false): number | null {
    return this.#get(name, [ApplicationCommandOptionType.Integer], required) as number | null;
  }

  /** A number option. */
  public getNumber(name: string, required: true): number;
  public getNumber(name: string, required?: boolean): number | null;
  public getNumber(name: string, required = false): number | null {
    return this.#get(name, [ApplicationCommandOptionType.Number], required) as number | null;
  }

  /** A yes-or-no option. */
  public getBoolean(name: string, required: true): boolean;
  public getBoolean(name: string, required?: boolean): boolean | null;
  public getBoolean(name: string, required = false): boolean | null {
    return this.#get(name, [ApplicationCommandOptionType.Boolean], required) as boolean | null;
  }

  /** The person of a person option, or of a person-or-role option. */
  public getUser(name: string, required: true): User;
  public getUser(name: string, required?: boolean): User | null;
  public getUser(name: string, required = false): User | null {
    const id = this.#get(name, [ApplicationCommandOptionType.User, ApplicationCommandOptionType.Mentionable], required) as Snowflake | null;
    const data = id === null ? undefined : this.#resolved.users?.[id];
    if (data) return this.#interaction.client.users._add(data);
    if (id !== null && required) throw new StrafeTypeError(ErrorCodes.CommandOptionInvalid, name, 'is not a person');
    return null;
  }

  /** The member of a person option; `null` in a PM. */
  public getMember(name: string): SpaceMember | null {
    const id = this.#get(name, [ApplicationCommandOptionType.User, ApplicationCommandOptionType.Mentionable], false) as Snowflake | null;
    return id === null ? null : this.#interaction._member(id, this.#resolved.members?.[id]);
  }

  /** The role of a role option, or of a person-or-role option. */
  public getRole(name: string, required: true): Role;
  public getRole(name: string, required?: boolean): Role | null;
  public getRole(name: string, required = false): Role | null {
    const id = this.#get(name, [ApplicationCommandOptionType.Role, ApplicationCommandOptionType.Mentionable], required) as Snowflake | null;
    const data = id === null ? undefined : this.#resolved.roles?.[id];
    const { space } = this.#interaction;
    if (data && space) return space.roles.cache.get(data.id) ?? space.roles._add(data);
    if (id !== null && required) throw new StrafeTypeError(ErrorCodes.CommandOptionInvalid, name, 'is not a role');
    return null;
  }

  /** The person or role of a person-or-role option: the member where there is one. */
  public getMentionable(name: string, required: true): SpaceMember | User | Role;
  public getMentionable(name: string, required?: boolean): SpaceMember | User | Role | null;
  public getMentionable(name: string, required = false): SpaceMember | User | Role | null {
    this.#get(name, [ApplicationCommandOptionType.Mentionable], required);
    return this.getMember(name) ?? this.getUser(name) ?? this.getRole(name, required);
  }

  /** The room of a room option: the cached room, or its id, name and type when the bot cannot see it. */
  public getRoom(name: string, required: true): AnyRoom | InteractionRoom;
  public getRoom(name: string, required?: boolean): AnyRoom | InteractionRoom | null;
  public getRoom(name: string, required = false): AnyRoom | InteractionRoom | null {
    const id = this.#get(name, [ApplicationCommandOptionType.Room], required) as Snowflake | null;
    if (id === null) return null;
    return this.#interaction.client.rooms.cache.get(id) ?? this.#resolved.rooms?.[id] ?? null;
  }

  /** In an autocomplete: the option being typed. Its value so far is text, for number options too. */
  public getFocused(getFull: true): { name: string; value: string; type: ApplicationCommandOptionType };
  public getFocused(getFull?: false): string;
  public getFocused(getFull = false): string | { name: string; value: string; type: ApplicationCommandOptionType } {
    const option = this.data.find((o) => o.focused === true);
    if (!option) throw new StrafeTypeError(ErrorCodes.CommandOptionInvalid, 'focused', 'was not given');
    const value = String(option.value ?? '');
    return getFull ? { name: option.name, value, type: option.type } : value;
  }
}
