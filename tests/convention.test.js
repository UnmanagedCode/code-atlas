import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { STATUS_ORDER, VIEW_STATUSES } from '../src/anchors/drift.js';
import { parseBlocks } from '../src/model/transitionBlock.js';

const ROOT = path.join(import.meta.dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'conductor.plugin.json'), 'utf8'));
const entry = manifest.conventions.find((c) => c.slug === 'atlas');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const fragment = read(entry.file);
const scaffold = read(entry.scaffold.file);
const toolNames = manifest.mcp.tools.map((t) => t.name);

const pluginRoot = manifest.claudePlugin;
const SKILL_DIR = 'author-atlas';
const skillFile = `${pluginRoot}/skills/${SKILL_DIR}/SKILL.md`;
const pluginJson = JSON.parse(read(`${pluginRoot}/.claude-plugin/plugin.json`));
const skillText = read(skillFile);
const FRONT = /^---\nname: ([a-z0-9-]+)\ndescription: (.+)\n---\n/;
const front = FRONT.exec(skillText);
const skill = { name: front?.[1], description: front?.[2], body: skillText.slice(front?.[0].length ?? 0) };
const skillName = `${pluginJson.name}:${skill.name}`;
const all = [fragment, scaffold, skillText].join('\n');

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

test('the skill has the frontmatter Claude Code reads, a one-clause description and a body', () => {
  assert.ok(front, 'frontmatter matched');
  assert.equal(skill.name, SKILL_DIR);
  assert.match(skill.description, /^Use when [^.;]+\.$/);
  assert.ok(skill.body.trim().length > 0);
});

test('the Claude Code plugin root is tracked and named for the manifest id', () => {
  assert.ok(!path.isAbsolute(pluginRoot) && !pluginRoot.split('/').includes('..'), 'a relative root with no ..');
  for (const f of [skillFile, `${pluginRoot}/.claude-plugin/plugin.json`]) {
    assert.doesNotThrow(() => execFileSync('git', ['ls-files', '--error-unmatch', f], { cwd: ROOT, stdio: 'ignore' }), `${f} is tracked`);
  }
  assert.equal(pluginJson.name, manifest.id);
});

test('the fragment carries no skill marker, so cc delivers no convention-scoped duplicate', () => {
  assert.doesNotMatch(fragment, /^<!-- cc:skill/m);
});

test('the fragment and the scaffold name the always-on skill', () => {
  for (const text of [fragment, scaffold]) {
    assert.ok(text.includes(skillName), skillName);
    assert.ok(!text.includes('cc-project-'));
  }
});

test('the check rule is in the fragment; the procedure is in the skill only', () => {
  assert.ok(fragment.includes('code-atlas__check'));
  for (const s of ['changed', 'missing', 'ambiguous', 'invalid']) assert.ok(fragment.includes(s), s);
  for (const s of ['stamp: true', 'atlas.shared']) {
    assert.ok(skill.body.includes(s), `skill: ${s}`);
    assert.ok(!fragment.includes(s), `inline: ${s}`);
  }
});

test('no non-empty line sits in both the fragment and the skill', () => {
  const inline = new Set(fragment.split('\n').map((l) => l.trim()).filter(Boolean));
  for (const l of skill.body.split('\n').map((l) => l.trim()).filter(Boolean)) assert.ok(!inline.has(l), l);
});

test('the statuses the text acts on are the ones the tools report', () => {
  for (const s of ['changed', 'missing', 'ambiguous', 'invalid']) {
    assert.ok(new Set([...STATUS_ORDER, ...VIEW_STATUSES]).has(s), s);
    assert.ok(all.includes(`\`${s}\``), `names ${s}`);
  }
});

