import type { Client } from '../client/Client.js';
import { Events } from '../client/ClientEvents.js';
import type { ComponentType } from '../types/api/component.js';
import type { Snowflake } from '../util/Snowflake.js';
import type { CollectorOptions } from './Collector.js';
import { Collector } from './Collector.js';
import type { Interaction, MessageComponentInteraction, ModalSubmitInteraction } from './Interaction.js';
import type { Message } from './Message.js';

/** Options of {@link InteractionCollector}. */
export interface MessageComponentCollectorOptions extends CollectorOptions<[MessageComponentInteraction]> {
  /** Only buttons, or only one kind of menu. */
  componentType?: ComponentType;
  /** Stop after this many were collected (reason `'limit'`). */
  max?: number;
}

/** Options of `message.awaitMessageComponent()`. */
export type AwaitMessageComponentOptions = Omit<MessageComponentCollectorOptions, 'max'>;

/** Options of `interaction.awaitModalSubmit()`. */
export interface AwaitModalSubmitOptions {
  /** Which forms to take, such as `(form) => form.customId === 'report'`. */
  filter?: (interaction: ModalSubmitInteraction) => boolean | Promise<boolean>;
  /** Milliseconds to wait. A form that is closed is never sent, so always set one. */
  time: number;
}

/**
 * Collects what is pressed on one message. It ends with reason `'time'`, `'idle'`, `'limit'`,
 * `'user'` (`stop()`) or `'messageDelete'`. Whatever is not answered here has to be answered
 * elsewhere: the person is told that the bot didn't.
 *
 * @remarks
 * Coming from discord.js: what `message.createMessageComponentCollector()` returns.
 *
 * @example
 * ```ts
 * const collector = message.createMessageComponentCollector({ time: 60_000 });
 * collector.on('collect', (press) => press.reply({ content: `You pressed ${press.customId}`, ephemeral: true }));
 * ```
 */
export class InteractionCollector extends Collector<MessageComponentInteraction> {
  /** The message. */
  public readonly messageId: Snowflake;
  declare public readonly options: MessageComponentCollectorOptions;

  /**
   * @param message - The message to watch.
   * @param options - Filter, limits, time.
   */
  public constructor(message: Message, options: MessageComponentCollectorOptions = {}) {
    super(message.client, options);
    this.messageId = message.id;
    this.listen(Events.InteractionCreate, (interaction) => (interaction.isMessageComponent() ? this.handleCollect(interaction) : undefined));
    this.listen(Events.MessageDelete, (deleted) => {
      if (deleted.id === this.messageId) this.stop('messageDelete');
    });
  }

  protected collect(interaction: MessageComponentInteraction): string | null {
    if (interaction.message.id !== this.messageId) return null;
    if (this.options.componentType !== undefined && interaction.componentType !== this.options.componentType) return null;
    return interaction.id;
  }

  protected dispose(): string | null {
    return null;
  }

  protected limitReached(): string | null {
    return this.options.max !== undefined && this.collected.size >= this.options.max ? 'limit' : null;
  }
}

/** The first press on a message; rejects when none comes. @internal */
export function awaitMessageComponent(message: Message, options: AwaitMessageComponentOptions = {}): Promise<MessageComponentInteraction> {
  return new Promise((resolve, reject) => {
    new InteractionCollector(message, { ...options, max: 1 }).once('end', (collected, reason) => {
      const first = collected.first();
      if (first) resolve(first);
      else reject(new Error(`Nothing was pressed: the collector ended with reason "${reason}".`));
    });
  });
}

/** The next form one person sends in one room; rejects when none comes in time. @internal */
export function awaitModalSubmit(client: Client, userId: Snowflake, roomId: Snowflake, options: AwaitModalSubmitOptions): Promise<ModalSubmitInteraction> {
  return new Promise((resolve, reject) => {
    const listen = async (interaction: Interaction): Promise<void> => {
      if (!interaction.isModalSubmit() || interaction.user.id !== userId || interaction.roomId !== roomId) return;
      if (options.filter && !(await options.filter(interaction))) return;
      clearTimeout(timer);
      client.off(Events.InteractionCreate, listen);
      resolve(interaction);
    };
    const timer = setTimeout(() => {
      client.off(Events.InteractionCreate, listen);
      reject(new Error('No form was sent in time.'));
    }, options.time);
    (timer as { unref?: () => void }).unref?.();
    client.on(Events.InteractionCreate, listen);
  });
}
