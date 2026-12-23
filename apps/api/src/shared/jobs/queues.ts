/** Every queue and its payload. Later phases add their queues here and in QUEUE_OPTIONS. */
export interface JobData {
  readonly noop: { readonly n: number };
}

export type QueueName = keyof JobData;