test('the shared-write rule keys on a field every tool reports, and the text shells out to no git check', () => {
  const field = /`atlas\.(\w+)`/.exec(skill.body)?.[1];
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
  for (const text of [fragment, scaffold, skillText]) {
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
  const used = [...skill.body.matchAll(/cc\.code_atlas\.(\w+)/g)].map((m) => m[1]);
  assert.ok(used.length > 0);
  for (const name of used) assert.ok(toolNames.includes(name), `unknown tool ${name}`);
});

test('the skill no longer carries an unstamped helper', () => {
  assert.doesNotMatch(skill.body, /const unstamped|unstamped\(|const STAMP/);
});

// The opt-in transition texts: a conductor convention split by its skill marker, and the worker skill.
const tEntry = manifest.conventions.find((c) => c.slug === 'transitions');
const tConvention = tEntry ? read(tEntry.file) : '';
const MARKER = /^<!-- cc:skill (.+) -->$/m;
const tSkillText = read(`${pluginRoot}/skills/transition/SKILL.md`);
const tFront = FRONT.exec(tSkillText);
const tTexts = [tConvention, tSkillText];

// Invariant: the transition convention is opt-in for conductors only: one sentence loads into every conductor, the rest is a skill.
test('the transitions convention is conductor-scoped; above its well-formed skill marker is one sentence naming the skill', () => {
  assert.ok(tEntry, 'a transitions entry');
  assert.equal(tEntry.scope, 'conductor');
  assert.equal(tEntry.scaffold, undefined);
  const marker = MARKER.exec(tConvention);
  assert.ok(marker, 'one cc:skill marker on its own line');
  assert.equal(tConvention.match(/<!-- cc:skill/g).length, 1);
  assert.match(marker[1], /^Use when [^;]+\.$/);
  assert.ok(!marker[1].includes('--'), 'nothing in the description closes the comment early');
  const above = tConvention.slice(0, marker.index).split('\n').filter((l) => l.trim() && !l.startsWith('#')).join(' ').trim();
  assert.equal(above.match(/[.!?](\s|$)/g)?.length, 1, `one sentence: ${above}`);
  assert.ok(above.includes(`\`cc-conductor-${manifest.id}:${tEntry.slug}\``), 'names the convention skill');
});

// Invariant: the worker skill loads as code-atlas:transition with the frontmatter Claude Code reads.
test('the transition skill has frontmatter, a one-clause description, and points at author-atlas', () => {
  assert.ok(tFront, 'frontmatter matched');
  assert.equal(tFront[1], 'transition');
  assert.match(tFront[2], /^Use when [^.;]+\.$/);
  assert.ok(tSkillText.includes(skillName), 'invokes author-atlas too');
  assert.ok(tConvention.includes(`${pluginJson.name}:${tFront[1]}`), 'the convention briefs workers with it');
});

// Invariant: the transition texts name only tools that exist, always prefixed, and no repo path or path:line.
test('every tool the transition texts name is a manifest tool, prefixed, and they name no repo path', () => {
  for (const text of tTexts) {
    const used = [...text.matchAll(/code-atlas__(\w+)|cc\.code_atlas\.(\w+)/g)].map((m) => m[1] ?? m[2]);
    assert.ok(used.length > 0);
    for (const name of used) assert.ok(toolNames.includes(name), `unknown tool ${name}`);
    for (const name of toolNames) assert.ok(!text.includes(`\`${name}\``), `bare \`${name}\``);
    assert.ok(!/(^|[\s(`])(docs|src|tests)\//m.test(text));
    assert.ok(!/\S\.\w+:\d+/.test(text));
  }
});

// Invariant: ordinary atlas upkeep says nothing of transitions: the opt-in is the conductor convention alone.
test('the atlas convention does not mention transitions', () => {
  assert.ok(!/transition/i.test(fragment));
  assert.ok(!/transition/i.test(scaffold));
});

// Invariant: the block a planner copies from the skill is one import_transition accepts.
test('the skill\'s atlas-transition example parses as a block', () => {
  const r = parseBlocks(tSkillText);
  assert.equal(r.error, undefined, r.error);
  assert.equal(r.block.id, 'payment-retry');
  assert.ok(r.block.calls.length > 0);
});

// Invariant: the skills work in any project, whether or not it enabled the Code Atlas project convention: neither skill
// nor the transitions convention's skill part names that convention or its file.
test('neither skill nor the conductor skill text mentions the project convention', () => {
  const skillPart = tConvention.slice(MARKER.exec(tConvention)?.index ?? 0);
  for (const [name, text] of [['author-atlas', skillText], ['transition', tSkillText], ['transitions convention skill', skillPart]]) {
    for (const s of [entry.file, path.basename(entry.file), `${entry.name} convention`, 'project convention']) {
      assert.ok(!text.toLowerCase().includes(s.toLowerCase()), `${name} mentions ${s}`);
    }
  }
});
