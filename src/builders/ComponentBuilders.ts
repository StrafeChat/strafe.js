import { ErrorCodes } from '../errors/ErrorCodes.js';
import { StrafeTypeError } from '../errors/StrafeError.js';
import { reactionEmojiSegment } from '../rest/Routes.js';
import type {
  APIActionRow,
  APIButtonComponent,
  APIMessageComponent,
  APIModal,
  APISelectMenuComponent,
  APISelectMenuOption,
  APITextInputComponent,
  SelectMenuType,
} from '../types/api/component.js';
import { ButtonStyle, ComponentType, TextInputStyle } from '../types/api/component.js';
import type { RoomType } from '../types/api/room.js';
import type { JSONEncodable, RestOrArray } from '../util/Util.js';
import { codePointLength, isJSONEncodable, normalizeArray } from '../util/Util.js';

function fail(detail: string): never {
  throw new StrafeTypeError(ErrorCodes.InvalidArgument, detail);
}

function text(value: string, what: string, least: number, most: number): string {
  const length = typeof value === 'string' ? codePointLength(value) : -1;
  if (length < least || length > most) fail(`${what} is ${String(least)}-${String(most)} characters.`);
  return value;
}

function whole(value: number, what: string, least: number, most: number): number {
  if (!Number.isInteger(value) || value < least || value > most) fail(`${what} is a whole number from ${String(least)} to ${String(most)}.`);
  return value;
}

/** An emoji on a button or a menu's choice: `👋`, `<:name:id>`, an id, an {@link Emoji}, or `{ id }` / `{ name }`. */
export type ComponentEmojiResolvable = string | { id?: string | null; name?: string | null };

function emojiOf(emoji: ComponentEmojiResolvable): string {
  const raw = typeof emoji === 'string' ? emoji : (emoji.id ?? emoji.name ?? '');
  return raw === '' ? fail('An emoji needs an id or a name.') : decodeURIComponent(reactionEmojiSegment(raw));
}

const toWire = <T extends object>(item: T | JSONEncodable<T>): T => (isJSONEncodable<T>(item) ? item.toJSON() : structuredClone(item));

/** What buttons, menus and text inputs have in common. */
abstract class ComponentBuilder<T extends { custom_id?: string }> implements JSONEncodable<T> {
  /** The component so far, in wire form. */
  public readonly data: Partial<T>;

  /** @param data - What it starts with, in wire form. */
  public constructor(data: Partial<T> = {}) {
    this.data = structuredClone(data);
  }

  /**
   * Sets the id that comes back when it is used.
   *
   * @param customId - 1-100 characters, unique in the message or form.
   */
  public setCustomId(customId: string): this {
    this.data.custom_id = text(customId, 'A custom id', 1, 100);
    return this;
  }

  /** The wire form. */
  public abstract toJSON(): T;
}

/**
 * Builds a button.
 *
 * @example
 * ```ts
 * new ButtonBuilder().setCustomId('confirm').setLabel('Delete it').setStyle(ButtonStyle.Danger);
 * new ButtonBuilder().setLabel('Rules').setStyle(ButtonStyle.Link).setURL('https://example.com/rules');
 * ```
 */
export class ButtonBuilder extends ComponentBuilder<APIButtonComponent> {
  /**
   * A builder that starts as a button, such as one of `message.components`.
   *
   * @param button - The button.
   */
  public static from(button: APIButtonComponent | JSONEncodable<APIButtonComponent>): ButtonBuilder {
    return new ButtonBuilder(toWire(button));
  }

  /** @param label - Up to 80 characters. */
  public setLabel(label: string): this {
    this.data.label = text(label, 'A label', 0, 80);
    return this;
  }

  /** @param style - How it looks (default secondary). */
  public setStyle(style: ButtonStyle): this {
    this.data.style = style;
    return this;
  }

  /** @param emoji - Shown before the label. */
  public setEmoji(emoji: ComponentEmojiResolvable): this {
    this.data.emoji = emojiOf(emoji);
    return this;
  }

