import React,{useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {capturePassage,clearPassages,paintPassages} from './highlight-passages.mjs';

export function CollectionHighlights({toolbarSlot,recordId,libraryId,bodyRef,rpc,newId,t}) {
  const [rows,setRows]=useState(null),[selection,setSelection]=useState(null),[positions,setPositions]=useState(new Map());
  const [panel,setPanel]=useState(null),[draft,setDraft]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const [reload,setReload]=useState(0);
  const dialog=useRef(null),saving=useRef(false),selectionRef=useRef(null),pending=useRef(null);
  useEffect(()=>{
    let live=true;
    rpc('highlightList',{recordId,expectedLibraryId:libraryId}).then(items=>{if(live)setRows(previous=>previous?.length===items.length && items.every((item,i)=>previous[i].id===item.id && previous[i].version===item.version)?previous:items);})
      .catch(e=>{if(live)setError(e.message);});
    return ()=>{live=false;};
  },[rpc,libraryId,recordId,reload]);

  function edit(row) {setPanel({row});setDraft(row.note);setError('');}
  useEffect(()=>{
    const root=bodyRef.current;
    if (!root || !rows) return;
    const paint=()=>{
      observer.disconnect();
      setPositions(paintPassages(root,rows));
      observer.observe(root,{childList:true,subtree:true,characterData:true});
    };
    const observer=new MutationObserver(paint);
    paint();
    const update=()=>{
      const selected=window.getSelection();
      if (!selected?.rangeCount || selected.isCollapsed || !root.contains(selected.anchorNode) || !root.contains(selected.focusNode)) {
        selectionRef.current=null;setSelection(null);return;
      }
      const anchor=capturePassage(root,selected);
      selectionRef.current=anchor;
      if (!anchor) {setSelection(null);return;}
      const rect=selected.getRangeAt(0).getBoundingClientRect();
      setSelection({left:Math.max(8,Math.min(window.innerWidth-90,rect.left)),top:Math.max(8,Math.min(window.innerHeight-52,rect.top>55?rect.top-46:rect.bottom+6))});
    };
    const clicked=event=>{
      const mark=event.target.closest?.('mark[data-passage-ids]');
      if (!mark || !window.getSelection()?.isCollapsed) return;
      event.preventDefault();
      const ids=mark.dataset.passageIds.split(' ');
      if (ids.length===1) edit(rows.find(row=>row.id===ids[0]));
      else setPanel({ids});
    };
    update();
    document.addEventListener('selectionchange',update);
    document.addEventListener('scroll',update,true);
    root.addEventListener('click',clicked);
    return ()=>{observer.disconnect();document.removeEventListener('selectionchange',update);document.removeEventListener('scroll',update,true);root.removeEventListener('click',clicked);clearPassages(root);};
  },[bodyRef,rows]);
  useEffect(()=>{
    if (panel && !dialog.current.open) dialog.current.showModal();
    if (!panel && dialog.current.open) dialog.current.close();
  },[panel]);

  async function persist(row,expectedVersion=null,replay=null) {
    if (saving.current) return;
    saving.current=true;setBusy(true);setError('');
    try {
      const time=Math.max(Date.now(),Number(expectedVersion?.slice(0,13)||0)+1);
      const request=replay || {recordId,expectedLibraryId:libraryId,expectedVersion,row:{...row,version:time+'-'+newId()}};
      pending.current=request;
      const saved=await rpc('highlightSave',request);
      pending.current=null;
      setRows(items=>[...items.filter(r=>r.id!==saved.id),...(saved.deleted?[]:[saved])]);
      setPanel(null);setSelection(null);window.getSelection()?.removeAllRanges();
    } catch(e) {setError(e.message);}
    finally {saving.current=false;setBusy(false);}
  }
  function add() {
    const anchor=selectionRef.current;
    if (!anchor) return;
    if (anchor.quote.length>8192) {setError(t('每条划线最多 8192 个字符','Select up to 8192 characters'));return;}
    const existing=rows.find(row=>positions.get(row.id)===anchor.start && row.quote===anchor.quote);
    if (existing) {window.getSelection()?.removeAllRanges();edit(existing);return;}
    void persist({...anchor,id:newId(),recordId,note:'',deleted:false});
  }
  function jump(row) {
    dialog.current.close();
    setPanel(null);
    const mark=bodyRef.current?.querySelector('mark[data-passage-ids~="'+row.id+'"]');
    if (mark) {mark.focus({preventScroll:true});mark.scrollIntoView({block:'center'});}
  }
  const sorted=(rows||[]).filter(r=>!panel?.ids || panel.ids.includes(r.id)).sort((a,b)=>{
    const order=r=>positions.get(r.id)>=0?positions.get(r.id):Infinity;
    return order(a)-order(b)||a.start-b.start;
  });
  const problem=error&&<p role="alert">{error} {pending.current&&<button type="button" disabled={busy} onClick={()=>{const req=pending.current;void persist(req.row,req.expectedVersion,req);}}>{t('重试保存','Retry save')}</button>} <button type="button" onClick={()=>{pending.current=null;setError('');setPanel({});setReload(n=>n+1);}}>{t('重新读取','Reload')}</button></p>;
  return <div className="sw-highlights">
    {toolbarSlot&&createPortal(<button className="sw-highlight-entry" type="button" aria-haspopup="dialog" onClick={()=>{setPanel({});setReload(n=>n+1);}}>{t('本篇划线','Article highlights')}{rows?.length?' · '+rows.length:''}</button>,toolbarSlot)}
    {selection&&!panel&&<button type="button" className="sw-highlight-selection" style={selection} disabled={busy}
      onPointerDown={e=>e.preventDefault()} onMouseDown={e=>e.preventDefault()} onClick={add}>{t('划线','Highlight')}</button>}
    {!panel&&problem}
    <dialog ref={dialog} className="sw-highlight-dialog" aria-label={t('本篇划线','Article highlights')}
      onCancel={e=>{e.preventDefault();if(!busy)setPanel(null);}}>
      <header><strong>{panel?.row?t('划线想法','Highlight note'):t('本篇划线','Article highlights')}</strong>
        <button type="button" disabled={busy} onClick={()=>setPanel(null)}>{t('关闭','Close')}</button></header>
      {panel?.row?<><blockquote>{panel.row.quote}</blockquote><label>{t('我的想法','My note')}
        <textarea rows={4} maxLength={8192} value={draft} disabled={busy} onChange={e=>setDraft(e.target.value)}/></label>
        <footer><button type="button" disabled={busy} onClick={()=>persist({...panel.row,deleted:true},panel.row.version)}>{t('取消划线','Remove highlight')}</button>
        <button type="button" disabled={busy} onClick={()=>persist({...panel.row,note:draft},panel.row.version)}>{t('保存想法','Save note')}</button></footer></>:
        <>{!sorted.length&&<p>{rows?t('选中正文里的文字，就可以划线。','Select text in the article to highlight it.'):t('正在读取…','Loading…')}</p>}
        <ol>{sorted.map(row=><li key={row.id}><button className="sw-highlight-quote" type="button" onClick={()=>jump(row)} disabled={!(positions.get(row.id)>=0)}>{row.quote}</button>
          {positions.get(row.id)===-1&&<small>{t('原文已变化，暂时无法定位','Original passage could not be located')}</small>}
          {row.note&&<p>{row.note}</p>}<button type="button" onClick={()=>edit(row)}>{row.note?t('编辑想法','Edit note'):t('写想法','Add note')}</button></li>)}</ol></>}
      {panel&&problem}
    </dialog>
  </div>;
}
