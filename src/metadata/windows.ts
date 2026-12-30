/** Conservative candidate components only. Never rewrites metadata or creates a path. */
export function windowsComponentIssues(text: string): string[] {
  const issues: string[] = [];
  if (!text.trim() || text==='.' || text==='..') issues.push('empty/dot component');
  if (text.trimStart()!==text) issues.push('leading whitespace');
  if (text.length>120) issues.push('component exceeds prototype limit (120 UTF-16 units)');
  if (/[<>:"/\\|?*\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(text)) issues.push('unsafe character');
  if (/[. ]$/.test(text)) issues.push('trailing dot/space');
  const stem=text.split('.')[0]!.trimEnd();
  if (/^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])$/i.test(stem)) issues.push('reserved Windows device name');
  for (const c of text) if (c.length===1 && c.charCodeAt(0)>=0xd800 && c.charCodeAt(0)<=0xdfff) issues.push('unpaired surrogate');
  return issues;
}
export function componentCollisions(components: string[]): boolean {
  const keys=components.map(s=>s.normalize('NFC').toUpperCase());
  return new Set(keys).size!==keys.length;
}
