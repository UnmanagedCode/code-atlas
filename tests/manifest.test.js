import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { STATUS_ORDER, VIEW_STATUSES } from '../src/anchors/drift.js';
import { createTools } from '../src/mcp/tools.js';
import { formatAnchor } from '../src/model/anchorString.js';
import { parseRef } from '../src/model/refs.js';
import { EDGE_FAMILIES } from '../src/sketch/families.js';
import { ATLAS_SCOPES, CANONICAL_KEYS, CHANGE_KINDS, FLOW_STYLES, FRAGMENT_KINDS, GROUP_KINDS, ID_RE, KINDS, MEMBER_KINDS, MESSAGE_KINDS, MODES, PROJECT_RE, RELATION_KINDS, STEP_KINDS, TIERS, TYPE_KINDS, VIEW_TYPES, VISIBILITIES } from '../src/model/schema.js';
import { RENDER_SIDES } from '../src/render/renderView.js';
import { VERDICTS } from '../src/transitionOps.js';
import { checkSchema } from './_jsonSchemaSubset.js';

// cc loads the manifest only if it stays inside what src/plugins/manifest.ts accepts.
const ROOT = path.join(import.meta.dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'conductor.plugin.json'), 'utf8'));
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

// cc's KNOWN_TOP_KEYS, its per-property allow-list (ALLOWED_PROP_KEYS) and the keys an inputSchema root may carry.
const TOP_KEYS = new Set(['id', 'name', 'version', 'pluginApi', 'backend', 'frontend', 'mcp', 'conventions', 'roles', 'playbooks', 'claudePlugin', 'runCode', 'menuItems']);
const PROP_KEYS = new Set(['type', 'enum', 'minLength', 'maxLength', 'pattern', 'minimum', 'maximum', 'items', 'description', 'default']);
const ROOT_KEYS = new Set(['type', 'properties', 'required', 'description', 'additionalProperties']);
const TOOL_KEYS = new Set(['name', 'description', 'inputSchema', 'outputSchema', 'audience']);

test('identity: id, display name, version, api', () => {
  for (const k of Object.keys(manifest)) assert.ok(TOP_KEYS.has(k), `top-level key ${k}`);
  assert.equal(manifest.id, 'code-atlas');
  assert.equal(manifest.name, 'Code Atlas');
  assert.equal(manifest.version, pkg.version);
  assert.equal(manifest.pluginApi, 1);
  assert.deepEqual(manifest.backend, { start: 'node server.js', healthPath: '/api/health' });
  assert.equal(manifest.mcp.endpoint, '/api/mcp');
  assert.ok(manifest.mcp.timeoutMs <= 120000, 'within cc MCP_TIMEOUT_CAP');
});

test('the manifest tools are exactly the tools the backend serves', () => {
  const served = Object.keys(createTools({}, {})).sort();
  assert.deepEqual(manifest.mcp.tools.map((t) => t.name).sort(), served);
});

test('every inputSchema is flat and uses only keys cc validates', () => {
  for (const tool of manifest.mcp.tools) {
    for (const k of Object.keys(tool)) assert.ok(TOOL_KEYS.has(k), `${tool.name}: key ${k}`);
    assert.ok(tool.description.length > 0);
    const s = tool.inputSchema;
    assert.equal(s.type, 'object', tool.name);
    for (const k of Object.keys(s)) assert.ok(ROOT_KEYS.has(k), `${tool.name}: root key ${k}`);
    for (const r of s.required ?? []) assert.ok(r in s.properties, `${tool.name}: required ${r}`);
    for (const [prop, spec] of Object.entries(s.properties)) {
      for (const k of Object.keys(spec)) assert.ok(PROP_KEYS.has(k), `${tool.name}.${prop}: key ${k}`);
      if (spec.items) for (const k of Object.keys(spec.items)) assert.ok(['type', 'description'].includes(k), `${tool.name}.${prop}.items: ${k}`);
      if (spec.pattern) new RegExp(spec.pattern);
    }
  }
});

test('the common arguments match the backend’s own rules', () => {
  for (const tool of manifest.mcp.tools) {
    const p = tool.inputSchema.properties;
    assert.deepEqual(p.atlas.enum, ATLAS_SCOPES, tool.name);
    assert.equal(p.project.pattern, PROJECT_RE.source, tool.name);
    assert.equal(p.worktree.type, 'string', tool.name);
  }
});

