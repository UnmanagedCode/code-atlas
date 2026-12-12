// Transition mode of the atlas operations (docs/protocol.md → Transitions): reads of the after picture, writes into a
// transition file, conformance, apply and discard. Composed into createOps (src/ops.js), which hands it the core it shares.
import { DESCRIPTION_MAX, MCP_BODY_MAX_BYTES, TITLE_MAX, TRANSITIONS_MAX, TRANSITION_BYTES_MAX } from './limits.js';
import { participantAnchors, viewAnchors } from './model/refs.js';
import { isId } from './model/schema.js';
import { ITEM_KINDS, changesOf, composeAfter, conflictsOf, deleteEntry, entriesOf, putEntry, validateTransition } from './model/transition.js';
import { parseBlocks } from './model/transitionBlock.js';
import { isError, problem, problemKey } from './model/validate.js';
import { Refusal } from './refusals.js';
import { sketchEdgeProblems } from './sketch/parse.js';
import { serialize, transitionFile, viewFile } from './store/files.js';

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const clone = (v) => structuredClone(v);
const invalid = (msg) => new Refusal('INVALID_ARGUMENT', msg);
const str = (v) => (typeof v === 'string' ? v : null);

/** A conformance verdict per anchor status (docs/anchors.md → Planned anchors). */
export const VERDICT = { planned: 'pending', missing: 'diverged', ambiguous: 'diverged', differs: 'diverged', unreachable: 'unknown' };
export const VERDICTS = ['resolved', 'pending', 'diverged', 'unknown'];
export const verdictOf = (status) => VERDICT[status] ?? 'resolved';

const unknownTransition = (tid) => new Refusal('TRANSITION_UNKNOWN', `no transition '${tid}' in this atlas: create it with put_transition (or import_transition)`);

/** The error problems of `after` that `before` (problems, compared by `problemKey`) did not have. */
export function newErrors(before, after) {
  const had = new Set(before.map(problemKey));
  return after.filter((p) => isError(p) && !had.has(problemKey(p)));
}

const refuseAdded = (added, what = 'the change') => {
  if (added.length) throw new Refusal('ATLAS_INVALID', `${what} adds ${added.length} error problem(s): ${added.slice(0, 3).map((p) => `${p.code} ${p.file} ${p.path}`).join('; ')}`, { problems: added });
};

/** The transition id argument, checked. */
export function transitionArg(args, name = 'transition') {
  if (!isId(args[name])) throw invalid(`${name} must be a transition id (lowercase kebab)`);
  return args[name];
}

/**
 * `core` is createOps's: `{hasItems, open, anchorResolver, statuses, atlasProblems, loadExternal, crossRefsOf, viewReplyOf,
 * commitStatesOf, refuseMissingLink, refuseUnsupported, refuseMainSelector, ensureMeta, written, anchorKeysOf, referencesTo,
 * pictureOf, checkElementsInput, checkViewInput, deleteLists, canvasOf}`.
 */
