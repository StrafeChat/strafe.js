import { ErrorCodes } from '../errors/ErrorCodes.js';
import { StrafeTypeError } from '../errors/StrafeError.js';
import type { APIInteractionData } from '../types/api/command.js';
import { Collection } from '../util/Collection.js';

/**
 * What someone wrote in a form (discord.js's `ModalSubmitFields`).
 *
 * @example
 * ```ts
 * const what = interaction.fields.getTextInputValue('what');
 * ```
 */
export class ModalSubmitFields {
  /** Every input's text by its custom id; `''` for one left empty. */
  public readonly fields = new Collection<string, string>();

  /** @param rows - The rows, in wire form. */
  public constructor(rows: NonNullable<APIInteractionData['components']>) {
    for (const row of rows) for (const input of row.components) this.fields.set(input.custom_id, input.value ?? '');
  }

  /**
   * The text of one input; `''` when it was left empty.
   *
   * @param customId - The input's custom id.
   * @throws {@link StrafeTypeError} `CommandOptionInvalid` when the form had no such input.
   */
  public getTextInputValue(customId: string): string {
    const value = this.fields.get(customId);
    if (value === undefined) throw new StrafeTypeError(ErrorCodes.CommandOptionInvalid, customId, 'is not an input of this form');
    return value;
  }
}
