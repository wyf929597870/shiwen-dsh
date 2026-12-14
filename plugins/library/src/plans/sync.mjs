import { planRequests } from '../../../../contracts/mobile/v1/plans.mjs';
import { fail } from '../../../../contracts/mobile/v1/schema.mjs';
export function planSync(service, action, request) {
  const parsed = planRequests[action].safeParse(request);
  if (!parsed.success) fail('VALIDATION_ERROR');
  const { libraryId, deviceId, operation, year, revision, statsVersion } = parsed.data;
  if (action === 'planApply') {
    if (operation.args.expectedLibraryId !== libraryId) fail('LIBRARY_MISMATCH');
    try {
      if (operation.method === 'create') return service.createFromPhone(operation.args, 'phone:' + deviceId);
      return service.call('shiwen_plan_' + operation.method, operation.args, 'phone:' + deviceId);
    } catch (e) {
      if (!e.code || !e.status) throw e;
      return {
        status: 'conflict',
        code: e.code,
        message: e.message,
        currentRevision: e.currentRevision ?? null,
      };
    }
  }
  if (action === 'planHeads') {
    const items = [];
    let list, cursor;
    do {
      list = service.call('shiwen_plan_list', { expectedLibraryId: libraryId, cursor, limit: 50 });
      for (const head of list.items)
        items.push({ ...head, statsVersion: service.snapshot(service.load(head.year)).statsVersion });
      cursor = list.nextCursor;
    } while (cursor);
    return { items, timeZone: list.timeZone };
  }
  const data = service.load(year);
  if (!data || revision !== data.revision) fail('REVISION_CONFLICT');
  const { evidence, ...snapshot } = service.snapshot(data);
  if (snapshot.statsVersion !== statsVersion) fail('REVISION_CONFLICT');
  return JSON.parse(
    JSON.stringify({
      ...snapshot,
      plan: data.p,
      facts: data.facts.filter((f) => f.active),
      evidence: Object.fromEntries(evidence),
    }),
  );
}
