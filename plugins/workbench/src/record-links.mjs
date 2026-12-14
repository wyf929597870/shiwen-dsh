// Import metadata records the destination chosen by the wiki importer.
function decode(value) {
  try { return decodeURIComponent(value); } catch { return value; }
}

function recordId(target, info) {
  const direct = /^(?:record:|shiwen:\/\/record\/)([\w-]+)$/i.exec(target);
  if (direct) return direct[1];
  if (!info?.links?.length || /^(?:https?:|mailto:|\/\/)/i.test(target)) return null;
  const name = decode(target);
  const original = info.links.find(link => typeof link.target === 'string'
    && decode(link.target.split('|')[0]) === name);
  if (original) return original.record;
  // Synced imports retain the resolved relative path, sometimes without the raw target.
  if (/^(?:[a-z][\w+.-]*:|\/|#)/i.test(name)) return null;
  const path = name.split('#')[0];
  const base = (info.path || '').split('/').slice(0, -1);
  for (const part of path.split('/')) {
    if (part === '..') base.pop();
    else if (part && part !== '.') base.push(part);
  }
  const resolved = base.join('/');
  return info.links.find(link => !link.target && (link.path === resolved || link.path === resolved + '.md'))?.record;
}

export function recordLinks(md) {
  const originalOpen = md.renderer.rules.link_open;
  function anchor(id) {
    return '<a href="record:' + md.utils.escapeHtml(id) + '" data-record-id="' + md.utils.escapeHtml(id) + '">';
  }
  md.renderer.rules.link_open = (tokens, index, options, env, self) => {
    const id = env?.recordLinks && recordId(tokens[index].attrGet('href'), env.importInfo);
    if (id) return anchor(id);
    return originalOpen ? originalOpen(tokens, index, options, env, self) : self.renderToken(tokens, index, options);
  };
  md.inline.ruler.before('link', 'wiki_record', (state, silent) => {
    if (!state.env?.recordLinks || state.linkLevel || !state.src.startsWith('[[', state.pos)) return false;
    const end = state.src.indexOf(']]', state.pos + 2);
    if (end < 0 || end + 2 > state.posMax) return false;
    const [target, ...alias] = state.src.slice(state.pos + 2, end).split('|');
    const id = recordId(target, state.env.importInfo);
    if (!id) return false;
    if (!silent) {
      const token = state.push('wiki_record', '', 0);
      token.meta = {id, label:alias.join('|') || target};
    }
    state.pos = end + 2;
    return true;
  });
  md.renderer.rules.wiki_record = (tokens, index) => {
    const {id, label} = tokens[index].meta;
    return anchor(id) + md.utils.escapeHtml(label) + '</a>';
  };
}

export function followRecordLink(event, open) {
  const link = event.target.closest?.('a[data-record-id]');
  if (!link || !open) return;
  event.preventDefault();
  open(link.dataset.recordId);
}
