import React from 'react';

function dateLabel(value, language) {
  if (typeof value !== 'string' || !value) return null;
  const dayOnly = /^\d{4}-\d{2}-\d{2}$/.test(value);
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  const label = date.toLocaleDateString(language, {
    year: 'numeric', month: 'short', day: 'numeric', ...(dayOnly && {timeZone: 'UTC'})
  });
  return {value, label};
}

export function RecordByline({record, kindLabel, originLabel, collected, language, t}) {
  const meta = record.importInfo?.metadata ?? {};
  const names = [meta.author ?? meta.authors].flat().filter(name => typeof name === 'string' && name.trim());
  const url = URL.canParse(record.url) ? new URL(record.url) : null;
  const link = url && ['https:', 'http:'].includes(url.protocol) ? url : null;
  const source = typeof meta.source === 'string' && meta.source.trim() && !URL.canParse(meta.source) ? meta.source : null;
  const created = (collected && dateLabel(meta.captured, language)) || dateLabel(record.created, language);
  const updated = dateLabel(record.updated, language);
  const contentDay = (record.importInfo || record.dateInfo) && dateLabel(record.contentDay, language);
  return <p className="sw-record-byline">
    <span>{kindLabel}</span>
    {names.length > 0 && <span>{t('作者', 'Author')} {names.join(t('、', ', '))}</span>}
    {originLabel && <span>{t('作者来源', 'Authorship')} {originLabel}</span>}
    {source && <span>{t('来源', 'Source')} {source}</span>}
    {link && <a href={link.href} target="_blank" rel="noopener noreferrer" title={link.href}>{t('原文', 'Original')} ↗ {link.host}</a>}
    {!link && record.url && <span>{t('链接', 'Link')} {record.url}</span>}
    {contentDay && contentDay.label !== created?.label && <span>{t('内容日期', 'Content date')} <time dateTime={contentDay.value} title={contentDay.value}>{contentDay.label}</time></span>}
    {created && <span>{collected ? t('收藏于', 'Collected') : t('创建于', 'Created')} <time dateTime={created.value} title={created.value}>{created.label}</time></span>}
    {updated && <span>{t('更新于', 'Updated')} <time dateTime={updated.value} title={updated.value}>{updated.label}</time></span>}
  </p>;
}
