// Flow views: a sequence diagram (lifelines and numbered arrows) or swimlanes (one lane per participant, one card per
// step). Lines are SVG; nodes, labels and links are HTML in the shared look.
import { APPROXIMATE_TITLE, ApproximateMark } from '@/components/ApproximateMark';
import { useEffect, useMemo, useState } from 'react';
import { ChangeTag } from '@/components/ChangeChip';
import { NodeBox } from '@/components/NodeBox';
import { ZoomStage } from '@/components/ZoomStage';
import { loadFonts, textMeasurer } from '@/lib/measureText';
import { formatAnchor } from '@shared/model/anchorString.js';
import type { AnchorStatus, FlowDoc, Step } from '@/lib/types';
import { str } from '@/lib/utils';
import { isStale, STATUS_INFO } from '@/theme/status';
import { useReportRender } from '../renderState';
import type { RendererProps } from '../types';
import { FRAG, LANE, SEQ, layoutFlow, type FlowTextWidth, type LaneFragment, type SequenceLayout, type SwimlaneLayout } from './layoutFlow';
import { FragmentFrames, Kind, LIFE, LINE, Markers, SequenceDiagram, fragmentName, head } from './SequenceDiagram';

/** A swimlane fragment's tab in its band row, and each else's guard beside its divider; one line each, cut with the full text on hover. */
function LaneFragmentLabels({ f }: { f: LaneFragment }) {
  const stops = [...f.elses.map((e) => e.x - f.x), f.w];
  const guard = (from: number, to: number, text: string, kind?: string) => (
    <div className="atlas-flow-fragment-tab truncate" title={text} style={{ left: from + FRAG.PAD / 2, top: 3, width: to - from - FRAG.PAD, flexWrap: 'nowrap' }}>
      {kind && <Kind kind={kind} />}
      <span className="min-w-0 truncate">[{text}]</span>
    </div>
  );
  return (
    <div role="group" aria-label={fragmentName(f, f.label)} className="pointer-events-none absolute" style={{ left: f.x, top: f.y, width: f.w, height: f.h }}>
      {guard(0, stops[0], f.label, f.kind)}
      {f.elses.map((e, j) => <div key={e.at}>{guard(e.x - f.x, stops[j + 1], e.label)}</div>)}
    </div>
  );
}

/** A step's label: plain text, or a code link with a stale badge when the step is anchored. */
function StepLabel({ step, anchor }: { step: Step; anchor: AnchorStatus | null }) {
  const label = str(step.label);
  const stale = anchor && isStale(anchor.status);
  const body = anchor?.editorLink ? (
    <a href={anchor.editorLink} className="atlas-link" data-atlas-status={anchor.status} title={`${anchor.ref}: open in the code editor${anchor.approximate ? ` (${APPROXIMATE_TITLE})` : ''}`}>{label}</a>
  ) : (
    <span title={anchor ? `${anchor.ref}: ${anchor.reason ?? anchor.status}${anchor.approximate ? ` (${APPROXIMATE_TITLE})` : ''}` : undefined}>{label}</span>
  );
  return (
    <>
      {body}
      {anchor?.approximate && <ApproximateMark className="ml-1" />}
      {stale && <span className="atlas-badge ml-1.5" data-status={anchor.status}>{STATUS_INFO[anchor.status].label}</span>}
    </>
  );
}

/** Each step's anchor status. `afterIndex` (transition mode) maps a merged step to the after step the statuses name; a removed step has none. */
function useStepAnchors(doc: FlowDoc, anchors: AnchorStatus[], afterIndex: (number | null)[] | undefined) {
  return useMemo(() => (Array.isArray(doc.steps) ? doc.steps : []).map((s, i) => {
    const at = afterIndex ? afterIndex[i] : i;
    if (!s?.anchor || at === null || at === undefined) return null;
    return anchors.find((a) => a.owner.step === at) ?? anchors.find((a) => a.ref === formatAnchor(s.anchor!)) ?? null;
  }), [doc, anchors, afterIndex]);
}

/** The width of step-label text in the font labels render with, once the page's fonts (cc's Geist) have loaded; undefined until then. */
export function useLabelMeasure(): FlowTextWidth | undefined {
  const [measure, setMeasure] = useState<FlowTextWidth>();
  useEffect(() => {
    let live = true;
    const { measure: m, fonts } = textMeasurer([['atlas-flow-label']]);
    void loadFonts(fonts).then(() => {
      if (live) setMeasure(() => (text: string) => m(text, 0));
    });
    return () => { live = false; };
  }, []);
  return measure;
}

export function FlowView(props: RendererProps) {
  const doc = props.reply.view as FlowDoc;
  const measure = useLabelMeasure();
  // Drawn once the label font has loaded and the layout was measured in it.
  useReportRender(props.onRenderState, measure ? 'ready' : 'pending');
  const layout = useMemo(() => layoutFlow(doc, measure), [doc, measure]);
  const stepAnchors = useStepAnchors(doc, props.reply.status.anchors, props.marks?.afterIndex);
  return (
    <ZoomStage width={layout.width} height={layout.height} label={`${doc.title}: flow`} controls={props.chrome}>
      {layout.style === 'sequence' ? <Sequence layout={layout} stepAnchors={stepAnchors} {...props} /> : <Swimlanes layout={layout} stepAnchors={stepAnchors} {...props} />}
    </ZoomStage>
  );
}

