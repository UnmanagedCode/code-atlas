// The one implementation of every atlas operation: the MCP tools and the viewer's REST routes both call it.
import { STAMP_CAUSE, UNSTAMPABLE, useStatus, worst } from './anchors/drift.js';
import { checkClassView } from './anchors/classCheck.js';
import { checkSequenceView, messageKeys } from './anchors/sequenceCheck.js';
import { pairClass } from './model/viewDiff.js';
import { describeChanges } from './anchors/change.js';
import { codeFacts } from './anchors/facts.js';
import { draftClassView as draft } from './classDraft.js';
import { readDefinitions } from './anchors/read.js';
import { resolveLocations } from './anchors/resolve.js';
import { listProjects } from './cc/projects.js';
import { fileLink } from './links.js';
import { ELEMENTS_MAX, SOURCES_PER_READ_MAX, SOURCE_MAX_BYTES, VIEW_BYTES_MAX, VIEW_ITEMS_MAX } from './limits.js';
import { anchorKey, formatAnchor } from './model/anchorString.js';
import { arrangementHash } from './model/arrangement.js';
import { carryElementStamps, carryViewStamps, unstampElement, unstampView } from './model/stamps.js';
import { isStructuralOwner, ownerLabel, parseRef, participantAnchors, shownRefs, viewAnchors, viewRefs } from './model/refs.js';
import path from 'node:path';
import { ATLAS_SCOPES, FORMAT_VERSION, SOURCE_EXT, TIERS, anchorPathProblem, cleanVerifiedAt, isId, isLegacyHash, isProjectName, isSymbol } from './model/schema.js';
import { changesOf, composeAfter } from './model/transition.js';
import { isError, problem, problemKey, validateAtlas, viewProblems } from './model/validate.js';
import { Refusal } from './refusals.js';
import { mapsEdges, parseSketch, sketchEdgeProblems, sketchProblems } from './sketch/parse.js';
import { execStore } from './store/execStore.js';
import { capFor, elementFile, fromFiles, serialize, sourceFile, viewFile } from './store/files.js';
import { fsStore } from './store/fsStore.js';
import { linkInfo, linkRemedy } from './linkRemedy.js';
import { MAIN_CHECKOUT, resolveTarget } from './target.js';
import { createTransitionOps } from './transitionOps.js';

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

/** The checkout an anchor reads: 'self' (the target checkout), or a project name (its main checkout); undefined for none. */
export function sourceOf(info, anchor, extProject = undefined) {
  if (extProject) return anchor.project ?? extProject;
  if (info.scope === 'cross') return anchor.project;
  return anchor.project === undefined || anchor.project === info.project ? 'self' : anchor.project;
}

/** The identity of an anchor location: the checkout it reads, its path and its symbol. */
export const locKey = (source, anchor) => `${source}\u0000${anchorKey({ path: anchor.path, symbol: anchor.symbol })}`;

/**
 * Every anchor location key of an atlas `model` (its elements' and views' anchors) and of the cross atlas's `external`
 * elements (ref → document): the base picture a transition's `planned` is judged against.
 */
export function anchorKeysOf(model, info, external = undefined) {
  const keys = new Set();
  const add = (a, ext) => {
    if (!isObj(a) || typeof a.path !== 'string') return;
    const source = sourceOf(info, a, ext);
    if (source) keys.add(locKey(source, a));
  };
  for (const { doc } of model.elements.values()) if (Array.isArray(doc?.anchors)) doc.anchors.forEach((a) => add(a));
  for (const v of model.views.values()) if (v.doc) for (const va of viewAnchors(v.doc, v.source)) if (va.anchor) add(va.anchor);
  for (const [ref, doc] of external ?? []) {
    const p = parseRef(ref, 'cross');
    if (!p.error && Array.isArray(doc?.anchors)) doc.anchors.forEach((a) => add(a, p.project));
  }
  return keys;
}

/** Whether view document `d` has items: a class or sequence view, checked against the code facts. */
export const hasItems = (d) => d?.tier === 'schema' && (d.type === 'class' || d.type === 'sequence');

