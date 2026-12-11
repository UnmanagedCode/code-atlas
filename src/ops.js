// The one implementation of every atlas operation: the MCP tools and the viewer's REST routes both call it.
import { STAMP_CAUSE, UNSTAMPABLE, anchorStatus, worst } from './anchors/drift.js';
import { describeChanges } from './anchors/change.js';
import { resolveLocations } from './anchors/resolve.js';
import { listProjects } from './cc/projects.js';
import { fileLink } from './links.js';
import { ELEMENTS_MAX } from './limits.js';
import { anchorKey, formatAnchor } from './model/anchorString.js';
import { arrangementHash } from './model/arrangement.js';
import { unstampElement, unstampView } from './model/stamps.js';
import { ownerLabel, parseRef, shownRefs, viewAnchors, viewRefs } from './model/refs.js';
import path from 'node:path';
import { ATLAS_SCOPES, FORMAT_VERSION, BLOB_RE, HASH_RE, SOURCE_EXT, TIERS, anchorPathProblem, cleanVerifiedAt, isId, isLegacyHash, isProjectName, isSymbol } from './model/schema.js';
import { isError, problem, problemKey, validateAtlas, viewProblems } from './model/validate.js';
import { Refusal } from './refusals.js';
import { mapsEdges, parseSketch, sketchEdgeProblems, sketchProblems } from './sketch/parse.js';
import { execStore } from './store/execStore.js';
import { capFor, elementFile, fromFiles, serialize, sourceFile, viewFile } from './store/files.js';
import { fsStore } from './store/fsStore.js';
import { linkInfo, linkRemedy } from './linkRemedy.js';
import { MAIN_CHECKOUT, resolveTarget } from './target.js';

/** The size line of a change: `+a −b of N lines, in x, y, z (+n more)`. */
function sizeLine({ added, removed, lines, in: where }) {
  const shown = where.slice(0, 3).join(', ');
  const more = where.length > 3 ? ` (+${where.length - 3} more)` : '';
  return `+${added} −${removed} of ${lines} lines${where.length ? `, in ${shown}${more}` : ''}`;
}

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const invalid = (msg) => new Refusal('INVALID_ARGUMENT', msg);
const clone = (v) => structuredClone(v);

/** The common arguments every tool takes (docs/protocol.md): checked here too, so every surface gets the same rules. */
function checkCommon(args) {
  if (args.atlas !== undefined && !ATLAS_SCOPES.includes(args.atlas)) throw invalid(`atlas must be one of ${ATLAS_SCOPES.join(', ')}`);
  if (args.project !== undefined && !isProjectName(args.project)) throw invalid('project must be a cc project name');
  if (args.worktree !== undefined && (typeof args.worktree !== 'string' || args.worktree === '')) throw invalid('worktree must be a non-empty string');
}

const idList = (v, name) => {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.some((x) => !isId(x))) throw invalid(`${name} must be an array of ids`);
  return [...new Set(v)];
};

/** A model with the files of `rels` replaced: their stored file problems no longer apply. */
function withoutFileProblems(model, rels) {
  return { ...model, elements: new Map(model.elements), views: new Map(model.views), problems: model.problems.filter((p) => !rels.includes(p.file)) };
}

const tooLarge = (rel, text) => {
  const size = Buffer.byteLength(text);
  return size > capFor(rel) ? [problem('TOO_LARGE', rel, '$', `${size} bytes; at most ${capFor(rel)}`)] : [];
};

/** How the project keeps its atlas: the physical mode, except that a project checkout's real `.atlas` that git ignores is the out-of-tree project's main copy. */
const atlasMode = (scope, physical, ignored) => (scope === 'project' && physical === 'in-tree' && ignored ? 'out-of-tree' : physical);

/** Whether writes reach other checkouts at once, never through a diff: the cross atlas, or an out-of-tree atlas. */
const isShared = (scope, mode) => scope === 'cross' || mode === 'out-of-tree';

/** The write tools take no `@main`: a write lands where the session works, never unseen in the main checkout's tree. */
function refuseMainSelector(args) {
  if (args.worktree === MAIN_CHECKOUT) throw invalid(`worktree "${MAIN_CHECKOUT}" selects the main checkout for read_atlas, get_view and check only: put_elements, put_view and delete write where your session works, so an edit never lands unseen in the main checkout's working tree. Write from your own checkout (in an out-of-tree project that is the same shared atlas).`);
}

/** What a stamp from worktree `w` of a shared atlas did to every other checkout's baseline. */
const stampNotice = (w) => `This atlas is shared: the stamp made worktree ${w}'s code the baseline every checkout compares against, the main checkout included. Until ${w} merges, the main checkout reads these views as changed wherever its code differs. If ${w} will not merge, stamp the main checkout instead: code-atlas__check with worktree: "${MAIN_CHECKOUT}", stamp: true and the same views. Name the stamped views in your hand-off.`;