test('every outputSchema is inside cc’s strict subset with an object root', () => {
  for (const tool of manifest.mcp.tools) {
    assert.doesNotThrow(() => checkSchema(tool.outputSchema), tool.name);
    assert.equal(tool.outputSchema.type, 'object');
  }
});

/** Every enum under a property named `key` in `schema`: `[{path, enum, parent}]`, `parent` being the object schema holding it. */
function enumsNamed(schema, key, at = '$', parent = null, out = []) {
  if (!schema || typeof schema !== 'object') return out;
  if (Array.isArray(schema.enum) && at.endsWith(`.${key}`)) out.push({ path: at, enum: schema.enum, parent });
  for (const [k, s] of Object.entries(schema.properties ?? {})) enumsNamed(s, key, `${at}.${k}`, schema, out);
  if (schema.items) enumsNamed(schema.items, key, `${at}[]`, parent, out);
  return out;
}

test('every atlas object an output schema declares requires boolean ignored and shared', () => {
  for (const tool of manifest.mcp.tools) {
    const atlas = tool.outputSchema.properties.atlas;
    assert.ok(atlas.required.includes('ignored') && atlas.required.includes('shared'), tool.name);
    assert.equal(atlas.properties.ignored.type, 'boolean', tool.name);
    assert.equal(atlas.properties.shared.type, 'boolean', tool.name);
    assert.ok(atlas.required.includes('link'), `${tool.name} requires link`);
    assert.deepEqual(atlas.properties.link.required, ['main', 'command'], tool.name);
  }
});

test('every verifiedAt schema declares worktree, and check.stamped requires notice', () => {
  const schemas = (o) => (o && typeof o === 'object' ? Object.entries(o).flatMap(([k, v]) => (k === 'verifiedAt' && v.properties ? [v] : schemas(v))) : []);
  let seen = 0;
  for (const tool of manifest.mcp.tools) {
    for (const va of schemas(tool.outputSchema)) {
      seen++;
      assert.equal(va.properties.worktree.type, 'string', tool.name);
      assert.ok(!va.required.includes('worktree'), `${tool.name}: absent for a main-checkout stamp`);
      assert.equal(va.properties.arrangement.type, 'string', tool.name);
      assert.ok(!va.required.includes('arrangement'), `${tool.name}: absent from a stamp that predates it`);
    }
  }
  assert.equal(seen, 4, 'read_atlas views, get_view status and transition.before.status, check views');
  const stamped = manifest.mcp.tools.find((t) => t.name === 'check').outputSchema.properties.stamped;
  assert.ok(stamped.required.includes('notice'));
  assert.deepEqual(stamped.properties.notice.type, ['string', 'null']);
});

test('both ViewStatus schemas declare and require rearranged as a boolean', () => {
  const tools = Object.fromEntries(manifest.mcp.tools.map((t) => [t.name, t.outputSchema]));
  const statuses = [tools.get_view.properties.status, tools.check.properties.views.items];
  for (const st of statuses) {
    assert.equal(st.properties.rearranged.type, 'boolean');
    assert.ok(st.required.includes('rearranged'));
  }
});

test('every status, scope and mode enum in every output schema is the code’s own list', () => {
  for (const tool of manifest.mcp.tools) {
    const o = tool.outputSchema;
    const scopes = enumsNamed(o, 'scope');
    const modes = enumsNamed(o, 'mode');
    assert.ok(scopes.length >= 1 && modes.length >= 1, `${tool.name} reports its atlas`);
    for (const e of scopes) assert.deepEqual(e.enum, ATLAS_SCOPES, `${tool.name} ${e.path}`);
    for (const e of modes) assert.deepEqual(e.enum, MODES, `${tool.name} ${e.path}`);
    for (const e of enumsNamed(o, 'status')) {
      // A ViewStatus object (it lists anchors) takes VIEW_STATUSES; an element or anchor status takes STATUS_ORDER.
      const expected = e.parent?.properties?.anchors ? VIEW_STATUSES : STATUS_ORDER;
      assert.deepEqual(e.enum, expected, `${tool.name} ${e.path}`);
    }
  }
  const statusTools = manifest.mcp.tools.filter((t) => enumsNamed(t.outputSchema, 'status').length).map((t) => t.name).sort();
  assert.deepEqual(statusTools, ['check', 'get_view', 'import_transition', 'put_elements', 'put_view']);
});

