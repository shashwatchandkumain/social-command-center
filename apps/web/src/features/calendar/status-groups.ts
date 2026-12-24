/** Statuses as a person thinks of them. */
export const STATUS_GROUPS = {
  scheduled: ['scheduled', 'uploading', 'processing'],
  published: ['published'],
  draft: ['draft'],
  failed: ['failed'],
  cancelled: ['cancelled'],
} as const;
export type StatusGroup = keyof typeof STATUS_GROUPS;
