import React,{useCallback,useEffect,useRef,useState} from 'react';

const selectable=m=>m.sourceKind!=='article'&&['current','moved'].includes(m.location.status);

function monday(date=new Date()) {
  const local=new Date(date);
  local.setDate(local.getDate()-(local.getDay()+6)%7);
  return [local.getFullYear(),String(local.getMonth()+1).padStart(2,'0'),String(local.getDate()).padStart(2,'0')].join('-');
}
function shift(week,days) {
  const date=new Date(week+'T12:00:00');
  date.setDate(date.getDate()+days);
  return monday(date);
}

export function WeeklyWriting({rpc,t,onArticle,libraryId}) {
  const [scope,setScope]=useState(libraryId),[error,setError]=useState(''),[retry,setRetry]=useState(0);
  const [current,setCurrent]=useState(monday),[history,setHistory]=useState(null);
  useEffect(()=>{
    let live=true;
    function refresh(){
      setCurrent(monday());
      if (!libraryId) rpc('themeContext').then(r=>{if(live){setScope(r.libraryId);setError('');}}).catch(e=>{if(live)setError(e.message);});
    }
    refresh();
    const timer=setInterval(()=>setCurrent(monday()),60000);
    window.addEventListener('focus',refresh);
    window.addEventListener('shiwen-library-updated',refresh);
    return ()=>{live=false;clearInterval(timer);window.removeEventListener('focus',refresh);window.removeEventListener('shiwen-library-updated',refresh);};
  },[rpc,libraryId,retry]);
  const week=history||current;
  if(error)return <p role="alert">{error} <button onClick={()=>setRetry(n=>n+1)}>{t('重试','Retry')}</button></p>;
  if(!scope)return null;
  return <Week key={scope+week} {...{rpc,t,onArticle,scope,week,current}} onWeek={value=>setHistory(value===current?null:value)}/>;
}

