// Sequence views: lifelines and numbered message arrows between participants (elements, class-view types, actors), drawn with the
// flow's sequence layout. A message's label links to its calling method and carries the worse of its anchor's and its item's status.
import { Boxes, User } from 'lucide-react';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { APPROXIMATE_TITLE, ApproximateMark } from '@/components/ApproximateMark';
import { ChangeTag } from '@/components/ChangeChip';
import { NodeBox } from '@/components/NodeBox';
import { ZoomStage, type StageTransform } from '@/components/ZoomStage';
import { typeHeader } from '@/lib/derive';
import type { AnchorStatus, SequenceDoc, SequenceMessage, SequenceParticipant, Status } from '@/lib/types';
import { str } from '@/lib/utils';
import { isStale, statusRank, STATUS_INFO } from '@/theme/status';
import { useReportRender } from '../renderState';
import type { RendererProps } from '../types';
import { useLabelMeasure } from '../flow/FlowView';
import { SEQ, SEQ_MIN_FIT_ZOOM, layoutSequence, type SequenceLayout } from '../flow/layoutFlow';
import { SequenceDiagram, type ArrowKind } from '../flow/SequenceDiagram';
import { PINNED_H, cropText, headersOffTop, visibleRange } from './cropCue';

/** The participants a stored view may hold, by id: objects with a string id, the first of a repeated id kept. */
function participantsOf(doc: SequenceDoc): SequenceParticipant[] {
  const seen = new Set<string>();
  return (Array.isArray(doc.participants) ? doc.participants : []).filter((p) => !!p && typeof p === 'object' && typeof p.id === 'string' && !seen.has(p.id) && !!seen.add(p.id));
}

const arrowKind = (m: SequenceMessage | undefined): ArrowKind => (m?.kind === 'return' ? 'reply' : m?.kind === 'async' ? 'async' : 'sync');

/** Of a message's anchor and item, the entry with the worse status (the item on a tie: it says what was checked). */
function worseOf(anchor: AnchorStatus | undefined, item: AnchorStatus | undefined): AnchorStatus | undefined {
  if (!anchor || !item) return item ?? anchor;
  return statusRank(anchor.status) < statusRank(item.status) ? anchor : item;
}

/** A message's label: a link to its calling method when anchored, with its status, a stale badge, `≈` and a planned call in italics. */
function MessageLabel({ m, anchor, item }: { m: SequenceMessage; anchor: AnchorStatus | undefined; item: AnchorStatus | undefined }) {
  const shown = worseOf(anchor, item);
  const status: Status | undefined = shown?.status;
  const approximate = anchor?.approximate === true || item?.approximate === true;
  const title = shown ? `${shown.ref}: ${shown.reason ?? shown.status}${approximate ? ` (${APPROXIMATE_TITLE})` : ''}` : undefined;
  const label = str(m.label);
  const common = { 'data-atlas-status': status, 'data-message-kind': m.kind ?? 'sync', title, className: status === 'planned' ? 'italic' : undefined };
  return (
    <>
      {anchor?.editorLink ? <a href={anchor.editorLink} {...common} className={['atlas-link', common.className].filter(Boolean).join(' ')}>{label}</a> : <span {...common}>{label}</span>}
      {approximate && <ApproximateMark className="ml-1" />}
      {status && isStale(status) && <span className="atlas-badge ml-1.5" data-status={status}>{STATUS_INFO[status].label}</span>}
    </>
  );
}

const headerBox = (x: number, y: number) => ({ left: x - SEQ.COL / 2 + 8, top: y, width: SEQ.COL - 16 });

