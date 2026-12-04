// The text views of each tool's reply: compact, carrying every id and ref an agent acts on.

const where = (a) => (a.scope === 'cross' ? 'cross-project atlas' : `${a.project}${a.worktree ? `/${a.worktree}` : ''} atlas (${[a.mode, a.shared ? 'shared' : a.ignored ? 'ignored' : null].filter(Boolean).join(', ')})`);
const problemLine = (p) => `  ${p.severity === 'error' ? 'E' : 'W'} ${p.code} ${p.file} ${p.path}: ${p.message}`;
const problemsBlock = (ps) => (ps.length ? [`problems (${ps.length}):`, ...ps.map(problemLine)] : ['problems: none']);

function anchorLine(a) {
  const loc = a.line ? `:${a.line}${a.endLine && a.endLine > a.line ? `-${a.endLine}` : ''}` : '';
  return `    ${a.status.padEnd(11)} ${a.ref}${loc}${a.reason ? ` — ${a.reason}` : ''}${a.editorLink ? `\n                ${a.editorLink}` : ''}`;
}

function viewStatusBlock(s) {
  const lines = [`view ${s.id}: ${s.status}${s.verifiedAt ? ` (verified ${s.verifiedAt.at}${s.verifiedAt.commit ? ` at ${s.verifiedAt.commit.slice(0, 12)}` : ''})` : ' (never verified)'}`];
  if (s.elements.length) lines.push(`  elements: ${s.elements.map((e) => `${e.ref}=${e.status}`).join(', ')}`);
  if (s.anchors.length) lines.push('  anchors:', ...s.anchors.map(anchorLine));
  if (s.problems.length) lines.push(...s.problems.map(problemLine));
  return lines;
}

export const views = {
  readAtlas: (d) => [
    `${where(d.atlas)} at ${d.atlas.root ?? '(no root)'}`,
    `elements (${d.elements.length}): ${d.elements.map((e) => `${e.id} [${e.kind}]`).join(', ') || 'none'}`,
    `views (${d.views.length}):`,
    ...d.views.map((v) => `  ${v.id} — ${v.title ?? '(untitled)'} [${v.tier}${v.type ? `/${v.type}` : ''}]${v.verifiedAt ? ` verified ${v.verifiedAt.at}` : ''}`),
    ...problemsBlock(d.problems),
  ].join('\n'),
  getView: (d) => [
    `${where(d.atlas)}`,
    `view ${JSON.stringify(d.view)}`,
    ...(d.source !== null ? ['source:', d.source] : []),
    `elements: ${JSON.stringify(d.elements)}`,
    ...viewStatusBlock(d.status),
  ].join('\n'),
  putElements: (d) => `${where(d.atlas)}: created ${d.created.join(', ') || 'none'}; updated ${d.updated.join(', ') || 'none'}`,
  putView: (d) => `${where(d.atlas)}: view ${d.view} ${d.created ? 'created' : 'updated'}`,
  remove: (d) => `${where(d.atlas)}: deleted elements ${d.deleted.elements.join(', ') || 'none'}; views ${d.deleted.views.join(', ') || 'none'}`,
  check: (d) => [
    `${where(d.atlas)}: ${d.valid ? 'valid' : 'INVALID'}`,
    ...(d.stamped ? [`stamped ${d.stamped.anchors} anchor(s) in ${d.stamped.views.join(', ')} at ${d.stamped.at}${d.stamped.commit ? ` (HEAD ${d.stamped.commit.slice(0, 12)})` : ''}`] : []),
    ...d.views.flatMap(viewStatusBlock),
    ...problemsBlock(d.problems),
  ].join('\n'),
};