function Week({rpc,t,onArticle,scope,week,current,onWeek}) {
  const key='shiwen-week-writing:'+scope+':'+week;
  const [draft,setDraft]=useState(()=>{try{return JSON.parse(localStorage.getItem(key))||{};}catch{return {};}});
  const [data,setData]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const [review,setReview]=useState(week!==current),[selected,setSelected]=useState([]),[notice,setNotice]=useState('');
  const active=useRef(false),locked=useRef(false),serial=useRef(0);
  const refresh=useCallback(async()=>{
    const token=++serial.current;
    try {
      const value=await rpc('themeWeekRead',{expectedLibraryId:scope,week});
      if(active.current&&token===serial.current){
        setData(value);
        const valid=new Set(value.theme?.members.filter(selectable).map(m=>m.id));
        setSelected(previous=>previous.filter(id=>valid.has(id)));
        setError('');
      }
    } catch(e){if(active.current&&token===serial.current)setError(e.message);}
  },[rpc,scope,week]);
  useEffect(()=>{
    active.current=true;refresh();
    const reload=()=>{if(!locked.current)refresh();};
    window.addEventListener('focus',reload);
    window.addEventListener('shiwen-library-updated',reload);
    window.addEventListener('shiwen-themes-updated',reload);
    return ()=>{active.current=false;window.removeEventListener('focus',reload);window.removeEventListener('shiwen-library-updated',reload);window.removeEventListener('shiwen-themes-updated',reload);};
  },[refresh]);
  function keep(next){
    setDraft(next);
    if(Object.keys(next).length)localStorage.setItem(key,JSON.stringify(next));
    else localStorage.removeItem(key);
  }
  async function submit(action) {
    if(locked.current)return;
    locked.current=true;setBusy(true);setError('');setNotice('');
    try {
      const base={week,expectedLibraryId:scope};
      let id;
      if(action==='start'){
        await rpc('themeWeekStart',{...base,title:draft.title});
        keep({});
      }else{
        const fields=action==='idea'?{body:draft.body}:{members:selected};
        const args=draft.pending||{...base,kind:action,...fields,requestId:crypto.randomUUID()};
        keep({...draft,pending:args});
        ({id}=await rpc('themeWeekWrite',args));
        const remaining={...draft};delete remaining.pending;
        if(args.kind==='idea')delete remaining.body;
        keep(remaining);
        if(active.current){
          setNotice(args.kind==='idea'?t('已记入主题','Note saved'):t('草稿已保存','Draft saved'));
          if(args.kind==='article'){setSelected([]);onArticle(id,scope);}
        }
      }
      window.dispatchEvent(new Event('shiwen-library-updated'));
      window.dispatchEvent(new Event('shiwen-themes-updated'));
      if(active.current)await refresh();
    }catch(e){if(active.current)setError(e.message);}
    finally{locked.current=false;if(active.current)setBusy(false);}
  }
  const theme=data?.theme,notes=theme?.members.filter(m=>m.sourceKind!=='article')||[];
  const articles=theme?.members.filter(m=>m.sourceKind==='article'&&!['deleted','library_mismatch'].includes(m.location.status))||[];
  const frozen=busy||Boolean(draft.pending);
  return <section className="sw-week" aria-label={t('每周写作','Weekly writing')}>
    <header><strong>{week===current?t('本周主题','This week’s topic'):t('往期主题','Past topic')}</strong>
      <div><button type="button" disabled={busy} aria-label={t('上一周','Previous week')} onClick={()=>onWeek(shift(week,-7))}>‹</button>
      <time dateTime={week}>{week}</time><button type="button" disabled={busy||week>=current} aria-label={t('下一周','Next week')} onClick={()=>onWeek(shift(week,7))}>›</button></div></header>
    {error&&<p role="alert">{error} <button type="button" onClick={refresh}>{t('刷新','Refresh')}</button></p>}
    {!data?null:!theme?(week===current?<div className="sw-week-input">
      <input aria-label={t('本周主题','This week’s topic')} maxLength={200} value={draft.title||''} disabled={busy} placeholder={t('这周想琢磨什么？','What’s on your mind this week?')} onChange={e=>keep({title:e.target.value})}/>
      <button type="button" disabled={busy||!draft.title?.trim()} onClick={()=>submit('start')}>{t('定下主题','Set topic')}</button></div>:<p>{t('这一周没有设定主题。','No topic for this week.')}</p>):<>
      <h2>{theme.title}</h2>
      {(week===current||draft.body)&&<div className="sw-week-input"><textarea rows={2} maxLength={10000} aria-label={t('记一句','Quick thought')} placeholder={t('想到什么，记一句…','Write a quick thought…')} value={draft.body||''} disabled={frozen} onChange={e=>{setNotice('');keep({...draft,body:e.target.value});}}/>
      <button type="button" disabled={frozen||!draft.body?.trim()} onClick={()=>submit('idea')}>{t('记下','Save note')}</button></div>}
      <button type="button" aria-expanded={review} onClick={()=>setReview(!review)}>{review?t('收起想法','Hide notes'):t('回看想法','Review notes')} · {notes.length}</button>
      {review&&<div className="sw-week-review">{notes.length===0&&<p>{t('还没有想法。','No notes yet.')}</p>}
        {notes.map(m=><label key={m.id}><input type="checkbox" checked={selected.includes(m.id)} disabled={frozen||!selectable(m)} onChange={e=>setSelected(e.target.checked?[...selected,m.id]:selected.filter(id=>id!==m.id))}/>
          <span><small>{new Date(m.created).toLocaleDateString()}{!selectable(m)&&' · '+t('原文已变化','Source changed')}</small>{m.quote}</span></label>)}
        {notes.length>0&&<button type="button" disabled={frozen||!selected.length} onClick={()=>submit('article')}>{t('用所选想法写长文','Write from selection')} · {selected.length}</button>}
      </div>}
      {articles.map(m=><button type="button" key={m.id} onClick={()=>onArticle(m.sourceRecordId,scope)}>{t('继续写','Continue writing')} · {m.currentTitle||m.sourceTitle}</button>)}
    </>}
    {draft.pending&&!busy&&<div><button type="button" onClick={()=>submit(draft.pending.kind)}>{t('核对保存结果','Retry save')}</button><button type="button" onClick={()=>{const next={...draft};delete next.pending;keep(next);refresh();}}>{t('返回修改','Return to editing')}</button></div>}
    {notice&&<small role="status">{notice}</small>}
  </section>;
}