function Header({ ref_, x, y, props }: { ref_: string; x: number; y: number; props: RendererProps }) {
  return (
    <div className="absolute flex justify-center" style={{ left: x - SEQ.COL / 2 + 8, top: y, width: SEQ.COL - 16 }}>
      <NodeBox ref_={ref_} info={props.ctx.elements[ref_]} doc={props.docs.get(ref_)} size="sm" selected={props.selected === ref_} drillTitle={props.drillTitle(ref_)} onActivate={props.onActivate} className="max-w-full" change={props.marks?.elements[ref_]} />
    </div>
  );
}

function Sequence({ layout, stepAnchors, ...props }: { layout: SequenceLayout; stepAnchors: (AnchorStatus | null)[] } & RendererProps) {
  const steps = (props.reply.view as FlowDoc).steps;
  const change = (i: number) => props.marks?.steps?.[i];
  return (
    <SequenceDiagram
      layout={layout}
      marks={props.marks ? { columns: props.marks.elements, steps: props.marks.steps ?? [] } : undefined}
      kindOf={(i) => steps[i]?.kind ?? 'sync'}
      header={(ref, x, y) => <Header ref_={ref} x={x} y={y} props={props} />}
      label={(i) => (
        <>
          <span className="block">{change(i) && <ChangeTag change={change(i)!} className="mr-1" />}<StepLabel step={steps[i]} anchor={stepAnchors[i]} /></span>
          {str(steps[i].note) && <span className="atlas-flow-note">{str(steps[i].note)}</span>}
        </>
      )}
    />
  );
}

function Swimlanes({ layout, stepAnchors, ...props }: { layout: SwimlaneLayout; stepAnchors: (AnchorStatus | null)[] } & RendererProps) {
  const nameOf = (ref: string) => props.docs.get(ref)?.name ?? ref;
  return (
    <>
      <div className="absolute right-0 bottom-0 left-0 rounded-xl border bg-card/30 shadow-xs" style={{ top: layout.lanesTop }} />
      {layout.lanes.map((l, i) => (
        <div key={l.ref} data-change={props.marks?.elements[l.ref] ?? undefined} className={`atlas-flow-lane absolute right-0 left-0 ${i ? 'border-t border-dashed' : ''} ${i === 0 ? 'rounded-t-xl' : ''} ${i === layout.lanes.length - 1 ? 'rounded-b-xl' : ''}`} style={{ top: l.y, height: l.h, background: i % 2 === 0 ? 'color-mix(in oklab, var(--muted) 55%, transparent)' : 'transparent', borderColor: LIFE }}>
          <div className="absolute top-0 bottom-0 left-0 flex items-center border-r border-dashed px-3" style={{ width: LANE.LABEL_W, borderColor: LIFE }}>
            <NodeBox ref_={l.ref} info={props.ctx.elements[l.ref]} doc={props.docs.get(l.ref)} size="sm" selected={props.selected === l.ref} drillTitle={props.drillTitle(l.ref)} onActivate={props.onActivate} className="max-w-full" change={props.marks?.elements[l.ref]} />
          </div>
        </div>
      ))}
      <svg className="absolute inset-0 overflow-visible" width={layout.width} height={layout.height} aria-hidden>
        <Markers marked={!!props.marks} />
        <FragmentFrames boxes={layout.fragments} dividers={(f) => (f as LaneFragment).elses.map((e) => ({ at: e.at, x1: e.x, x2: e.x, y1: f.y, y2: f.y + f.h }))} />
        {layout.connectors.map((c) => {
          const change = props.marks?.steps?.[c.to] === 'removed' || props.marks?.steps?.[c.from] === 'removed' ? 'removed' : props.marks?.steps?.[c.to] === 'added' ? 'added' : undefined;
          return <polyline key={c.from} data-change={change} points={c.points.map((p) => p.join(',')).join(' ')} fill="none" style={{ stroke: LINE }} strokeWidth="1.5" strokeLinejoin="round" markerEnd={head(true, change)} />;
        })}
      </svg>
      {layout.cards.map((c) => {
        const kind = props.docs.get(c.step.from)?.kind;
        const self = c.step.from === c.step.to;
        return (
          <div key={c.index} data-step={c.index} data-change={props.marks?.steps?.[c.index] ?? undefined} className="atlas-flow-card" data-step-kind={c.step.kind ?? 'sync'} title={str(c.step.note) || undefined} style={{ left: c.x, top: c.y, width: c.w, height: c.h, ['--atlas-kind' as string]: kind ? `var(--atlas-kind-${kind})` : undefined }}>
            <div className="flex min-w-0 items-start gap-1.5">
              <span className="mt-px flex size-4 shrink-0 items-center justify-center rounded-full bg-primary text-[9.5px] font-bold text-primary-foreground">{c.index + 1}</span>
              <span className="line-clamp-2 min-w-0">{props.marks?.steps?.[c.index] && <ChangeTag change={props.marks.steps[c.index]!} className="mr-1" />}<StepLabel step={c.step} anchor={stepAnchors[c.index]} /></span>
            </div>
            {!self && <div className="truncate pl-5.5 text-[11px] leading-4 font-normal text-muted-foreground">→ {nameOf(c.step.to)}</div>}
          </div>
        );
      })}
      {layout.fragments.map((f) => <LaneFragmentLabels key={f.index} f={f} />)}
    </>
  );
}