export function createTransitionOps(core) {
  /** The atlas with transition `tid` loaded: `ctx.tid`, `ctx.tentry` (`{file, doc, problems}`). A write refuses a transition file that does not parse. */
  async function openTransition(args, caller, { write = false } = {}) {
    const tid = transitionArg(args);
    if (write) core.refuseMainSelector(args);
    const ctx = await core.open(args, caller);
    if (write) core.refuseMissingLink(ctx.info);
    const tentry = ctx.model.transitions.get(tid);
    if (!tentry) throw unknownTransition(tid);
    if (write) {
      core.refuseUnsupported(ctx.model);
      if (!isObj(tentry.doc)) throw new Refusal('ATLAS_INVALID', `transition '${tid}' does not parse: discard it, or import it again`, { problems: tentry.problems });
    }
    return Object.assign(ctx, { tid, tentry });
  }

  /**
   * Transition `doc` over the opened atlas: the after picture (composeAfter), the external elements (cross atlas), and its
   * problems: `raw` as the after model's files name them (statuses read these), `problems` remapped into the transition
   * file plus the document's own (`validateTransition`) and `fileProblems` (the stored file's parse or size problems).
   *
   * Cross atlas: with `linked` (default), the after picture reads its `links` (core.loadExternal): its external elements
   * and anchors from the linked worktrees with their transitions overlaid (`checkouts`, `notices`, `linked`), while
   * `baseExternal` (what `planned` is judged against) stays the main checkouts'. Apply passes `linked: false`.
   */
  async function evaluate(ctx, doc, { fileProblems = [], memo = new Map(), externals = true, linked = true } = {}) {
    const scope = ctx.info.scope;
    const d = isObj(doc) ? doc : {};
    const after = composeAfter(ctx.files, ctx.model, d, ctx.tid);
    let loaded = { external: undefined, unreachable: undefined, checkouts: new Map(), notices: [], linked: new Map() };
    let baseExternal;
    if (scope === 'cross' && externals) {
      const all = (m) => core.crossRefsOf(m, [...m.views.keys()]);
      const links = linked && isObj(d.links) ? d.links : null;
      loaded = await core.loadExternal(new Set([...all(after.model), ...all(ctx.model)]), links);
      baseExternal = links ? (await core.loadExternal(all(ctx.model))).external : loaded.external;
    }
    const raw = await core.atlasProblems(after.model, { scope, external: loaded.external, memo });
    const own = isObj(doc) ? validateTransition(doc, { tid: ctx.tid, scope }) : [];
    return { ...after, doc: d, raw, own, problems: [...after.remap(raw), ...own, ...fileProblems], ...loaded, baseExternal };
  }

  /** The context of the after picture: the opened one with the after model, its externals and the base anchor keys `planned` is judged against. */
  const afterContext = (ctx, ev) => ({
    ...ctx, model: ev.model, base: ctx.model, external: ev.external, unreachable: ev.unreachable, externalLoaded: ctx.info.scope === 'cross',
    problems: ev.raw, baseKeys: core.anchorKeysOf(ctx.model, ctx.info, ev.baseExternal),
    checkouts: ev.checkouts, notices: ev.notices, linked: ev.linked,
  });

  /**
   * Registers with resolver `r` every anchor use in the put entries of `doc`, as the after picture `actx` holds them;
   * in a cross transition, also those of each element a linked transition puts that the after picture shows.
   */
  function addEntryUses(r, actx, doc) {
    if (actx.linked?.size) {
      const shown = core.crossRefsOf(actx.model, [...actx.model.views.keys()]);
      for (const [ref] of [...actx.linked].filter(([x, change]) => change !== 'removed' && shown.has(x)).sort()) {
        const el = actx.external?.get(ref);
        const project = ref.slice(0, ref.indexOf(':'));
        if (Array.isArray(el?.anchors)) el.anchors.forEach((a) => r.addUse(a, { element: ref }, a?.hash, a?.blob, undefined, project));
      }
    }
    for (const { kind, id, entry } of entriesOf(doc)) {
      if (entry.delete) continue;
      if (kind === 'element') {
        const el = actx.model.elements.get(id)?.doc;
        if (Array.isArray(el?.anchors)) el.anchors.forEach((a) => r.addUse(a, { element: id }, a?.hash, a?.blob));
      } else {
        const v = actx.model.views.get(id);
        if (v?.doc) for (const va of viewAnchors(v.doc, v.source)) if (va.anchor) r.addUse(va.anchor, va.owner, va.hash, va.blob);
        if (v?.doc) for (const pa of participantAnchors(v.doc, actx.model)) r.addUse(pa.anchor, pa.owner);
      }
    }
  }

  /** `ViewStatus` with its problems pointed into the transition file. */
  const remapStatus = (ev, s) => ({ ...s, problems: ev.remap(s.problems) });

  /** What the transition changes per element ref: `{ref: change}`, with (cross) each `<project>:<id>` a linked transition changes. */
  const elementChanges = (ctx, ev) => Object.fromEntries([...changesOf(ctx.model, ev.doc).elements.map((e) => [e.id, e.change]), ...[...ev.linked].sort()]);

  /**
   * Conformance of transition `doc` (docs/protocol.md → Shapes): every anchor use in its own put entries, resolved in the
   * after picture (`preset`: locations resolved already), with a verdict; and its conflicts.
   */
  async function conformance(actx, doc, preset = null) {
    const r = core.anchorResolver(actx);
    addEntryUses(r, actx, doc);
    await r.resolve(preset);
    const judged = (s) => ({ ref: s.ref, owner: s.owner, status: s.status, verdict: verdictOf(s.status), reason: s.reason, ...(s.approximate ? { approximate: true } : {}), ...(s.label ? { label: s.label } : {}) });
    const anchors = r.uses.map((u) => judged(r.anchorStatusOf(u)));
    // The class and sequence views among the put entries: each type, member, relation and checked message, judged as an anchor is.
    const itemViews = entriesOf(doc).filter(({ kind, entry }) => kind === 'view' && !entry.delete).map(({ id }) => actx.model.views.get(id)?.doc).filter(core.hasItems);
    const items = [];
    for (const d of itemViews) for (const i of await r.itemsOf(d)) items.push(judged(i));
    const counts = Object.fromEntries(VERDICTS.map((v) => [v, [...anchors, ...items].filter((a) => a.verdict === v).length]));
    const conflicts = conflictsOf(actx.base, doc).map(({ kind, id, change, reason }) => ({ kind, id, change, reason }));
    return { id: actx.tid, counts, anchors, ...(itemViews.length ? { items } : {}), conflicts, notices: [...(actx.notices ?? [])] };
  }

  /** The summary of each transition of the opened atlas, by id (`baseProblems`: the base picture's, so `valid` judges only what a transition adds). */
  async function summaries(ctx, baseProblems, memo) {
    const out = [];
    for (const tid of [...ctx.model.transitions.keys()].sort()) out.push(await summaryOf({ ...ctx, tid }, baseProblems, memo));
    return out;
  }

  async function summaryOf(ctx, baseProblems, memo, ev = null) {
    const t = ctx.model.transitions.get(ctx.tid);
    const doc = isObj(t.doc) ? t.doc : null;
    if (!doc) return { id: ctx.tid, title: null, description: null, changes: null, conflicts: 0, valid: false };
    const e = ev ?? await evaluate(ctx, doc, { fileProblems: t.problems, memo, externals: false });
    return {
      id: ctx.tid, title: str(doc.title), description: str(doc.description), changes: changesOf(ctx.model, doc).counts,
      conflicts: conflictsOf(ctx.model, doc).length, valid: newErrors(baseProblems, e.problems).length === 0,
    };
  }

  // ── reads ────────────────────────────────────────────────────────────────────────────────────────────────────────

  /** read_atlas with `transition`: the after picture, its problems, every transition's summary, and this one's detail. */
  async function readAtlas(args, caller) {
    return readAtlasOf(await openTransition(args, caller));
  }

  /** read_atlas's transition-mode reply for an opened transition. */
  async function readAtlasOf(ctx) {
    const memo = new Map();
    const baseProblems = await core.atlasProblems(ctx.model, { scope: ctx.info.scope, memo });
    const ev = await evaluate(ctx, ctx.tentry.doc, { fileProblems: ctx.tentry.problems, memo, externals: false });
    const all = await summaries(ctx, baseProblems, memo);
    const summary = all.find((x) => x.id === ctx.tid);
    const doc = ev.doc;
    const changes = changesOf(ctx.model, doc);
    const file = transitionFile(ctx.tid);
    return {
      atlas: ctx.info, ...core.pictureOf(ev.model), problems: ev.problems, transitions: all,
      transition: {
        ...summary, links: isObj(doc.links) ? doc.links : null,
        entries: { elements: changes.elements, views: changes.views },
        problems: ev.problems.filter((p) => p.file === file),
      },
    };
  }

  /** get_view with `transition`: the after picture of the view (the before one for a view the transition removes), and its base reply. */
  async function getView(args, caller, view) {
    return getViewOf(await openTransition(args, caller), view);
  }

  /** get_view's transition-mode reply of `view` for an opened transition. */
  async function getViewOf(ctx, view) {
    const ev = await evaluate(ctx, ctx.tentry.doc, { fileProblems: ctx.tentry.problems });
    const actx = afterContext(ctx, ev);
    const inBase = ctx.model.views.has(view);
    const inAfter = ev.model.views.has(view);
    if (!inBase && !inAfter) throw new Refusal('VIEW_UNKNOWN', `no view '${view}' in this atlas or transition '${ctx.tid}'`);
    const change = changesOf(ctx.model, ev.doc).views.find((v) => v.id === view)?.change ?? null;
    const baseReply = async () => {
      const r = await core.viewReplyOf(ctx, view);
      return { view: r.view, source: r.source, elements: r.elements, status: r.status };
    };
    const transition = { id: ctx.tid, change, elements: elementChanges(ctx, ev), before: null };
    if (!inAfter) return { atlas: ctx.info, ...await baseReply(), transition };
    const r = await core.viewReplyOf(actx, view);
    return { ...r, status: remapStatus(ev, r.status), transition: { ...transition, before: inBase ? await baseReply() : null } };
  }

  /** `side` (render_view, the canvas route): `before` or `after` (the default), only with a transition. */
  function sideArg(args) {
    if (args.side === undefined) return 'after';
    if (args.transition === undefined) throw invalid('side picks a side of a transition: pass transition too');
    if (args.side !== 'before' && args.side !== 'after') throw invalid('side must be before or after');
    return args.side;
  }

  /** A canvas view's title and source on `side` of an opened transition (core.canvasOf on that side's model). */
  async function canvasOfSide(ctx, view, side) {
    if (side === 'before') return core.canvasOf(ctx, view);
    const ev = await evaluate(ctx, ctx.tentry.doc, { fileProblems: ctx.tentry.problems, externals: false });
    return core.canvasOf({ model: ev.model, info: ctx.info }, view);
  }

  /** The canvas route's document source in transition mode: `side` of the transition's canvas view. */
  async function viewSource(args) {
    const side = sideArg(args);
    return canvasOfSide(await openTransition(args, {}), args.view, side);
  }

  /**
   * render_view's snapshot in transition mode, from one read: the transition's read_atlas and get_view replies, and for
   * a canvas the source of the side drawn. Refuses VIEW_UNKNOWN when that side has no such view.
   */
  async function renderSnapshot(args, caller, viewId) {
    const side = sideArg(args);
    const ctx = await openTransition(args, caller);
    const atlas = await readAtlasOf(ctx);
    const view = await getViewOf(ctx, viewId);
    const t = view.transition;
    const doc = side === 'before' ? (t.change === 'removed' ? view.view : t.before?.view ?? null) : (t.change === 'removed' ? null : view.view);
    const exists = side === 'before' ? t.change !== 'added' : t.change !== 'removed';
    if (!exists) throw new Refusal('VIEW_UNKNOWN', `view '${viewId}' is ${t.change} by transition '${ctx.tid}', so it has no ${side} side`);
    const canvas = doc?.tier === 'canvas' ? await canvasOfSide(ctx, viewId, side) : null;
    return { atlas, view, canvas, side, tier: isObj(doc) && typeof doc.tier === 'string' ? doc.tier : null };
  }

  /** check with `transition`: the after picture's statuses, and the transition's conformance. */
  async function check(args, caller, requested) {
    const ctx = await openTransition(args, caller);
    return checkReply(ctx, await evaluate(ctx, ctx.tentry.doc, { fileProblems: ctx.tentry.problems }), requested);
  }

  /** check with `draft`: the block replayed in memory and checked as a stored transition would be; nothing is written. */
  async function checkDraft(args, caller, requested) {
    const block = blockOf(args, 'draft');
    const ctx = Object.assign(await core.open(args, caller), { tid: block.id, tentry: null });
    const doc = await replay(ctx, block);
    return checkReply(ctx, await evaluate(ctx, doc), requested);
  }

  /** The check reply of evaluation `ev` of the opened transition: the after picture's statuses and the conformance. */
  async function checkReply(ctx, ev, requested) {
    const actx = afterContext(ctx, ev);
    const ids = requested ?? [...ev.model.views.keys()].sort();
    for (const id of ids) if (!ev.model.views.has(id)) throw new Refusal('VIEW_UNKNOWN', `no view '${id}' in this atlas or transition '${ctx.tid}'`);
    const st = await core.statuses(actx, ids, ev.raw, null, await core.commitStatesOf(actx, ids));
    return {
      atlas: ctx.info, valid: !ev.problems.some(isError), problems: ev.problems, views: ids.map((id) => remapStatus(ev, st.statusOf(id))), stamped: null,
      transition: await conformance(actx, ev.doc, st.resolved),
    };
  }

  // ── blocks ───────────────────────────────────────────────────────────────────────────────────────────────────────

  /** The block of argument `name` (a plan or a bare block; `args.id` picks one), refused TRANSITION_BLOCK_INVALID when the text holds none that fits this call. */
  function blockOf(args, name) {
    const text = args[name];
    if (typeof text !== 'string' || text === '') throw invalid(`${name} must be the text of a plan or of an atlas-transition block`);
    if (Buffer.byteLength(text) > MCP_BODY_MAX_BYTES) throw invalid(`${name} is over ${MCP_BODY_MAX_BYTES} bytes`);
    const id = args.id === undefined ? undefined : transitionArg(args, 'id');
    const r = parseBlocks(text, id);
    if (r.error) throw new Refusal('TRANSITION_BLOCK_INVALID', r.error, { blocks: r.blocks });
    const scope = args.atlas ?? 'project';
    if ((r.block.atlas ?? 'project') !== scope) {
      throw new Refusal('TRANSITION_BLOCK_INVALID', `the block is for the ${r.block.atlas ?? 'project'} atlas, this call targets the ${scope} atlas`, { blocks: r.blocks });
    }
    return r.block;
  }

  /**
   * The transition document block `block` builds over the opened atlas: its calls replayed in memory, in order, with the
   * entry functions and argument checks the tools use. A call's refusal is refused with its index; new error problems
   * are judged by the caller, once, on the result.
   */
  async function replay(ctx, block) {
    const doc = {
      id: block.id, title: block.title, ...(block.description !== undefined ? { description: block.description } : {}),
      ...(block.links !== undefined ? { links: block.links } : {}), elements: {}, views: {},
    };
    for (const [i, call] of block.calls.entries()) {
      try {
        if (call.tool === 'put_elements') {
          core.checkElementsInput(call.elements);
          for (const e of call.elements) putEntry(doc, 'element', e.id, e, undefined, ctx.model.elements.get(e.id));
        } else if (call.tool === 'put_view') {
          const parsed = await core.checkViewInput(call.view, call.source);
          putEntry(doc, 'view', call.view.id, call.view, call.source, ctx.model.views.get(call.view.id));
          if (parsed) refuseAdded(sketchEdgeProblems(viewFile(call.view.id), call.view, call.source, parsed), `view '${call.view.id}'`);
        } else {
          const { elements, views } = core.deleteLists(call);
          const before = composeAfter(ctx.files, ctx.model, doc, block.id).model;
          for (const [kind, ids] of [['element', elements], ['view', views]]) {
            for (const id of ids) {
              if (deleteEntry(doc, kind, id, ctx.model[ITEM_KINDS[kind]].get(id)) === 'unknown') {
                throw new Refusal(kind === 'element' ? 'ELEMENT_UNKNOWN' : 'VIEW_UNKNOWN', `no ${kind} '${id}' in this atlas or the block's earlier calls`);
              }
            }
          }
          const references = core.referencesTo(before, elements, views);
          if (references.length) throw new Refusal('REFERENCED', `${references.length} reference(s) outside this call still point at what it deletes`, { references });
        }
      } catch (e) {
        if (e instanceof Refusal) throw new Refusal(e.code, `calls[${i}] (${call.tool}): ${e.message}`, e.details);
        throw e;
      }
    }
    return doc;
  }

  async function importTransition(args, caller) {
    core.refuseMainSelector(args);
    const block = blockOf(args, 'text');
    const ctx = await core.open(args, caller);
    core.refuseMissingLink(ctx.info);
    core.refuseUnsupported(ctx.model);
    const tid = block.id;
    Object.assign(ctx, { tid, tentry: null });
    refuseTooMany(ctx.model, tid);
    const doc = await replay(ctx, block);
    const ev = await evaluate(ctx, doc);
    const own = ev.own.filter(isError);
    if (own.length) throw new Refusal('ATLAS_INVALID', `the block's transition is invalid: ${own.slice(0, 3).map((p) => `${p.code} ${p.path}`).join('; ')}`, { problems: own });
    const baseProblems = await core.atlasProblems(ctx.model, { scope: ctx.info.scope, external: ev.external });
    refuseAdded(newErrors(baseProblems, ev.problems), `the block's transition '${tid}'`);
    const text = transitionText(tid, doc);
    const r = core.anchorResolver(afterContext(ctx, ev));
    addEntryUses(r, afterContext(ctx, ev), doc);
    await r.resolve();
    await core.ensureMeta(ctx.store, ctx.model);
    await ctx.store.write(transitionFile(tid), text);
    return {
      atlas: core.written(ctx.info), transition: tid, created: !ctx.model.transitions.has(tid),
      changes: changesOf(ctx.model, doc).counts, anchors: r.uses.map(r.anchorStatusOf),
    };
  }

  // ── writes ───────────────────────────────────────────────────────────────────────────────────────────────────────

  /** The text of transition `doc`, refused ATLAS_INVALID past TRANSITION_BYTES_MAX. */
  function transitionText(tid, doc) {
    const text = serialize.transition(doc);
    const size = Buffer.byteLength(text);
    if (size > TRANSITION_BYTES_MAX) {
      const p = problem('TOO_LARGE', transitionFile(tid), '$', `${size} bytes; at most ${TRANSITION_BYTES_MAX}`);
      throw new Refusal('ATLAS_INVALID', `transition '${tid}' would be ${size} bytes; at most ${TRANSITION_BYTES_MAX}`, { problems: [p] });
    }
    return text;
  }

  /** Writes `next` as the transition after refusing new error problems against `before` (an evaluation of the stored one). */
  async function commit(ctx, before, next) {
    const after = await evaluate(ctx, next);
    refuseAdded(newErrors(before.problems, after.problems));
    const text = transitionText(ctx.tid, next);
    await core.ensureMeta(ctx.store, ctx.model);
    await ctx.store.write(transitionFile(ctx.tid), text);
    return after;
  }

  /** The anchors a put wrote, resolved in the after picture: `uses(r, actx)` registers them. */
  async function putAnchors(ctx, ev, uses) {
    const actx = afterContext(ctx, ev);
    const r = core.anchorResolver(actx);
    uses(r, actx);
    await r.resolve();
    return r.uses.map(r.anchorStatusOf);
  }

  async function putElements(args, caller, input) {
    const ctx = await openTransition(args, caller, { write: true });
    const before = await evaluate(ctx, ctx.tentry.doc);
    const next = clone(ctx.tentry.doc);
    const created = [];
    const updated = [];
    for (const e of input) {
      putEntry(next, 'element', e.id, e, undefined, ctx.model.elements.get(e.id));
      (before.model.elements.has(e.id) ? updated : created).push(e.id);
    }
    const after = await commit(ctx, before, next);
    const anchors = await putAnchors(ctx, after, (r, actx) => {
      for (const e of input) {
        const doc = actx.model.elements.get(e.id)?.doc;
        if (Array.isArray(doc?.anchors)) doc.anchors.forEach((a) => r.addUse(a, { element: e.id }, a?.hash, a?.blob));
      }
    });
    return { atlas: core.written(ctx.info), created, updated, anchors, transition: ctx.tid };
  }

  async function putView(args, caller, view, parsed) {
    const ctx = await openTransition(args, caller, { write: true });
    const before = await evaluate(ctx, ctx.tentry.doc);
    const next = clone(ctx.tentry.doc);
    putEntry(next, 'view', view.id, view, args.source, ctx.model.views.get(view.id));
    // As put_view: the edge mappings always match the source this put writes, whatever the transition held before.
    if (parsed) refuseAdded(sketchEdgeProblems(viewFile(view.id), view, args.source, parsed), `view '${view.id}'`);
    const after = await commit(ctx, before, next);
    const anchors = await putAnchors(ctx, after, (r, actx) => {
      const v = actx.model.views.get(view.id);
      if (v?.doc) for (const va of viewAnchors(v.doc, v.source)) if (va.anchor) r.addUse(va.anchor, va.owner, va.hash, va.blob);
      if (v?.doc) for (const pa of participantAnchors(v.doc, actx.model)) r.addUse(pa.anchor, pa.owner);
    });
    return { atlas: core.written(ctx.info), view: view.id, created: !before.model.views.has(view.id), anchors, transition: ctx.tid };
  }

  async function remove(args, caller, { elements, views }) {
    const ctx = await openTransition(args, caller, { write: true });
    const before = await evaluate(ctx, ctx.tentry.doc, { externals: false });
    const next = clone(ctx.tentry.doc);
    for (const [kind, ids] of [['element', elements], ['view', views]]) {
      for (const id of ids) {
        if (deleteEntry(next, kind, id, ctx.model[ITEM_KINDS[kind]].get(id)) === 'unknown') {
          throw new Refusal(kind === 'element' ? 'ELEMENT_UNKNOWN' : 'VIEW_UNKNOWN', `no ${kind} '${id}' in this atlas or transition '${ctx.tid}'`);
        }
      }
    }
    const references = core.referencesTo(before.model, elements, views);
    if (references.length) throw new Refusal('REFERENCED', `${references.length} reference(s) outside this call still point at what it deletes`, { references });
    await core.ensureMeta(ctx.store, ctx.model);
    await ctx.store.write(transitionFile(ctx.tid), transitionText(ctx.tid, next));
    return { atlas: core.written(ctx.info), deleted: { elements, views }, transition: ctx.tid };
  }

  /** put_transition's metadata arguments, checked. `links` only in the cross atlas. */
  function metadataOf(args, scope) {
    const tid = transitionArg(args, 'id');
    if (typeof args.title !== 'string' || args.title.trim() === '' || args.title.length > TITLE_MAX) throw invalid(`title must be a non-empty string of at most ${TITLE_MAX} characters`);
    if (args.description !== undefined && (typeof args.description !== 'string' || args.description.length > DESCRIPTION_MAX)) throw invalid(`description must be a string of at most ${DESCRIPTION_MAX} characters`);
    if (args.links !== undefined) {
      if (scope !== 'cross') throw invalid('links are for a cross-atlas transition (atlas: "cross") only');
      const bad = validateTransition({ id: tid, title: args.title, links: args.links }, { tid, scope }).find(isError);
      if (bad) throw invalid(`links: ${bad.path.replace(/^\$\.links\.?/, '')} ${bad.message}`.trim());
    }
    return { id: tid, title: args.title, ...(args.description !== undefined ? { description: args.description } : {}), ...(args.links !== undefined ? { links: args.links } : {}) };
  }

  /** Refuses ATLAS_INVALID when creating one more transition would pass TRANSITIONS_MAX. */
  function refuseTooMany(model, tid) {
    if (model.transitions.has(tid) || model.transitions.size < TRANSITIONS_MAX) return;
    const p = problem('COUNT_EXCEEDED', 'transitions', '$', `${model.transitions.size} transitions; at most ${TRANSITIONS_MAX}`);
    throw new Refusal('ATLAS_INVALID', `this atlas already holds ${TRANSITIONS_MAX} transitions: apply or discard one first`, { problems: [p] });
  }

  async function putTransition(args, caller) {
    core.refuseMainSelector(args);
    if (args.atlas !== 'cross' && args.links !== undefined) throw invalid('links are for a cross-atlas transition (atlas: "cross") only');
    const meta = metadataOf(args, args.atlas === 'cross' ? 'cross' : 'project');
    const ctx = await core.open(args, caller);
    core.refuseMissingLink(ctx.info);
    core.refuseUnsupported(ctx.model);
    const existing = ctx.model.transitions.get(meta.id);
    if (existing && !isObj(existing.doc)) throw new Refusal('ATLAS_INVALID', `transition '${meta.id}' does not parse, so its entries cannot be kept: discard it, or import it again`, { problems: existing.problems });
    refuseTooMany(ctx.model, meta.id);
    const kept = existing ? existing.doc : {};
    // Links not given are kept; `links: {}` clears them (stored as none).
    const { links: given, ...rest } = meta;
    const links = given !== undefined ? given : kept.links;
    const doc = { ...rest, ...(isObj(links) && Object.keys(links).length ? { links } : {}), elements: isObj(kept.elements) ? kept.elements : {}, views: isObj(kept.views) ? kept.views : {} };
    await core.ensureMeta(ctx.store, ctx.model);
    await ctx.store.write(transitionFile(meta.id), transitionText(meta.id, doc));
    return { atlas: core.written(ctx.info), transition: meta.id, created: !existing };
  }

  async function applyTransition(args, caller) {
    const ctx = await openTransition(args, caller, { write: true });
    const doc = ctx.tentry.doc;
    // Apply lands on main checkouts: the links are ignored, so it waits until the linked branches have merged.
    const ev = await evaluate(ctx, doc, { linked: false });
    const own = ev.own.filter(isError);
    if (own.length) throw new Refusal('ATLAS_INVALID', `transition '${ctx.tid}' is invalid: ${own.slice(0, 3).map((p) => `${p.code} ${p.path}`).join('; ')}`, { problems: own });
    const conflicts = conflictsOf(ctx.model, doc);
    if (conflicts.length) throw new Refusal('TRANSITION_CONFLICT', `${conflicts.length} entr${conflicts.length === 1 ? 'y conflicts' : 'ies conflict'} with the atlas: put each again into the transition after comparing it with the base`, { conflicts });
    const conf = await conformance(afterContext(ctx, ev), doc);
    const blocking = conf.anchors.filter((a) => a.verdict !== 'resolved');
    const blockingItems = (conf.items ?? []).filter((a) => a.verdict !== 'resolved');
    if (blocking.length || blockingItems.length) {
      const what = `${blocking.length} anchor(s)${blockingItems.length ? ` and ${blockingItems.length} view item(s)` : ''}`;
      throw new Refusal('TRANSITION_UNBUILT', `${what} of the transition are not built as it shows them (pending ${conf.counts.pending}, diverged ${conf.counts.diverged}, unknown ${conf.counts.unknown})`, { anchors: blocking, ...(conf.items ? { items: blockingItems } : {}) });
    }
    const baseProblems = await core.atlasProblems(ctx.model, { scope: ctx.info.scope, external: ev.external });
    refuseAdded(newErrors(baseProblems, ev.problems), `applying transition '${ctx.tid}'`);
    await core.ensureMeta(ctx.store, ctx.model);
    // Sources before view JSON, as put_view writes; the transition file last, so a failed apply can be run again.
    const writes = [...ev.writes].sort(([a], [b]) => Number(a.endsWith('.json')) - Number(b.endsWith('.json')));
    for (const [rel, text] of writes) await ctx.store.write(rel, text);
    await ctx.store.remove(ev.removes);
    await ctx.store.remove([transitionFile(ctx.tid)]);
    return { atlas: core.written(ctx.info), transition: ctx.tid, applied: changesOf(ctx.model, doc).counts };
  }

  async function discardTransition(args, caller) {
    const tid = transitionArg(args);
    core.refuseMainSelector(args);
    const ctx = await core.open(args, caller);
    core.refuseMissingLink(ctx.info);
    if (!ctx.model.transitions.has(tid)) throw unknownTransition(tid);
    await ctx.store.remove([transitionFile(tid)]);
    return { atlas: ctx.info, discarded: tid };
  }

  return {
    openTransition, evaluate, afterContext, conformance, summaries, readAtlas, getView, check, checkDraft, putElements, putView, remove,
    viewSource, renderSnapshot,
    putTransition, importTransition, applyTransition, discardTransition, transitionText,
  };
}

