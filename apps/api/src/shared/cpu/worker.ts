import { cpuTaskImpls, type CpuTasks } from './tasks.js';

/** Piscina entry: dispatch by task name. */
export default function run<K extends keyof CpuTasks>(msg: {
  readonly task: K;
  readonly input: CpuTasks[K]['in'];
}): CpuTasks[K]['out'] {
  const impl: (i: CpuTasks[K]['in']) => CpuTasks[K]['out'] = cpuTaskImpls[msg.task];
  return impl(msg.input);
}
