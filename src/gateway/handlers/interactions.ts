import type { Client } from '../../client/Client.js';
import { Events } from '../../client/ClientEvents.js';
import { createInteraction } from '../../structures/Interaction.js';
import type { GatewayInteractionCreateData } from '../../types/api/command.js';
import type { GatewayEnvelope } from '../../types/api/gateway.js';
import { withTextRoom } from './util.js';

/** `INTERACTION_CREATE`: emits `interactionCreate`. A kind this version does not know is ignored. @internal */
export function interactionCreate(client: Client, data: GatewayInteractionCreateData, envelope: GatewayEnvelope): void | Promise<void> {
  return withTextRoom(client, data, envelope, (room) => {
    const interaction = createInteraction(client, data, room);
    if (interaction) client.emit(Events.InteractionCreate, interaction);
  });
}
