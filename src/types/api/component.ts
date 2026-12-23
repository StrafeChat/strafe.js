import type { RoomType } from './room.js';

/** What a component is (Discord's numbers). */
export enum ComponentType {
  /** A row, holding one to five buttons or a single menu or text input. */
  ActionRow = 1,
  /** A button. */
  Button = 2,
  /** A menu of the bot's own options. */
  StringSelect = 3,
  /** A text field, in a form only. */
  TextInput = 4,
  /** A menu of people. */
  UserSelect = 5,
  /** A menu of roles. */
  RoleSelect = 6,
  /** A menu of people and roles. */
  MentionableSelect = 7,
  /** A menu of rooms. */
  RoomSelect = 8,
}

/** How a button looks (Discord's numbers). */
export enum ButtonStyle {
  /** The main thing to do. */
  Primary = 1,
  /** Anything else. */
  Secondary = 2,
  /** Something good. */
  Success = 3,
  /** Something that cannot be undone. */
  Danger = 4,
  /** A link: it has a `url`, and the bot does not hear of it. */
  Link = 5,
}

/** How tall a text input is (Discord's numbers). */
export enum TextInputStyle {
  /** One line. */
  Short = 1,
  /** Several lines. */
  Paragraph = 2,
}

/** The type of any menu. */
export type SelectMenuType =
  | ComponentType.StringSelect
  | ComponentType.UserSelect
  | ComponentType.RoleSelect
  | ComponentType.MentionableSelect
  | ComponentType.RoomSelect;

/** A button. */
export interface APIButtonComponent {
  /** {@link ComponentType.Button}. */
  type: ComponentType.Button;
  /** {@link ButtonStyle} (default secondary). */
  style?: ButtonStyle;
  /** Up to 80 characters. A button needs a label or an emoji. */
  label?: string;
  /** The emoji, or `custom:<id>`. */
  emoji?: string;
  /** 1-100 characters, unique in the message; comes back when it is pressed. Not on a link. */
  custom_id?: string;
  /** Where a link goes (http or https). */
  url?: string;
  /** Whether it can be pressed. */
  disabled?: boolean;
}

/** One choice of a menu. */
export interface APISelectMenuOption {
  /** What people see (1-100 characters). */
  label: string;
  /** What the bot gets (1-100 characters, unique in the menu). */
  value: string;
  /** A line below the label (up to 100 characters). */
  description?: string;
  /** The emoji, or `custom:<id>`. */
  emoji?: string;
  /** Whether it is picked to begin with. */
  default?: boolean;
}

/** A menu. */
export interface APISelectMenuComponent {
  /** Which menu. */
  type: SelectMenuType;
  /** 1-100 characters, unique in the message; comes back when something is picked. */
  custom_id: string;
  /** Shown while nothing is picked (up to 150 characters). */
  placeholder?: string;
  /** The fewest that can be picked (0-25, default 1). */
  min_values?: number;
  /** The most that can be picked (1-25, default 1). */
  max_values?: number;
  /** Whether it can be used. */
  disabled?: boolean;
  /** The choices of a {@link ComponentType.StringSelect} (1-25). */
  options?: APISelectMenuOption[];
  /** The room types a {@link ComponentType.RoomSelect} lists. */
  room_types?: RoomType[];
}

/** A text field of a form. */
export interface APITextInputComponent {
  /** {@link ComponentType.TextInput}. */
  type: ComponentType.TextInput;
  /** 1-100 characters, unique in the form. */
  custom_id: string;
  /** 1-45 characters. */
  label: string;
  /** {@link TextInputStyle} (default one line). */
  style?: TextInputStyle;
  /** Shown while it is empty (up to 100 characters). */
  placeholder?: string;
  /** What it holds to begin with. */
  value?: string;
  /** The shortest text (0-4000). */
  min_length?: number;
  /** The longest text (1-4000). */
  max_length?: number;
  /** Whether it must be filled in (default true). */
  required?: boolean;
}

/** What a message's row can hold. */
export type APIMessageComponent = APIButtonComponent | APISelectMenuComponent;

/** A row. */
export interface APIActionRow<T extends APIMessageComponent | APITextInputComponent = APIMessageComponent> {
  /** {@link ComponentType.ActionRow}. */
  type: ComponentType.ActionRow;
  /** One to five buttons, or one of anything else. */
  components: T[];
}

/** A form (Discord's modal). */
export interface APIModal {
  /** 1-100 characters; comes back when it is sent. */
  custom_id: string;
  /** 1-45 characters. */
  title: string;
  /** One to five rows with a text input each. */
  components: APIActionRow<APITextInputComponent>[];
}
