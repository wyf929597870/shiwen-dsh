import React, {createContext, useContext, useEffect, useState} from 'react';

export const DockDocumentInfo = createContext(false);

export function DocumentInfoButton({drawer, t}) {
  const docked = useContext(DockDocumentInfo);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    if (!docked || !drawer.current) return;
    const panel = drawer.current;
    const sync = () => setExpanded(panel.open);
    sync();
    panel.addEventListener('toggle', sync);
    return () => panel.removeEventListener('toggle', sync);
  });
  function toggle() {
    const panel = drawer.current;
    if (!panel) return;
    if (!docked) panel.showModal();
    else if (panel.open) panel.close();
    else panel.show();
  }
  return <button className="sw-info-trigger" type="button" aria-haspopup={docked ? undefined : 'dialog'}
    aria-expanded={docked ? expanded : undefined} onClick={toggle}>{t('信息', 'Info')}</button>;
}

function CopyRecordLink({record, t}) {
  const [status, setStatus] = useState('');
  const label = (record.title || t('未命名', 'Untitled')).replace(/\s+/g, ' ').replace(/[\\[\]*_`~<&]/g, '\\$&');
  const markdown = `[${label}](record:${record.id})`;
  async function copy() {
    try {
      await navigator.clipboard.writeText(markdown);
      setStatus('copied');
    } catch {
      setStatus('manual');
    }
  }
  return <div>
    <button type="button" onClick={copy}>{t('复制站内链接', 'Copy internal link')}</button>
    {status === 'copied' && <small role="status">{t('已复制', 'Copied')}</small>}
    {status === 'manual' && <label>{t('请选中并复制链接', 'Select and copy the link')}
      <input readOnly value={markdown} onFocus={event => event.target.select()}/>
    </label>}
  </div>;
}

export function DocumentInfo({drawer, t, title, record, children}) {
  const docked = useContext(DockDocumentInfo);
  const label = t('资料信息', 'Document information');
  return <dialog ref={drawer} className="sw-document-info" data-docked={docked || undefined} aria-label={label}
    onKeyDown={event => {
      if (docked && event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault();
        event.stopPropagation();
        drawer.current.close();
      }
    }}
    onCancel={event => {
      event.preventDefault();
      event.stopPropagation();
      drawer.current.close();
    }}
    onClick={event => {
      if (event.target !== event.currentTarget) return;
      const {left, right, top, bottom} = event.currentTarget.getBoundingClientRect();
      if (event.clientX < left || event.clientX >= right || event.clientY < top || event.clientY >= bottom) {
        drawer.current.close();
      }
    }}>
    <header className="sw-info-heading">
      <strong>{label}</strong>
      <button type="button" onClick={() => drawer.current.close()}>{t('关闭', 'Close')}</button>
    </header>
    <div className="sw-info-content">
      {title && <p className="sw-info-title">{title}</p>}
      {record?.id && !record.deleted && <CopyRecordLink key={record.id} record={record} t={t}/>}
      {children}
    </div>
  </dialog>;
}
