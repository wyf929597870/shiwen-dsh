import {CollectionHighlights} from '../../plugins/workbench/src/CollectionHighlights.jsx';
import '../../plugins/workbench/src/collection-highlights.css';
import {DocumentInfo,DocumentInfoButton} from '../../plugins/workbench/src/DocumentInfo.jsx';
import {MoreRows,usePullRefresh} from '../../plugins/workbench/src/ListInteractions.jsx';
import {MobileExplorationEntry} from './MobileRecommendations.jsx';
import {PhoneIcon} from './PhoneIcon.jsx';
import {MessageDialog} from './MessageDialog.jsx';
import {ReadingNoteSources} from '../../plugins/workbench/src/reading/ReadingNotesPage.jsx';
import React, {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {call} from '../bridge/library.mjs';
import {sectionKinds} from '../../plugins/library/legacy/record-sections.mjs';
import {ArticleReferences} from '../../plugins/workbench/src/ArticleReferences.jsx';
import {useReferenceTitles} from './use-reference-titles.mjs';
import {MaterialActions,MobileAnsweredQuestions} from './MobileWorkspace.jsx';
import {MarkdownView} from './MarkdownView.jsx';
import {attachmentImageIds} from './markdown-renderer.mjs';
import {checkArticle} from '../../plugins/workbench/src/preflight.mjs';
import {useI18n} from './i18n.js';
import './record-translations.mjs';
import {enqueueRecordDraft,flushRecordDraft} from './record-draft-queue.mjs';
import './record.css';
import {AnnotationPanel} from './AnnotationPanel.jsx';

// Only editor-owned fields belong in a mutation; detail responses also contain sync/UI metadata.
const editableFields = ['title','markdown','kind','origin','processing','contentDay','dateBasis','url','annotation','stage','sourceIds','sources'];
const isReadingNoteMetadata = value => { try { return JSON.parse(value||'{}')?.schema === 'shiwen.reading-note.v1'; } catch { return false; } };
const recordInput = form => Object.fromEntries(editableFields.filter(key=>Object.hasOwn(form,key)).map(key=>[key,form[key]]));

const kinds = ['journal','freewrite','reading_note','idea','web','ai','reference'];
const kindName = (value,t) => t(({journal:'日记',freewrite:'自由书写',reading_note:'读书笔记',idea:'想法',web:'网页',ai:'AI 讨论',reference:'参考资料',article:'文章'})[value] || value || '未分类');
const originName = (value,t) => t(({personal:'自己书写',external:'外部资料',ai:'AI 内容',translation:'译文',unknown:'来源待确认'})[value] || '来源待确认');
const dateText = (value,t) => value ? String(value).slice(0,10) : t('日期待确认');
const byteText=value=>{const bytes=Number(value||0);return bytes<1024?`${bytes} B`:bytes<1024**2?`${(bytes/1024).toFixed(1)} KB`:`${(bytes/1024**2).toFixed(1)} MB`;};
const highlightRpc = async (method,args) => (await call('collectionHighlights',{libraryId:args.expectedLibraryId,method,args})).result;
const newId = () => crypto.randomUUID();
const localDay=()=>{const date=new Date();return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;};
const newMaterial = () => ({title:'',markdown:'',kind:'journal',origin:'personal',processing:'original',contentDay:localDay(),dateBasis:'用户在手机记录',url:'',annotation:'',stage:'draft',sourceIds:[],sources:[],attachmentDescriptors:[],stagedAttachments:[]});

function reconcileSources(segments, before, after, origin) {
  if (before === after) return segments;
  let prefix=0; while(prefix<before.length&&prefix<after.length&&before[prefix]===after[prefix])prefix++;
  let suffix=0; while(suffix<before.length-prefix&&suffix<after.length-prefix&&before[before.length-1-suffix]===after[after.length-1-suffix])suffix++;
  const cut=(items,start,end)=>{
    const result=[];let at=0;
    for(const segment of items||[]){const text=String(segment.text||''),lo=Math.max(0,start-at),hi=Math.min(text.length,end-at);if(hi>lo)result.push({...segment,text:text.slice(lo,hi)});at+=text.length;}
    return result;
  };
  const unchangedPrefix=cut(segments,0,prefix), inserted=after.slice(prefix,after.length-suffix), unchangedSuffix=cut(segments,before.length-suffix,before.length);
  return [...unchangedPrefix,...(inserted?[{text:inserted,origin:origin||'personal'}]:[]),...unchangedSuffix].filter(item=>item.text);
}

export function RecordPanel({libraryId, libraries=[], workspace, arrivalId, onArrived, mode='materials', legacyOnly=false, onPageStateChange=()=>{}, onNavigation, onBack, viewState={}, onViewStateChange=()=>{}}) {
  const {t}=useI18n();
  const articles = mode === 'articles';
  const collection=mode==='collections', grouped=collection||mode==='records';
  const visibleKinds=grouped?sectionKinds[collection?'collections':'library']:kinds;
  const initialKind=articles?'article':collection?'reference':'journal';
  const [highlightSlot,setHighlightSlot]=useState(null);
  const bodyRef=useRef(null),infoDrawer=useRef(null);
  const slot=articles?'articles':collection?'collections':'materials',draftKey=`${libraryId}:${slot}`;
  const [rows,setRows] = useState([]), [cursor,setCursor] = useState(null), [more,setMore] = useState(false), [total,setTotal] = useState(null);
  const cursorRef=useRef(null), listRead=useRef(0), appending=useRef(false);
  const [query,setQuery] = useState(viewState.query||''), [kind,setKind] = useState(viewState.kind||''), [showDeleted,setShowDeleted] = useState(Boolean(viewState.showDeleted));
  const [loadedPages,setLoadedPages] = useState(1), restorePages=useRef(Math.max(1,Number(viewState.loadedPages||1))), restoreScroll=useRef(Number(viewState.scrollTop||0));
  const viewStateRef=useRef(null);
  const [selected,setSelected] = useState(null), [detailOpen,setDetailOpen] = useState(false), [form,setForm] = useState(null), [creating,setCreating] = useState(false), [editing,setEditing] = useState(false);
  const references=useReferenceTitles(libraryId,editing?form?.sourceIds:selected?.sourceIds,selected?.revision);
  const [showKindFilter,setShowKindFilter]=useState(false);
  const [chooseRecordKind,setChooseRecordKind]=useState(false);
  const [sources,setSources] = useState([]), [sourceCursor,setSourceCursor] = useState(null), [sourceError,setSourceError] = useState(''), [sourceRetry,setSourceRetry] = useState(null), [sourceQuery,setSourceQuery] = useState(''), [sourceLoading,setSourceLoading] = useState(false), [busy,setBusy] = useState(false), [loading,setLoading] = useState(false), [error,setError] = useState(''), [hint,setHint] = useState('');
  const sourceGeneration=useRef(0);
  useEffect(()=>()=>{sourceGeneration.current++;},[]);
  const [attachments,setAttachments]=useState([]);
  const [annotationState,setAnnotationState]=useState({dirty:false,busy:false});
  const [legacyAnnotationDraft,setLegacyAnnotationDraft]=useState(true);
  const [legacyAnnotationIds,setLegacyAnnotationIds]=useState([]);
  useEffect(()=>{if(detailOpen)return;let active=true;call('legacyAnnotationDrafts',{libraryId}).then(result=>{if(active)setLegacyAnnotationIds(result.recordIds||[]);}).catch(()=>{});return()=>{active=false;};},[libraryId,detailOpen]);
  useEffect(()=>{if(!selected?.id){setLegacyAnnotationDraft(false);return;}let active=true;setLegacyAnnotationDraft(true);call('recordDraftRead',{libraryId,slot:`annotation:${selected.id}`}).then(result=>{if(active)setLegacyAnnotationDraft(Boolean(result.draft));}).catch(()=>{if(active)setLegacyAnnotationDraft(true);});return()=>{active=false;};},[libraryId,selected?.id]);
  const [copyTarget,setCopyTarget]=useState('');
  const [versions,setVersions] = useState([]), [versionCursor,setVersionCursor] = useState(null), [showVersions,setShowVersions] = useState(false);
  const [saveRequest,setSaveRequest] = useState(null),[pendingMutation,setPendingMutation]=useState(null),[uncertain,setUncertain]=useState(false),[pendingAction,setPendingAction]=useState(null),[draftReady,setDraftReady]=useState(false),[pendingDurable,setPendingDurable]=useState(false);
  const markdownInput=useRef(null);
  const generationRef=useRef(0),requestRef=useRef(null),formRef=useRef(form),selectedRef=useRef(selected),creatingRef=useRef(creating),editingRef=useRef(editing),pendingMutationRef=useRef(pendingMutation),pendingActionRef=useRef(pendingAction);
  formRef.current=form;selectedRef.current=selected;creatingRef.current=creating;editingRef.current=editing;pendingMutationRef.current=pendingMutation;pendingActionRef.current=pendingAction;
  const dirty = Boolean(editing && selected && form && JSON.stringify(form)!==JSON.stringify(selected) || creating && form && JSON.stringify(form)!==JSON.stringify({...newMaterial(),kind:initialKind}));
  // A durable pending draft can be revisited; only an in-flight operation blocks navigation.
  useEffect(()=>onPageStateChange({dirty:(dirty&&!pendingDurable)||annotationState.dirty,busy:busy||annotationState.busy||!draftReady||((uncertain||Boolean(pendingAction))&&!pendingDurable)}),[dirty,busy,uncertain,pendingAction,draftReady,pendingDurable,annotationState,onPageStateChange]);
  const listPosition=useRef(restoreScroll.current),wasDetail=useRef(false);
  useLayoutEffect(()=>{
    const main=document.querySelector('.app > main');
    if(!main)return;
    if(detailOpen)main.scrollTop=0;
    else if(wasDetail.current)main.scrollTop=listPosition.current;
    wasDetail.current=detailOpen;
    if(detailOpen)return;
    const remember=()=>{listPosition.current=main.scrollTop;};
    main.addEventListener('scroll',remember,{passive:true});
    return ()=>main.removeEventListener('scroll',remember);
  },[detailOpen]);
  viewStateRef.current={query,kind,showDeleted,loadedPages};
  useEffect(()=>{
    const main=document.querySelector('.app > main');
    return()=>{if(main)onViewStateChange({...viewStateRef.current,scrollTop:listPosition.current});};
  },[onViewStateChange]);
  useEffect(()=>{
    let active=true;
    if(!selected?.id){setAttachments([]);return()=>{active=false;};}
    setAttachments(selected.attachmentDescriptors||[]);
    call('recordAttachments',{libraryId,recordId:selected.id}).then(result=>{if(active)setAttachments(result.items||[]);})
      .catch(()=>{});
    return()=>{active=false;};
  },[libraryId,selected?.id]);

  const draftContent=(overrides={})=>({form:Object.hasOwn(overrides,'form')?overrides.form:formRef.current,selectedId:Object.hasOwn(overrides,'selectedId')?overrides.selectedId:selectedRef.current?.id??null,creating:Object.hasOwn(overrides,'creating')?overrides.creating:creatingRef.current,editing:Object.hasOwn(overrides,'editing')?overrides.editing:editingRef.current,pendingAction:Object.hasOwn(overrides,'pendingAction')?overrides.pendingAction:pendingActionRef.current??null});
  const persistDraft=(content,requestId=requestRef.current,generation=generationRef.current,pending=pendingMutationRef.current)=>{
    if(!requestId||!libraryId)return Promise.resolve();
    return enqueueRecordDraft(draftKey,()=>call('recordDraftSave',{libraryId,slot,requestId,localGeneration:generation,content,pendingMutation:pending||undefined}));
  };
  useEffect(()=>{
    let active=true;
    (async()=>{
      try{
        await flushRecordDraft(draftKey);
        const snapshot=await call('recordDraftRead',{libraryId,slot});
        if(!active)return;
        generationRef.current=Number(snapshot.nextGeneration||0);
        const draft=snapshot.draft;
        if(draft){
          generationRef.current=Number(draft.localGeneration||snapshot.nextGeneration||0);requestRef.current=draft.requestId;
          const content=draft.content||{};const restoredForm=content.form||null;
          formRef.current=restoredForm;setForm(restoredForm);setDetailOpen(Boolean(restoredForm));setCreating(Boolean(content.creating));setEditing(Boolean(content.editing));
          setSaveRequest(draft.requestId);const pending=draft.pendingMutation||null;pendingMutationRef.current=pending;setPendingMutation(pending);setUncertain(Boolean(pending));setPendingDurable(Boolean(pending));
          const action=content.pendingAction||null;pendingActionRef.current=action;setPendingAction(action);
          if(content.selectedId){const record=await call('recordRead',{libraryId,id:content.selectedId});if(active){selectedRef.current=record;setSelected(record);}}
          if(restoredForm&&active)setHint(t('已恢复上次未完成的编辑。','Restored the previous unfinished edit.'));
        }
      }catch(e){if(active)setError(`${t('编辑草稿读取失败：','Could not load the edit draft: ')}${String(e.message||e)}`);}
      finally{if(active)setDraftReady(true);}
    })();
    return()=>{active=false;};
  },[draftKey,libraryId,slot]);

  const load = useCallback(async (reset=true) => {
    if (!libraryId||!reset&&(appending.current||cursorRef.current==null)) return;
    const sequence=++listRead.current;appending.current=true;
    setLoading(true); setError('');
    try {
      const page=await call('recordList',{libraryId,query:query.trim()||undefined,kind:articles?'article':kind||undefined,section:grouped?(collection?'collections':'library'):undefined,cursor:reset?undefined:cursorRef.current,limit:30,deleted:showDeleted||undefined});
      if(sequence!==listRead.current)return;
      setRows(old=>reset?page.items:[...old,...page.items]); cursorRef.current=page.nextCursor??null;setCursor(cursorRef.current); setMore(cursorRef.current!=null); setTotal(page.total??null);setLoadedPages(reset?1:old=>old+1);
    } catch(e) {if(sequence===listRead.current)setError(String(e.message||e));}
    finally {if(sequence===listRead.current){appending.current=false;setLoading(false);}}
  },[libraryId,query,kind,articles,showDeleted,collection,grouped]);
  const refreshRef=usePullRefresh(()=>load(true),!detailOpen&&!loading);
  useEffect(()=>{
    let active=true;
    setMore(false);
    cursorRef.current=null;
    const timer=setTimeout(async()=>{
      await load(true);
      if(!active)return;
      const pages=restorePages.current;
      restorePages.current=1;
      for(let i=1;active&&i<pages&&cursorRef.current!=null;i++)await load(false);
      const top=restoreScroll.current;
      restoreScroll.current=0;
      if(top>0)requestAnimationFrame(()=>{
        const main=document.querySelector('.app > main');
        if(active&&main)main.scrollTop=top;
      });
    },180);
    return ()=>{active=false;listRead.current++;clearTimeout(timer);};
  },[load]);
  const loadSources=useCallback(async(cursor=null,query='')=>{
    const generation=++sourceGeneration.current;
    setSourceLoading(true);setSourceError('');setSourceRetry(cursor);if(!cursor){setSources([]);setSourceCursor(null);}
    try{const page=await call('recordList',{libraryId,limit:100,excludeKind:'article',cursor,query:query.trim()||undefined});if(generation!==sourceGeneration.current)return;setSources(old=>cursor?[...old,...(page.items||[])]:page.items||[]);setSourceCursor(page.nextCursor??null);}
    catch(e){if(generation===sourceGeneration.current)setSourceError(String(e.message||e));}finally{if(generation===sourceGeneration.current)setSourceLoading(false);}
  },[libraryId]);
  const runTransfer=async operation=>{
    if(busy||uncertain||pendingAction)return;
    setBusy(true);setError('');setHint('');
    try{return await operation();}catch(e){setError(String(e.message||e));}
    finally{setBusy(false);}
  };
  const importMarkdown=()=>runTransfer(async()=>{
    const result=await call('markdownImport',{libraryId});
    if(result?.cancelled)return;
    setHint(`${t('导入完成','Import complete')} · ${t('新增','Added')} ${Number(result.imported||0)} · ${t('跳过重复','Skipped duplicates')} ${Number(result.skipped||0)}`);
    await load(true);
  });
  const exportSelected=()=>runTransfer(async()=>{
    const result=await call('recordExport',{libraryId,id:selected.id});
    if(result?.cancelled)return;
    setHint(t('Markdown 已导出；此文件不包含图片。','Markdown exported; this file does not include images.'));
  });
  const exportSelectedWithImages=()=>runTransfer(async()=>{
    const result=await call('recordExportWithImages',{libraryId,id:selected.id});
    if(result?.cancelled)return;
    setHint(t('原文、标注与库内图片已打包；网络图片仍依赖原地址。','Original, annotations and library images were exported; remote images still depend on their original URLs.'));
  });
  const shareSelected=()=>runTransfer(async()=>{
    const result=await call('recordShare',{libraryId,id:selected.id});
    if(result?.shared)setHint(t('已打开系统分享面板。','Opened the system share sheet.'));
  });
  const openAttachment=file=>runTransfer(async()=>{
    await call('attachmentOpen',{recordId:selected.id,attachmentId:file.id});
    setHint(t('已打开系统文件查看器。','Opened the system file viewer.'));
  });
  const shareAttachment=file=>runTransfer(async()=>{
    await call('attachmentShare',{recordId:selected.id,attachmentId:file.id});
    setHint(t('已打开系统分享面板。','Opened the system share sheet.'));
  });
  const correctOrigin=()=>runTransfer(async()=>{
    const origin=window.prompt(t('输入正确来源：personal、external、ai、translation 或 unknown','Enter origin: personal, external, ai, translation, or unknown'),selected.origin);
    if(origin==null||origin===selected.origin)return;
    if(!['personal','external','ai','translation','unknown'].includes(origin))throw Error(t('来源无效','Invalid origin'));
    const result=await call('correctRecordOrigin',{libraryId,id:selected.id,revision:selected.revision,origin,requestId:newId()});
    setSelected(result);setForm({...result});setHint(t('来源已更正。','Origin corrected.'));await load(true);
  });
  const copySelected=()=>runTransfer(async()=>{
    if(!copyTarget||copyTarget===libraryId||!selected)return;
    if(!window.confirm(t('只复制正文与来源说明，不复制附件文件或跨库关联。继续？','Copy the body and provenance notes only; attachment files and cross-library links are not copied. Continue?')))return;
    const result=await call('recordCopy',{libraryId,id:selected.id,targetLibraryId:copyTarget,requestId:newId()});
    setHint(`${t('已复制到另一资料库','Copied to another library')} · ${result.record?.title||selected.title}`);
    setCopyTarget('');
  });
  const copySelectedWithImages=()=>runTransfer(async()=>{
    if(!copyTarget||copyTarget===libraryId||!selected)return;
    if(!window.confirm(t('复制正文和库内图片到目标资料库？跨库记录关联不会复制。','Copy this record and its library images? Cross-library record links are not copied.')))return;
    const key=`shiwen-copy-images:${libraryId}:${selected.id}:${copyTarget}`;
    const requestId=localStorage.getItem(key)||newId();localStorage.setItem(key,requestId);
    const result=await call('recordCopyWithImages',{libraryId,id:selected.id,targetLibraryId:copyTarget,requestId});
    localStorage.removeItem(key);setHint(`${t('已复制正文和图片','Copied body and images')} · ${result.record?.title||selected.title}`);setCopyTarget('');
  });
  const clearDraft=async()=>{
    const stagedIds=(formRef.current?.stagedAttachments||[]).map(item=>item.id);
    let cleared=false;
    if(requestRef.current){const ack=await enqueueRecordDraft(draftKey,()=>call('recordDraftAcknowledge',{libraryId,slot,requestId:requestRef.current,localGeneration:generationRef.current}));cleared=Boolean(ack.cleared);generationRef.current+=1;}
    if(cleared&&stagedIds.length)call('attachmentStageDelete',{libraryId,ids:stagedIds}).catch(()=>{});
    requestRef.current=null;pendingMutationRef.current=null;pendingActionRef.current=null;setSaveRequest(null);setPendingMutation(null);setPendingAction(null);setUncertain(false);setPendingDurable(false);formRef.current=null;setForm(null);
  };
  const read=async (id,edit=false)=>{
    if((dirty||uncertain||pendingAction)&&!window.confirm(t('切换记录会丢弃或中断当前编辑。未确认的写入需留在本页核对。确定继续吗？','Switching records may discard or interrupt the current edit. Unconfirmed writes must be checked here. Continue?')))return;
    if(uncertain||pendingAction){setError(t('请先核对当前未确认的写入，再切换记录。','Check the unconfirmed write before switching records.'));return;}
    setError('');setHint('');setLoading(true);
    try{if(dirty||requestRef.current)await clearDraft();const record=await call('recordRead',{libraryId,id});selectedRef.current=record;formRef.current={...record};creatingRef.current=false;editingRef.current=false;setSelected(record);setForm({...record});setEditing(false);setCreating(false);setDetailOpen(true);setShowVersions(false);if(edit&&record.kind==='article')startEdit(record);}
    catch(e){setError(String(e.message||e));}finally{setLoading(false);}
  };
  useEffect(()=>{
    if(!arrivalId||!draftReady)return;
    onArrived?.();
    if(requestRef.current){setHint(t('文章已保存到创作。处理当前草稿后可在列表中打开。','Article saved in Writing. Finish the current draft to open it.'));return;}
    void read(arrivalId.id??arrivalId,arrivalId.edit===true);
  },[arrivalId,draftReady]);
  const startNew=async()=>{
    if((dirty||uncertain||pendingAction)&&!window.confirm(t('开始新内容会放弃当前编辑。确定继续吗？','Starting a new item will discard the current edit. Continue?')))return;
    if(uncertain||pendingAction){setError(t('请先核对当前未确认的写入。','Check the unconfirmed write first.'));return;}
    try{if(dirty||requestRef.current)await clearDraft();setError('');setHint('');setUncertain(false);pendingMutationRef.current=null;pendingActionRef.current=null;setPendingMutation(null);setPendingAction(null);selectedRef.current=null;creatingRef.current=true;editingRef.current=true;setSelected(null);setDetailOpen(true);const next={...newMaterial(),kind:initialKind,stage:'draft'};formRef.current=next;setForm(next);setCreating(true);setEditing(true);requestRef.current=newId();setSaveRequest(requestRef.current);await persistDraft({form:next,selectedId:null,creating:true,editing:true,pendingAction:null},requestRef.current,generationRef.current,null);if(articles)setSourceQuery('');}
    catch(e){setError(`${t('草稿未保存：','Draft not saved: ')}${String(e.message||e)}`);}
  };
  const startEdit=record=>{
    if(uncertain||pendingAction||annotationState.dirty||annotationState.busy)return;
    const next={...record};formRef.current=next;creatingRef.current=false;editingRef.current=true;setForm(next);setCreating(false);setEditing(true);
    generationRef.current=Math.max(generationRef.current,Number(record.localGeneration||0))+1;requestRef.current=newId();setSaveRequest(requestRef.current);setPendingMutation(null);pendingMutationRef.current=null;setPendingDurable(false);
    persistDraft({form:next,selectedId:record.id,creating:false,editing:true,pendingAction:null},requestRef.current,generationRef.current,null).catch(e=>setError(`${t('草稿未保存：','Draft not saved: ')}${String(e.message||e)}`));
  };
  const cancelEdit=async()=>{
    if(uncertain||pendingAction)return;
    try{await clearDraft();creatingRef.current=false;editingRef.current=false;setCreating(false);setEditing(false);const restored=selected?{...selected}:null;formRef.current=restored;setForm(restored);if(!selected)setDetailOpen(false);}
    catch(e){setError(`${t('草稿清理失败：','Could not clear draft: ')}${String(e.message||e)}`);}
  };
  const leaveDetail=async()=>{
    if(busy||annotationState.busy||uncertain||pendingAction){setError(t('当前操作尚未确认，请先核对。','Finish or verify the current operation first.'));return;}
    if(editing){if(dirty&&!window.confirm(t('放弃尚未保存的修改？','Discard unsaved changes?')))return;await cancelEdit();return;}
    if(annotationState.dirty&&!window.confirm(t('标注草稿会保留，确定离开？','The annotation draft will be kept. Leave?')))return;
    setAnnotationState({dirty:false,busy:false});setDetailOpen(false);
  };
  useEffect(()=>{onNavigation?.({depth:detailOpen,back:leaveDetail});});
  const change=(key,value)=>{
    if(busy||uncertain)return;
    const old=formRef.current;if(!old)return;
    const next=key==='markdown'?({...old,markdown:value,sources:reconcileSources(old.sources,old.markdown||'',value,old.origin)}):({...old,[key]:value});
    formRef.current=next;setForm(next);
    if(requestRef.current){generationRef.current+=1;persistDraft(draftContent({form:next}),requestRef.current,generationRef.current,null).catch(e=>setError(`${t('编辑草稿未保存：','Edit draft not saved: ')}${String(e.message||e)}`));}
  };
  const doSave=async()=>{
    if(!form||busy||(!uncertain&&!form.markdown.trim()))return;
    if(!pendingMutationRef.current&&!creating&&form.kind==='journal'&&(selected?.kind!=='journal'||form.contentDay!==selected?.contentDay)){
      setBusy(true);setError('');
      try{let cursor;do{const page=await call('recordList',{libraryId,kind:'journal',cursor,limit:100});if((page.items||[]).some(item=>item.id!==selected?.id&&item.contentDay===(form.contentDay||localDay()))){setError(t('当天已有日记，无法直接转换。请调整日期或类型。','A journal already exists for this day. Change the date or type.'));return;}cursor=page.nextCursor||undefined;}while(cursor);}
      catch(error){setError(`${t('无法核对当天日记，请重试：','Could not check the journal for this date: ')}${String(error.message||error)}`);return;}
      finally{setBusy(false);}
    }
    if(!pendingMutationRef.current){const existing=new Set([...(selected?.attachmentDescriptors||[]),...attachments,...(form.stagedAttachments||[])].map(item=>item.id));const old=attachmentImageIds(selected?.markdown);if([...attachmentImageIds(form.markdown)].some(id=>!existing.has(id)&&!old.has(id))){setError(t('正文引用的图片不存在，请重新插入图片。','An image referenced in the text is missing. Insert it again.'));return;}}
    setBusy(true);setError('');setHint('');
    const frozen=pendingMutationRef.current||(()=>{const requestId=requestRef.current||saveRequest||newId();requestRef.current=requestId;setSaveRequest(requestId);generationRef.current+=1;const allStagedAttachments=form.stagedAttachments||[],references=attachmentImageIds(form.markdown);const staged=allStagedAttachments.filter(item=>references.has(item.id));const stagedIds=staged.map(item=>item.id);const descriptors=[...(selected?.attachmentDescriptors||[]),...staged];const record={...recordInput(form),kind:articles?'article':form.kind,sourceIds:form.sourceIds||[],sources:form.sources?.length?form.sources:[{text:form.markdown,origin:form.origin||'personal'}],...(staged.length?{attachmentDescriptors:descriptors.map(({id,name,hash,byteLength})=>({id,name,hash,byteLength}))}:{})};return {action:creating?'create':'update',requestId,record,stagedAttachmentIds:stagedIds,allStagedAttachments,create:creating,id:selected?.id,expectedRevision:selected?.revision,localGeneration:generationRef.current};})();
    if(!pendingMutationRef.current){pendingMutationRef.current=frozen;setPendingMutation(frozen);}
    let persisted=Boolean(uncertain);
    try{
      const draftForm=frozen.allStagedAttachments?{...frozen.record,stagedAttachments:frozen.allStagedAttachments}:frozen.record;
      await persistDraft(draftContent({form:draftForm,selectedId:frozen.id??null,creating:frozen.create,editing:true,pendingAction:null}),frozen.requestId,frozen.localGeneration,frozen);
      persisted=true;setPendingDurable(true);
      const result=frozen.create
        ? await call('recordCreate',{libraryId,requestId:frozen.requestId,localGeneration:frozen.localGeneration,record:frozen.record,stagedAttachmentIds:frozen.stagedAttachmentIds||[]})
        : await call('recordUpdate',{libraryId,id:frozen.id,expectedRevision:frozen.expectedRevision,requestId:frozen.requestId,localGeneration:frozen.localGeneration,patch:frozen.record,stagedAttachmentIds:frozen.stagedAttachmentIds||[],draftSlot:slot});
      const fresh=result.record;
      if(!fresh?.id||fresh.revision==null)throw new Error(t('保存回执缺少记录版本；内容保留，请刷新后核对。','The save receipt has no record revision. Content is preserved; refresh and check the result.'));
      const ack=await enqueueRecordDraft(draftKey,()=>call('recordDraftAcknowledge',{libraryId,slot,requestId:frozen.requestId,localGeneration:frozen.localGeneration}));
      if(!ack.cleared)throw new Error(t('保存成功但草稿回执尚未确认；保留原请求并再次核对。','Saved, but the draft receipt is not confirmed. Keep the original request and check again.'));
      const stagedIds=(frozen.allStagedAttachments||[]).map(item=>item.id);if(!stagedIds.length)stagedIds.push(...(frozen.stagedAttachmentIds||[]));if(stagedIds.length)call('attachmentStageDelete',{libraryId,ids:stagedIds}).catch(()=>{});
      requestRef.current=null;pendingMutationRef.current=null;generationRef.current=frozen.localGeneration+1;selectedRef.current=fresh;formRef.current={...fresh};creatingRef.current=false;editingRef.current=false;
      setSelected(fresh);setForm({...fresh});setCreating(false);setEditing(false);setSaveRequest(null);setPendingMutation(null);setUncertain(false);setPendingDurable(false);
      setHint(result.syncState==='pending'?t('已保存在此设备，等待同步。','Saved on this device; waiting to sync.'):result.syncState==='local-only'?t('已保存到本机资料库。','Saved in the local library.'):t('已保存到当前资料库。','Saved to the current library.'));
      await load(true);
    }catch(e){if(e.message==='JOURNAL_DAY_EXISTS'){
      try{const snapshot=await call('recordDraftRead',{libraryId,slot});if(snapshot.draft?.requestId!==frozen.requestId||snapshot.draft?.pendingMutation)throw Error('RECORD_DRAFT_PENDING_LOCKED');const nextRequest=newId(),nextGeneration=frozen.localGeneration+1;await persistDraft(draftContent({pendingAction:null}),nextRequest,nextGeneration,null);requestRef.current=nextRequest;generationRef.current=nextGeneration;pendingMutationRef.current=null;setSaveRequest(nextRequest);setPendingMutation(null);setUncertain(false);setPendingDurable(false);setError(t('当天已有日记，无法直接转换。请调整日期或类型。','A journal already exists for this day. Change the date or type.'));}
      catch(error){setUncertain(true);setError(`${t('草稿仍需核对：','Draft needs verification: ')}${String(error.message||error)}`);}return;
    }
    if(!persisted&&['RECORD_DRAFT_GENERATION_REUSED','RECORD_DRAFT_STALE','RECORD_DRAFT_TOO_LARGE'].includes(e.message)){pendingMutationRef.current=null;setPendingMutation(null);setUncertain(false);setError(`${t('编辑草稿未保存：','Edit draft not saved: ')}${String(e.message||e)}`);return;}setUncertain(true);setError(`${t('保存结果待核对，编辑内容已锁定并保留。请用同一请求再次核对：','Save result needs verification. Your edits are locked and preserved. Check again with the same request: ')}${String(e.message||e)}`);}
    finally{setBusy(false);}
  };
  const remove=async()=>{
    if(!selected||busy||!window.confirm(t(`删除「${selected.title||'未命名'}」？删除会保留在回收站中。`,`Delete “${selected.title||'Untitled'}”? It will be kept in the trash.`)))return;
    setBusy(true);setError('');setHint('');
    const generation=pendingActionRef.current?.type==='delete'?pendingActionRef.current.localGeneration:Math.max(generationRef.current,Number(selected.localGeneration||0))+1;
    const pending=pendingActionRef.current?.type==='delete'?pendingActionRef.current:{action:'delete',type:'delete',requestId:newId(),localGeneration:generation,id:selected.id,expectedRevision:selected.revision};
    pendingActionRef.current=pending;setPendingAction(pending);requestRef.current=pending.requestId;generationRef.current=pending.localGeneration;setSaveRequest(pending.requestId);
    try{
      await persistDraft(draftContent({form:selected,selectedId:selected.id,creating:false,editing:false,pendingAction:pending}),pending.requestId,pending.localGeneration,pending);
      setPendingDurable(true);
      const result=await call('recordDelete',{libraryId,id:pending.id,expectedRevision:pending.expectedRevision,requestId:pending.requestId});
      const ack=await enqueueRecordDraft(draftKey,()=>call('recordDraftAcknowledge',{libraryId,slot,requestId:pending.requestId,localGeneration:pending.localGeneration}));if(!ack.cleared)throw new Error(t('删除结果已返回，但草稿回执未确认。','Delete result returned, but the draft receipt is not confirmed.'));
      requestRef.current=null;setSaveRequest(null);pendingMutationRef.current=null;generationRef.current=pending.localGeneration+1;pendingActionRef.current=null;selectedRef.current=result.record;formRef.current={...result.record};setSelected(result.record);setForm({...result.record});setPendingAction(null);setPendingDurable(false);setHint(t('已移入回收站。','Moved to trash.'));await load(true);
    }
    catch(e){setError(`${t('删除结果待核对。保持当前页面并使用同一请求再次核对：','Delete result needs verification. Stay on this page and check again with the same request: ')}${String(e.message||e)}`);}finally{setBusy(false);}
  };
  const restore=async()=>{
    if(!selected||busy)return;setBusy(true);setError('');setHint('');
    const generation=pendingActionRef.current?.type==='restore'?pendingActionRef.current.localGeneration:Math.max(generationRef.current,Number(selected.localGeneration||0))+1;
    const pending=pendingActionRef.current?.type==='restore'?pendingActionRef.current:{action:'restore',type:'restore',requestId:newId(),localGeneration:generation,id:selected.id,expectedRevision:selected.revision};
    pendingActionRef.current=pending;setPendingAction(pending);requestRef.current=pending.requestId;generationRef.current=pending.localGeneration;setSaveRequest(pending.requestId);
    try{
      await persistDraft(draftContent({form:selected,selectedId:selected.id,creating:false,editing:false,pendingAction:pending}),pending.requestId,pending.localGeneration,pending);
      setPendingDurable(true);
      const result=await call('recordRestore',{libraryId,id:pending.id,expectedRevision:pending.expectedRevision,requestId:pending.requestId});
      const ack=await enqueueRecordDraft(draftKey,()=>call('recordDraftAcknowledge',{libraryId,slot,requestId:pending.requestId,localGeneration:pending.localGeneration}));if(!ack.cleared)throw new Error(t('恢复结果已返回，但草稿回执未确认。','Restore result returned, but the draft receipt is not confirmed.'));
      requestRef.current=null;setSaveRequest(null);pendingMutationRef.current=null;generationRef.current=pending.localGeneration+1;pendingActionRef.current=null;selectedRef.current=result.record;formRef.current={...result.record};setSelected(result.record);setForm({...result.record});setPendingAction(null);setPendingDurable(false);setHint(t('已恢复到资料库。','Restored to the library.'));await load(true);
    }
    catch(e){setError(`${t('恢复结果待核对。保持当前页面并使用同一请求再次核对：','Restore result needs verification. Stay on this page and check again with the same request: ')}${String(e.message||e)}`);}finally{setBusy(false);}
  };
  const loadVersions=async(reset=true)=>{if(!selected)return;setBusy(true);try{const page=await call('recordVersions',{libraryId,id:selected.id,cursor:reset?undefined:versionCursor});setVersions(old=>reset?page.items:[...old,...page.items]);setVersionCursor(page.nextCursor??null);}catch(e){setError(String(e.message||e));}finally{setBusy(false);}};
  const checks=useMemo(()=>checkArticle({title:form?.title,body:form?.markdown,sourceIds:form?.sourceIds}).map(item=>({label:t(({title:'有标题',body:'正文完整',structure:'文章结构',sources:'已关联来源',private:item.ok?'未发现常见敏感信息格式':'发现疑似敏感信息，请检查'})[item.id]||item.id),ok:item.ok})),[form,t]);
  const setField=(key,value)=>change(key,value);
  const insertImages=()=>runTransfer(async()=>{
    const result=await call('attachmentPick',{libraryId});
    if(result?.cancelled||!result?.items?.length)return;
    const items=result.items,input=markdownInput.current,before=formRef.current?.markdown||'';
    const start=input?.selectionStart??before.length,end=input?.selectionEnd??before.length;
    const snippets=items.map(item=>{
      const alt=String(item.name||'image').replace(/\.[^.]+$/,'').replace(/[\\\]]/g,'_');
      return `![${alt}](attachment:${item.id})`;
    });
    const insertion=`${start>0&&before[start-1]!=='\n'?'\n\n':''}${snippets.join('\n\n')}${end<before.length&&before[end]!=='\n'?'\n\n':''}`;
    setField('markdown',before.slice(0,start)+insertion+before.slice(end));
    const additions=items.map(({id,name,hash,byteLength,mimeType})=>({id,name,hash,byteLength,mimeType}));
    setField('attachmentDescriptors',[...(formRef.current?.attachmentDescriptors||[]),...additions]);
    setField('stagedAttachments',[...(formRef.current?.stagedAttachments||[]),...additions]);
    requestAnimationFrame(()=>{input?.focus();const cursor=start+insertion.length;input?.setSelectionRange(cursor,cursor);});
  });
  const readingArticle=selected?.kind==='article';
  const readingInfo=selected&&<>
    <p className="secondary record-date">{t('内容日期')}：{dateText(selected.contentDay,t)} · {t('记录于')} {dateText(selected.createdAt,t)}{selected.updatedAt&&` · ${t('更新于')} ${dateText(selected.updatedAt,t)}`}</p>
          {selected.url&&<p className="record-source"><span>{t('来源链接')}</span>{safeHttp(selected.url)?<a href={safeHttp(selected.url)} target="_blank" rel="noreferrer">{selected.url}</a>:<span>{selected.url}</span>}</p>}
          {selected.dateBasis&&<p className="record-source"><span>{t('日期说明')}</span>{selected.dateBasis}</p>}{selected.kind!=='reading_note'&&!isReadingNoteMetadata(selected.annotation)&&selected.annotation&&<p className="record-source"><span>{t('备注')}</span>{selected.annotation}</p>}
  </>;
  return <section ref={refreshRef} className="record-page" aria-label={t(articles?'创作':collection?'收藏':grouped?'记录':'素材')}>
    {!detailOpen&&<>
    {workspace&&!articles&&<MobileExplorationEntry workspace={workspace}/>}
    {onBack&&<button className="text record-back-list" onClick={onBack}>‹ {t('返回')}</button>}
    {legacyAnnotationIds.map(id=><button key={id} className="chip" disabled={busy||!draftReady||Boolean(pendingMutation)||Boolean(pendingAction)} onClick={()=>read(id)}>{t('继续旧标注草稿','Continue old annotation draft')} · {id}</button>)}
    <div className="record-search"><div className="record-search-row"><input type="search" value={query} placeholder={t('搜索标题和正文')} onChange={e=>setQuery(e.target.value)} aria-label={t('搜索标题和正文')}/>{!articles&&<button type="button" className="record-filter-toggle" aria-label={t('按类型筛选','Filter by type')} aria-expanded={showKindFilter} aria-controls="record-kind-filter" onClick={()=>setShowKindFilter(value=>!value)}><PhoneIcon name="filter" size={18}/>{kind&&<i aria-hidden="true"/>}</button>}</div>{!articles&&showKindFilter&&<select id="record-kind-filter" value={kind} onChange={e=>{setKind(e.target.value);setShowKindFilter(false);}} aria-label={t('按类型筛选')}><option value="">{t('全部类型')}</option>{(grouped?visibleKinds:[...kinds,'article']).map(item=><option key={item} value={item}>{kindName(item,t)}</option>)}</select>}</div>
    {!legacyOnly&&<button className="primary phone-create-fab" disabled={busy||!draftReady} onClick={startNew}>＋ {t(articles?'新建文章':collection?'新建收藏':'新建记录',collection?'New collection':undefined)}</button>}</>}
    <div className={`record-layout${detailOpen?' record-detail-open':''}${!detailOpen?' record-list-only':''}`}>
      {!detailOpen&&<div className="record-list" aria-label={t(articles?'文章项目':'素材列表')}>
        {loading&&<p className="secondary">{t('更新中','Loading')}…</p>}
        {rows.map(row=><button key={row.id} className="record-list-row" aria-current={selected?.id===row.id?'true':undefined} onClick={()=>read(row.id)}><strong>{row.title||t('未命名')}</strong><span>{dateText(row.contentDay,t)}</span>{row.syncState&&row.syncState!=='synced'&&<small>{t(row.syncState==='conflict'?'有冲突':row.syncState==='pending'?'待同步':'本机资料')}</small>}</button>)}
        {!rows.length&&!loading&&<p className="empty-state">{query?t('没有匹配的记录。'):t('这里还没有内容。')}</p>}
        {more&&<MoreRows cursor={cursor} className="chip record-more" disabled={loading} onClick={()=>load(false)}>{t('加载更多','Load more')}</MoreRows>}
      </div>}
      <div className={"record-detail"+(!editing&&selected?" record-reading":"")}>
        {editing&&form ? <>
          <div className="record-detail-head" role="toolbar" aria-label={t('记录操作','Record actions')}><strong>{t(creating?'新建':articles?'编辑文章':'编辑记录')}</strong><div><button type="button" className="chip record-image-insert" disabled={busy||uncertain} onClick={insertImages}>{t('插入图片','Insert image')}</button><button className="chip" disabled={busy||uncertain} onClick={leaveDetail}> {t('取消')}</button><button className="primary" disabled={busy||(!uncertain&&!form.markdown.trim())} onClick={doSave}>{busy?t('保存中…'):uncertain?t('再次核对保存结果'):t('保存')}</button></div></div>
          <label>{t('标题')}<input value={form.title||''} maxLength={200} disabled={busy||uncertain} onChange={e=>setField('title',e.target.value)}/></label>
          {!articles&&form.kind!=='article'&&<label>{t('类型')}<button type="button" className="record-kind-control" disabled={busy||uncertain} onClick={()=>setChooseRecordKind(true)}>{kindName(form.kind,t)} <span aria-hidden="true">⌄</span></button></label>}
          {chooseRecordKind&&<MessageDialog title={t('选择素材类型','Choose material type')} closeLabel={t('取消','Cancel')} onClose={()=>setChooseRecordKind(false)}><div className="message-kind-options">{visibleKinds.map(item=><button type="button" className="chip" key={item} onClick={()=>{setField('kind',item);setChooseRecordKind(false);}}>{kindName(item,t)}</button>)}</div></MessageDialog>}
          <label>{t('正文 · Markdown')}<textarea rows={16} ref={markdownInput} className="record-editor" value={form.markdown||''} disabled={busy||uncertain} onChange={e=>setField('markdown',e.target.value)} spellCheck="false"/></label>
          {creating&&form.kind==='journal'&&<p className="record-journal-note">{t('同一天已有日记时，内容会追加到当日日记。','If a journal already exists for this day, this text will be appended.')}</p>}
          <details className="record-metadata"><summary>{t('记录信息','Details')}</summary>
          {!articles&&<div className="record-form-grid"><label>{t('内容来源')}<select value={form.origin||'personal'} disabled={busy||uncertain||!creating} onChange={e=>setField('origin',e.target.value)}><option value="personal">{t('自己书写')}</option><option value="external">{t('外部资料')}</option><option value="ai">{t('AI 内容')}</option><option value="translation">{t('译文')}</option><option value="unknown">{t('来源待确认')}</option></select></label></div>}
          {articles&&<><div className="record-form-grid"><label>{t('文章状态')}<select value={form.stage||'draft'} disabled={busy||uncertain} onChange={e=>setField('stage',e.target.value)}><option value="idea">{t('想法')}</option><option value="draft">{t('草稿')}</option><option value="revision">{t('修改中')}</option><option value="final">{t('已定稿')}</option></select></label></div><details className="source-picker" onToggle={e=>{if(e.currentTarget.open)loadSources(null,sourceQuery);}}><summary>{t('引用素材','Referenced materials')} · {(form.sourceIds||[]).length}</summary><input type="search" aria-label={t('搜索素材','Search materials')} placeholder={t('搜索素材','Search materials')} value={sourceQuery} onChange={e=>{const value=e.target.value;setSourceQuery(value);loadSources(null,value);}}/>{references.error&&<p role="alert">{t('素材标题读取失败','Could not load material titles')} <button type="button" onClick={references.retry}>{t('重试','Retry')}</button></p>}<div className="source-results">{(form.sourceIds||[]).filter(id=>!sources.some(source=>source.id===id)).map(id=><label key={id}><input type="checkbox" checked disabled={busy||uncertain} onChange={()=>setField('sourceIds',form.sourceIds.filter(item=>item!==id))}/>{references.recordsById.get(id)?.title?.trim()||(references.loading?t('正在读取标题…','Loading title…'):references.recordsById.has(id)?t('未命名素材','Untitled material'):t('素材暂不可用','Material unavailable'))}</label>)}{sources.map(source=><label key={source.id}><input type="checkbox" disabled={busy||uncertain} checked={(form.sourceIds||[]).includes(source.id)} onChange={e=>setField('sourceIds',e.target.checked?[...(form.sourceIds||[]),source.id]:(form.sourceIds||[]).filter(id=>id!==source.id))}/>{source.title?.trim()||t('未命名素材','Untitled material')}</label>)}{sourceLoading&&<p>{t('正在读取素材…','Loading materials…')}</p>}{sourceError&&<p className="error">{t('读取素材失败','Could not load materials')}: {sourceError} <button type="button" onClick={()=>loadSources(sourceRetry,sourceQuery)}>{t('重试','Retry')}</button></p>}{!sources.length&&!sourceLoading&&!sourceError&&<p className="secondary">{t('暂无可关联素材。','No materials to link.')}</p>}</div>{sourceCursor&&!sourceError&&<MoreRows cursor={sourceCursor} type="button" className="chip" disabled={sourceLoading} onClick={()=>loadSources(sourceCursor,sourceQuery)}>{t('加载更多','Load more')}</MoreRows>}</details><details className="publication-check"><summary>{t('发布前检查')} · {checks.filter(x=>!x.ok).length} {t('项待处理')}</summary>{checks.map(check=><p key={check.label} className={check.ok?'check-ok':'check-pending'}>{check.ok?'✓':'○'}　{check.label}</p>)}<p className="secondary">{t('仅检查常见格式，仍需作者人工复核。','Checks common patterns only; review the article yourself.')}</p></details></>}
          <label>{t('内容日期')}<input type="date" value={form.contentDay||''} disabled={busy||uncertain} onChange={e=>setField('contentDay',e.target.value||null)}/></label>
          <label>{t('来源说明')}<input value={form.dateBasis||''} maxLength={200} disabled={busy||uncertain} onChange={e=>setField('dateBasis',e.target.value)}/></label>
          <label>{t('来源链接')}<input type="url" value={form.url||''} maxLength={2048} disabled={busy||uncertain} onChange={e=>setField('url',e.target.value)}/></label>
          {form.kind!=='reading_note'&&!isReadingNoteMetadata(form.annotation)&&<label>{t('备注')}<textarea value={form.annotation||''} maxLength={10000} disabled={busy||uncertain} onChange={e=>setField('annotation',e.target.value)}/></label>}
          </details>
        </> : selected ? <>
          <div className="record-detail-head" role="toolbar" aria-label={t('记录操作','Record actions')}><div><button className="chip" disabled={busy||annotationState.busy} onClick={leaveDetail}>‹ {t('返回列表','Back to list')}</button></div><div><span className="sw-highlight-slot" ref={setHighlightSlot}/><DocumentInfoButton drawer={infoDrawer} t={t}/>{pendingAction?.type==='delete'?<button className="chip danger" disabled={busy} onClick={remove}>{t('再次核对删除')}</button>:pendingAction?.type==='restore'?<button className="chip" disabled={busy} onClick={restore}>{t('再次核对恢复')}</button>:selected.deleted?<button className="chip" disabled={busy} onClick={restore}>{t('恢复')}</button>:<><button className="chip" disabled={busy||annotationState.dirty||annotationState.busy} onClick={()=>startEdit(selected)}>{t('编辑')}</button></>}</div></div>
          <h2>{selected.title||t('未命名')}</h2>
          {workspace&&!selected.deleted&&selected.kind==='freewrite'&&<MobileAnsweredQuestions workspace={workspace} recordId={selected.id}/>}
          {selected.deleted&&<p className="conflict-callout">{t('此记录在回收站中，恢复后会回到当前资料库。')}</p>}
          {(selected.kind==='reading_note'||isReadingNoteMetadata(selected.annotation))&&<ReadingNoteSources annotation={selected.annotation} t={t}/>}
          {sectionKinds.collections.includes(selected.kind)&&!selected.deleted&&!legacyAnnotationDraft&&<CollectionHighlights toolbarSlot={highlightSlot} key={libraryId+':'+selected.id} recordId={selected.id} libraryId={libraryId} bodyRef={bodyRef} rpc={highlightRpc} newId={newId} t={t}/>}
          <div ref={bodyRef}>{legacyAnnotationDraft?<AnnotationPanel key={`${libraryId}:${selected.id}`} libraryId={libraryId} original={selected} attachments={attachments} onOpenRecord={workspace?.source} t={t} onStateChange={setAnnotationState}/>:<MarkdownView importInfo={selected.importInfo} onOpenRecord={workspace?.source} displayedTitle={selected.title} markdown={selected.markdown} libraryId={libraryId} recordId={selected.id} attachmentDescriptors={attachments}/>}</div>

          {workspace&&!selected.deleted&&<>
            <MobileExplorationEntry workspace={workspace} record={selected}/>
            {selected.kind!=='reading_note'&&<MaterialActions record={selected} workspace={workspace} bodyRef={bodyRef}/>}
          </>}
          <DocumentInfo record={selected} key={selected.id} drawer={infoDrawer} t={t} title={selected.title}>
          <ArticleReferences ids={selected.sourceIds} {...references} t={t} onOpen={row=>{infoDrawer.current.close();if(workspace)workspace.source(row.id);else read(row.id);}}/>
          <div className="record-facts">{readingArticle?<span className="state-pill">{t(({idea:'想法',draft:'草稿',revision:'修改中',final:'已定稿'})[selected.stage]||'草稿')}</span>:<><span className="state-pill">{kindName(selected.kind,t)}</span><span className="state-pill">{originName(selected.origin,t)}</span></>}</div>
          {readingInfo}
          {selected.sources?.length>0&&<details className="source-picker"><summary>{t('正文来源')} · {selected.sources.length}</summary>{selected.sources.map((segment,index)=><div className="source-segment" key={`${index}-${segment.sourceRef||''}`}><strong>{originName(segment.origin,t)}</strong>{!readingArticle&&segment.sourceRef&&<span>{segment.sourceRef}</span>}<p>{segment.text?.length>220?`${segment.text.slice(0,220)}…`:segment.text}</p></div>)}</details>}
          {attachments.length>0&&<details className="source-picker"><summary>{t('原件与附件')} · {attachments.length}</summary>{attachments.map(file=><div className="attachment-row" key={file.id}><div><strong>{file.name}</strong><span>{byteText(file.byteLength)} · {file.available===false?t('尚未下载'):t('已保存在资料库')}</span></div><div className="node-actions">{file.available!==false&&<><button className="chip" disabled={busy} onClick={()=>openAttachment(file)}>{t('打开','Open')}</button></>}</div></div>)}</details>}

          </DocumentInfo>
        </> : <div className="record-empty"><span>◇</span><p>{t('选择一条记录查看正文和来源。')}</p></div>}
      </div>
    </div>
    {(error||hint)&&<MessageDialog message={error||hint} onClose={()=>{setError('');setHint('');}}/>}
  </section>;
}

function safeHttp(value){try{const url=new URL(value);return ['http:','https:'].includes(url.protocol)?url.href:null;}catch{return null;}}
