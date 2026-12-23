import type { QuoteStatus } from '@openglazier/contracts';
import type { Transitions } from '../../../shared/domain/state-machine.js';

// One list for the api, the web and the database CHECK: the contract's.
export { QUOTE_STATUSES, type QuoteStatus } from '@openglazier/contracts';

export const QUOTE_EVENTS = [
  'send',
  'view',
  'accept',
  'lose',
  'expire',
  'revise',
  'cancel',
] as const;
export type QuoteEvent = (typeof QUOTE_EVENTS)[number];

export const QUOTE_FLOW: Transitions<QuoteStatus, QuoteEvent> = {
  DRAFT: { send: 'SENT', cancel: 'CANCELLED' },
  SENT: {
    view: 'VIEWED',
    accept: 'ACCEPTED',
    lose: 'LOST',
    expire: 'EXPIRED',
    revise: 'DRAFT',
    cancel: 'CANCELLED',
  },
  VIEWED: {
    view: 'VIEWED',
    accept: 'ACCEPTED',
    lose: 'LOST',
    expire: 'EXPIRED',
    revise: 'DRAFT',
    cancel: 'CANCELLED',
  },
  // A variation after acceptance starts a new revision; acceptance history is kept.
  ACCEPTED: { revise: 'DRAFT' },
  LOST: { revise: 'DRAFT' },
  EXPIRED: { revise: 'DRAFT' },
  CANCELLED: {},
};
