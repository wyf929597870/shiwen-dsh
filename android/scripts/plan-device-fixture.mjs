// Bundled only in the instrumentation APK. Uses the production web plan client against isolated Room.
import { phonePlans } from '../web/plans.mjs';
window.exercisePlans = async (libraryId, phase) => {
  const local = async (method, args) => {
    if (method !== 'workspacePlans') throw Error(method);
    const result = JSON.parse(window.PlanFixture.invoke(JSON.stringify(args)));
    if (result.failure) throw Error(result.failure);
    return { result };
  };
  const rpc = (name, args = {}) =>
    phonePlans(local, libraryId, 'shiwen_plan_' + name, { expectedLibraryId: libraryId, ...args });
  const year = 2034,
    month = '2034-02';
  const read = () => rpc('read', { year, view: 'month', month });
  if (phase === 'create') {
    const plan = {
      year,
      formatVersion: 1,
      timeZone: 'Asia/Shanghai',
      theme: 'Phone',
      directions: [],
      outcomes: [],
      sources: [],
      milestones: [],
      goals: [],
      months: [],
    };
    const { previewHash } = await rpc('preview', { plan });
    await rpc('create', { plan, previewHash, requestId: 'create-test' });
    const goal = (metric) => ({ key: metric, title: metric, metric, target: 20, unit: '次', state: 'open' });
    await rpc('update', {
      year,
      revision: 1,
      requestId: 'annual-edit',
      reason: 'annual',
      operations: [
        { op: 'setOverview', theme: 'Phone edited' },
        { op: 'putGoal', value: goal('freewrite') },
        { op: 'putGoal', value: goal('exercise') },
      ],
    });
    await rpc('update', {
      year,
      revision: 2,
      requestId: 'monthly-edit',
      reason: 'monthly',
      operations: [
        { op: 'setMonth', month, focus: 'On phone' },
        {
          op: 'putItem',
          month,
          value: {
            key: 'entry',
            title: 'Freewrite',
            goalKey: 'freewrite',
            basis: 'planned',
            target: 3,
            state: 'open',
          },
        },
      ],
    });
    await rpc('progress', {
      year,
      revision: 3,
      requestId: 'manual',
      reason: 'adjust',
      action: { op: 'adjust', goalKey: 'freewrite', month, delta: 1 },
    });
  }
  if (phase === 'edit') {
    const row = await read();
    await rpc('update', {
      year,
      revision: row.revision,
      requestId: 'test-paired-update',
      reason: 'edit',
      operations: [{ op: 'setMonth', month, focus: 'Second phone edit' }],
    });
  }
  const row = await read();
  const annual = await rpc('read', { year, view: 'year' });
  return {
    theme: annual.theme,
    focus: row.focus,
    actual: row.actual,
    count: row.items.length,
    revision: row.revision,
  };
};