// cc's validateFrontend accepts only these keys; menuItems entries are {label ≤ MENU_LABEL_MAX, scope, path}.
const FRONTEND_KEYS = new Set(['path', 'navLabel', 'category', 'keepAlive', 'icon']);
const MENU_LABEL_MAX = 40;
const MENU_PATH_RE = /^\/(?:[A-Za-z0-9\-._~!$&'()*+,;=:@]+(?:\/[A-Za-z0-9\-._~!$&'()*+,;=:@]+)*)?\/?$/;

test('the viewer page: a frontend cc accepts, labelled Atlas in the Apps menu, kept alive', () => {
  for (const k of Object.keys(manifest.frontend)) assert.ok(FRONTEND_KEYS.has(k), `frontend.${k}`);
  assert.deepEqual(manifest.frontend, { path: '/', navLabel: 'Atlas', category: 'Review & knowledge', icon: 'map', keepAlive: true });
  const html = fs.readFileSync(path.join(ROOT, 'frontend/index.html'), 'utf8');
  assert.match(html, /<title>Code Atlas<\/title>/);
});

test('menu items: an Atlas entry on project and worktree rows, inside cc\'s rules', () => {
  assert.deepEqual(manifest.menuItems, [{ label: 'Atlas', scope: 'project', path: '/' }, { label: 'Atlas', scope: 'worktree', path: '/' }]);
  for (const item of manifest.menuItems) {
    assert.deepEqual(Object.keys(item).sort(), ['label', 'path', 'scope']);
    assert.ok(item.label.trim().length > 0 && item.label.trim().length <= MENU_LABEL_MAX);
    assert.match(item.path, MENU_PATH_RE);
    assert.ok(!item.path.split('/').some((s) => s === '.' || s === '..'));
  }
});

// cc's validateConventions rules (src/plugins/manifest.ts) and slug grammar (src/identifiers.ts).
const SLUG_RE = /^[a-z][a-z0-9-]*$/;
const SLUG_MAX = 40;
const CONVENTION_KEYS = new Set(['slug', 'name', 'description', 'file', 'scope', 'scaffold']);
const CONVENTION_SCOPES = ['project', 'conductor'];

function assertFragmentPath(rel, what) {
  assert.equal(typeof rel, 'string', what);
  // cc's validateFragmentPath rejects any '..' substring and any absolute path.
  assert.ok(rel.length > 0 && !rel.includes('..') && !path.isAbsolute(rel), `${what}: relative, no ..`);
  assert.ok(rel.endsWith('.md'), `${what}: .md`);
  assert.ok(fs.statSync(path.join(ROOT, rel)).isFile(), `${what}: exists (cc's checkFragmentFiles)`);
}

test('the conventions entry is one cc’s validateConventions accepts, and its files exist', () => {
  assert.ok(Array.isArray(manifest.conventions) && manifest.conventions.length > 0);
  const slugs = new Set();
  for (const c of manifest.conventions) {
    assert.ok(c && typeof c === 'object' && !Array.isArray(c));
    for (const k of Object.keys(c)) assert.ok(CONVENTION_KEYS.has(k), `convention key ${k}`);
    assert.match(c.slug, SLUG_RE);
    assert.ok(c.slug.length <= SLUG_MAX);
    assert.ok(!slugs.has(c.slug), `duplicate slug ${c.slug}`);
    slugs.add(c.slug);
    assert.ok(c.name.trim() && c.description.trim());
    assert.ok(CONVENTION_SCOPES.includes(c.scope));
    assert.ok(c.file !== undefined || c.scaffold !== undefined, 'a file or a scaffold');
    if (c.file !== undefined) assertFragmentPath(c.file, `${c.slug}.file`);
    if (c.scaffold !== undefined) {
      const keys = Object.keys(c.scaffold);
      assert.ok(keys.length === 1 && (keys[0] === 'text' || keys[0] === 'file'), 'scaffold has exactly one of text/file');
      if (keys[0] === 'file') assertFragmentPath(c.scaffold.file, `${c.slug}.scaffold.file`);
    }
  }
  const atlas = manifest.conventions.find((c) => c.slug === 'atlas');
  assert.equal(atlas?.scope, 'project');
  assert.ok(atlas.scaffold, 'the atlas convention ships a scaffold');
});