/** A class-view type participant: its kind and name, the name linking to the type's code, and a button to show it in its class view. */
function TypeHeader({ p, x, y, props }: { p: SequenceParticipant; x: number; y: number; props: RendererProps }) {
  const ref = p.type!;
  const cls = props.classView?.(ref.view);
  const { kind, name } = typeHeader(p, cls?.doc);
  const a = props.reply.status.anchors.find((s) => s.owner.participant === p.id);
  const change = props.marks?.participants?.[p.id];
  return (
    <div className="absolute flex justify-center" style={headerBox(x, y)}>
      <div className="atlas-seq-head" data-participant={p.id} data-participant-kind="type" data-atlas-status={a?.status} data-change={change ?? undefined}>
        {change && <ChangeTag change={change} />}
        <span className="atlas-seq-head-kind">«{kind}»{a?.approximate && <> <ApproximateMark /></>}</span>
        <span className="atlas-seq-head-name">
          {a?.editorLink ? <a href={a.editorLink} className="atlas-link" title={`${a.ref}: open in the code editor`}>{name}</a> : <span title={a ? `${a.ref}: ${a.reason ?? a.status}` : undefined}>{name}</span>}
          {props.onShowType && (
            <button type="button" className="atlas-seq-show" aria-label={`Show in ${cls?.title ?? ref.view}`} title={`Show ${name} in ${cls?.title ?? ref.view}`} onClick={() => props.onShowType!(ref.view, ref.type)}><Boxes /></button>
          )}
        </span>
        {a && isStale(a.status) && <span className="atlas-badge" data-status={a.status}>{STATUS_INFO[a.status].label}</span>}
      </div>
    </div>
  );
}

function ActorHeader({ p, x, y, props }: { p: SequenceParticipant; x: number; y: number; props: RendererProps }) {
  const change = props.marks?.participants?.[p.id];
  return (
    <div className="absolute flex justify-center" style={headerBox(x, y)}>
      <div className="atlas-seq-head" data-participant={p.id} data-participant-kind="actor" data-change={change ?? undefined}>
        {change && <ChangeTag change={change} />}
        <span className="atlas-seq-head-name"><User aria-hidden className="atlas-seq-actor" />{str(p.name) || p.id}</span>
      </div>
    </div>
  );
}

function Header({ p, x, y, props }: { p: SequenceParticipant | undefined; x: number; y: number; props: RendererProps }) {
  if (!p) return null;
  if (typeof p.element === 'string') {
    return (
      <div className="absolute flex justify-center" style={headerBox(x, y)} data-participant={p.id}>
        <NodeBox ref_={p.element} info={props.ctx.elements[p.element]} doc={props.docs.get(p.element)} size="sm" selected={props.selected === p.element} drillTitle={props.drillTitle(p.element)} onActivate={props.onActivate} className="max-w-full" change={props.marks?.participants?.[p.id]} />
      </div>
    );
  }
  if (p.type && typeof p.type === 'object') return <TypeHeader p={p} x={x} y={y} props={props} />;
  return <ActorHeader p={p} x={x} y={y} props={props} />;
}

/** While the picture is cropped: a chip naming the messages and participants in view, and the participants' names pinned at the top once the headers scroll away. */
function CropCue({ layout, t, stage, nameOf }: { layout: SequenceLayout; t: StageTransform; stage: { w: number; h: number }; nameOf: (id: string) => string }) {
  const r = visibleRange(layout, t, stage);
  const pinned = headersOffTop(t);
  return (
    <>
      {pinned && (
        <div className="atlas-seq-pinned" data-atlas-pinned-headers="" aria-hidden style={{ height: PINNED_H, lineHeight: `${PINNED_H}px` }}>
          {layout.columns.map((c) => {
            const x = t.x + c.x * t.k;
            return x < 0 || x > stage.w ? null : <span key={c.ref} style={{ left: x }}>{nameOf(c.ref)}</span>;
          })}
        </div>
      )}
      {r && <div className="atlas-seq-crop-chip" data-atlas-crop-cue="" role="status">{cropText(r, layout.steps.length)}</div>}
    </>
  );
}

