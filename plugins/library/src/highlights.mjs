import {sectionKinds} from '../legacy/record-sections.mjs';

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const version = /^\d{13}-[0-9a-f-]{36}$/;
const string = (value, max) => typeof value === 'string' && value.length <= max;
export function validateHighlight(row) {
  if (!row || !uuid.test(row.id) || !string(row.recordId,100) || !row.recordId ||
      !version.test(row.version) || !Number.isSafeInteger(row.start) || row.start < 0 ||
      !string(row.quote,8192) || !row.quote.trim() || !string(row.prefix,64) || !string(row.suffix,64) ||
      !string(row.note,8192) || typeof row.deleted !== 'boolean') throw Error('划线数据无效');
  return Object.fromEntries(['id','recordId','version','start','quote','prefix','suffix','note','deleted'].map(key=>[key,row[key]]));
}

export function createHighlights(db, get) {
  db.exec(`CREATE TABLE IF NOT EXISTS collection_highlights(seq INTEGER PRIMARY KEY AUTOINCREMENT,
    record TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, UNIQUE(record,id));`);
  const read = db.prepare('SELECT data FROM collection_highlights WHERE record=? AND id=?');
  const write = db.prepare('INSERT OR REPLACE INTO collection_highlights(record,id,data) VALUES(?,?,?)');
  function source(id) {
    const record = get(id);
    if (!record || record.deleted || !sectionKinds.collections.includes(record.kind)) throw Error('收藏原文不可用');
  }
  const merge = db.transaction((input, expected) => {
    const row = validateHighlight(input);
    const prior = read.get(row.recordId,row.id);
    const old = prior && JSON.parse(prior.data);
    if (old?.version === row.version) return old;
    if (expected !== undefined && (old?.version ?? null) !== expected) throw Error('划线已变化，请重新打开本篇划线');
    if (old && (old.deleted || (!row.deleted && old.version > row.version))) return old;
    write.run(row.recordId,row.id,JSON.stringify(row));
    return row;
  });
  return {
    list({recordId}) {
      source(recordId);
      return db.prepare('SELECT data FROM collection_highlights WHERE record=?').all(recordId).map(r=>JSON.parse(r.data)).filter(r=>!r.deleted);
    },
    save({row, expectedVersion=null}) { source(row.recordId); return merge(row,expectedVersion); },
    merge: row=>merge(row,undefined),
    changes({after=0}) {
      if (!Number.isSafeInteger(after) || after<0) throw Error('无效的划线游标');
      const page=db.prepare('SELECT seq,data FROM collection_highlights WHERE seq>? ORDER BY seq LIMIT 32').all(after);
      return {items:page.map(r=>JSON.parse(r.data)),next:page.at(-1)?.seq??after,more:page.length===32};
    }
  };
}
