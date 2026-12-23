import { DomainError } from '../errors.js';
import { cpuTaskImpls, type CpuTasks } from './tasks.js';

/** Piscina entry: dispatch by task name. */
export default async function run<K extends keyof CpuTasks>(msg: {
  readonly task: K;
  readonly input: CpuTasks[K]['in'];
}): Promise<CpuTasks[K]['out']> {
  const impl: (i: CpuTasks[K]['in']) => CpuTasks[K]['out'] | Promise<CpuTasks[K]['out']> =
    cpuTaskImpls[msg.task];
  try {
    return await impl(msg.input);
  } catch (err) {
    // Only message, stack and cause cross the thread boundary, so carry the code in the cause.
    if (err instanceof DomainError) {
      // eslint-disable-next-line preserve-caught-error -- the cause is the payload; the original cannot cross
      throw new Error(err.message, { cause: { domainError: err.code, details: err.details } });
    }
    throw err;
  }
}
