import type { Client } from '../../client/Client.js';
import { Events } from '../../client/ClientEvents.js';
import { createInteraction } from '../../structures/Interaction.js';
import type { GatewayInteractionCreateData } from '../../types/api/command.js';
import type { GatewayEnvelope } from '../../types/api/gateway.js';
import { textRoomOf } from './util.js';

/** `INTERACTION_CREATE`: emits `interactionCreate`. A kind this version does not know is ignored. @internal */
export async function interactionCreate(client: Client, data: GatewayInteractionCreateData, envelope: GatewayEnvelope): Promise<void> {
  const room = await textRoomOf(client, data, envelope);
  if (!room) return;
  const interaction = createInteraction(client, data, room);
  if (interaction) client.emit(Events.InteractionCreate, interaction);
}
