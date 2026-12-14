import { z } from 'zod';
import { planTools } from '../../../integration/plans.mjs';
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
    operation: z.discriminatedUnion(
      'method',
      ['update', 'progress'].map((method) =>
        z.strictObject({ method: z.literal(method), args: planTools['shiwen_plan_' + method].schema }),
      ),
    ),
  }),
};