const tool = (name) => manifest.mcp.tools.find((t) => t.name === name);

test('the put replies’ anchor items are check’s AnchorStatus schema', () => {
  const checked = tool('check').outputSchema.properties.views.items.properties.anchors.items;
  for (const name of ['put_elements', 'put_view', 'import_transition']) {
    const o = tool(name).outputSchema;
    assert.ok(o.required.includes('anchors'), name);
    assert.deepEqual(o.properties.anchors.items, checked, name);
  }
});

test('check takes a boolean verbose input; no other tool does', () => {
  assert.equal(tool('check').inputSchema.properties.verbose.type, 'boolean');
  assert.ok(!(tool('check').inputSchema.required ?? []).includes('verbose'));
  for (const t of manifest.mcp.tools.filter((x) => x.name !== 'check')) assert.ok(!('verbose' in t.inputSchema.properties), t.name);
});

// ── Agent-facing text: a worker sees only these descriptions, so they carry the shapes and vocabularies themselves. ──
const descriptionsOf = (o, out = []) => {
  if (!o || typeof o !== 'object') return out;
  for (const [k, v] of Object.entries(o)) {
    if (k === 'description' && typeof v === 'string') out.push(v);
    else descriptionsOf(v, out);
  }
  return out;
};
const words = (text) => new Set(text.match(/[A-Za-z][A-Za-z0-9_-]*/g));
/** The backticked values of `values` joined as `a`|`b`, with no further `|` around it. */
const joined = (values) => `(?<![|\`])${values.map((v) => `\`${v}\``).join('\\|')}(?!\\|)`;

test('no tool description names a path into this repo', () => {
  const REPO_PATH = /(^|[^\w.-])(docs|src|tests|frontend|harness|scaffolds|conventions)\/|\.md\b/;
  for (const t of manifest.mcp.tools) for (const d of descriptionsOf(t)) assert.ok(!REPO_PATH.test(d), `${t.name}: ${d}`);
});

test('put_elements carries the element shape and every element kind', () => {
  const t = tool('put_elements');
  const d = t.inputSchema.properties.elements.description;
  const kinds = /kind: ([^.]*)\./.exec(d)[1];
  assert.deepEqual([...kinds.matchAll(/`(\w+)`/g)].map((m) => m[1]), KINDS);
  const w = words(d);
  for (const k of [...CANONICAL_KEYS.element, 'project', 'path', 'symbol']) assert.ok(w.has(k), k);
  for (const k of ['hash', 'blob']) assert.ok(!w.has(k), `${k} is not a key a put accepts`);
});

test('put_view carries every tier, type and the shape of each view key', () => {
  const t = tool('put_view');
  for (const v of [...TIERS, ...VIEW_TYPES]) assert.ok(t.description.includes(`\`${v}\``), v);
  const d = t.inputSchema.properties.view.description;
  const w = words(d);
  for (const k of [...CANONICAL_KEYS.group, ...CANONICAL_KEYS.edge, ...CANONICAL_KEYS.step, ...CANONICAL_KEYS.fragment, ...CANONICAL_KEYS.fragmentElse, ...CANONICAL_KEYS.sketchNode, ...CANONICAL_KEYS.sketchEdge]) assert.ok(w.has(k), k);
  for (const list of [GROUP_KINDS, STEP_KINDS, FLOW_STYLES]) assert.match(d, new RegExp(joined(list)), list.join('|'));
  for (const k of FRAGMENT_KINDS) assert.ok(d.includes(`\`${k}\``), `fragment kind ${k}`);
  // The class shape: every key of its objects, and each vocabulary as a run of `a`|`b` values equal to the code's list.
  for (const k of [...CANONICAL_KEYS.classType, ...CANONICAL_KEYS.member, ...CANONICAL_KEYS.relation]) assert.ok(w.has(k), `class key ${k}`);
  for (const list of [TYPE_KINDS, MEMBER_KINDS, VISIBILITIES, RELATION_KINDS]) assert.match(d, new RegExp(joined(list)), list.join('|'));
  // The sequence shape: every key of its objects, and the message kinds as a run equal to MESSAGE_KINDS.
  for (const k of [...CANONICAL_KEYS.participant, ...CANONICAL_KEYS.typeRef, ...CANONICAL_KEYS.message]) assert.ok(w.has(k), `sequence key ${k}`);
  assert.match(d, new RegExp(joined(MESSAGE_KINDS)), MESSAGE_KINDS.join('|'));
});

