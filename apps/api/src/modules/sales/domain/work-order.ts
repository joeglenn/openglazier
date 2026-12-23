import type { WorkOrderStatus } from '@openglazier/contracts';
import type { Transitions } from '../../../shared/domain/state-machine.js';
import { SalesConflictError } from './task.js';

export type WorkOrderEvent = 'issue' | 'complete' | 'cancel';

export const WO_FLOW: Transitions<WorkOrderStatus, WorkOrderEvent> = {
  DRAFT: { issue: 'ISSUED', cancel: 'CANCELLED' },
  ISSUED: { complete: 'COMPLETED', cancel: 'CANCELLED' },
  COMPLETED: {},
  CANCELLED: {},
};

/** sales.md v1.1: only a draft is edited, so an issued work order matches what was printed. */
export const woLocked = () =>
  new SalesConflictError('WO_LOCKED', 'Only a draft work order can be edited.');
