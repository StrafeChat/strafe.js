import type { Client } from '../client/Client.js';
import { Routes } from '../rest/Routes.js';
import { ApplicationCommand } from '../structures/ApplicationCommand.js';
import type { APIApplicationCommand, RESTPostAPIApplicationCommandJSONBody } from '../types/api/command.js';
import { Collection } from '../util/Collection.js';
import type { Snowflake } from '../util/Snowflake.js';
import { isJSONEncodable } from '../util/Util.js';
import type { JSONEncodable } from '../util/Util.js';
import { BaseManager } from './BaseManager.js';

/** A command to declare: a builder ({@link SlashCommandBuilder}, {@link ContextMenuCommandBuilder}) or its wire form. */
export type ApplicationCommandDataResolvable = JSONEncodable<RESTPostAPIApplicationCommandJSONBody> | RESTPostAPIApplicationCommandJSONBody;

/**
 * The commands the bot declares (`client.application.commands`). They are the same in every space;
 * who may use them where is each space's to decide (Space settings, Bots).
 *
 * @example
 * ```ts
 * await client.application.commands.set([
 *   new SlashCommandBuilder().setName('ping').setDescription('Is the bot there?'),
 * ]);
 * ```
 */
export class ApplicationCommandManager extends BaseManager {
  /** The application. */
  public readonly applicationId: Snowflake;
  /** The commands last fetched or set, by id. */
  public readonly cache = new Collection<Snowflake, ApplicationCommand>();

  /**
   * @param client - The client.
   * @param applicationId - The application (the bot's user id).
   */
  public constructor(client: Client, applicationId: Snowflake) {
    super(client);
    this.applicationId = applicationId;
  }

  /** Fetches the declared commands. */
  public async fetch(): Promise<Collection<Snowflake, ApplicationCommand>> {
    return this.replace(await this.client.rest.get<APIApplicationCommand[]>(Routes.applicationCommands(this.applicationId)));
  }

  /**
   * Declares these commands and no others. A command with the name and type of an existing one
   * keeps its id, so the spaces' settings for it stay. Safe to call at every start.
   *
   * @param commands - Up to 100 slash commands and 5 of each menu kind.
   */
  public async set(commands: readonly ApplicationCommandDataResolvable[]): Promise<Collection<Snowflake, ApplicationCommand>> {
    return this.replace(await this.client.rest.put<APIApplicationCommand[]>(Routes.applicationCommands(this.applicationId), { body: commands.map(toBody) }));
  }

  /**
   * Declares one command, or replaces the one with its name and type.
   *
   * @param command - The command.
   */
  public async create(command: ApplicationCommandDataResolvable): Promise<ApplicationCommand> {
    return this.add(await this.client.rest.post<APIApplicationCommand>(Routes.applicationCommands(this.applicationId), { body: toBody(command) }));
  }

  /**
   * Deletes a command.
   *
   * @param command - The command or its id.
   */
  public async delete(command: ApplicationCommand | Snowflake): Promise<void> {
    const id = typeof command === 'string' ? command : command.id;
    await this.client.rest.delete(Routes.applicationCommand(this.applicationId, id));
    this.cache.delete(id);
  }

  private add(data: APIApplicationCommand): ApplicationCommand {
    const command = new ApplicationCommand(this.client, data);
    this.cache.set(command.id, command);
    return command;
  }

  private replace(list: readonly APIApplicationCommand[]): Collection<Snowflake, ApplicationCommand> {
    this.cache.clear();
    return new Collection(list.map((data) => [data.id, this.add(data)] as const));
  }
}

function toBody(command: ApplicationCommandDataResolvable): RESTPostAPIApplicationCommandJSONBody {
  return isJSONEncodable<RESTPostAPIApplicationCommandJSONBody>(command) ? command.toJSON() : command;
}