test('draft_class_view is a tool, takes the checkout selectors, and its items schemas are the anchors\'', () => {
  const t = tool('draft_class_view');
  assert.deepEqual(t.inputSchema.required, ['view']);
  for (const k of ['paths', 'element', 'types', 'title', 'atlas', 'project', 'worktree']) assert.ok(k in t.inputSchema.properties, k);
  assert.deepEqual(t.outputSchema.required, ['atlas', 'view', 'files', 'notes']);
  const anchors = tool('check').outputSchema.properties.views.items.properties.anchors.items;
  for (const [name, path] of [['check', (o) => o.properties.views.items], ['get_view', (o) => o.properties.status]]) {
    const st = path(tool(name).outputSchema);
    assert.deepEqual(st.properties.items.items, anchors, `${name} items`);
    assert.ok(!st.required.includes('items'), `${name}: absent for a view that is not a class view`);
  }
  const conf = tool('check').outputSchema.properties.transition;
  assert.deepEqual(conf.properties.items.items, conf.properties.anchors.items);
  assert.ok(!conf.required.includes('items'));
  assert.match(conf.properties.anchors.items.properties.verdict.description, /differs/);
});

test('put_view\'s source names real toolkit classes and every click-through family', () => {
  const d = tool('put_view').inputSchema.properties.source.description;
  const css = fs.readFileSync(path.join(ROOT, 'frontend/src/theme/atlas.css'), 'utf8');
  const classes = d.match(/\.atlas-[a-z-]+/g) ?? [];
  assert.ok(classes.length > 0);
  for (const c of classes) assert.ok(css.includes(c), c);
  for (const tok of ['--atlas-kind-', '--atlas-status-', '--atlas-font', '--atlas-mono']) assert.ok(d.includes(tok) && css.includes(tok), tok);
  const ids = fs.readFileSync(path.join(ROOT, 'frontend/src/renderers/sketch/nodeIds.ts'), 'utf8');
  const families = [...(/NODE_ID_PATTERNS = \{([\s\S]*?)\} as const/.exec(ids)[1]).matchAll(/^\s*(\w+):/gm)].map((m) => m[1]);
  assert.deepEqual(families, ['flowchart', 'state', 'class', 'er']);
  for (const kw of ['flowchart', 'stateDiagram', 'classDiagram', 'erDiagram']) assert.ok(d.includes(kw), kw);
  // The forms familyOf accepts for flowcharts are named too: `graph` is as common as `flowchart`.
  const shared = fs.readFileSync(path.join(ROOT, 'src/sketch/families.js'), 'utf8');
  const flowForms = /familyOf[\s\S]*?test\(diagramType\)\) return 'flowchart'/.exec(shared)[0].match(/\^\(([\w|]+)\)/)[1].split('|');
  assert.deepEqual(flowForms, ['flowchart', 'graph']);
  for (const form of flowForms) assert.match(d, new RegExp(`\\b${form}\\b`), form);
  // The edges sentence names the families that link edges.
  assert.deepEqual(EDGE_FAMILIES, ['flowchart', 'state']);
  const edges = /Anchor its edges.*?sources\./s.exec(d)[0];
  for (const kw of ['flowchart', 'graph', 'stateDiagram']) assert.ok(edges.includes(kw), `edges sentence names ${kw}`);
  assert.match(d, /stateDiagram \(either version\)/);
});

test('the cross-atlas ref and anchor forms the descriptions give are the ones the code parses', () => {
  const view = tool('put_view').inputSchema.properties.view.description;
  assert.ok(view.includes('`project:id`'));
  assert.deepEqual(parseRef('other:api', 'cross'), { project: 'other', id: 'api' });
  assert.equal(parseRef('other:api', 'project').code, 'REF_SCOPE');
  const source = tool('put_view').inputSchema.properties.source.description;
  assert.ok(source.includes('`@<project>/<path>#<symbol>`'));
  assert.equal(formatAnchor({ project: 'p', path: 'a.js', symbol: 's' }), '@p/a.js#s');
  assert.ok(!/element id/.test(view.replace(/an element ref is an element id,/, '')), 'element ref is the one term for a reference');
});

