import { z } from 'zod';
import { planTools, progress } from '../../../integration/plans.mjs';
const binding = {
  libraryId: z.string().min(1),
  epoch: z.string().min(1),
  deviceId: z.string().min(1).max(100),
};
export const planRequests = {
  planHeads: z.strictObject(binding),
  planPage: z.strictObject({
    ...binding,
    year: z.number().int().min(1900).max(9999),
    revision: z.number().int().positive(),
    statsVersion: z.string().regex(/^[a-f0-9]{64}$/),
  }),
  planApply: z.strictObject({
    ...binding,
    operation: z.discriminatedUnion('method', [
      z.strictObject({
        method: z.literal('create'),
        args: planTools.shiwen_plan_create.schema.omit({ previewHash: true }).extend({
          actions: z.array(progress).max(10000).optional(),
          sourceLibraryId: z.string().uuid().optional(),
        }),
      }),
      ...['update', 'progress'].map((method) =>
        z.strictObject({ method: z.literal(method), args: planTools['shiwen_plan_' + method].schema }),
      ),
    ]),
  }),
};
