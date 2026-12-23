import type { Client } from '../client/Client.js';
import type { ApplicationCommandDataResolvable } from '../managers/ApplicationCommandManager.js';
import type { APIApplicationCommand, APIApplicationCommandOption, ApplicationCommandType } from '../types/api/command.js';
import { PermissionsBitField } from '../util/PermissionsBitField.js';
import type { Snowflake } from '../util/Snowflake.js';
import { Base } from './Base.js';

/** A command the bot declares (discord.js's `ApplicationCommand`). Commands are global: the same in every space. */
export class ApplicationCommand extends Base {
  /** The command id. */
  declare public readonly id: Snowflake;
  /** The application. */
  declare public readonly applicationId: Snowflake;
  /** Slash, person menu or message menu. */
  declare public type: ApplicationCommandType;
  /** The name. */
  declare public name: string;
  /** What it does (`''` for menu commands). */
  declare public description: string;
  /** Its options, in wire form. */
  declare public options: APIApplicationCommandOption[];
  /** What a member needs until the space decides otherwise; `null` for everyone, empty for administrators only. */
  declare public defaultMemberPermissions: Readonly<PermissionsBitField> | null;
  /** Whether it works in a PM with the bot. */
  declare public pmPermission: boolean;
  /** Changes with the definition. */
  declare public version: Snowflake;

  /**
   * @param client - The client.
   * @param data - Wire data.
   */
  public constructor(client: Client, data: APIApplicationCommand) {
    super(client);
    Object.defineProperty(this, 'id', { value: data.id, enumerable: true });
    Object.defineProperty(this, 'applicationId', { value: data.application_id, enumerable: true });
    this._patch(data);
  }

  /** @internal */
  public _patch(data: APIApplicationCommand): void {
    this.type = data.type;
    this.name = data.name;
    this.description = data.description;
    this.options = data.options ?? [];
    this.defaultMemberPermissions = data.default_member_permissions === null ? null : new PermissionsBitField(BigInt(data.default_member_permissions)).freeze();
    this.pmPermission = data.pm_permission ?? true;
    this.version = data.version;
  }

  /**
   * Replaces the command's definition; what is left out goes back to its default. The name and type
   * say which command it is, so giving another name declares the new one and deletes this one.
   *
   * @param data - The whole new definition.
   */
  public async edit(data: ApplicationCommandDataResolvable): Promise<ApplicationCommand> {
    const { commands } = this.client.application;
    const next = await commands.create(data);
    if (next.id !== this.id) await commands.delete(this.id);
    return next;
  }

  /** Deletes the command. */
  public async delete(): Promise<void> {
    await this.client.application.commands.delete(this.id);
  }
}