/**
 * The drawn height of each label box in `pic` (a `width`-wide picture, maybe scaled), by row index, in layout px; null when the
 * picture is not laid out (no size).
 */
function drawnLabelHeights(pic: HTMLElement, width: number): number[] | null {
  const scale = pic.getBoundingClientRect().width / width;
  if (!(scale > 0)) return null;
  const out: number[] = [];
  for (const l of pic.querySelectorAll<HTMLElement>('.atlas-flow-label[data-step]')) out[Number(l.dataset.step)] = l.getBoundingClientRect().height / scale;
  return out;
}

const sameHeights = (a: number[], b: number[]) => a.length === b.length && a.every((h, i) => Math.abs(h - (b[i] ?? 0)) < 0.25);

export default function SequenceView(props: RendererProps) {
  const doc = props.reply.view as SequenceDoc;
  const measure = useLabelMeasure();
  const parts = useMemo(() => participantsOf(doc), [doc]);
  const byId = useMemo(() => new Map(parts.map((p) => [p.id, p])), [parts]);
  const messages = Array.isArray(doc.messages) ? doc.messages : [];
  // A label's badge, tag or ≈ can wrap past its measured text: each row reserves the height its label was drawn at, measured
  // before paint, so the layout and the crop cue's rows hold what is drawn.
  const [drawn, setDrawn] = useState<number[]>([]);
  const [settled, setSettled] = useState(false);
  const layout = useMemo(() => layoutSequence({ participants: parts.map((p) => p.id), steps: Array.isArray(doc.messages) ? doc.messages : [], fragments: doc.fragments, unit: 'message', drawnLabelH: (i) => drawn[i] }, measure), [doc, parts, measure, drawn]);
  const pic = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!pic.current || !measure) return;
    const next = drawnLabelHeights(pic.current, layout.width);
    if (next && !sameHeights(next, drawn)) { setDrawn(next); setSettled(false); } else setSettled(true);
  });
  // Drawn once the label font has loaded, the layout was measured in it and holds the labels' drawn heights.
  useReportRender(props.onRenderState, measure && settled ? 'ready' : 'pending');
  const { anchors, items } = props.reply.status;
  const of = (list: AnchorStatus[] | undefined, i: number) => list?.find((a) => a.owner.message === i);
  const nameOf = (id: string) => {
    const p = byId.get(id);
    if (!p) return id;
    if (typeof p.element === 'string') return str(props.docs.get(p.element)?.name) || p.element;
    return p.type ? typeHeader(p, props.classView?.(p.type.view)?.doc).name : str(p.name) || id;
  };
  const change = (i: number) => props.marks?.messages?.[i];
  return (
    <ZoomStage
      width={layout.width}
      height={layout.height}
      label={`${doc.title}: sequence`}
      controls={props.chrome}
      className="atlas-seq-stage"
      minFit={props.chrome ? SEQ_MIN_FIT_ZOOM : undefined}
      overlay={props.chrome ? (t, stage) => <CropCue layout={layout} t={t} stage={stage} nameOf={nameOf} /> : undefined}
    >
      <div ref={pic} className="absolute top-0 left-0" style={{ width: layout.width, height: layout.height }}>
        <SequenceDiagram
          layout={layout}
          marks={props.marks ? { columns: props.marks.participants ?? {}, steps: props.marks.messages ?? [] } : undefined}
          kindOf={(i) => arrowKind(messages[i])}
          header={(ref, x, y) => <Header p={byId.get(ref)} x={x} y={y} props={props} />}
          label={(i) => (
            <>
              <span className="block" data-message={i}>{change(i) && <ChangeTag change={change(i)!} className="mr-1" />}<MessageLabel m={messages[i]} anchor={of(anchors, i)} item={of(items, i)} /></span>
              {str(messages[i].note) && <span className="atlas-flow-note">{str(messages[i].note)}</span>}
            </>
          )}
        />
      </div>
    </ZoomStage>
  );
}