/** The elements and view summaries of atlas `model`, as `read_atlas` lists them. */
export function pictureOf(model) {
  const elements = [...model.elements.keys()].sort().map((id) => model.elements.get(id).doc).filter(Boolean);
  const views = [...model.views.keys()].sort().map((id) => {
    const d = model.views.get(id).doc;
    return {
      id, title: typeof d?.title === 'string' ? d.title : null, tier: typeof d?.tier === 'string' ? d.tier : null,
      ...(typeof d?.type === 'string' ? { type: d.type } : {}),
      ...(cleanVerifiedAt(d?.verifiedAt) ? { verifiedAt: cleanVerifiedAt(d.verifiedAt) } : {}),
    };
  });
  return { elements, views };
}

/** The references outside the call that still point at the `elements` and `views` it deletes (element refs, drills, a sequence view's class views), in atlas `model`. */
export function referencesTo(model, elements, views) {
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
    // A sequence view's type participants name class views.
    if (v.doc.tier === 'schema' && v.doc.type === 'sequence' && Array.isArray(v.doc.participants)) {
      for (const p of v.doc.participants) {
        const cls = p?.type?.view;
        if (typeof cls === 'string' && views.includes(cls) && !seen.has(cls)) {
          seen.add(cls);
          references.push({ from: `view:${vid}`, file: v.file, ref: cls });
        }
      }
    }
  }
  for (const [eid, e] of model.elements) {
    if (gone.has(eid) || !e.doc || !views.includes(e.doc.drill)) continue;
    references.push({ from: `element:${eid}`, file: e.file, ref: e.doc.drill });
  }
  return references;
}

/** put_elements' `elements` argument checked: non-empty, objects, ids well formed and distinct. */
export function checkElementsInput(input) {
  if (!Array.isArray(input) || input.length === 0) throw invalid('elements must be a non-empty array of element objects');
  if (input.length > ELEMENTS_MAX) throw invalid(`at most ${ELEMENTS_MAX} elements per call`);
  const ids = new Set();
  input.forEach((e, i) => {
    if (!isObj(e)) throw invalid(`elements[${i}] must be an object`);
    if (!isId(e.id)) throw invalid(`elements[${i}].id must be a lowercase kebab id`);
    if (ids.has(e.id)) throw invalid(`element '${e.id}' appears twice`);
    ids.add(e.id);
  });
}

/**
 * put_view's `view` and `source` checked, and a sketch's source parsed: the parse (`{ok, …}`) for a sketch, else null.
 * Refuses SKETCH_PARSE_ERROR for a sketch Mermaid cannot parse.
 */
export async function checkViewInput(view, source) {
  if (!isObj(view)) throw invalid('view must be a view object');
  if (!isId(view.id)) throw invalid('view.id must be a lowercase kebab id');
  const ext = SOURCE_EXT[view.tier];
  if (ext && typeof source !== 'string') throw invalid(`a ${view.tier} view needs its source (${view.tier === 'sketch' ? 'Mermaid' : 'HTML'}) in source`);
  if (!ext && source !== undefined) throw invalid(TIERS.includes(view.tier) ? 'a schema view takes no source' : 'source is only for sketch and canvas views');
  if (view.tier !== 'sketch') return null;
  const r = await parseSketch(source, { edges: mapsEdges(view) });
  if (!r.ok) throw new Refusal('SKETCH_PARSE_ERROR', `sketch '${view.id}': Mermaid cannot parse the source: ${r.message}`);
  return r;
}