  /** @param url - Where a `ButtonStyle.Link` goes (http or https). */
  public setURL(url: string): this {
    this.data.url = url;
    return this;
  }

  /** @param disabled - Whether it can be pressed. */
  public setDisabled(disabled = true): this {
    this.data.disabled = disabled;
    return this;
  }

  /** The wire form. */
  public toJSON(): APIButtonComponent {
    const { data } = this;
    if ((data.label ?? '') === '' && data.emoji === undefined) fail('A button needs a label or an emoji.');
    if (data.style === ButtonStyle.Link) {
      if (data.url === undefined || data.custom_id !== undefined) fail('A link button needs a URL, and has no custom id.');
    } else if (data.custom_id === undefined || data.url !== undefined) {
      fail('A button needs a custom id; only a link button has a URL.');
    }
    return structuredClone({ ...data, type: ComponentType.Button, style: data.style ?? ButtonStyle.Secondary });
  }
}

/** The base of every menu builder. */
export abstract class BaseSelectMenuBuilder extends ComponentBuilder<APISelectMenuComponent> {
  /** Which menu. */
  public abstract readonly type: SelectMenuType;

  /** @param placeholder - Shown while nothing is picked (up to 150 characters). */
  public setPlaceholder(placeholder: string): this {
    this.data.placeholder = text(placeholder, 'A placeholder', 0, 150);
    return this;
  }

  /** @param least - The fewest that can be picked (0-25, default 1). */
  public setMinValues(least: number): this {
    this.data.min_values = whole(least, 'The fewest', 0, 25);
    return this;
  }

  /** @param most - The most that can be picked (1-25, default 1). */
  public setMaxValues(most: number): this {
    this.data.max_values = whole(most, 'The most', 1, 25);
    return this;
  }

  /** @param disabled - Whether it can be used. */
  public setDisabled(disabled = true): this {
    this.data.disabled = disabled;
    return this;
  }

  /** The wire form. */
  public toJSON(): APISelectMenuComponent {
    if (this.data.custom_id === undefined) fail('A menu needs a custom id.');
    return structuredClone({ ...this.data, custom_id: this.data.custom_id, type: this.type });
  }
}

/** Builds one choice of a {@link StringSelectMenuBuilder}. */
export class StringSelectMenuOptionBuilder implements JSONEncodable<APISelectMenuOption> {
  /** The choice so far, in wire form. */
  public readonly data: Partial<APISelectMenuOption>;

  /** @param data - What it starts with, in wire form. */
  public constructor(data: Partial<APISelectMenuOption> = {}) {
    this.data = { ...data };
    if (data.emoji !== undefined) this.setEmoji(data.emoji);
  }

  /** @param label - What people see (1-100 characters). */
  public setLabel(label: string): this {
    this.data.label = text(label, 'A label', 1, 100);
    return this;
  }

  /** @param value - What the bot gets (1-100 characters, unique in the menu). */
  public setValue(value: string): this {
    this.data.value = text(value, 'A value', 1, 100);
    return this;
  }

  /** @param description - A line below the label (up to 100 characters). */
  public setDescription(description: string): this {
    this.data.description = text(description, 'A description', 0, 100);
    return this;
  }

  /** @param emoji - Shown before the label. */
  public setEmoji(emoji: ComponentEmojiResolvable): this {
    this.data.emoji = emojiOf(emoji);
    return this;
  }

  /** @param picked - Whether it is picked to begin with. */
  public setDefault(picked = true): this {
    this.data.default = picked;
    return this;
  }

  /** The wire form. */
  public toJSON(): APISelectMenuOption {
    const { label, value } = this.data;
    if (label === undefined || value === undefined) fail("A menu's choice needs a label and a value.");
    return { ...this.data, label, value };
  }
}

/** Builds a menu of your own choices. */
export class StringSelectMenuBuilder extends BaseSelectMenuBuilder {
  public readonly type = ComponentType.StringSelect;

