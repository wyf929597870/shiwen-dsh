// Index the reader's text, including inline formatting, independently of Markdown punctuation.
export function passageIndex(root) {
  const walker = document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
  const parts = [];
  let text = '', block = null;
  for (let node=walker.nextNode(); node; node=walker.nextNode()) {
    const parent=node.parentElement;
    if (!parent || parent.closest('button,[role="img"],[data-shiwen-image],.md-attachment-pending')) continue;
    if (!node.data.trim() && /\n/.test(node.data) && !parent.closest('pre')) continue;
    const group=parent.closest('p,li,pre,td,th,h1,h2,h3,h4,h5,h6,blockquote') || root;
    if (parts.length && group!==block) text+='\n';
    block=group;
    parts.push({node,start:text.length,end:text.length+node.length});
    text+=node.data;
  }
  return {text,parts};
}

export function capturePassage(root,selection) {
  if (!root || !selection?.rangeCount || selection.isCollapsed) return null;
  const range=selection.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return null;
  const {text,parts}=passageIndex(root);
  let start,end;
  for (const part of parts) {
    if (!range.intersectsNode(part.node)) continue;
    const lo=part.start+(range.startContainer===part.node?range.startOffset:0);
    const hi=range.endContainer===part.node?part.start+range.endOffset:part.end;
    if (lo>=hi) continue;
    start??=lo;
    end=hi;
  }
  if (start===undefined) return null;
  const quote=text.slice(start,end);
  if (!quote.trim()) return null;
  return {start,quote,prefix:text.slice(Math.max(0,start-64),start),suffix:text.slice(end,end+64)};
}

// Re-anchor after edits or renderer differences. Keep ambiguous passages in the list.
export function locatePassage(text,{start,quote,prefix,suffix}) {
  if (!quote) return -1;
  const end=start+quote.length;
  if (text.slice(start,end)===quote && text.slice(Math.max(0,start-prefix.length),start)===prefix &&
      text.slice(end,end+suffix.length)===suffix) return start;
  let best=-1, score=-1, tied=false;
  for (let at=text.indexOf(quote); at!==-1; at=text.indexOf(quote,at+1)) {
    let left=0,right=0;
    while (left<prefix.length && text[at-1-left]===prefix[prefix.length-1-left]) left++;
    while (right<suffix.length && text[at+quote.length+right]===suffix[right]) right++;
    const total=left+right;
    if (total>score) { score=total; best=at; tied=false; }
    else if (total===score) tied=true;
  }
  return tied?-1:best;
}

export function clearPassages(root) {
  for (const mark of root.querySelectorAll('mark[data-passage-ids]')) {
    const parent=mark.parentNode;
    mark.replaceWith(...mark.childNodes);
    parent.normalize();
  }
}

export function paintPassages(root,rows) {
  clearPassages(root);
  const {text,parts}=passageIndex(root);
  const positions=new Map(rows.map(row=>[row.id,locatePassage(text,row)]));
  const ranges=rows.map(row=>({id:row.id,start:positions.get(row.id),length:row.quote.length}))
    .filter(r=>r.start>=0).sort((a,b)=>a.start-b.start);
  let cursor=0,active=[];
  for (const {node,start,end} of parts) {
    active=active.filter(r=>r.start+r.length>start);
    while (cursor<ranges.length && ranges[cursor].start<end) active.push(ranges[cursor++]);
    if (!active.length) continue;
    const cuts=new Set([start,end]);
    for (const r of active) {cuts.add(Math.max(start,r.start));cuts.add(Math.min(end,r.start+r.length));}
    const offsets=[...cuts].filter(p=>p>=start&&p<=end).sort((a,b)=>a-b);
    const output=document.createDocumentFragment();
    for (let i=1;i<offsets.length;i++) {
      const a=offsets[i-1],b=offsets[i];
      const ids=active.filter(r=>r.start<=a && b<=r.start+r.length).map(r=>r.id);
      const segment=node.data.slice(a-start,b-start);
      if (!ids.length) output.append(segment);
      else {
        const mark=document.createElement('mark');
        mark.dataset.passageIds=ids.join(' ');
        mark.tabIndex=-1;
        mark.textContent=segment;
        output.append(mark);
      }
    }
    node.replaceWith(output);
  }
  return positions;
}