/** The delete tool's id lists, checked: at least one id. */
export function deleteLists(args) {
  const elements = idList(args.elements, 'elements');
  const views = idList(args.views, 'views');
  if (!elements.length && !views.length) throw invalid('name at least one element or view to delete');
  return { elements, views };
}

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
    return { target, store, model, info, files };
  }

  /**
   * The elements `project:id` refs name, read from their projects' main checkouts: `{external, unreachable, checkouts,
   * notices, linked}` where `external` maps ref → element doc or null, and `unreachable` maps project → reason for those
   * that could not be read.
   *
   * `links` (a cross transition's, docs/storage.md → Cross transitions) reads a linked project from its worktree instead,
   * with its transition overlaid: `checkouts` maps each project read from a worktree → `{store, worktree}`, so its anchors
   * resolve there too; `linked` maps each ref whose element that transition changes → its change (`CHANGE_KINDS`). A worktree cc does not know (merged
   * and deleted, typically) falls back to the main checkout, and `notices` says so.
   */
  async function loadExternal(refs, links = null) {
    const byProject = new Map();
    for (const ref of refs) {
      const p = parseRef(ref, 'cross');
      if (p.error || p.project === undefined) continue;
      if (!byProject.has(p.project)) byProject.set(p.project, []);
      byProject.get(p.project).push([ref, p.id]);
    }
    const linkOf = (project) => {
      const l = isObj(links) && Object.hasOwn(links, project) ? links[project] : null;
      // Any worktree name validateTransition accepts goes to cc, which answers WORKTREE_UNKNOWN for one it does not know.
      const worktree = typeof l?.worktree === 'string' && l.worktree !== '' && l.worktree !== MAIN_CHECKOUT ? l.worktree : null;
      return isObj(l) ? { worktree, transition: isId(l.transition) ? l.transition : null } : null;
    };
    const external = new Map();
    const unreachable = new Map();
    const checkouts = new Map();
    const notices = [];
    const linked = new Map();
    const projects = new Set([...byProject.keys(), ...Object.keys(isObj(links) ? links : {}).filter((p) => linkOf(p))]);
    for (const project of projects) {
      const link = linkOf(project);
      let model;
      try {
        let read = null;
        if (link?.worktree) {
          const store = execStore(ccUrl, { project, worktree: link.worktree });
          try {
            read = await store.readAll();
            checkouts.set(project, { store, worktree: link.worktree });
          } catch (e) {
            if (!(e instanceof Refusal) || e.code !== 'WORKTREE_UNKNOWN') throw e;
            notices.push(`${project}: cc does not know worktree '${link.worktree}' (merged and deleted?), so its elements and anchors read the main checkout`);
          }
        }
        const fellBack = read === null && !!link?.worktree;
        read ??= await mainStore(project).readAll();
        model = fromFiles(read.files);
        if (link?.transition) {
          const t = model.transitions.get(link.transition);
          if (isObj(t?.doc)) {
            for (const e of changesOf(model, t.doc).elements) linked.set(`${project}:${e.id}`, e.change);
            model = composeAfter(read.files, model, t.doc, link.transition).model;
          } else if (!fellBack) {
            notices.push(`${project}: no readable transition '${link.transition}' in ${checkouts.has(project) ? `worktree '${link.worktree}'` : 'its main checkout'}, so its atlas reads without it`);
          }
        }
      } catch (e) {
        if (!(e instanceof Refusal)) throw e;
        if (byProject.has(project)) unreachable.set(project, e.message);
        else notices.push(`${project}: its linked checkout could not be read (${e.message}), so its anchors read the main checkout`);
        continue;
      }
      for (const [ref, id] of byProject.get(project) ?? []) external.set(ref, model.elements.get(id)?.doc ?? null);
    }
    return { external, unreachable, checkouts, notices, linked };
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
    const locs = new Map();
    const uses = []; // {ref, owner, key, hash, blob, holder: the anchor object, view?, elementRef?}
    let resolved = null;
    const changes = new Map(); // use → {change} | {why}
    // A checkout's store and its place in cc: `ctx.checkouts` (a cross transition's linked worktrees) overrides a project's main checkout.
    const storeOf = (source) => (source === 'self' ? store : ctx.checkouts?.get(source)?.store ?? mainStore(source));
    // What one call has read and parsed, shared by every resolver of its context: the facts step re-reads and re-parses nothing.
    const memo = (ctx.memo ??= { sources: new Map(), facts: new Map() });
    const fileKey = (source, p) => locKey(source, { path: p });
    /** `readSources` through the per-call memo: each (source, path) is read once. A refused read is remembered and refused again. */
    const readMemo = async (source, paths) => {
      const want = [...new Set(paths)].filter((p) => !memo.sources.has(fileKey(source, p)));
      if (want.length) {
        try {
          const r = await storeOf(source).readSources(want);
          for (const p of want) memo.sources.set(fileKey(source, p), r.results.get(p));
        } catch (e) {
          if (!(e instanceof Refusal)) throw e;
          for (const p of want) memo.sources.set(fileKey(source, p), { refusal: e });
        }
      }
      const results = new Map();
      for (const p of paths) {
        const r = memo.sources.get(fileKey(source, p));
        if (r.refusal) throw r.refusal;
        results.set(p, r);
      }
      return { results };
    };

    const addUse = (anchor, owner, hash, blob, extra, extProject = undefined) => {
      if (!isObj(anchor) || anchorPathProblem(anchor.path) || (anchor.symbol !== undefined && !isSymbol(anchor.symbol))) return;
      const source = sourceOf(info, anchor, extProject);
      if (!source) return;
      const shown = { project: extProject ? (anchor.project ?? extProject) : anchor.project, path: anchor.path, symbol: anchor.symbol };
      const key = locKey(source, anchor);
      locs.set(key, { source, path: anchor.path, symbol: anchor.symbol, legacy: isLegacyHash(hash) || locs.get(key)?.legacy === true });
      uses.push({ ref: formatAnchor(shown), owner, key, hash, blob, ...extra });
    };
    /** Resolves every registered location; `preset` (locations resolved earlier) is taken as is, only what it lacks is read, and no change is described. */
    const resolve = async (preset = null) => {
      const read = (want) => resolveLocations(want, readMemo);
      if (preset) {
        const rest = new Map([...locs].filter(([k]) => !preset.has(k)));
        resolved = rest.size ? new Map([...preset, ...await read(rest)]) : preset;
      } else resolved = await read(locs);
      changes.clear();
      if (!preset) {
        const items = [];
        uses.forEach((u, i) => {
          if (useStatus(resolved.get(u.key), u.hash, u.owner) === 'changed') items.push({ key: i, ...locs.get(u.key), blob: u.blob, now: resolved.get(u.key) });
        });
        const described = await describeChanges(items, (source, ids) => storeOf(source).readBlobs(ids));
        for (const [i, d] of described) changes.set(uses[i], d);
      }
      return resolved;
    };
    /** Whether a location names nothing yet and no base anchor names it: in a transition's after picture that is `planned`. */
    const isPlanned = (loc, key) => loc.state === 'missing' && loc.absent === true && !!ctx.baseKeys && !ctx.baseKeys.has(key);
    const checkoutOf = (source) => (source === 'self' ? { project: info.project, worktree: info.worktree } : { project: source, worktree: ctx.checkouts?.get(source)?.worktree ?? null });
    const anchorStatusOf = (u) => {
      const loc = resolved.get(u.key);
      const l = locs.get(u.key);
      // In a transition's after picture, an anchor that names nothing yet and that no base anchor names is planned (docs/anchors.md → Planned anchors).
      const status = isPlanned(loc, u.key) ? 'planned' : useStatus(loc, u.hash, u.owner);
      const ok = loc.state === 'resolved';
      const described = changes.get(u);
      return {
        ref: u.ref, owner: u.owner, status,
        line: ok ? loc.line : null,
        endLine: ok ? loc.endLine : null,
        editorLink: ok ? fileLink({ ...checkoutOf(l.source), path: l.path, line: loc.line, endLine: loc.endLine }) : null,
        reason: ok ? (described ? (described.why ?? sizeLine(described.change)) : null) : loc.reason,
        change: described?.change ?? null,
        ...(loc.approximate ? { approximate: true } : {}), // only when true: a parsed file's reply is unchanged
      };
    };

    /** Reads and parses the files of `anchors` into the facts memo (a missing file is an empty set of facts; too large or unparsable is `{unsupported}`). */
    const loadFacts = async (anchors) => {
      const bySource = new Map();
      for (const a of anchors) {
        const source = sourceOf(info, a);
        if (!source) continue;
        if (!bySource.has(source)) bySource.set(source, new Set());
        bySource.get(source).add(a.path);
      }
      for (const [source, paths] of bySource) {
        const todo = [...paths].filter((p) => !memo.facts.has(fileKey(source, p)));
        if (!todo.length) continue;
        let read = null;
        try {
          read = await readMemo(source, todo);
        } catch (e) {
          if (!(e instanceof Refusal)) throw e;
          for (const p of todo) memo.facts.set(fileKey(source, p), { unreachable: e.message });
          continue;
        }
        for (const p of todo) {
          const r = read.results.get(p);
          let f;
          if (r.status === 'ok') f = await codeFacts(r.bytes.toString('utf8'), p);
          else if (r.status === 'too-large') f = { unsupported: `the file is larger than ${SOURCE_MAX_BYTES} bytes (SOURCE_MAX_BYTES)` };
          else f = { language: '', approximate: false, types: [], declarations: [], imports: null };
          memo.facts.set(fileKey(source, p), f);
        }
      }
    };
    const factsOf = (a) => memo.facts.get(fileKey(sourceOf(info, a), a.path)) ?? null;
    const linesOf = (a, from, to) => {
      const r = memo.sources.get(fileKey(sourceOf(info, a), a.path));
      return r?.status === 'ok' ? r.bytes.toString('utf8').split('\n').slice(from - 1, to) : [];
    };
    const keyOfAnchor = (a) => {
      if (!isObj(a) || typeof a.path !== 'string') return null;
      const source = sourceOf(info, a);
      return source ? locKey(source, a) : null;
    };
    /** The items of class or sequence view `doc`, as AnchorStatus-shaped objects, from the locations resolved so far. */
    const itemsOf = async (doc) => {
      const valid = (a) => isObj(a) && !anchorPathProblem(a.path) && !!sourceOf(info, a);
      // A transition judges the view against its own base version (same tier and type), never another view's.
      const was = ctx.base ? ctx.base.views.get(doc.id)?.doc : null;
      const baseDoc = was?.tier === doc.tier && was?.type === doc.type ? was : null;
      const wanted = [];
      let pairing = null;
      let baseCalls = null;
      if (doc.type === 'sequence') {
        for (const m of Array.isArray(doc.messages) ? doc.messages : []) if (typeof m?.call === 'string' && valid(m.anchor)) wanted.push(m.anchor);
        baseCalls = ctx.base ? messageKeys(baseDoc, keyOfAnchor) : null;
      } else {
        for (const t of Array.isArray(doc.types) ? doc.types : []) {
          if (valid(t?.anchor)) wanted.push(t.anchor);
          for (const m of Array.isArray(t?.members) ? t.members : []) if (valid(m?.anchor)) wanted.push(m.anchor);
        }
        // The paired base members' anchors are read too (a moved member's old file).
        pairing = ctx.base ? pairClass(baseDoc, doc) : null;
        for (const old of Object.values(pairing?.members ?? {}).flat()) if (valid(old?.anchor)) wanted.push(old.anchor);
      }
      await loadFacts(wanted);
      const locationOf = (a) => {
        if (!valid(a)) return null;
        const key = locKey(sourceOf(info, a), a);
        const loc = resolved.get(key);
        return loc ? { state: loc.state, planned: isPlanned(loc, key), reason: loc.reason } : null;
      };
      const deps = { locationOf, factsOf: (a) => (valid(a) ? factsOf(a) : null), sourceOf: (a) => sourceOf(info, a), keyOf: keyOfAnchor };
      const results = doc.type === 'sequence' ? checkSequenceView(doc, { ...deps, baseCalls }) : checkClassView(doc, { ...deps, linesOf, pairing });
      return results.map((r) => {
        const has = r.line !== null;
        return {
          ref: r.ref, owner: r.owner, status: r.status,
          line: has ? r.line : null, endLine: has ? r.endLine : null,
          editorLink: has && r.source ? fileLink({ ...checkoutOf(r.source), path: r.path, line: r.line, endLine: r.endLine }) : null,
          reason: r.reason, change: null, ...(r.approximate ? { approximate: true } : {}),
          ...(r.evidencePath ? { evidencePath: r.evidencePath } : {}),
          ...(r.label ? { label: r.label } : {}),
        };
      });
    };
    return { uses, locs, addUse, resolve, anchorStatusOf, itemsOf };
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
    const { uses, locs, addUse, resolve, anchorStatusOf, itemsOf } = anchorResolver(ctx);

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
      // A type participant's anchor lives in its class view: resolved here for the header's link and status, never stamped through this view.
      if (v?.doc) for (const pa of participantAnchors(v.doc, model)) addUse(pa.anchor, pa.owner);
      viewUses.set(id, [start, uses.length]);
    }

    const resolved = await resolve(locations);
    // Class views (each type, member and relation) and sequence views (each checked message) against the code facts.
    const viewItems = new Map();
    for (const id of ids) {
      const d = model.views.get(id)?.doc;
      if (hasItems(d)) viewItems.set(id, await itemsOf(d));
    }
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
      const items = viewItems.get(id);
      const verifiedAt = cleanVerifiedAt(v?.doc?.verifiedAt);
      // A stamp without `arrangement` predates arrangement hashes and is trusted.
      const rearranged = !!v?.doc && !!verifiedAt?.arrangement && verifiedAt.arrangement !== arrangementHash(v.doc, v.source);
      const status = own.some(isError) || !v?.doc
        ? 'invalid'
        : worst([...elements.map((e) => e.status), ...slice(viewUses.get(id)).map((s) => s.status), ...(items ?? []).map((i) => i.status), ...(verifiedAt && !rearranged ? [] : ['unverified'])]);
      const state = verifiedAt?.commit ? commitStates?.get(verifiedAt.commit) : null;
      return { id, status, verifiedAt, rearranged, commitReachable: state === 'reachable' ? true : state === 'unreachable' ? false : null, elements, anchors, ...(items ? { items } : {}), problems: own };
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
    return [...validateAtlas(model, opts), ...await sketchProblems(model, opts.memo)];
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

  const transitions = createTransitionOps({
    hasItems, open, anchorResolver, statuses, atlasProblems, loadExternal, crossRefsOf, viewReplyOf: (ctx, view) => viewReplyOf(ctx, view),
    commitStatesOf, refuseMissingLink, refuseUnsupported, refuseMainSelector, ensureMeta, written, anchorKeysOf, referencesTo, pictureOf,
    checkElementsInput, checkViewInput, deleteLists, canvasOf,
  });

  /** The `read_atlas` reply for an opened atlas: the base picture, and a summary of each transition. */
  async function atlasReplyOf(ctx) {
    const memo = new Map();
    const problems = await atlasProblems(ctx.model, { scope: ctx.info.scope, memo });
    return { atlas: ctx.info, ...pictureOf(ctx.model), problems, transitions: await transitions.summaries(ctx, problems, memo) };
  }

  async function readAtlas(args, caller) {
    if (args.transition !== undefined) return transitions.readAtlas(args, caller);
    return atlasReplyOf(await open(args, caller));
  }

  /**
   * The `get_view` reply for an opened atlas. Loads the cross refs the view names into `ctx`, unless `ctx.externalLoaded`;
   * takes `ctx.problems` when the context computed them already (a transition's after picture).
   */
  async function viewReplyOf(ctx, view) {
    if (!ctx.model.views.has(view)) throw new Refusal('VIEW_UNKNOWN', `no view '${view}' in this atlas`);
    if (ctx.info.scope === 'cross' && !ctx.externalLoaded) Object.assign(ctx, await loadExternal(crossRefsOf(ctx.model, [view])));
    const problems = ctx.problems ?? await atlasProblems(ctx.model, { scope: ctx.info.scope, external: ctx.external });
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
    if (args.transition !== undefined) return transitions.getView(args, caller, args.view);
    return viewReplyOf(await open(args, caller), args.view);
  }

  async function putElements(args, caller) {
    refuseMainSelector(args);
    const input = args.elements;
    checkElementsInput(input);
    if (args.transition !== undefined) return transitions.putElements(args, caller, input);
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
      carryElementStamps(doc, stored);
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
    const parsed = await checkViewInput(view, args.source);
    if (args.transition !== undefined) return transitions.putView(args, caller, view, parsed);
    const ctx = await open(args, caller);
    refuseMissingLink(ctx.info);
    refuseUnsupported(ctx.model);
    const id = view.id;
    const stored = ctx.model.views.get(id);
    const doc = clone(view);
    unstampView(doc, args.source);
    carryViewStamps(doc, stored, args.source);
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
    for (const pa of participantAnchors(doc, next)) anchors.addUse(pa.anchor, pa.owner);
    await anchors.resolve();
    await ensureMeta(ctx.store, ctx.model);
    if (srcRel) await ctx.store.write(srcRel, args.source);
    await ctx.store.write(viewFile(id), jsonText);
    await ctx.store.remove(rels.slice(1).filter((r) => r !== srcRel));
    return { atlas: written(ctx.info), view: id, created: !stored, anchors: anchors.uses.map(anchors.anchorStatusOf) };
  }

  async function remove(args, caller) {
    refuseMainSelector(args);
    const { elements, views } = deleteLists(args);
    if (args.transition !== undefined) return transitions.remove(args, caller, { elements, views });
    const { model, info, store } = await open(args, caller);
    refuseMissingLink(info);
    refuseUnsupported(model);
    for (const id of elements) if (!model.elements.has(id)) throw new Refusal('ELEMENT_UNKNOWN', `no element '${id}' in this atlas`);
    for (const id of views) if (!model.views.has(id)) throw new Refusal('VIEW_UNKNOWN', `no view '${id}' in this atlas`);
    const references = referencesTo(model, elements, views);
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
    if (args.stamp === true && (args.transition !== undefined || args.draft !== undefined)) throw invalid('stamp records the base atlas against the code: a transition is never stamped (apply it, then stamp)');
    if (args.draft !== undefined && args.transition !== undefined) throw invalid('draft checks a block not imported yet; transition checks a stored one: pass one of them');
    if (args.id !== undefined && args.draft === undefined) throw invalid('id picks a block of draft: pass draft too');
    if (args.draft !== undefined) return transitions.checkDraft(args, caller, requested);
    if (args.transition !== undefined) return transitions.check(args, caller, requested);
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
        const badItems = (s.items ?? []).filter((a) => a.status === status);
        const line = (a) => `${a.ref}: ${a.status} — ${a.reason} (${ownerLabel(a.owner)})`;
        if (bad.length || badItems.length) causes.push({ view: id, reason: STAMP_CAUSE[status], ...(bad.length ? { anchors: bad.map(line) } : {}), ...(badItems.length ? { items: badItems.map(line) } : {}) });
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
      if (isStructuralOwner(u.owner)) continue; // structure only: a class or sequence view's conformance is its staleness check, so no hash or blob is written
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
    if (args.transition !== undefined || args.side !== undefined) return transitions.viewSource(args);
    return canvasOf(await open(args, {}), args.view);
  }

  /**
   * What one render's page shows, from one read of the atlas: the `read_atlas` reply, the `get_view` reply of `viewId`, and for
   * a canvas its `viewSource` (null otherwise); `tier` is the drawn view's. Refuses VIEW_UNKNOWN as `get_view` does. With
   * `transition`, the transition's replies and the source of the `side` drawn (transitionOps).
   */
  async function renderSnapshot(args, caller, viewId) {
    if (args.transition !== undefined || args.side !== undefined) return transitions.renderSnapshot(args, caller, viewId);
    const ctx = await open(args, caller);
    const atlas = await atlasReplyOf(ctx);
    const view = await viewReplyOf(ctx, viewId);
    const tier = ctx.model.views.get(viewId).doc?.tier ?? null;
    const canvas = tier === 'canvas' ? canvasOf(ctx, viewId) : null;
    return { atlas, view, canvas, side: null, tier };
  }

  /**
   * Drafts a class view from code (docs/class-views.md → The draft tool). Read-only: it returns the document and writes nothing;
   * the agent stores it with put_view. `paths` or `element` (its anchors' files in the target checkout) name the files.
   */
  async function draftClassView(args, caller) {
    checkCommon(args);
    if (args.atlas === 'cross') throw invalid('draft from a project checkout: a class view drafts from code, and the cross atlas has none');
    if (!isId(args.view)) throw invalid('view must be a view id');
    if (args.title !== undefined && (typeof args.title !== 'string' || args.title.trim() === '')) throw invalid('title must be a non-empty string');
    if (args.paths === undefined && args.element === undefined) throw invalid('name the code to draft from: paths (files of the checkout) or element (an element whose anchors name them)');
    if (args.paths !== undefined) {
      if (!Array.isArray(args.paths) || args.paths.length === 0) throw invalid('paths must be a non-empty array of file paths');
      if (args.paths.length > SOURCES_PER_READ_MAX) throw invalid(`at most ${SOURCES_PER_READ_MAX} paths per call`);
      args.paths.forEach((p, i) => { const why = anchorPathProblem(p); if (why) throw invalid(`paths[${i}] ${why}`); });
    }
    if (args.types !== undefined && (!Array.isArray(args.types) || args.types.some((x) => typeof x !== 'string'))) throw invalid('types must be an array of type symbols');
    const ctx = await open(args, caller);
    let paths = args.paths ? [...new Set(args.paths)] : [];
    let element = null;
    if (args.element !== undefined) {
      if (!isId(args.element)) throw invalid('element must be an element id');
      element = ctx.model.elements.get(args.element)?.doc;
      if (!element) throw new Refusal('ELEMENT_UNKNOWN', `no element '${args.element}' in this atlas`);
      const own = (Array.isArray(element.anchors) ? element.anchors : []).filter((a) => isObj(a) && !anchorPathProblem(a.path) && sourceOf(ctx.info, a) === 'self').map((a) => a.path);
      paths = [...new Set([...paths, ...own])];
      if (!paths.length) throw invalid(`element '${args.element}' has no anchor that reads this checkout's code`);
    }
    const read = await ctx.store.readSources(paths);
    const files = [];
    const facts = [];
    const ambiguous = new Set();
    for (const p of paths) {
      const r = read.results.get(p);
      let f = null;
      let skipped = null;
      if (r.status === 'ok') {
        const text = r.bytes.toString('utf8');
        f = await codeFacts(text, p);
        if (f.unsupported) { skipped = f.unsupported; f = null; } else {
          const counts = new Map();
          for (const d of (await readDefinitions(text, p)).defs ?? []) counts.set(d.qname, (counts.get(d.qname) ?? 0) + 1);
          for (const [q, n] of counts) if (n > 1) ambiguous.add(`${p}\u0000${q}`);
        }
      } else skipped = r.status === 'too-large' ? `the file is larger than ${SOURCE_MAX_BYTES} bytes (SOURCE_MAX_BYTES)` : r.status === 'missing' ? 'no such file' : `cannot be read (${r.status})`;
      files.push({ path: p, language: f ? f.language : null, approximate: f?.approximate === true, skipped });
      if (f) facts.push({ path: p, facts: f });
    }
    const title = args.title ?? (element ? `Classes of ${element.name}` : `Classes in ${paths[0]}`);
    const { view, notes } = draft({ view: args.view, title, files: facts, types: args.types, ambiguous });
    if (view.types.length > VIEW_ITEMS_MAX) throw invalid(`${view.types.length} types; a view holds at most ${VIEW_ITEMS_MAX}: narrow the draft with types or paths`);
    const bytes = Buffer.byteLength(serialize.view(view));
    if (bytes > VIEW_BYTES_MAX) throw invalid(`the draft is ${bytes} bytes; a view file holds at most ${VIEW_BYTES_MAX}: narrow the draft with types or paths`);
    return { atlas: ctx.info, view, files, notes };
  }

  return {
    draftClassView, readAtlas, getView, putElements, putView, remove, check, listAtlases, viewSource, renderSnapshot,
    putTransition: transitions.putTransition, importTransition: transitions.importTransition, applyTransition: transitions.applyTransition, discardTransition: transitions.discardTransition,
  };
}