  /**
   * A builder that starts as a menu, such as one of `message.components`.
   *
   * @param menu - The menu.
   */
  public static from(menu: APISelectMenuComponent | JSONEncodable<APISelectMenuComponent>): StringSelectMenuBuilder {
    return new StringSelectMenuBuilder(toWire(menu));
  }

  /**
   * Adds choices (at most 25 in all).
   *
   * @param options - The choices.
   */
  public addOptions(...options: RestOrArray<APISelectMenuOption | StringSelectMenuOptionBuilder>): this {
    return this.setOptions(...(this.data.options ?? []), ...normalizeArray(options));
  }

  /**
   * Replaces the choices.
   *
   * @param options - The choices.
   */
  public setOptions(...options: RestOrArray<APISelectMenuOption | StringSelectMenuOptionBuilder>): this {
    const list = normalizeArray(options);
    if (list.length > 25) fail('A menu has at most 25 choices.');
    this.data.options = list.map((o) => (o instanceof StringSelectMenuOptionBuilder ? o : new StringSelectMenuOptionBuilder(o)).toJSON());
    return this;
  }

  public override toJSON(): APISelectMenuComponent {
    if ((this.data.options ?? []).length === 0) fail('A menu needs at least one choice.');
    return super.toJSON();
  }
}

/** Builds a menu of people. */
export class UserSelectMenuBuilder extends BaseSelectMenuBuilder {
  public readonly type = ComponentType.UserSelect;
}

/** Builds a menu of roles. */
export class RoleSelectMenuBuilder extends BaseSelectMenuBuilder {
  public readonly type = ComponentType.RoleSelect;
}

/** Builds a menu of people and roles. */
export class MentionableSelectMenuBuilder extends BaseSelectMenuBuilder {
  public readonly type = ComponentType.MentionableSelect;
}

/** Builds a menu of rooms. */
export class RoomSelectMenuBuilder extends BaseSelectMenuBuilder {
  public readonly type = ComponentType.RoomSelect;

  /**
   * Sets which kinds of room it lists.
   *
   * @param types - The types; none for every kind.
   */
  public setRoomTypes(...types: RestOrArray<RoomType>): this {
    this.data.room_types = normalizeArray(types);
    return this;
  }
}

/** Builds a text field of a form. */
export class TextInputBuilder extends ComponentBuilder<APITextInputComponent> {
  /** @param label - 1-45 characters. */
  public setLabel(label: string): this {
    this.data.label = text(label, 'A label', 1, 45);
    return this;
  }

  /** @param style - One line (default) or several. */
  public setStyle(style: TextInputStyle): this {
    this.data.style = style;
    return this;
  }

  /** @param placeholder - Shown while it is empty (up to 100 characters). */
  public setPlaceholder(placeholder: string): this {
    this.data.placeholder = text(placeholder, 'A placeholder', 0, 100);
    return this;
  }

  /** @param value - What it holds to begin with (up to 4000 characters). */
  public setValue(value: string): this {
    this.data.value = text(value, 'A value', 0, 4000);
    return this;
  }

  /** @param least - The shortest text (0-4000). */
  public setMinLength(least: number): this {
    this.data.min_length = whole(least, 'The shortest length', 0, 4000);
    return this;
  }

  /** @param most - The longest text (1-4000). */
  public setMaxLength(most: number): this {
    this.data.max_length = whole(most, 'The longest length', 1, 4000);
    return this;
  }

  /** @param required - Whether it must be filled in (it must, unless you say otherwise). */
  public setRequired(required = true): this {
    this.data.required = required;
    return this;
  }

  /** The wire form. */
  public toJSON(): APITextInputComponent {
    const { custom_id, label } = this.data;
    if (custom_id === undefined || label === undefined) fail('A text input needs a custom id and a label.');
    return { ...this.data, type: ComponentType.TextInput, custom_id, label, style: this.data.style ?? TextInputStyle.Short };
  }
}

