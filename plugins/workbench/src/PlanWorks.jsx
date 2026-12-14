import React, { useState, useRef, useLayoutEffect } from 'react';
import { hash } from '../../library/src/assist/hash-browser.mjs';
import { Picker } from './PlanImport.jsx';
import { newKey } from './plan-import.mjs';

function externalKey(link, title) {
  // Keep short links compatible with confirmations saved before the picker.
  if (link && link.length <= 100) return link;
  return link
    ? 'url:' + hash(link)
    : 'title:' + hash(title.normalize('NFKC').toLowerCase().replace(/\s+/gu, ''));
}

export function PlanWorks({
  g,
  i,
  candidates,
  period,
  month,
  source,
  save,
  t,
  phone,
  standalone,
  rpc,
  libraryId,
  busy,
}) {
  const essay = g.metric === 'essay';
  const allowed = g.state !== 'dropped' && i?.state !== 'dropped';
  const [external, setExternal] = useState(false);
  const [selected, select] = useState(null);
  const [expanded, expand] = useState(false);
  const [query, search] = useState('');
  const [title, name] = useState('');
  const [link, url] = useState('');
  const [actual, setMonth] = useState(period || month);
  const panel = useRef(null);
  useLayoutEffect(() => {
    if (selected || external) {
      const section = panel.current.closest('[role=dialog]');
      if (section) section.scrollTop = 0;
    }
  }, [selected, external]);
  const [problem, warn] = useState('');
  const matches = candidates.filter((e) =>
    (e.label || '').toLowerCase().includes(query.trim().toLowerCase()),
  );
  const label = (e) => e.label || t('未命名作品', 'Untitled');
  const year = month.slice(0, 4);
  const choose = (row, workMonth) => {
    warn('');
    select(row);
    setMonth(period || workMonth || month);
  };
  function submit(event) {
    event.preventDefault();
    if (!allowed || busy || (!external && !selected)) return;
    const text = external ? title.trim() : selected.title;
    const href = external ? link.trim() : '';
    if (!text) return warn(t('请填写标题', 'Enter a title'));
    if (href) {
      try {
        if (!/^https?:\/\//i.test(href) || !new URL(href).hostname) throw Error();
      } catch {
        return warn(t('请填写完整的 http 或 https 链接', 'Enter a full HTTP or HTTPS URL'));
      }
    }
    warn('');
    save(
      {
        op: 'confirm',
        goalKey: g.key,
        ...(i && { itemKey: i.key }),
        month: actual,
        label: text,
        evidenceKey: external ? externalKey(href, text) : selected.id,
        ...(external ? (href ? { note: href } : {}) : { source: selected }),
      },
      t('确认计入', 'Count toward') + ' · ' + g.title,
    );
  }
  return (
    <div className="pl-works" ref={panel}>
      {allowed && (
        <div className="pl-tabs pl-work-tabs" role="group" aria-label={t('作品来源', 'Work source')}>
          <button
            disabled={busy}
            aria-pressed={!external}
            onClick={() => {
              setExternal(false);
              warn('');
            }}
          >
            {essay ? t('关联拾文文章', 'Shiwen articles') : t('关联拾文札记', 'Shiwen reflections')}
          </button>
          <button
            disabled={busy}
            aria-pressed={external}
            onClick={() => {
              setExternal(true);
              warn('');
            }}
          >
            {essay ? t('登记外部文章', 'External article') : t('登记外部札记', 'External reflection')}
          </button>
        </div>
      )}
      {!external && !selected && (
        <>
          <p>
            {essay
              ? t('选择已独立完成并发表的文章。', 'Choose an independently written and published article.')
              : t(
                  '选择已独立成篇的读书笔记或札记文章。仅有摘录的笔记不会列出。',
                  'Choose an independent reading reflection or article. Excerpts alone are excluded.',
                )}
          </p>
          {candidates.length > 8 && (
            <input
              type="search"
              aria-label={t('筛选作品', 'Filter works')}
              placeholder={t('按标题筛选', 'Filter by title')}
              value={query}
              onChange={(e) => search(e.target.value)}
            />
          )}
          {!matches.length && (
            <p>
              {query
                ? t('没有匹配的作品', 'No matches')
                : t('这个时段没有待确认的作品。', 'No candidates for this period.')}
            </p>
          )}
          {matches.slice(0, expanded ? undefined : 8).map((e) => (
            <div key={e.sourceId} className="pl-entry pl-work">
              <div className="pl-copy">
                <button onClick={() => source({ id: e.sourceId })}>{label(e)}</button>
                <small>
                  {e.day} · {e.metric === 'reflection' ? t('读书笔记', 'Reading note') : t('文章', 'Article')}
                </small>
              </div>
              {allowed && (
                <button
                  onClick={() =>
                    choose(
                      {
                        key: newKey(),
                        type: 'record',
                        id: e.sourceId,
                        title: label(e).slice(0, 200),
                        revision: e.revision,
                      },
                      e.month,
                    )
                  }
                >
                  {t('选择', 'Select')}
                </button>
              )}
            </div>
          ))}
          {!expanded && matches.length > 8 && (
            <button onClick={() => expand(true)}>{t('展开全部', 'Show all')}</button>
          )}
          {allowed && !phone && (
            <details>
              <summary>{t('在资料库中查找其他作品', 'Find other works in the library')}</summary>
              <Picker
                {...{ rpc, libraryId, t }}
                onPick={({ kind, ...row }) => {
                  if (kind !== 'article' && (essay || kind !== 'reading_note'))
                    return warn(
                      essay
                        ? t('请选择文章', 'Select an article')
                        : t('请选择读书笔记或文章', 'Select a reading note or article'),
                    );
                  choose({ ...row, title: row.title.slice(0, 200) });
                }}
              />
            </details>
          )}
        </>
      )}
      {allowed && (external || selected) && (
        <form key={external ? 'external' : selected.id} onSubmit={submit}>
          {external ? (
            <>
              <label>
                {essay ? t('文章标题', 'Article title') : t('札记标题', 'Reflection title')}
                <input required maxLength={200} value={title} onChange={(e) => name(e.target.value)} />
              </label>
              <label>
                {t('作品链接（选填）', 'Link (optional)')}
                <input
                  type="url"
                  placeholder="https://"
                  maxLength={2000}
                  value={link}
                  onChange={(e) => url(e.target.value)}
                />
              </label>
              <small>
                {t(
                  '未填链接时，同一目标下的同名作品只计一次。',
                  'Without a link, identical titles count once per goal.',
                )}
              </small>
            </>
          ) : (
            <div className="pl-line">
              <strong>{selected.title}</strong>
              <button type="button" onClick={() => choose(null)}>
                {t('重新选择', 'Change selection')}
              </button>
            </div>
          )}
          <label>
            {t('计入月份', 'Month to count')}
            <input
              type="month"
              required
              min={year + '-01'}
              max={year + '-12'}
              value={actual}
              onChange={(e) => setMonth(e.target.value)}
            />
          </label>
          <label>
            <input type="checkbox" required />
            {essay
              ? t('已独立完成并发表', 'Independently written and published')
              : t('已独立成篇', 'Independent reflection')}
          </label>
          <small>
            {t(
              '只更新计划进度，不会修改或发布原文。',
              'Only updates progress. Nothing is edited or published.',
            )}
          </small>
          <button className="pl-primary" disabled={busy}>
            {phone && !standalone ? t('确认并待同步', 'Confirm and queue') : t('确认计入', 'Confirm')} · +1{' '}
            {g.unit}
          </button>
        </form>
      )}
      {problem && <p role="alert">{problem}</p>}
    </div>
  );
}
