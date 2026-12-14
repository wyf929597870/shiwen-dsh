import {createHash,randomUUID} from 'node:crypto';
import {contentHash,sha256} from './canonical.mjs';

// Keep unoccupied identifiers so existing links remain portable. Namespace only collisions.
export function mapMergeSnapshot(db,entities,sourceId,targetId){
  const ids=new Map();
  const reserve=(table,column,values)=>{
    const exists=db.prepare(`SELECT 1 FROM ${table} WHERE ${column}=?`);
    for(const value of values){
      if(!value||ids.has(value)||!exists.get(value))continue;
      const hash=createHash('sha256').update(JSON.stringify([sourceId,targetId,table,value])).digest('hex');
      ids.set(value,`${hash.slice(0,8)}-${hash.slice(8,12)}-4${hash.slice(13,16)}-8${hash.slice(17,20)}-${hash.slice(20,32)}`);
    }
  };
  reserve('records','id',entities.records.map(x=>x.id));
  reserve('versions','id',entities.versions.map(x=>x.id));
  reserve('attachments','id',entities.attachments.map(x=>x.id));
  reserve('sync_activities','activity_id',entities.activities.map(x=>x.activityId));
  reserve('sync_branches','branch_id',entities.branches.map(x=>x.branchId));
  reserve('topic_sync_heads','id',entities.themes.map(x=>x.id));
  reserve('theme_members','id',entities.themes.flatMap(x=>x.members.map(m=>m.id)));
  for(const kind of ['exploration_questions','exploration_discoveries','exploration_reviews','exploration_decisions','exploration_steps'])
    reserve(kind,'id',entities.exploration.filter(item=>item.kind===kind).map(item=>item.data.id));
  const mapped=id=>ids.get(id)??id;
  if(ids.size===0)return {mapped,ids};
  const pointers=new Set(['id','recordId','sourceRecordId','articleId','materialId','versionId','originalVersionId','sourceVersionId',
    'attachmentId','originalAttachmentId','branchId','activityId','targetRecordId','targetAttachmentId','duplicateOf','sourceIds','parentVersionIds','question','record','responseId','annotationId','parentId','child','parent','decision','left_id','right_id','target','pins','auto','seen','candidates','records']);
  const reference=text=>text.replace(/\b(attachment:|record:|shiwen:\/\/record\/)([\w-]+)/g,(all,scheme,id)=>ids.has(id)?all.slice(0,-id.length)+mapped(id):all);
  function rewrite(value,key){
    if(Array.isArray(value))return value.map(item=>rewrite(item,key));
    if(value&&typeof value==='object'){
      for(const field of Object.keys(value))value[field]=rewrite(value[field],field);
      return value;
    }
    if(typeof value!=='string')return value;
    if(pointers.has(key))return mapped(value);
    if(['markdown','text','href','src','sourceRef','quote','prefix','suffix'].includes(key))return reference(value);
    return value;
  }
  const hashes=new Map();
  for(const activity of [...entities.activities,...entities.branches.flatMap(b=>b.activities)]){
    const segments=activity.afterSegments.map(s=>rewrite({...s}));
    hashes.set(activity.afterHash,contentHash(segments.map(s=>s.text).join(''),segments));
  }
  // Phone exploration stores several structured fields as encoded JSON, just like desktop SQLite.
  for(const {data,kind} of entities.exploration){
    for(const key of ['data','source','sources','payload','passage','candidates','resolution','records','pins','auto','seen']){
      const raw=data[key];
      if(typeof raw==='string' && /^[{[]/.test(raw)) data[key]=JSON.stringify(rewrite(JSON.parse(raw),key));
    }
    if(kind==='exploration_decisions')data.source=mapped(data.source);
  }
  rewrite(entities);
  const versions=new Map([...entities.versions,...entities.branches.flatMap(b=>b.versions)].map(v=>[v.id,v]));
  function fixAnchor(row){
    const anchor=row.annotationOf;
    if(anchor&&versions.has(anchor.versionId))anchor.contentHash=sha256(versions.get(anchor.versionId).markdown);
  }
  for(const row of [...entities.records,...versions.values(),...entities.branches.map(b=>b.record)])fixAnchor(row);
  for(const activity of [...entities.activities,...entities.branches.flatMap(b=>b.activities)]){
    activity.beforeHash=hashes.get(activity.beforeHash)??activity.beforeHash;
    activity.afterHash=hashes.get(activity.afterHash)??activity.afterHash;
  }
  return {mapped,ids};
}

const explorationTables=['exploration_questions','exploration_decisions','exploration_aliases','exploration_evidence',
  'exploration_discoveries','exploration_reviews','exploration_responses','exploration_clues','exploration_steps',
  'exploration_pairs','exploration_periods'];

// Both platforms use the same exploration row format. Insert in dependency order and let the
// desktop's ordinary exploration stream publish every inserted or updated row to other devices.
export function importExploration(db,items,sourceId){
  const grouped=Map.groupBy(items,item=>item.kind);
  for(const kind of grouped.keys())if(!explorationTables.includes(kind))throw Error('MERGE_EXPLORATION_UNKNOWN_TYPE');
  for(const table of explorationTables){
    const rows=grouped.get(table);
    if(!rows?.length)continue;
    const columns=new Set(db.prepare(`PRAGMA table_info(${table})`).all().map(c=>c.name));
    for(const {data} of rows){
      if(table==='exploration_decisions'){
        data.action??='merge';data.actor??='phone:'+sourceId;
      }
      if(table==='exploration_periods'){
        const old=db.prepare('SELECT * FROM exploration_periods WHERE period=? AND period_key=?').get(data.period,data.period_key);
        if(old){
          const union=key=>[...new Set([...JSON.parse(old[key]),...JSON.parse(data[key]??'[]')])];
          const pins=union('pins'),auto=union('auto').filter(id=>!pins.includes(id));
          db.prepare('UPDATE exploration_periods SET pins=?,auto=?,seen=?,revision=revision+1,batch=batch+1 WHERE period=? AND period_key=?')
            .run(JSON.stringify(pins),JSON.stringify(auto),JSON.stringify(union('seen')),data.period,data.period_key);
          continue;
        }
      }
      const keys=Object.keys(data);
      if(!keys.length||keys.some(key=>!columns.has(key)))throw Error('MERGE_EXPLORATION_UNKNOWN_FIELD');
      db.prepare(`INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(()=>'?').join(',')})`).run(...keys.map(k=>data[k]));
    }
  }
}

export function publishMergeHistory(db,record,versions,activities,links,head){
  const insert=db.prepare('INSERT INTO sync_changes(change_id,record_id,version_id,action,revision,payload,links,created_at) VALUES(?,?,?,?,?,?,?,?)');
  for(const version of versions.toSorted((a,b)=>a.revision-b.revision)){
    const current=version.id===head.versionId;
    const snapshot=current?record:{...record,title:version.title,markdown:version.markdown,sources:version.sources,updatedAt:version.createdAt};
    const changeId=randomUUID();
    insert.run(changeId,record.id,version.id,'restore',version.revision,JSON.stringify(snapshot),JSON.stringify(links),version.createdAt);
    if(current){
      const bind=db.prepare('UPDATE sync_activities SET change_id=? WHERE activity_id=?');
      for(const item of activities)bind.run(changeId,item.activityId);
    }
  }
}
