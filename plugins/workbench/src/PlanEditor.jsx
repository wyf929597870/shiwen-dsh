import React, { useState } from 'react';
import { metrics, newKey } from './plan-import.mjs';
import { Picker } from './PlanImport.jsx';
export function PlanEditor({ edit, plan, month, t, save, busy, rpc, libraryId, phone, standalone }) {
  const { type, row = {}, operation } = edit;
  const [v, set] = useState(() => ({ ...row, month, reason: '', ...edit.defaults })),
    [source, pick] = useState(edit.defaults?.source ?? null);
  const [manualId] = useState(newKey);
  const fixedBook = type === 'Confirm' && !!edit.defaults?.evidenceKey;
  const goal = plan.goals.find((g) => g.key === v.goalKey);
  const metric = type === 'Goal' ? v.metric : goal?.metric;
  const units = metrics[metric]?.[2];
  const change = (key, val) => set({ ...v, [key]: val });
  const input = (key, title, kind = 'text', required = true, options = {}) => (
    <label>
      {title}
      <input
        {...options}
        type={kind}
        required={required}
        value={v[key] ?? ''}
        onChange={(e) => change(key, kind === 'number' && e.target.value ? +e.target.value : e.target.value)}
      />
    </label>
  );
  const select = (key, title, list, optional = false) => (
    <label>
      {title}
      <select required={!optional} value={v[key] ?? ''} onChange={(e) => change(key, e.target.value)}>
        <option value="">{optional ? '—' : t('请选择', 'Choose')}</option>
        {list.map(([k, title]) => (
          <option key={k} value={k}>
            {title}
          </option>
        ))}
      </select>
    </label>
  );
  const bookFields = (
    <>
      {input('bookTitle', t('书名', 'Book title'))}
      {input('author', t('作者', 'Author'), 'text', false)}
      {input('genre', t('类别', 'Genre'), 'text', false)}
      {input('difficulty', t('难度 1–5', 'Difficulty 1–5'), 'number', false, { min: 1, max: 5 })}
    </>
  );
  const sourcePicker = (
    <>
      {!phone && !source && <Picker {...{ rpc, libraryId, t }} onPick={({ kind, ...s }) => pick(s)} />}
      {source && (
        <button type="button" onClick={() => pick(null)}>
          {source.title} ×
        </button>
      )}
    </>
  );
  const quantity = ['Goal', 'Item'].includes(type) && metric !== 'qualitative';
  const usesDate = ['Confirm', 'Adjust', 'Move'].includes(type);
  const reasonRequired =
    ['Move', 'Swap', 'Adjust'].includes(type) || !!row.key || operation?.state === 'dropped';
  function submit(e) {
    e.preventDefault();
    const reason = v.reason.trim() || edit.label;
    const book = {
      title: v.bookTitle,
      ...(v.author && { author: v.author }),
      ...(v.genre && { genre: v.genre }),
      ...(v.difficulty && { difficulty: v.difficulty }),
    };
    const key = row.key || manualId;
    if (operation) return save([operation], reason);
    if (type === 'Source') return save([{ op: 'putSource', value: source }], reason);
    if (type === 'Overview')
      return save(
        [{ op: 'setOverview', theme: v.theme || '', readingPolicy: v.readingPolicy || '' }],
        reason,
      );
    if (type === 'Month')
      return save(
        [{ op: 'setMonth', month, focus: v.focus || '', selectionHint: v.selectionHint || '' }],
        reason,
      );
    if (type === 'Move') return save([{ op: 'moveItem', key, month: v.month }], reason);
    if (type === 'Swap') return save([{ op: 'swapBook', key, book }], reason);
    if (type === 'Adjust')
      return save(
        {
          op: v.goalKey ? 'adjust' : 'adjustItem',
          month: v.month,
          delta: v.delta,
          ...(v.goalKey && { goalKey: v.goalKey }),
          ...(v.itemKey && { itemKey: v.itemKey }),
        },
        reason,
      );
    if (type === 'Confirm')
      return save(
        {
          op: 'confirm',
          goalKey: v.goalKey,
          month: v.month,
          ...(v.itemKey && { itemKey: v.itemKey }),
          label: source?.title || v.label,
          evidenceKey: source?.id || v.evidenceKey || manualId,
          ...(source && { source }),
        },
        reason,
      );
    const value = { ...row, key };
    if (type === 'Outcome') value.text = v.text;
    else value.title = v.title;
    if (['Goal', 'Item', 'Milestone'].includes(type)) value.state ??= 'open';
    if (type !== 'Outcome') value.note = v.note || '';
    if (['Goal', 'Outcome', 'Milestone'].includes(type)) {
      if (v.directionKey) value.directionKey = v.directionKey;
      else delete value.directionKey;
    }
    if (type === 'Goal') Object.assign(value, { metric, approximate: !!v.approximate });
    if (type === 'Milestone') Object.assign(value, { fromMonth: v.fromMonth, toMonth: v.toMonth });
    if (type === 'Item') {
      value.basis = v.basis || 'planned';
      if (v.goalKey) value.goalKey = v.goalKey;
      if (metric === 'book') {
        value.book = row.book || book;
        value.title = v.title || '阅读《' + value.book.title + '》';
      }
    }
    if (quantity) {
      if (v.target || (metric === 'book' && type === 'Item')) {
        value.target = type === 'Item' && metric === 'book' ? 1 : v.target;
        if (!goal) value.unit = units || v.unit;
      } else {
        delete value.target;
        delete value.unit;
      }
    }
    if (v.sourceKeys) value.sourceKeys = v.sourceKeys;
    save([{ op: 'put' + type, value, ...(type === 'Item' && { month }) }], reason);
  }
  return (
    <form onSubmit={submit}>
      {type === 'Overview' && (
        <>
          {input('theme', t('年度主题', 'Theme'), 'text', false)}
          {input('readingPolicy', t('阅读建议', 'Reading policy'), 'text', false)}
        </>
      )}
      {type === 'Month' && (
        <>
          {input('focus', t('本月方向', 'Focus'), 'text', false)}
          {input('selectionHint', t('选书提示', 'Selection hint'), 'text', false)}
        </>
      )}
      {type === 'Outcome' && input('text', t('优先成果', 'Outcome'))}
      {['Direction', 'Milestone', 'Goal', 'Item'].includes(type) &&
        input('title', t('标题', 'Title'), 'text', !(type === 'Item' && metric === 'book'))}
      {['Goal', 'Outcome', 'Milestone'].includes(type) &&
        select(
          'directionKey',
          t('方向', 'Direction'),
          plan.directions.map((r) => [r.key, r.title]),
          type !== 'Outcome',
        )}
      {type === 'Goal' &&
        !row.key &&
        select(
          'metric',
          t('计数方式', 'Metric'),
          Object.entries(metrics).map(([k, [a, b]]) => [k, t(a, b)]),
        )}
      {type === 'Item' && (
        <>
          {!row.key &&
            select(
              'goalKey',
              t('关联年度目标 · 留空仅此月', 'Annual goal · optional'),
              plan.goals.map((r) => [r.key, r.title]),
              true,
            )}
          <label>
            <input
              type="checkbox"
              checked={v.basis === 'suggested'}
              onChange={(e) => change('basis', e.target.checked ? 'suggested' : 'planned')}
            />
            {t('仅建议', 'Suggested')}
          </label>
        </>
      )}
      {quantity && !(metric === 'book' && type === 'Item') && (
        <>
          {input('target', t('目标值', 'Target') + (units ? ' · ' + units : ''), 'number', !!metric, {
            min: 1,
            max: 1000000,
          })}
          {!units && input('unit', t('单位', 'Unit'), 'text', !!v.target, { readOnly: !!row.unit })}
        </>
      )}
      {type === 'Goal' && quantity && (
        <label>
          <input
            type="checkbox"
            checked={!!v.approximate}
            onChange={(e) => change('approximate', e.target.checked)}
          />
          {t('约数', 'Approximate')}
        </label>
      )}
      {type === 'Milestone' && (
        <>
          {input('fromMonth', t('起始月', 'From'), 'number', true, { min: 1, max: 12 })}
          {input('toMonth', t('结束月', 'To'), 'number', true, { min: 1, max: 12 })}
        </>
      )}
      {(type === 'Swap' || (type === 'Item' && metric === 'book' && !row.key)) && bookFields}
      {usesDate &&
        input(
          'month',
          type === 'Move' ? t('移至', 'Move to') : t('实际月份', 'Actual month'),
          'month',
          true,
          { min: plan.year + '-01', max: plan.year + '-12' },
        )}
      {type === 'Adjust' &&
        input('delta', t('调整次数 · 可填负数', 'Adjustment · may be negative'), 'number', true, {
          min: -100000,
          max: 100000,
        })}
      {type === 'Source' && sourcePicker}
      {type === 'Confirm' && (
        <>
          {!fixedBook && sourcePicker}
          <p>
            {v.month} · {goal?.title} +1 {goal?.unit}。
            {t(
              '只更新计划进度，不会修改或发布原文。',
              'Only updates progress. Nothing is edited or published.',
            )}
          </p>
          {!source && (
            <>
              {input('label', t('完成内容', 'Completed work'))}
              {!fixedBook &&
                metric !== 'book' &&
                input('evidenceKey', t('问题名称或链接', 'Question name or URL'), 'text', true, {
                  maxLength: 100,
                })}
            </>
          )}
          <label>
            <input type="checkbox" required />
            {
              {
                essay: t('已独立完成并发表', 'Independently written and published'),
                book: t('已读完', 'Finished reading'),
                reflection: t('已独立成篇', 'Independent reflection'),
                inquiry: t('已深入研究', 'Researched in depth'),
              }[metric]
            }
          </label>
        </>
      )}
      {['Goal', 'Item', 'Direction', 'Milestone'].includes(type) &&
        input('note', t('说明', 'Note'), 'text', false)}
      {['Goal', 'Item', 'Milestone'].includes(type) &&
        plan.sources.map((s) => (
          <label key={s.key}>
            <input
              type="checkbox"
              checked={!!v.sourceKeys?.includes(s.key)}
              onChange={(e) =>
                change(
                  'sourceKeys',
                  e.target.checked
                    ? [...(v.sourceKeys || []), s.key]
                    : v.sourceKeys.filter((k) => k !== s.key),
                )
              }
            />
            {s.title}
          </label>
        ))}
      {type !== 'Confirm' &&
        input('reason', t('调整原因', 'Reason'), 'text', reasonRequired, { maxLength: 500 })}
      <button className="pl-primary" disabled={busy || (type === 'Source' && !source)}>
        {phone && !standalone ? t('保存到待同步', 'Queue change') : t('保存', 'Save')}
      </button>
    </form>
  );
}
