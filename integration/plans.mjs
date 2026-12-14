import { z } from 'zod';
const direction = z.strictObject({
  key: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/),
  title: z
    .string()
    .min(1)
    .max(200)
    .refine((s) => !!s.trim()),
  note: z.string().min(0).max(2000).optional(),
});
const outcome = z.strictObject({
  key: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/),
  directionKey: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/),
  text: z
    .string()
    .min(1)
    .max(500)
    .refine((s) => !!s.trim()),
});
const goal = z.strictObject({
  key: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/),
  title: z
    .string()
    .min(1)
    .max(200)
    .refine((s) => !!s.trim()),
  directionKey: z
    .string()
    .regex(/^[a-z][a-z0-9_-]{0,63}$/)
    .optional(),
  metric: z.enum([
    'book',
    'essay',
    'freewrite',
    'exercise',
    'reflection',
    'inquiry',
    'manual',
    'qualitative',
  ]),
  unit: z
    .string()
    .min(1)
    .max(20)
    .refine((s) => !!s.trim())
    .optional(),
  target: z.number().int().min(1).max(1000000).optional(),
  approximate: z.boolean().optional(),
  state: z.enum(['open', 'paused', 'done', 'dropped']),
  sourceKeys: z
    .array(z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/))
    .min(0)
    .max(16)
    .optional(),
  note: z.string().min(0).max(2000).optional(),
});
const milestone = z.strictObject({
  key: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/),
  title: z
    .string()
    .min(1)
    .max(200)
    .refine((s) => !!s.trim()),
  directionKey: z
    .string()
    .regex(/^[a-z][a-z0-9_-]{0,63}$/)
    .optional(),
  fromMonth: z.number().int().min(1).max(12),
  toMonth: z.number().int().min(1).max(12),
  state: z.enum(['open', 'paused', 'done', 'dropped']),
  sourceKeys: z
    .array(z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/))
    .min(0)
    .max(16)
    .optional(),
  note: z.string().min(0).max(2000).optional(),
});
const book = z.strictObject({
  title: z
    .string()
    .min(1)
    .max(200)
    .refine((s) => !!s.trim()),
  author: z
    .string()
    .min(1)
    .max(200)
    .refine((s) => !!s.trim())
    .optional(),
  genre: z
    .string()
    .min(1)
    .max(80)
    .refine((s) => !!s.trim())
    .optional(),
  difficulty: z.number().int().min(1).max(5).optional(),
});
const item = z.strictObject({
  key: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/),
  title: z
    .string()
    .min(1)
    .max(200)
    .refine((s) => !!s.trim()),
  goalKey: z
    .string()
    .regex(/^[a-z][a-z0-9_-]{0,63}$/)
    .optional(),
  target: z.number().int().min(1).max(1000000).optional(),
  unit: z
    .string()
    .min(1)
    .max(20)
    .refine((s) => !!s.trim())
    .optional(),
  basis: z.enum(['planned', 'suggested']),
  state: z.enum(['open', 'paused', 'done', 'dropped']),
  sourceKeys: z
    .array(z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/))
    .min(0)
    .max(16)
    .optional(),
  book: book.optional(),
  note: z.string().min(0).max(2000).optional(),
});
const month = z.strictObject({
  month: z.string().regex(/^(19|[2-9][0-9])[0-9]{2}-(0[1-9]|1[0-2])$/),
  focus: z.string().min(0).max(200).optional(),
  selectionHint: z.string().min(0).max(300).optional(),
  items: z.array(item).min(0).max(80),
});
const source = z.strictObject({
  key: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/),
  type: z.enum(['record', 'annotation', 'theme', 'exploration']),
  id: z
    .string()
    .min(1)
    .max(100)
    .refine((s) => !!s.trim()),
  revision: z.number().int().min(1).max(2147483647),
  title: z
    .string()
    .min(1)
    .max(200)
    .refine((s) => !!s.trim()),
  parentId: z
    .string()
    .min(1)
    .max(100)
    .refine((s) => !!s.trim())
    .optional(),
  versionId: z
    .string()
    .min(1)
    .max(100)
    .refine((s) => !!s.trim())
    .optional(),
  contentHash: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
});
export const plan = z.strictObject({
  formatVersion: z.literal(1),
  seedKey: z
    .string()
    .regex(/^[a-z][a-z0-9_-]{0,63}$/)
    .optional(),
  year: z.number().int().min(1900).max(9999),
  timeZone: z
    .string()
    .min(1)
    .max(80)
    .refine((s) => !!s.trim()),
  theme: z.string().min(0).max(200),
  directions: z.array(direction).min(0).max(30),
  outcomes: z.array(outcome).min(0).max(20),
  goals: z.array(goal).min(0).max(60),
  milestones: z.array(milestone).min(0).max(40),
  readingPolicy: z.string().min(0).max(2000).optional(),
  sources: z.array(source).min(0).max(150),
  months: z.array(month).min(0).max(12),
});
export const operation = z.discriminatedUnion('op', [
  z.strictObject({
    op: z.literal('setOverview'),
    theme: z.string().min(0).max(200).optional(),
    readingPolicy: z.string().min(0).max(2000).optional(),
  }),
  z.strictObject({
    op: z.literal('setMonth'),
    month: z.string().regex(/^(19|[2-9][0-9])[0-9]{2}-(0[1-9]|1[0-2])$/),
    focus: z.string().min(0).max(200).optional(),
    selectionHint: z.string().min(0).max(300).optional(),
  }),
  z.strictObject({ op: z.literal('putDirection'), value: direction }),
  z.strictObject({ op: z.literal('putOutcome'), value: outcome }),
  z.strictObject({ op: z.literal('putGoal'), value: goal }),
  z.strictObject({ op: z.literal('putMilestone'), value: milestone }),
  z.strictObject({ op: z.literal('putSource'), value: source }),
  z.strictObject({
    op: z.literal('putItem'),
    month: z.string().regex(/^(19|[2-9][0-9])[0-9]{2}-(0[1-9]|1[0-2])$/),
    value: item,
  }),
  z.strictObject({
    op: z.literal('setState'),
    entity: z.enum(['item', 'goal', 'milestone']),
    key: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/),
    state: z.enum(['open', 'paused', 'done', 'dropped']),
  }),
  z.strictObject({ op: z.literal('unlinkSource'), key: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/) }),
  z.strictObject({
    op: z.literal('moveItem'),
    key: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/),
    month: z.string().regex(/^(19|[2-9][0-9])[0-9]{2}-(0[1-9]|1[0-2])$/),
  }),
  z.strictObject({ op: z.literal('swapBook'), key: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/), book: book }),
]);
export const progress = z.discriminatedUnion('op', [
  z.strictObject({
    op: z.literal('confirm'),
    month: z.string().regex(/^(19|[2-9][0-9])[0-9]{2}-(0[1-9]|1[0-2])$/),
    goalKey: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/),
    itemKey: z
      .string()
      .regex(/^[a-z][a-z0-9_-]{0,63}$/)
      .optional(),
    source: source.optional(),
    evidenceKey: z
      .string()
      .min(1)
      .max(100)
      .refine((s) => !!s.trim()),
    label: z
      .string()
      .min(1)
      .max(200)
      .refine((s) => !!s.trim()),
    note: z.string().min(0).max(2000).optional(),
  }),
  z.strictObject({
    op: z.literal('revoke'),
    evidenceKey: z
      .string()
      .min(1)
      .max(100)
      .refine((s) => !!s.trim()),
    goalKey: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/),
  }),
  z.strictObject({
    op: z.literal('adjust'),
    month: z.string().regex(/^(19|[2-9][0-9])[0-9]{2}-(0[1-9]|1[0-2])$/),
    goalKey: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/),
    itemKey: z
      .string()
      .regex(/^[a-z][a-z0-9_-]{0,63}$/)
      .optional(),
    delta: z.number().int().min(-100000).max(100000),
  }),
  z.strictObject({
    op: z.literal('exclude'),
    goalKey: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/),
    sourceId: z
      .string()
      .min(1)
      .max(100)
      .refine((s) => !!s.trim()),
    excluded: z.boolean(),
  }),
  z.strictObject({
    op: z.literal('start'),
    month: z.string().regex(/^(19|[2-9][0-9])[0-9]{2}-(0[1-9]|1[0-2])$/),
    itemKey: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/),
  }),
  z.strictObject({
    op: z.literal('adjustItem'),
    month: z.string().regex(/^(19|[2-9][0-9])[0-9]{2}-(0[1-9]|1[0-2])$/),
    itemKey: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/),
    delta: z.number().int().min(-100000).max(100000),
  }),
]);
const shiwen_plan_list = z.strictObject({
  expectedLibraryId: z
    .string()
    .min(1)
    .max(100)
    .refine((s) => !!s.trim())
    .optional(),
  cursor: z
    .string()
    .min(1)
    .max(400)
    .refine((s) => !!s.trim())
    .optional(),
  limit: z.number().int().min(1).max(50).optional(),
  year: z.number().int().min(1900).max(9999).optional(),
});
const shiwen_plan_read = z.strictObject({
  expectedLibraryId: z
    .string()
    .min(1)
    .max(100)
    .refine((s) => !!s.trim())
    .optional(),
  year: z.number().int().min(1900).max(9999),
  revision: z.number().int().min(1).max(2147483647).optional(),
  month: z
    .string()
    .regex(/^(19|[2-9][0-9])[0-9]{2}-(0[1-9]|1[0-2])$/)
    .optional(),
  cursor: z
    .string()
    .min(1)
    .max(400)
    .refine((s) => !!s.trim())
    .optional(),
  limit: z.number().int().min(1).max(50).optional(),
  view: z.enum(['year', 'month', 'home', 'evidence', 'export']),
  goalKey: z
    .string()
    .regex(/^[a-z][a-z0-9_-]{0,63}$/)
    .optional(),
  itemKey: z
    .string()
    .regex(/^[a-z][a-z0-9_-]{0,63}$/)
    .optional(),
});
const shiwen_plan_preview = z.strictObject({
  expectedLibraryId: z
    .string()
    .min(1)
    .max(100)
    .refine((s) => !!s.trim()),
  plan: plan,
});
const shiwen_plan_create = z.strictObject({
  expectedLibraryId: z
    .string()
    .min(1)
    .max(100)
    .refine((s) => !!s.trim()),
  requestId: z
    .string()
    .min(1)
    .max(100)
    .refine((s) => !!s.trim()),
  plan: plan,
  previewHash: z.string().regex(/^[a-f0-9]{64}$/),
});
const shiwen_plan_update = z.strictObject({
  expectedLibraryId: z
    .string()
    .min(1)
    .max(100)
    .refine((s) => !!s.trim()),
  requestId: z
    .string()
    .min(1)
    .max(100)
    .refine((s) => !!s.trim()),
  year: z.number().int().min(1900).max(9999),
  revision: z.number().int().min(1).max(2147483647),
  reason: z
    .string()
    .min(1)
    .max(500)
    .refine((s) => !!s.trim()),
  operations: z.array(operation).min(1).max(60),
});
const shiwen_plan_progress = z.strictObject({
  expectedLibraryId: z
    .string()
    .min(1)
    .max(100)
    .refine((s) => !!s.trim()),
  requestId: z
    .string()
    .min(1)
    .max(100)
    .refine((s) => !!s.trim()),
  year: z.number().int().min(1900).max(9999),
  revision: z.number().int().min(1).max(2147483647),
  reason: z
    .string()
    .min(1)
    .max(500)
    .refine((s) => !!s.trim()),
  action: progress,
});
const shiwen_plan_history = z.strictObject({
  expectedLibraryId: z
    .string()
    .min(1)
    .max(100)
    .refine((s) => !!s.trim()),
  year: z.number().int().min(1900).max(9999),
  revision: z.number().int().min(1).max(2147483647).optional(),
  month: z
    .string()
    .regex(/^(19|[2-9][0-9])[0-9]{2}-(0[1-9]|1[0-2])$/)
    .optional(),
  cursor: z
    .string()
    .min(1)
    .max(400)
    .refine((s) => !!s.trim())
    .optional(),
  limit: z.number().int().min(1).max(50).optional(),
  entryRevision: z.number().int().min(1).max(2147483647).optional(),
});
export const planTools = {
  shiwen_plan_list: {
    plan: true,
    schema: shiwen_plan_list,
    permission: 'read',
    requiresRead: true,
    description: 'List years and the current library month',
  },
  shiwen_plan_read: {
    plan: true,
    schema: shiwen_plan_read,
    permission: 'read',
    requiresRead: true,
    description: 'Read year, month, home, evidence or export. Use export before replacing an object',
  },
  shiwen_plan_preview: {
    plan: true,
    schema: shiwen_plan_preview,
    permission: 'read',
    requiresRead: true,
    description: 'Validate a new plan and its source versions without writing',
  },
  shiwen_plan_create: {
    plan: true,
    schema: shiwen_plan_create,
    permission: 'create',
    requiresRead: true,
    description: 'Create an absent year with the exact previewed plan and previewHash',
  },
  shiwen_plan_update: {
    plan: true,
    schema: shiwen_plan_update,
    permission: 'update',
    requiresRead: true,
    description: 'Apply ordered changes to one revision. Supply complete objects for put operations',
  },
  shiwen_plan_progress: {
    plan: true,
    schema: shiwen_plan_progress,
    permission: 'update',
    requiresRead: true,
    description: 'Record only explicitly requested progress, exclusions or corrections',
  },
  shiwen_plan_history: {
    plan: true,
    schema: shiwen_plan_history,
    permission: 'read',
    requiresRead: true,
    description: 'Read plan changes newest first. Use entryRevision for details',
  },
};