/** Something that goes in a row of a message. */
export type MessageActionRowComponentBuilder = ButtonBuilder | BaseSelectMenuBuilder;

/** What something in a row looks like on the wire. */
export type RowComponentJSON<T> = T extends JSONEncodable<infer J extends APIMessageComponent | APITextInputComponent> ? J : never;

/**
 * Builds a row: one to five buttons, or a single menu or text input.
 *
 * @example
 * ```ts
 * const row = new ActionRowBuilder<ButtonBuilder>().addComponents(yes, no);
 * await room.send({ content: 'Sure?', components: [row] });
 * ```
 */
export class ActionRowBuilder<T extends MessageActionRowComponentBuilder | TextInputBuilder = MessageActionRowComponentBuilder>
  implements JSONEncodable<APIActionRow<RowComponentJSON<T>>>
{
  /** What is in it. */
  public readonly components: (T | RowComponentJSON<T>)[] = [];

  /**
   * Adds components.
   *
   * @param components - The components: builders, or wire data.
   */
  public addComponents(...components: RestOrArray<T | RowComponentJSON<T>>): this {
    this.components.push(...normalizeArray(components));
    return this;
  }

  /**
   * Replaces the components.
   *
   * @param components - The components: builders, or wire data.
   */
  public setComponents(...components: RestOrArray<T | RowComponentJSON<T>>): this {
    this.components.splice(0, this.components.length, ...normalizeArray(components));
    return this;
  }

  /** The wire form. */
  public toJSON(): APIActionRow<RowComponentJSON<T>> {
    const components = this.components.map((c) => toWire<RowComponentJSON<T>>(c as RowComponentJSON<T> | JSONEncodable<RowComponentJSON<T>>));
    const most = components.every((c) => c.type === ComponentType.Button) ? 5 : 1;
    if (components.length < 1 || components.length > most) fail('A row holds one to five buttons, or a single menu or text input.');
    return { type: ComponentType.ActionRow, components };
  }
}

/**
 * Builds a form: a window with one to five text fields, opened with `interaction.showModal()`.
 *
 * @example
 * ```ts
 * const form = new ModalBuilder()
 *   .setCustomId('report')
 *   .setTitle('Report a problem')
 *   .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(new TextInputBuilder().setCustomId('what').setLabel('What is wrong?')));
 * await interaction.showModal(form);
 * ```
 */
export class ModalBuilder implements JSONEncodable<APIModal> {
  /** The custom id. */
  public customId: string | undefined;
  /** The title. */
  public title: string | undefined;
  /** The rows. */
  public readonly components: (ActionRowBuilder<TextInputBuilder> | APIActionRow<APITextInputComponent>)[] = [];

  /** @param customId - 1-100 characters; comes back when the form is sent. */
  public setCustomId(customId: string): this {
    this.customId = text(customId, 'A custom id', 1, 100);
    return this;
  }

  /** @param title - 1-45 characters. */
  public setTitle(title: string): this {
    this.title = text(title, 'A title', 1, 45);
    return this;
  }

  /**
   * Adds rows (at most five in all).
   *
   * @param rows - Rows with one text input each.
   */
  public addComponents(...rows: RestOrArray<ActionRowBuilder<TextInputBuilder> | APIActionRow<APITextInputComponent>>): this {
    this.components.push(...normalizeArray(rows));
    return this;
  }

  /**
   * Replaces the rows.
   *
   * @param rows - Rows with one text input each.
   */
  public setComponents(...rows: RestOrArray<ActionRowBuilder<TextInputBuilder> | APIActionRow<APITextInputComponent>>): this {
    this.components.splice(0, this.components.length, ...normalizeArray(rows));
    return this;
  }

  /** The wire form. */
  public toJSON(): APIModal {
    if (this.customId === undefined || this.title === undefined) fail('A form needs a custom id and a title.');
    if (this.components.length < 1 || this.components.length > 5) fail('A form has one to five rows.');
    return { custom_id: this.customId, title: this.title, components: this.components.map((row) => toWire(row)) };
  }
}