// Invariant: every owner shape a reply can carry (sequence message and participant included) is declared, identically in every output.
test('every owner schema has the same properties, including edge, the class-view type, member and relation, and the sequence message and participant', () => {
  const owners = [];
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    if (node.properties?.owner) owners.push(node.properties.owner);
    for (const v of Object.values(node)) walk(v);
  };
  for (const name of ['get_view', 'put_elements', 'put_view', 'check']) walk(tool(name).outputSchema);
  assert.ok(owners.length >= 4, 'an owner in each of the four outputs');
  for (const o of owners) {
    assert.deepEqual(Object.keys(o.properties).sort(), ['edge', 'element', 'member', 'message', 'node', 'participant', 'relation', 'step', 'type', 'view']);
    assert.equal(o.properties.edge.type, 'integer');
    assert.equal(o.properties.message.type, 'integer');
    assert.equal(o.properties.participant.type, 'string');
    assert.equal(o.properties.member.type, 'integer');
    assert.equal(o.properties.relation.type, 'integer');
    assert.equal(o.description, owners[0].description);
  }
});

// Invariant: transition mode is an input of exactly the tools that answer or write a transition, with the transition id rule.
test('transition is an input of the read, write, check and render tools, with the id pattern; check takes a draft and import a text', () => {
  const takes = manifest.mcp.tools.filter((t) => 'transition' in t.inputSchema.properties).map((t) => t.name).sort();
  assert.deepEqual(takes, ['apply_transition', 'check', 'delete', 'discard_transition', 'get_view', 'put_elements', 'put_view', 'read_atlas', 'render_view']);
  assert.deepEqual(manifest.mcp.tools.filter((t) => 'side' in t.inputSchema.properties).map((t) => t.name), ['render_view']);
  assert.deepEqual(tool('render_view').inputSchema.properties.side.enum, RENDER_SIDES);
  for (const name of takes) assert.equal(new RegExp(tool(name).inputSchema.properties.transition.pattern).source, ID_RE.source, name);
  for (const name of ['apply_transition', 'discard_transition']) assert.deepEqual(tool(name).inputSchema.required, ['transition']);
  assert.deepEqual(tool('put_transition').inputSchema.required, ['id', 'title']);
  assert.deepEqual(tool('import_transition').inputSchema.required, ['text']);
  const check = tool('check').inputSchema.properties;
  assert.equal(check.draft.type, 'string');
  assert.equal(new RegExp(check.id.pattern).source, ID_RE.source);
});

// Invariant: the transition reply fields are declared where the code returns them.
test('output schemas declare transitions, transition detail, the view transition and Conformance', () => {
  const read = tool('read_atlas').outputSchema;
  assert.ok(read.required.includes('transitions'));
  assert.deepEqual(read.properties.transitions.items.required, ['id', 'title', 'description', 'changes', 'conflicts', 'valid']);
  assert.ok(read.properties.transition.required.includes('entries') && !read.required.includes('transition'));
  assert.deepEqual(read.properties.transition.properties.entries.properties.elements.items.properties.change.enum, CHANGE_KINDS);
  const view = tool('get_view').outputSchema.properties.transition;
  assert.deepEqual(view.required, ['id', 'change', 'elements', 'before']);
  assert.deepEqual(view.properties.change.enum, [...CHANGE_KINDS, null]);
  const conf = tool('check').outputSchema.properties.transition;
  assert.deepEqual(conf.required, ['id', 'counts', 'anchors', 'conflicts', 'notices']);
  assert.deepEqual(conf.properties.counts.required, VERDICTS);
  assert.deepEqual(conf.properties.anchors.items.properties.verdict.enum, VERDICTS);
  for (const name of ['put_elements', 'put_view', 'delete']) assert.equal(tool(name).outputSchema.properties.transition.type, 'string', name);
});

// Invariant: each transition tool declares exactly the inputs its operation reads, so no stray property is advertised.
test('the transition tools declare exactly their input properties', () => {
  const COMMON = ['atlas', 'project', 'worktree'];
  const expected = {
    put_transition: ['id', 'title', 'description', 'links', ...COMMON],
    import_transition: ['text', 'id', ...COMMON],
    apply_transition: ['transition', ...COMMON],
    discard_transition: ['transition', ...COMMON],
  };
  for (const [name, props] of Object.entries(expected)) assert.deepEqual(Object.keys(tool(name).inputSchema.properties).sort(), [...props].sort(), name);
});
