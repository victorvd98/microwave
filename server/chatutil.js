/** Returns text → request name (or null if the message isn't a request). Empty prefix = every message counts. */
export function prefixMatcher(prefix) {
  if (!prefix) return (t) => { t = String(t).trim(); return t.length >= 2 ? t : null; };
  const re = new RegExp('^\\s*' + prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:\\s+|$)', 'i');
  return (t) => { t = String(t); if (!re.test(t)) return null; const n = t.replace(re, '').trim(); return n.length >= 2 ? n : null; };
}
