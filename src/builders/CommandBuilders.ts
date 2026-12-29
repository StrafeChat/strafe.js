import { ErrorCodes } from '../errors/ErrorCodes.js';
import { StrafeTypeError } from '../errors/StrafeError.js';
import type { APIApplicationCommandOption, APIApplicationCommandOptionChoice, RESTPostAPIApplicationCommandJSONBody } from '../types/api/command.js';
import { ApplicationCommandOptionType, ApplicationCommandType } from '../types/api/command.js';
import type { RoomType } from '../types/api/room.js';
import { PermissionsBitField } from '../util/PermissionsBitField.js';
import type { PermissionResolvable } from '../util/PermissionsBitField.js';
import type { JSONEncodable, RestOrArray } from '../util/Util.js';
import { codePointLength, normalizeArray } from '../util/Util.js';

const SLASH_NAME = /^[-_'\p{L}\p{M}\p{N}]{1,32}$/u;

function fail(detail: string): never {
  throw new StrafeTypeError(ErrorCodes.InvalidArgument, detail);
}

function checkName(name: string): string {
  if (typeof name !== 'string' || !SLASH_NAME.test(name) || name !== name.toLowerCase()) {
    fail(`Invalid command or option name ${JSON.stringify(name)}: 1-32 lower-case letters, digits, "-" or "_".`);
  }
  return name;
}

function checkText(text: string, what: string): string {
  const length = typeof text === 'string' ? codePointLength(text) : 0;
  if (length < 1 || length > 100) fail(`${what} is 1-100 characters.`);
  return text;
}

/** An option builder, or a function that gets a new one and returns it. */
export type BuilderInput<T> = T | ((builder: T) => T);

function build<T extends object>(input: BuilderInput<T>, make: new () => T): T {
  return typeof input === 'function' ? (input)(new make()) : input;
}

/** A name and a description, which commands, subcommands and options all have. */
abstract class Described {
  /** The name. */
  public name: string | undefined;
  /** The description. */
  public description: string | undefined;

  /**
   * Sets the name.
   *
   * @param name - 1-32 lower-case letters (of any script), digits, `-` or `_`.
   */
  public setName(name: string): this {
    this.name = checkName(name);
    return this;
  }

  /**
   * Sets the description people see.
   *
   * @param description - 1-100 characters.
   */
  public setDescription(description: string): this {
    this.description = checkText(description, 'A description');
    return this;
  }

  /** @internal */
  protected described(): { name: string; description: string } {
    if (this.name === undefined) fail('A command or option needs a name.');
    if (this.description === undefined) fail(`"${this.name}" needs a description.`);
    return { name: this.name, description: this.description };
  }
}

/** The base of every option builder. */
export abstract class SlashCommandOption extends Described implements JSONEncodable<APIApplicationCommandOption> {
  /** What the option takes. */
  public abstract readonly type: ApplicationCommandOptionType;
  /** Whether it must be given. */
  public required = false;
  /** @internal */
  protected extra: Partial<APIApplicationCommandOption> = {};

  /**
   * Sets whether the option must be given (required options come before the others).
   *
   * @param required - Default false for a new option.
   */
  public setRequired(required: boolean): this {
    this.required = required;
    return this;
  }

  /** The wire form. */
  public toJSON(): APIApplicationCommandOption {
    if (this.extra.autocomplete === true && this.extra.choices !== undefined && this.extra.choices.length > 0) {
      fail(`"${this.name ?? ''}" has choices or autocomplete, not both.`);
    }
    return { type: this.type, ...this.described(), required: this.required, ...this.extra };
  }
}

/** Options with choices or autocomplete: text and numbers. */
abstract class ChoiceOption<T extends string | number> extends SlashCommandOption {
  /**
   * Adds choices: the option then takes nothing else (at most 25).
   *
   * @param choices - The choices.
   */
  public addChoices(...choices: RestOrArray<APIApplicationCommandOptionChoice<T>>): this {
    return this.setChoices(...((this.extra.choices ?? []) as APIApplicationCommandOptionChoice<T>[]), ...normalizeArray(choices));
  }

  /**
   * Replaces the choices.
   *
   * @param choices - The choices.
   */
  public setChoices(...choices: RestOrArray<APIApplicationCommandOptionChoice<T>>): this {
    const list = normalizeArray(choices);
    if (list.length > 25) fail('An option has at most 25 choices.');
    for (const choice of list) checkText(choice.name, "A choice's name");
    this.extra.choices = list.map(({ name, value }) => ({ name, value }));
    return this;
  }

  /**
   * Sets whether the bot suggests values while someone types ({@link AutocompleteInteraction}).
   *
   * @param autocomplete - Whether it does.
   */
  public setAutocomplete(autocomplete: boolean): this {
    this.extra.autocomplete = autocomplete;
    return this;
  }
}

/** Numbers. */
abstract class NumericOption extends ChoiceOption<number> {
  /**
   * Sets the smallest value.
   *
   * @param min - The value.
   */
  public setMinValue(min: number): this {
    this.extra.min_value = min;
    return this;
  }

  /**
   * Sets the largest value.
   *
   * @param max - The value.
   */
  public setMaxValue(max: number): this {
    this.extra.max_value = max;
    return this;
  }
}

/** A text option. */
export class SlashCommandStringOption extends ChoiceOption<string> {
  /** {@link ApplicationCommandOptionType.String}. */
  public readonly type = ApplicationCommandOptionType.String;

  /**
   * Sets the shortest text.
   *
   * @param min - 0-6000.
   */
  public setMinLength(min: number): this {
    this.extra.min_length = min;
    return this;
  }

  /**
   * Sets the longest text.
   *
   * @param max - 0-6000.
   */
  public setMaxLength(max: number): this {
    this.extra.max_length = max;
    return this;
  }
}

/** A whole-number option. */
export class SlashCommandIntegerOption extends NumericOption {
  /** {@link ApplicationCommandOptionType.Integer}. */
  public readonly type = ApplicationCommandOptionType.Integer;
}

/** A number option. */
export class SlashCommandNumberOption extends NumericOption {
  /** {@link ApplicationCommandOptionType.Number}. */
  public readonly type = ApplicationCommandOptionType.Number;
}

/** A yes-or-no option. */
export class SlashCommandBooleanOption extends SlashCommandOption {
  /** {@link ApplicationCommandOptionType.Boolean}. */
  public readonly type = ApplicationCommandOptionType.Boolean;
}

/** A person option. */
export class SlashCommandUserOption extends SlashCommandOption {
  /** {@link ApplicationCommandOptionType.User}. */
  public readonly type = ApplicationCommandOptionType.User;
}

/** A role option. */
export class SlashCommandRoleOption extends SlashCommandOption {
  /** {@link ApplicationCommandOptionType.Role}. */
  public readonly type = ApplicationCommandOptionType.Role;
}

/** A person-or-role option. */
export class SlashCommandMentionableOption extends SlashCommandOption {
  /** {@link ApplicationCommandOptionType.Mentionable}. */
  public readonly type = ApplicationCommandOptionType.Mentionable;
}

/** A room option. */
export class SlashCommandRoomOption extends SlashCommandOption {
  /** {@link ApplicationCommandOptionType.Room}. */
  public readonly type = ApplicationCommandOptionType.Room;

  /**
   * Limits the option to some room types.
   *
   * @param types - The types.
   */
  public addRoomTypes(...types: RestOrArray<RoomType>): this {
    this.extra.room_types = [...(this.extra.room_types ?? []), ...normalizeArray(types)];
    return this;
  }
}

/** Something with arguments: a command or a subcommand. */
abstract class WithOptions extends Described {
  /** The options, subcommands and groups. */
  public readonly options: JSONEncodable<APIApplicationCommandOption>[] = [];

  /** @internal */
  protected push(option: JSONEncodable<APIApplicationCommandOption>): this {
    if (this.options.length >= 25) fail('At most 25 options.');
    this.options.push(option);
    return this;
  }

  /**
   * Adds a text option.
   *
   * @param input - The option, or a function that builds it.
   */
  public addStringOption(input: BuilderInput<SlashCommandStringOption>): this {
    return this.push(build(input, SlashCommandStringOption));
  }

  /**
   * Adds a whole-number option.
   *
   * @param input - The option, or a function that builds it.
   */
  public addIntegerOption(input: BuilderInput<SlashCommandIntegerOption>): this {
    return this.push(build(input, SlashCommandIntegerOption));
  }

  /**
   * Adds a number option.
   *
   * @param input - The option, or a function that builds it.
   */
  public addNumberOption(input: BuilderInput<SlashCommandNumberOption>): this {
    return this.push(build(input, SlashCommandNumberOption));
  }

  /**
   * Adds a yes-or-no option.
   *
   * @param input - The option, or a function that builds it.
   */
  public addBooleanOption(input: BuilderInput<SlashCommandBooleanOption>): this {
    return this.push(build(input, SlashCommandBooleanOption));
  }

  /**
   * Adds a person option.
   *
   * @param input - The option, or a function that builds it.
   */
  public addUserOption(input: BuilderInput<SlashCommandUserOption>): this {
    return this.push(build(input, SlashCommandUserOption));
  }

  /**
   * Adds a room option.
   *
   * @param input - The option, or a function that builds it.
   */
  public addRoomOption(input: BuilderInput<SlashCommandRoomOption>): this {
    return this.push(build(input, SlashCommandRoomOption));
  }

  /**
   * Adds a role option.
   *
   * @param input - The option, or a function that builds it.
   */
  public addRoleOption(input: BuilderInput<SlashCommandRoleOption>): this {
    return this.push(build(input, SlashCommandRoleOption));
  }

  /**
   * Adds a person-or-role option.
   *
   * @param input - The option, or a function that builds it.
   */
  public addMentionableOption(input: BuilderInput<SlashCommandMentionableOption>): this {
    return this.push(build(input, SlashCommandMentionableOption));
  }

  /** @internal */
  protected optionsJSON(): APIApplicationCommandOption[] {
    return this.options.map((option) => option.toJSON());
  }
}

/** A subcommand: `/command subcommand`. */
export class SlashCommandSubcommandBuilder extends WithOptions implements JSONEncodable<APIApplicationCommandOption> {
  /** The wire form. */
  public toJSON(): APIApplicationCommandOption {
    return { type: ApplicationCommandOptionType.Subcommand, ...this.described(), options: this.optionsJSON() };
  }
}

/** A group of subcommands: `/command group subcommand`. */
export class SlashCommandSubcommandGroupBuilder extends Described implements JSONEncodable<APIApplicationCommandOption> {
  /** The subcommands. */
  public readonly options: SlashCommandSubcommandBuilder[] = [];

  /**
   * Adds a subcommand.
   *
   * @param input - The subcommand, or a function that builds it.
   */
  public addSubcommand(input: BuilderInput<SlashCommandSubcommandBuilder>): this {
    this.options.push(build(input, SlashCommandSubcommandBuilder));
    return this;
  }

  /** The wire form. */
  public toJSON(): APIApplicationCommandOption {
    return { type: ApplicationCommandOptionType.SubcommandGroup, ...this.described(), options: this.options.map((option) => option.toJSON()) };
  }
}

function permissionsToWire(permissions: PermissionResolvable | null | undefined): string | null {
  return permissions === null || permissions === undefined ? null : PermissionsBitField.toWire(permissions);
}

/**
 * Builds a slash command (discord.js's `SlashCommandBuilder`; its room option is `addRoomOption`).
 *
 * @example
 * ```ts
 * const command = new SlashCommandBuilder()
 *   .setName('roll')
 *   .setDescription('Roll some dice')
 *   .addIntegerOption((option) => option.setName('sides').setDescription('Sides per die').setMinValue(2).setRequired(true));
 * ```
 */
export class SlashCommandBuilder extends WithOptions implements JSONEncodable<RESTPostAPIApplicationCommandJSONBody> {
  /** What a member needs by default, a decimal string. */
  public defaultMemberPermissions: string | null = null;
  /** Whether it works in a PM with the bot. */
  public pmPermission = true;

  /**
   * Adds a subcommand. A command with subcommands has no options of its own.
   *
   * @param input - The subcommand, or a function that builds it.
   */
  public addSubcommand(input: BuilderInput<SlashCommandSubcommandBuilder>): this {
    return this.push(build(input, SlashCommandSubcommandBuilder));
  }

  /**
   * Adds a group of subcommands.
   *
   * @param input - The group, or a function that builds it.
   */
  public addSubcommandGroup(input: BuilderInput<SlashCommandSubcommandGroupBuilder>): this {
    return this.push(build(input, SlashCommandSubcommandGroupBuilder));
  }

  /**
   * Sets what a member needs to use the command until the space decides otherwise.
   *
   * @param permissions - The permissions; `null` for everyone, `0` for administrators only.
   */
  public setDefaultMemberPermissions(permissions: PermissionResolvable | null | undefined): this {
    this.defaultMemberPermissions = permissionsToWire(permissions);
    return this;
  }

  /**
   * Sets whether the command also works in a PM with the bot (default true).
   *
   * @param allowed - Whether it does.
   */
  public setPMPermission(allowed: boolean): this {
    this.pmPermission = allowed;
    return this;
  }

  /** The wire form. */
  public toJSON(): RESTPostAPIApplicationCommandJSONBody {
    return {
      type: ApplicationCommandType.ChatInput,
      ...this.described(),
      options: this.optionsJSON(),
      default_member_permissions: this.defaultMemberPermissions,
      pm_permission: this.pmPermission,
    };
  }
}

/**
 * Builds a command for the menu of a person or a message (discord.js's `ContextMenuCommandBuilder`).
 *
 * @example
 * ```ts
 * new ContextMenuCommandBuilder().setName('Save as quote').setType(ApplicationCommandType.Message);
 * ```
 */
export class ContextMenuCommandBuilder implements JSONEncodable<RESTPostAPIApplicationCommandJSONBody> {
  /** The name. */
  public name: string | undefined;
  /** Person or message menu. */
  public type: ApplicationCommandType.User | ApplicationCommandType.Message | undefined;
  /** What a member needs by default, a decimal string. */
  public defaultMemberPermissions: string | null = null;
  /** Whether it works in a PM with the bot. */
  public pmPermission = true;

  /**
   * Sets the name.
   *
   * @param name - 1-32 characters; spaces and capitals are fine.
   */
  public setName(name: string): this {
    const length = typeof name === 'string' ? codePointLength(name) : 0;
    if (length < 1 || length > 32) fail("A menu command's name is 1-32 characters.");
    this.name = name;
    return this;
  }

  /**
   * Sets whose menu it is in.
   *
   * @param type - `User` or `Message`.
   */
  public setType(type: ApplicationCommandType.User | ApplicationCommandType.Message): this {
    this.type = type;
    return this;
  }

  /**
   * Sets what a member needs to use the command until the space decides otherwise.
   *
   * @param permissions - The permissions; `null` for everyone, `0` for administrators only.
   */
  public setDefaultMemberPermissions(permissions: PermissionResolvable | null | undefined): this {
    this.defaultMemberPermissions = permissionsToWire(permissions);
    return this;
  }

  /**
   * Sets whether the command also works in a PM with the bot (default true).
   *
   * @param allowed - Whether it does.
   */
  public setPMPermission(allowed: boolean): this {
    this.pmPermission = allowed;
    return this;
  }

  /** The wire form. */
  public toJSON(): RESTPostAPIApplicationCommandJSONBody {
    if (this.name === undefined || this.type === undefined) fail('A menu command needs a name and a type.');
    return { type: this.type, name: this.name, default_member_permissions: this.defaultMemberPermissions, pm_permission: this.pmPermission };
  }
}
