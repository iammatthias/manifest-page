/** The publisher domain: publisher.read. */
import type { Host } from '../deps';
import { localId, object, type Parsed } from '../params';
import { defineOperation } from '../registry';
import { readPublisher } from '../workspace';

export type PublisherContext = Pick<Host, 'store'>;
const op = defineOperation<PublisherContext>();

const readParams = object({ projectId: localId });
export type PublisherReadParams = Parsed<typeof readParams>;

export const publisherOperations = [
  op({
    name: 'publisher.read',
    meta: { surfaces: ['studio'], persistentMutation: false, requiresUserGesture: false, requiresPasskey: false, interactionRequirement: 'none' },
    params: readParams,
    run: (ctx, params) => readPublisher(ctx, params),
  }),
] as const;
