import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { STATUS_ORDER, VIEW_STATUSES } from '../src/anchors/drift.js';

const ROOT = path.join(import.meta.dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'conductor.plugin.json'), 'utf8'));
const entry = manifest.conventions.find((c) => c.slug === 'atlas');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const fragment = read(entry.file);
const scaffold = read(entry.scaffold.file);
const toolNames = manifest.mcp.tools.map((t) => t.name);

// A port of cc's splitSkillPart (shared/skillPart.ts): the inline part is above the marker, the skill body below.
const MARKER_START = /^<!-- cc:skill(?=[ :]|-->)/;
const MARKER = /^<!-- cc:skill(?::(\S*))?(?: (.*?))? ?-->$/;
function split(text) {
  const lines = text.split('\n');
  const at = lines.flatMap((l, i) => (MARKER_START.test(l) ? [i] : []));
  assert.equal(at.length, 1, 'exactly one skill marker');
  const m = MARKER.exec(lines[at[0]]);
  assert.ok(m, 'well-formed marker');
  assert.equal(m[1], undefined, 'unnamed marker');
  return { description: m[2], inline: lines.slice(0, at[0]).join('\n'), skill: lines.slice(at[0] + 1).join('\n') };
}
const parts = split(fragment);
const all = [fragment, scaffold].join('\n');

test('every code-atlas__<name> in the convention text is a manifest tool', () => {
  const used = [...all.matchAll(/code-atlas__(\w+)/g)].map((m) => m[1]);
  assert.ok(used.length > 0);
  for (const name of used) assert.ok(toolNames.includes(name), `unknown tool ${name}`);
});

test('no manifest tool name appears in backticks without its code-atlas__ prefix', () => {
  for (const name of toolNames) assert.ok(!all.includes(`\`${name}\``), `bare \`${name}\``);
});

test('the text names every tool of the core loop: read, write, check', () => {
  for (const name of ['read_atlas', 'put_elements', 'put_view', 'check']) assert.ok(all.includes(`code-atlas__${name}`), name);
});

test('the fragment has one well-formed unnamed marker, a one-clause description and a body', () => {
  assert.match(parts.description, /^Use when [^.;]+\.$/);
  assert.ok(parts.skill.trim().length > 0);
});

test('the inline part names the skill cc delivers for this plugin and slug', () => {
  assert.ok(parts.inline.includes(`cc-project-${manifest.id}:${entry.slug}`));
});

test('the check rule is inline; the procedure is in the skill only', () => {
  assert.ok(parts.inline.includes('code-atlas__check'));
  for (const s of ['changed', 'missing', 'ambiguous', 'invalid']) assert.ok(parts.inline.includes(s), s);
  for (const s of ['stamp: true', 'atlas.shared']) {
    assert.ok(parts.skill.includes(s), `skill: ${s}`);
    assert.ok(!parts.inline.includes(s), `inline: ${s}`);
  }
});

test('no non-empty line sits in both parts', () => {
  const inline = new Set(parts.inline.split('\n').map((l) => l.trim()).filter(Boolean));
  for (const l of parts.skill.split('\n').map((l) => l.trim()).filter(Boolean)) assert.ok(!inline.has(l), l);
});

test('the statuses the text acts on are the ones the tools report', () => {
  for (const s of ['changed', 'missing', 'ambiguous', 'invalid']) {
    assert.ok(new Set([...STATUS_ORDER, ...VIEW_STATUSES]).has(s), s);
    assert.ok(all.includes(`\`${s}\``), `names ${s}`);
  }
});

test('the shared-write rule keys on a field every tool reports, and the text shells out to no git check', () => {
  const field = /`atlas\.(\w+)`/.exec(parts.skill)?.[1];
  assert.equal(field, 'shared');
  for (const tool of manifest.mcp.tools) assert.ok(field in tool.outputSchema.properties.atlas.properties, `${tool.name} reports atlas.${field}`);
  assert.ok(!/check-ignore/.test(fragment), 'the tool computes the link state, not the worker');
  assert.ok(!fragment.includes('atlas.mode'), 'no rule keyed on the physical mode');
});

test('the scaffold asks, then delegates linking to the worktree-hooks samples', () => {
  for (const s of ['AskUserQuestion', 'In-tree', 'Out-of-tree', 'git rev-parse --git-path info/exclude', 'never overwrite',
    'code-conductor:worktree-hooks', 'create-link-from-parent', 'delete-unlink-links', 'post-worktree-create.sh',
    'pre-worktree-delete.sh', 'LINKS', '/.atlas', 'Windows']) assert.ok(scaffold.includes(s), s);
});

test('the scaffold carries no link logic of its own', () => {
  assert.ok(!scaffold.includes('```'));
  for (const s of ['ln -s', 'mklink', 'cygpath', 'cc-linked-paths']) assert.ok(!scaffold.includes(s), s);
});

test('the text names no path into this repo and no path:line', () => {
  for (const text of [fragment, scaffold]) {
    assert.ok(!/(^|[\s(`])(docs|src|tests)\//m.test(text));
    assert.ok(!/\S\.\w+:\d+/.test(text));
  }
});

test('the scaffold\'s hook wrapper cds to CC_WORKTREE_PATH, defaulting to the current directory', () => {
  const wrapper = /`(\( cd [^`]*<sample> \))`/.exec(scaffold)?.[1];
  assert.ok(wrapper, 'the scaffold shows the wrapper');
  assert.match(wrapper, /\$\{CC_WORKTREE_PATH:-\.\}/, 'an unset variable defaults to . explicitly: cd "" is a no-op in bash and dash');
  const script = wrapper.replace('<sample>', 'pwd');
  const dir = (n) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), n)));
  const here = dir('atlas-wrap-here-');
  const wt = dir('atlas-wrap-wt-');
  try {
    const run = (env) => execFileSync('bash', ['-c', script], { cwd: here, env: { PATH: process.env.PATH, ...env }, encoding: 'utf8' }).trim();
    assert.equal(run({}), here);
    assert.equal(run({ CC_WORKTREE_PATH: wt }), wt);
  } finally {
    fs.rmSync(here, { recursive: true });
    fs.rmSync(wt, { recursive: true });
  }
});

test('every cc.code_atlas.<tool> the skill calls is a manifest tool', () => {
  const used = [...parts.skill.matchAll(/cc\.code_atlas\.(\w+)/g)].map((m) => m[1]);
  assert.ok(used.length > 0);
  for (const name of used) assert.ok(toolNames.includes(name), `unknown tool ${name}`);
});

test('the skill no longer carries an unstamped helper', () => {
  assert.doesNotMatch(parts.skill, /const unstamped|unstamped\(|const STAMP/);
});
