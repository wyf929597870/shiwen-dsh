import React, { useState } from 'react';
import { extract, importChanges, newKey } from './plan-import.mjs';
export function Picker({ rpc, libraryId, t, onPick }) {
  const [query, set] = useState(''),
    [items, show] = useState([]),
    [error, fail] = useState(''),
    [offset, next] = useState(null);
  async function search(start) {
    try {
      const r = await rpc('explorationRecordSearch', { expectedLibraryId: libraryId, query, offset: start });
      show(start ? [...items, ...r.items] : r.items);
      next(r.nextOffset);
      fail('');
    } catch (e) {
      fail(e.message);
    }
  }
  return (
    <div>
      <div className="pl-line">
        <input
          aria-label={t('搜索资料', 'Search records')}
          placeholder={t('输入标题或关键词', 'Search records')}
          value={query}
          onChange={(e) => set(e.target.value)}
        />
        <button type="button" onClick={() => search(0)}>
          {t('搜索', 'Search')}
        </button>
      </div>
      {items.map((i) => (
        <button
          type="button"
          key={i.id}
          onClick={() =>
            onPick({
              key: newKey(),
              type: 'record',
              id: i.id,
              revision: i.revision,
              title: i.title || i.excerpt.slice(0, 60) || '—',
              kind: i.kind,
            })
          }
        >
          {i.title || i.excerpt.slice(0, 60)} · {i.day}
        </button>
      ))}
      {offset != null && (
        <button type="button" onClick={() => search(offset)}>
          {t('更多', 'More')}
        </button>
      )}
      {error}
    </div>
  );
}
export function PlanImport({ rpc, t, libraryId, plan, save, busy }) {
  const [records, set] = useState([]),
    [rows, show] = useState(null),
    [error, fail] = useState(''),
    [ops, preview] = useState(null);
  async function scan() {
    try {
      const docs = await Promise.all(
        records.map((r) => rpc('planMaterial', { expectedLibraryId: libraryId, id: r.id })),
      );
      const list = extract(docs, plan.year);
      if (
        list.some((r) => r.month) &&
        !list.some((r) => r.metric === 'book' && r.target) &&
        !plan.goals.some((g) => g.metric === 'book')
      )
        list.unshift({
          metric: 'book',
          title: t('阅读', 'Reading'),
          key: newKey(),
          target: '',
          sources: docs,
          suggested: true,
          manual: true,
        });
      show(list);
      fail('');
    } catch (e) {
      fail(e.message);
    }
  }
  return (
    <div>
      {!rows ? (
        <>
          <Picker
            {...{ rpc, t, libraryId }}
            onPick={(i) => set((old) => [...old.filter((r) => r.id !== i.id), i])}
          />
          {records.map((r) => (
            <button key={r.id} onClick={() => set(records.filter((x) => x !== r))}>
              {r.title} ×
            </button>
          ))}
          <button disabled={!records.length} onClick={scan}>
            {t('只提取选中资料', 'Extract selected records')}
          </button>
        </>
      ) : (
        <>
          {rows.length === 0 && (
            <p>{t('没有识别到目标或书目，可手动添加。', 'No matches. Add a goal manually.')}</p>
          )}
          {rows.map((r, i) => {
            function update(k, v) {
              show(rows.map((x) => (x === r ? { ...x, [k]: v } : x)));
              preview(null);
            }
            return (
              <div className="pl-row" key={r.key}>
                <label>
                  <input
                    type="checkbox"
                    checked={!!r.selected}
                    onChange={(e) => update('selected', e.target.checked)}
                  />
                  {r.month}{' '}
                  {r.conflict
                    ? t('冲突 · 请核对', 'Conflict')
                    : r.manual
                      ? t('未安排', 'Unscheduled')
                      : r.suggested
                        ? t('推测建议', 'Suggested')
                        : t('明确写出', 'Explicit')}
                </label>
                <input value={r.title} onChange={(e) => update('title', e.target.value)} />
                {r.target != null && (
                  <input
                    type="number"
                    min="1"
                    value={r.target}
                    onChange={(e) => update('target', e.target.value)}
                  />
                )}
                <small>{r.original}</small>
              </div>
            );
          })}
          <button
            disabled={!rows.some((r) => r.selected)}
            onClick={() => {
              try {
                const chosen = rows.filter((r) => r.selected);
                if (chosen.some((r) => r.target != null && !+r.target))
                  throw Error(t('请填写目标', 'Enter a target'));
                preview(importChanges(plan, chosen));
                fail('');
              } catch (e) {
                fail(e.message);
              }
            }}
          >
            {t('核对变更', 'Review changes')}
          </button>
          {ops && (
            <>
              <ol>
                {ops.map(({ op, month, value }, i) => (
                  <li key={i}>
                    {month} {value.title} {plan.goals.find((g) => g.key === value.key)?.target ?? '＋'} →{' '}
                    {value.target ?? t('新增关联', 'Link')}
                    {value.unit}
                  </li>
                ))}
              </ol>
              <button disabled={busy || !ops.length} onClick={() => save(ops, t('从资料生成', 'Import'))}>
                {t('确认导入', 'Import selected')}
              </button>
            </>
          )}
        </>
      )}
      <p role="alert">{error}</p>
    </div>
  );
}