export function createOps({ ccUrl, dataDir, now = () => new Date() }) {
  /** The store of another project's main checkout (cross refs, anchors naming a project). */
  const mainStore = (project) => execStore(ccUrl, { project, worktree: null });

  /** The target, its store, and the atlas as read now. */
  async function open(args, caller) {
    checkCommon(args);
    const target = await resolveTarget(args, caller, { ccUrl });
    const store = target.scope === 'cross' ? fsStore(dataDir) : execStore(ccUrl, target);
    const { root, mode: physical, ignored, main, files } = await store.readAll();
    const model = fromFiles(files);
    const mode = atlasMode(target.scope, physical, ignored);
    // A worktree of an out-of-tree project that lacks its link: where the link goes (docs/storage.md → Modes).
    const link = target.scope === 'project' && target.worktree !== null && mode === 'absent' && ignored ? linkInfo(root, main) : null;
    const info = { scope: target.scope, project: target.project, worktree: target.worktree, root, mode, ignored, shared: isShared(target.scope, mode), link };
    return { target, store, model, info };
  }

  /**
   * The elements `project:id` refs name, read from their projects' main checkouts: `{external, unreachable}` where
   * `external` maps ref → element doc or null, and `unreachable` maps project → reason for those that could not be read.
   */
  async function loadExternal(refs) {
    const byProject = new Map();
    for (const ref of refs) {
      const p = parseRef(ref, 'cross');
      if (p.error || p.project === undefined) continue;
      if (!byProject.has(p.project)) byProject.set(p.project, []);
      byProject.get(p.project).push([ref, p.id]);
    }
    const external = new Map();
    const unreachable = new Map();
    for (const [project, list] of byProject) {
      let model;
      try {
        model = fromFiles((await mainStore(project).readAll()).files);
      } catch (e) {
        if (!(e instanceof Refusal)) throw e;
        unreachable.set(project, e.message);
        continue;
      }
      for (const [ref, id] of list) external.set(ref, model.elements.get(id)?.doc ?? null);
    }
    return { external, unreachable };
  }

  const crossRefsOf = (model, viewIds) => {
    const refs = new Set();
    for (const id of viewIds) {
      const v = model.views.get(id);
      if (v?.doc) for (const r of viewRefs(v.doc, v.source)) if (typeof r.ref === 'string' && r.ref.includes(':')) refs.add(r.ref);
    }
    return refs;
  };

  const refuseUnsupported = (model) => {
    const p = model.problems.find((x) => x.code === 'FORMAT_UNSUPPORTED');
    if (p) throw new Refusal('ATLAS_INVALID', p.message, { problems: [p] });
  };

  /** Writes `atlas.json` when the atlas has none yet: the first write creates the atlas. */
  async function ensureMeta(store, model) {
    if (!model.meta) await store.write('atlas.json', serialize.meta({ atlas: FORMAT_VERSION }));
  }

  /**
   * Refuses ATLAS_INVALID when the atlas `next` has error problems the stored one did not (by code, file, path).
   * In the cross atlas both are checked against the external elements either one shows.
   */
  async function refuseNewErrors(ctx, next) {
    const scope = ctx.info.scope;
    let external;
    if (scope === 'cross') {
      const refs = new Set([...crossRefsOf(ctx.model, [...ctx.model.views.keys()]), ...crossRefsOf(next, [...next.views.keys()])]);
      ({ external } = await loadExternal(refs));
    }
    const before = validateAtlas(ctx.model, { scope, external });
    const after = validateAtlas(next, { scope, external });
    const had = new Set(before.map(problemKey));
    const added = after.filter((p) => isError(p) && !had.has(problemKey(p)));
    if (added.length) throw new Refusal('ATLAS_INVALID', `the change adds ${added.length} error problem(s): ${added.slice(0, 3).map((p) => `${p.code} ${p.file} ${p.path}`).join('; ')}`, { problems: added });
  }

  /** The info after a write: an absent atlas is now the one the first write created (the project's shared copy when git ignores it). */
  const written = (info) => {
    const mode = info.mode === 'absent' ? atlasMode(info.scope, 'in-tree', info.ignored) : info.mode;
    return { ...info, mode, shared: isShared(info.scope, mode), link: null };
  };

  /** A worktree that lacks its link would create a copy that dies with it; the main checkout's first write creates the shared directory. */
  const refuseMissingLink = (info) => {
    if (info.link) {
      throw new Refusal('LINK_MISSING', `this worktree has no .atlas, but the project keeps its atlas out of tree (git ignores .atlas): a write here would create a copy that is lost with the worktree. Run the project's .code-conductor/post-worktree-create.sh by hand (argv in the code-conductor:worktree-hooks skill's "How it runs"), then retry.${linkRemedy(info.link)}`, { link: info.link });
    }
  };

  // ── anchors and statuses ────────────────────────────────────────────────────────────────────────────────────────

  /**
   * Collects anchor uses and resolves them against the code. Returns `{uses, locs, addUse, resolve(preset?),
   * anchorStatusOf(use)}`: `addUse(anchor, owner, hash, blob, extra?, extProject?)` registers one use, `resolve` reads and
   * resolves every registered location (or takes `preset`, locations resolved earlier, and then describes no changes) and
   * describes each `changed` use from its stamped blob (docs/anchors.md → What changed), `anchorStatusOf` projects a use
   * to the AnchorStatus object every reply carries.
   */
  function anchorResolver(ctx) {
    const { info, store } = ctx;
    const scope = info.scope;
    const locs = new Map();
    const uses = []; // {ref, owner, key, hash, blob, holder: the anchor object, view?, elementRef?}
    let resolved = null;
    const changes = new Map(); // use → {change} | {why}

    const sourceOf = (anchor, extProject) => {
      if (extProject) return anchor.project ?? extProject;
      if (scope === 'cross') return anchor.project;
      return anchor.project === undefined || anchor.project === info.project ? 'self' : anchor.project;
    };
    const addUse = (anchor, owner, hash, blob, extra, extProject = undefined) => {
      if (!isObj(anchor) || anchorPathProblem(anchor.path) || (anchor.symbol !== undefined && !isSymbol(anchor.symbol))) return;
      const source = sourceOf(anchor, extProject);
      if (!source) return;
      const shown = { project: extProject ? (anchor.project ?? extProject) : anchor.project, path: anchor.path, symbol: anchor.symbol };
      const key = `${source}\u0000${anchorKey({ path: anchor.path, symbol: anchor.symbol })}`;
      locs.set(key, { source, path: anchor.path, symbol: anchor.symbol, legacy: isLegacyHash(hash) || locs.get(key)?.legacy === true });
      uses.push({ ref: formatAnchor(shown), owner, key, hash, blob, ...extra });
    };
    const resolve = async (preset = null) => {
      resolved = preset ?? await resolveLocations(locs, (source, paths) => (source === 'self' ? store.readSources(paths) : mainStore(source).readSources(paths)));
      changes.clear();
      if (!preset) {
        const items = [];
        uses.forEach((u, i) => {
          if (anchorStatus(resolved.get(u.key), u.hash) === 'changed') items.push({ key: i, ...locs.get(u.key), blob: u.blob, now: resolved.get(u.key) });
        });
        const described = await describeChanges(items, (source, ids) => (source === 'self' ? store.readBlobs(ids) : mainStore(source).readBlobs(ids)));
        for (const [i, d] of described) changes.set(uses[i], d);
      }
      return resolved;
    };
    const checkoutOf = (source) => (source === 'self' ? { project: info.project, worktree: info.worktree } : { project: source, worktree: null });
    const anchorStatusOf = (u) => {
      const loc = resolved.get(u.key);
      const l = locs.get(u.key);
      const status = anchorStatus(loc, u.hash);
      const ok = loc.state === 'resolved';
      const described = changes.get(u);
      return {
        ref: u.ref, owner: u.owner, status,
        line: ok ? loc.line : null,
        endLine: ok ? loc.endLine : null,
        editorLink: ok ? fileLink({ ...checkoutOf(l.source), path: l.path, line: loc.line, endLine: loc.endLine }) : null,
        reason: ok ? (described ? (described.why ?? sizeLine(described.change)) : null) : loc.reason,
        change: described?.change ?? null,
      };
    };
    return { uses, locs, addUse, resolve, anchorStatusOf };
  }

  /**
   * Every anchor use the views `ids` reach, with what it resolves to now. Returns `{statusOf(id) → ViewStatus,
   * uses, locations}`. `locations` may be passed back in to recompute statuses after stamping without re-reading (the
   * `changed` anchors are then not described). `commitStates` is the store's `commitStates` answer for the views'
   * stamp commits.
   */
  async function statuses(ctx, ids, problems, locations = null, commitStates = null) {
    const { model, info, external, unreachable } = ctx;
    const scope = info.scope;
    const { uses, locs, addUse, resolve, anchorStatusOf } = anchorResolver(ctx);

    // Elements first (shared across views), then each view's own anchors.
    const elementUses = new Map(); // ref → uses[] indexes
    const elementOf = (ref) => {
      const p = parseRef(ref, scope);
      if (p.error) return { doc: null, why: 'missing' };
      if (p.project === undefined) return { doc: model.elements.get(p.id)?.doc ?? null, why: 'missing' };
      if (unreachable?.has(p.project)) return { doc: null, why: 'unreachable' };
      return { doc: external?.get(ref) ?? null, why: 'missing', project: p.project };
    };
    for (const id of ids) {
      const v = model.views.get(id);
      if (!v?.doc) continue;
      for (const ref of shownRefs(v.doc, v.source)) {
        if (elementUses.has(ref)) continue;
        const start = uses.length;
        const { doc, project } = elementOf(ref);
        if (doc && Array.isArray(doc.anchors)) doc.anchors.forEach((a) => addUse(a, { element: ref }, a?.hash, a?.blob, { holder: a, local: !project }, project));
        elementUses.set(ref, [start, uses.length]);
      }
    }
    const viewUses = new Map();
    for (const id of ids) {
      const v = model.views.get(id);
      const start = uses.length;
      if (v?.doc) for (const va of viewAnchors(v.doc, v.source)) if (va.anchor) addUse(va.anchor, va.owner, va.hash, va.blob, { holder: va.anchor, viewAnchor: va });
      viewUses.set(id, [start, uses.length]);
    }

    const resolved = await resolve(locations);
    const slice = ([a, b]) => uses.slice(a, b).map(anchorStatusOf);
    const elementStatus = (ref) => {
      const { doc, why } = elementOf(ref);
      if (!doc) return why;
      return worst(slice(elementUses.get(ref)).map((s) => s.status));
    };

    const statusOf = (id) => {
      const v = model.views.get(id);
      const refs = v?.doc ? shownRefs(v.doc, v.source) : [];
      // The view's own files, then the files of the elements of this atlas it shows: an error in either makes it invalid.
      const shownFiles = new Set(refs.map((ref) => parseRef(ref, scope)).filter((p) => !p.error && p.project === undefined && model.elements.has(p.id)).map((p) => model.elements.get(p.id).file));
      const own = [...viewProblems(problems, model, id), ...problems.filter((p) => shownFiles.has(p.file))];
      const elements = refs.map((ref) => ({ ref, status: elementStatus(ref) }));
      const anchors = [...refs.flatMap((ref) => slice(elementUses.get(ref))), ...slice(viewUses.get(id))];
      const verifiedAt = cleanVerifiedAt(v?.doc?.verifiedAt);
      // A stamp without `arrangement` predates arrangement hashes and is trusted.
      const rearranged = !!v?.doc && !!verifiedAt?.arrangement && verifiedAt.arrangement !== arrangementHash(v.doc, v.source);
      const status = own.some(isError) || !v?.doc
        ? 'invalid'
        : worst([...elements.map((e) => e.status), ...slice(viewUses.get(id)).map((s) => s.status), ...(verifiedAt && !rearranged ? [] : ['unverified'])]);
      const state = verifiedAt?.commit ? commitStates?.get(verifiedAt.commit) : null;
      return { id, status, verifiedAt, rearranged, commitReachable: state === 'reachable' ? true : state === 'unreachable' ? false : null, elements, anchors, problems: own };
    };
    return { statusOf, uses, resolved, locs, elementUses, viewUses, anchorStatusOf };
  }

  /** `commitStates` for the stamp commits of the views `ids`: one store call, none when no view has a commit. */
  async function commitStatesOf(ctx, ids) {
    const commits = [...new Set(ids.map((id) => cleanVerifiedAt(ctx.model.views.get(id)?.doc?.verifiedAt)?.commit).filter(Boolean))];
    return commits.length ? ctx.store.commitStates(commits) : new Map();
  }

  /** Every problem of the atlas: the schema's, plus each sketch source Mermaid cannot parse. */
  async function atlasProblems(model, opts) {
    return [...validateAtlas(model, opts), ...await sketchProblems(model)];
  }

  /** The atlas context of a call: its target, store, model, and (cross atlas) the external elements `viewIds` show. */
  async function context(args, caller, viewIds = null) {
    const ctx = await open(args, caller);
    ctx.external = undefined;
    ctx.unreachable = undefined;
    if (ctx.info.scope === 'cross') {
      Object.assign(ctx, await loadExternal(crossRefsOf(ctx.model, viewIds ?? [...ctx.model.views.keys()])));
    }
    ctx.problems = await atlasProblems(ctx.model, { scope: ctx.info.scope, external: ctx.external });
    return ctx;
  }

  // ── tools ───────────────────────────────────────────────────────────────────────────────────────────────────────

  /** The `read_atlas` reply for an opened atlas. */
  async function atlasReplyOf({ model, info }) {
    const problems = await atlasProblems(model, { scope: info.scope });
    const elements = [...model.elements.keys()].sort().map((id) => model.elements.get(id).doc).filter(Boolean);
    const views = [...model.views.keys()].sort().map((id) => {
      const d = model.views.get(id).doc;
      return {
        id, title: typeof d?.title === 'string' ? d.title : null, tier: typeof d?.tier === 'string' ? d.tier : null,
        ...(typeof d?.type === 'string' ? { type: d.type } : {}),
        ...(cleanVerifiedAt(d?.verifiedAt) ? { verifiedAt: cleanVerifiedAt(d.verifiedAt) } : {}),
      };
    });
    return { atlas: info, elements, views, problems };
  }

  async function readAtlas(args, caller) {
    return atlasReplyOf(await open(args, caller));
  }

  /** The `get_view` reply for an opened atlas. Loads the cross refs the view names into `ctx`. */
  async function viewReplyOf(ctx, view) {
    if (!ctx.model.views.has(view)) throw new Refusal('VIEW_UNKNOWN', `no view '${view}' in this atlas`);
    if (ctx.info.scope === 'cross') Object.assign(ctx, await loadExternal(crossRefsOf(ctx.model, [view])));
    const problems = await atlasProblems(ctx.model, { scope: ctx.info.scope, external: ctx.external });
    const { statusOf } = await statuses(ctx, [view], problems, null, await commitStatesOf(ctx, [view]));
    const v = ctx.model.views.get(view);
    const elements = [];
    for (const ref of v.doc ? shownRefs(v.doc, v.source) : []) {
      const p = parseRef(ref, ctx.info.scope);
      if (p.error) continue;
      if (p.project === undefined) {
        const doc = ctx.model.elements.get(p.id)?.doc;
        if (doc) elements.push(doc);
      } else {
        const doc = ctx.external?.get(ref);
        if (doc) elements.push({ ...clone(doc), id: ref, ...(Array.isArray(doc.anchors) ? { anchors: doc.anchors.map((a) => ({ project: p.project, ...a })) } : {}) });
      }
    }
    return { atlas: ctx.info, view: v.doc, source: v.source, elements, status: statusOf(view) };
  }

  async function getView(args, caller) {
    if (!isId(args.view)) throw invalid('view must be a view id');
    return viewReplyOf(await open(args, caller), args.view);
  }

  async function putElements(args, caller) {
    refuseMainSelector(args);
    const input = args.elements;
    if (!Array.isArray(input) || input.length === 0) throw invalid('elements must be a non-empty array of element objects');
    if (input.length > ELEMENTS_MAX) throw invalid(`at most ${ELEMENTS_MAX} elements per call`);
    const ids = new Set();
    input.forEach((e, i) => {
      if (!isObj(e)) throw invalid(`elements[${i}] must be an object`);
      if (!isId(e.id)) throw invalid(`elements[${i}].id must be a lowercase kebab id`);
      if (ids.has(e.id)) throw invalid(`element '${e.id}' appears twice`);
      ids.add(e.id);
    });
    const ctx = await open(args, caller);
    refuseMissingLink(ctx.info);
    refuseUnsupported(ctx.model);
    const next = withoutFileProblems(ctx.model, input.map((e) => elementFile(e.id)));
    const texts = new Map();
    const created = [];
    const updated = [];
    const docs = [];
    for (const e of input) {
      const stored = ctx.model.elements.get(e.id)?.doc;
      const doc = clone(e);
      unstampElement(doc);
      if (Array.isArray(doc.anchors) && Array.isArray(stored?.anchors)) {
        const stamps = new Map(stored.anchors.filter((a) => isObj(a) && typeof a.path === 'string' && HASH_RE.test(a.hash ?? '')).map((a) => [anchorKey(a), a]));
        for (const a of doc.anchors) {
          if (!isObj(a) || typeof a.path !== 'string' || !stamps.has(anchorKey(a))) continue;
          const old = stamps.get(anchorKey(a));
          a.hash = old.hash;
          if (BLOB_RE.test(old.blob ?? '')) a.blob = old.blob;
        }
      }
      docs.push(doc);
      const rel = elementFile(e.id);
      const text = serialize.element(doc);
      next.problems.push(...tooLarge(rel, text));
      next.elements.set(e.id, { file: rel, doc });
      texts.set(rel, text);
      (ctx.model.elements.has(e.id) ? updated : created).push(e.id);
    }
    await refuseNewErrors(ctx, next);
    const anchors = anchorResolver(ctx);
    for (const doc of docs) if (Array.isArray(doc.anchors)) for (const a of doc.anchors) anchors.addUse(a, { element: doc.id }, a?.hash, a?.blob);
    await anchors.resolve();
    await ensureMeta(ctx.store, ctx.model);
    for (const [rel, text] of texts) await ctx.store.write(rel, text);
    return { atlas: written(ctx.info), created, updated, anchors: anchors.uses.map(anchors.anchorStatusOf) };
  }

  async function putView(args, caller) {
    refuseMainSelector(args);
    const view = args.view;
    if (!isObj(view)) throw invalid('view must be a view object');
    if (!isId(view.id)) throw invalid('view.id must be a lowercase kebab id');
    const ext = SOURCE_EXT[view.tier];
    if (ext && typeof args.source !== 'string') throw invalid(`a ${view.tier} view needs its source (${view.tier === 'sketch' ? 'Mermaid' : 'HTML'}) in source`);
    if (!ext && args.source !== undefined) throw invalid(TIERS.includes(view.tier) ? 'a schema view takes no source' : 'source is only for sketch and canvas views');
    let parsed = null;
    if (view.tier === 'sketch') {
      const r = await parseSketch(args.source, { edges: mapsEdges(view) });
      parsed = r;
      if (!r.ok) throw new Refusal('SKETCH_PARSE_ERROR', `sketch '${view.id}': Mermaid cannot parse the source: ${r.message}`);
    }
    const ctx = await open(args, caller);
    refuseMissingLink(ctx.info);
    refuseUnsupported(ctx.model);
    const id = view.id;
    const stored = ctx.model.views.get(id);
    const doc = clone(view);
    unstampView(doc, args.source);
    if (stored?.doc) {
      const va = cleanVerifiedAt(stored.doc.verifiedAt);
      // A stamp from before arrangement hashes vouches for the stored arrangement: record it, so a change made now reads rearranged.
      if (va) doc.verifiedAt = va.arrangement ? va : { ...va, arrangement: arrangementHash(stored.doc, stored.source) };
      const old = new Map();
      for (const va of viewAnchors(stored.doc, stored.source)) if (va.anchor && HASH_RE.test(va.hash ?? '') && typeof va.anchor.path === 'string') old.set(anchorKey(va.anchor), va);
      for (const va of viewAnchors(doc, args.source)) {
        if (!va.anchor || typeof va.anchor.path !== 'string' || !old.has(anchorKey(va.anchor))) continue;
        const was = old.get(anchorKey(va.anchor));
        const hasBlob = BLOB_RE.test(was.blob ?? '');
        if (doc.tier === 'canvas') {
          (doc.anchorHashes ??= {})[anchorKey(va.anchor)] = was.hash;
          if (hasBlob) (doc.anchorBlobs ??= {})[anchorKey(va.anchor)] = was.blob;
        } else {
          va.anchor.hash = was.hash;
          if (hasBlob) va.anchor.blob = was.blob;
        }
      }
    }
    const rels = [viewFile(id), ...Object.values(SOURCE_EXT).map((x) => `views/${id}.${x}`)];
    const next = withoutFileProblems(ctx.model, rels);
    const jsonText = serialize.view(doc);
    const srcRel = sourceFile(id, doc.tier);
    next.problems.push(...tooLarge(viewFile(id), jsonText), ...(srcRel ? tooLarge(srcRel, args.source) : []));
    next.views.set(id, { file: viewFile(id), doc, source: srcRel ? args.source : null, sourceFile: srcRel });
    // validateAtlas never holds the edge problems (they need the parse), so a put always refuses them, as it does a source that does not parse.
    if (parsed) next.problems.push(...sketchEdgeProblems(viewFile(id), doc, args.source, parsed));
    await refuseNewErrors(ctx, next);
    const anchors = anchorResolver(ctx);
    for (const va of viewAnchors(doc, args.source)) if (va.anchor) anchors.addUse(va.anchor, va.owner, va.hash, va.blob);
    await anchors.resolve();
    await ensureMeta(ctx.store, ctx.model);
    if (srcRel) await ctx.store.write(srcRel, args.source);
    await ctx.store.write(viewFile(id), jsonText);
    await ctx.store.remove(rels.slice(1).filter((r) => r !== srcRel));
    return { atlas: written(ctx.info), view: id, created: !stored, anchors: anchors.uses.map(anchors.anchorStatusOf) };
  }

  async function remove(args, caller) {
    refuseMainSelector(args);
    const elements = idList(args.elements, 'elements');
    const views = idList(args.views, 'views');
    if (!elements.length && !views.length) throw invalid('name at least one element or view to delete');
    const { model, info, store } = await open(args, caller);
    refuseMissingLink(info);
    refuseUnsupported(model);
    for (const id of elements) if (!model.elements.has(id)) throw new Refusal('ELEMENT_UNKNOWN', `no element '${id}' in this atlas`);
    for (const id of views) if (!model.views.has(id)) throw new Refusal('VIEW_UNKNOWN', `no view '${id}' in this atlas`);
    const references = [];
    const gone = new Set(elements);
    for (const [vid, v] of model.views) {
      if (views.includes(vid) || !v.doc) continue;
      const seen = new Set();
      for (const r of viewRefs(v.doc, v.source)) {
        if (gone.has(r.ref) && !seen.has(r.ref)) {
          seen.add(r.ref);
          references.push({ from: `view:${vid}`, file: v.file, ref: r.ref });
        }
      }
    }
    for (const [eid, e] of model.elements) {
      if (gone.has(eid) || !e.doc || !views.includes(e.doc.drill)) continue;
      references.push({ from: `element:${eid}`, file: e.file, ref: e.doc.drill });
    }
    if (references.length) throw new Refusal('REFERENCED', `${references.length} reference(s) outside this call still point at what it deletes`, { references });
    await store.remove([
      ...elements.map(elementFile),
      ...views.flatMap((id) => [viewFile(id), ...Object.values(SOURCE_EXT).map((x) => `views/${id}.${x}`)]),
    ]);
    return { atlas: info, deleted: { elements, views } };
  }

  async function check(args, caller) {
    if (args.verbose !== undefined && typeof args.verbose !== 'boolean') throw invalid('verbose must be a boolean');
    const requested = args.views === undefined ? null : idList(args.views, 'views');
    const ctx = await context(args, caller, requested);
    if (args.stamp === true) refuseMissingLink(ctx.info);
    const ids = requested ?? [...ctx.model.views.keys()].sort();
    for (const id of ids) if (!ctx.model.views.has(id)) throw new Refusal('VIEW_UNKNOWN', `no view '${id}' in this atlas`);
    const first = await statuses(ctx, ids, ctx.problems, null, await commitStatesOf(ctx, ids));
    const valid = !ctx.problems.some(isError);
    if (args.stamp !== true) return { atlas: ctx.info, valid, problems: ctx.problems, views: ids.map(first.statusOf), stamped: null };

    refuseUnsupported(ctx.model);
    const causes = [];
    for (const id of ids) {
      const s = first.statusOf(id);
      if (s.status === 'invalid') causes.push({ view: id, reason: 'the view has error problems', problems: s.problems.filter(isError).map((p) => `${p.code} ${p.file} ${p.path}`) });
      for (const status of UNSTAMPABLE) {
        const bad = s.anchors.filter((a) => a.status === status);
        if (bad.length) causes.push({ view: id, reason: STAMP_CAUSE[status], anchors: bad.map((a) => `${a.ref}: ${a.status} — ${a.reason} (${ownerLabel(a.owner)})`) });
      }
    }
    if (causes.length) throw new Refusal('STAMP_REFUSED', `stamping refused for ${new Set(causes.map((c) => c.view)).size} view(s): fix or re-anchor first`, { causes });

    // One git call: HEAD, and which of the stamped self-checkout files have uncommitted changes.
    const pathsOf = (id) => {
      const v = ctx.model.views.get(id);
      const ranges = [...(v.doc ? shownRefs(v.doc, v.source) : []).map((ref) => first.elementUses.get(ref)), first.viewUses.get(id)];
      return ranges.flatMap(([a, b]) => first.uses.slice(a, b)).filter((u) => first.locs.get(u.key).source === 'self' && first.resolved.get(u.key).state === 'resolved').map((u) => first.locs.get(u.key).path);
    };
    const viewPaths = new Map(ids.map((id) => [id, new Set(pathsOf(id))]));
    const allPaths = [...new Set([...viewPaths.values()].flatMap((p) => [...p]))];
    const { commit, dirty } = await ctx.store.head(allPaths);
    const dirtySet = new Set(dirty ?? []);
    const at = now().toISOString();
    // A worktree stamping a shared atlas makes its own code every checkout's baseline: record which worktree it was.
    const from = ctx.info.shared && ctx.info.scope === 'project' && ctx.target.worktree !== null ? ctx.target.worktree : null;
    const touchedElements = new Set();
    const touchedViews = new Set(ids);
    let anchors = 0;
    for (const u of first.uses) {
      const loc = first.resolved.get(u.key);
      if (loc.state !== 'resolved') continue;
      anchors++;
      if (u.viewAnchor) {
        const v = ctx.model.views.get(u.viewAnchor.owner.view).doc;
        if (v.tier === 'canvas') {
          (v.anchorHashes ??= {})[anchorKey(u.viewAnchor.anchor)] = loc.hash;
          (v.anchorBlobs ??= {})[anchorKey(u.viewAnchor.anchor)] = loc.blob;
        } else {
          u.holder.hash = loc.hash;
          u.holder.blob = loc.blob;
        }
      } else if (u.local) {
        if (u.holder.hash !== loc.hash || u.holder.blob !== loc.blob) touchedElements.add(parseRef(u.owner.element, ctx.info.scope).id);
        u.holder.hash = loc.hash;
        u.holder.blob = loc.blob;
      } else anchors--; // another project's element: stamped from its own atlas
    }
    for (const id of ids) {
      const v = ctx.model.views.get(id);
      // Canvas hashes and blob ids are rebuilt from the current attributes: a stale key is dropped from both.
      if (v.doc.tier === 'canvas') {
        const keep = new Set(viewAnchors(v.doc, v.source).filter((va) => va.anchor).map((va) => anchorKey(va.anchor)));
        for (const field of ['anchorHashes', 'anchorBlobs']) {
          for (const k of Object.keys(v.doc[field] ?? {})) if (!keep.has(k)) delete v.doc[field][k];
          if (v.doc[field] && !Object.keys(v.doc[field]).length) delete v.doc[field];
        }
      }
      v.doc.verifiedAt = { commit, at, ...([...viewPaths.get(id)].some((p) => dirtySet.has(p)) ? { dirty: true } : {}), ...(from ? { worktree: from } : {}), arrangement: arrangementHash(v.doc, v.source) };
    }
    // Every stamped file is serialised and size-checked before any is written: a stamp never writes a file over its cap.
    const writes = [
      ...[...touchedElements].map((id) => [elementFile(id), serialize.element(ctx.model.elements.get(id).doc)]),
      ...[...touchedViews].map((id) => [viewFile(id), serialize.view(ctx.model.views.get(id).doc)]),
    ];
    const oversized = writes.flatMap(([rel, text]) => tooLarge(rel, text));
    if (oversized.length) throw new Refusal('ATLAS_INVALID', `stamping would write ${oversized.length} file(s) over their size cap: ${oversized.map((p) => p.file).join(', ')}`, { problems: oversized });
    await ensureMeta(ctx.store, ctx.model);
    for (const [rel, text] of writes) await ctx.store.write(rel, text);
    const after = await statuses(ctx, ids, ctx.problems, first.resolved, new Map(commit ? [[commit, 'reachable']] : []));
    return { atlas: written(ctx.info), valid, problems: ctx.problems, views: ids.map(after.statusOf), stamped: { views: ids, anchors, commit, at, notice: from ? stampNotice(from) : null } };
  }

  /**
   * The atlases a human can browse: cc's projects (with their worktrees) and whether the cross atlas is configured.
   * Reads no atlas: the viewer probes each one through readAtlas.
   */
  async function listAtlases() {
    return { projects: await listProjects(ccUrl), cross: { available: typeof dataDir === 'string' && path.isAbsolute(dataDir) } };
  }

  /** A canvas view's title and HTML source (null when its file is missing or over its cap), for an opened atlas. */
  function canvasOf({ model, info }, view) {
    const v = model.views.get(view);
    if (!v) throw new Refusal('VIEW_UNKNOWN', `no view '${view}' in this atlas`);
    if (!v.doc) throw invalid(`view '${view}' does not parse`);
    if (v.doc.tier !== 'canvas') throw invalid(`view '${view}' is not a canvas view`);
    return { atlas: info, id: view, title: typeof v.doc.title === 'string' ? v.doc.title : view, tier: v.doc.tier, source: v.source ?? null };
  }

  /** A canvas view's title and HTML source, for the composed document. */
  async function viewSource(args) {
    if (!isId(args.view)) throw invalid('view must be a view id');
    return canvasOf(await open(args, {}), args.view);
  }

  /**
   * What one render's page shows, from one read of the atlas: the `read_atlas` reply, the `get_view` reply of `viewId`, and for
   * a canvas its `viewSource` (null otherwise). Refuses VIEW_UNKNOWN as `get_view` does.
   */
  async function renderSnapshot(args, caller, viewId) {
    const ctx = await open(args, caller);
    const atlas = await atlasReplyOf(ctx);
    const view = await viewReplyOf(ctx, viewId);
    const canvas = ctx.model.views.get(viewId).doc?.tier === 'canvas' ? canvasOf(ctx, viewId) : null;
    return { atlas, view, canvas };
  }

  return { readAtlas, getView, putElements, putView, remove, check, listAtlases, viewSource, renderSnapshot };
}
