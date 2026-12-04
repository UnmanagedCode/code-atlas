import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { STATUS_ORDER, VIEW_STATUSES } from '../src/anchors/drift.js';
import { createTools } from '../src/mcp/tools.js';
import { ATLAS_SCOPES, MODES, PROJECT_RE } from '../src/model/schema.js';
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
  const served = Object.keys(createTools({})).sort();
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
    }
  }
  assert.equal(seen, 3, 'read_atlas views, get_view status, check views');
  const stamped = manifest.mcp.tools.find((t) => t.name === 'check').outputSchema.properties.stamped;
  assert.ok(stamped.required.includes('notice'));
  assert.deepEqual(stamped.properties.notice.type, ['string', 'null']);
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
  assert.deepEqual(statusTools, ['check', 'get_view', 'put_elements', 'put_view']);
});

// cc's validateFrontend accepts only these keys; menuItems entries are {label ≤ MENU_LABEL_MAX, scope, path}.
const FRONTEND_KEYS = new Set(['path', 'navLabel', 'keepAlive', 'icon']);
const MENU_LABEL_MAX = 40;
const MENU_PATH_RE = /^\/(?:[A-Za-z0-9\-._~!$&'()*+,;=:@]+(?:\/[A-Za-z0-9\-._~!$&'()*+,;=:@]+)*)?\/?$/;

test('the viewer page: a frontend cc accepts, named Code Atlas, kept alive', () => {
  for (const k of Object.keys(manifest.frontend)) assert.ok(FRONTEND_KEYS.has(k), `frontend.${k}`);
  assert.deepEqual(manifest.frontend, { path: '/', navLabel: 'Code Atlas', keepAlive: true });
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
  for (const name of ['put_elements', 'put_view']) {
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
