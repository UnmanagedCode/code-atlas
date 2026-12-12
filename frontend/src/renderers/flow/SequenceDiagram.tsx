// A sequence diagram's drawing, shared by a flow (style `sequence`) and a sequence view: lifelines, numbered arrows, fragment
// frames and labels, the headers (repeated below a long one) and each row's label box. The caller draws what is its own: the
// header of a column and the content of a row's label.
import { Fragment, type ReactNode } from 'react';
import type { Change } from '@/lib/types';
import { CHANGES } from '@/theme/change';
import { FRAG, SEQ, numW, type LaneFragment, type SeqFragment, type SeqUnit, type SequenceLayout } from './layoutFlow';

export const LINE = 'color-mix(in oklab, var(--foreground) 55%, var(--background))';
export const LIFE = 'color-mix(in oklab, var(--muted-foreground) 40%, transparent)';
const FRAME = 'color-mix(in oklab, var(--muted-foreground) 88%, transparent)';
const FRAME_FILL = 'color-mix(in oklab, var(--muted) 70%, transparent)';

type Boxed = SeqFragment | LaneFragment;
export const fragmentName = (f: Boxed, label: string, unit: SeqUnit = 'step') => `${f.kind} fragment: ${label}, ${unit}s ${f.first + 1}–${f.last + 1}`;

/** Each fragment's rounded frame, then its else dividers: drawn under the arrows. */
export function FragmentFrames({ boxes, dividers }: { boxes: Boxed[]; dividers: (f: Boxed) => { at: number; x1: number; x2: number; y1: number; y2: number }[] }) {
  return (
    <>
      {[...boxes].sort((a, b) => a.depth - b.depth).map((f) => (
        <g key={f.index}>
          <rect x={f.x} y={f.y} width={f.w} height={f.h} rx="6" style={{ fill: FRAME_FILL, stroke: FRAME }} strokeWidth="1" />
          {dividers(f).map((d) => <line key={d.at} x1={d.x1} x2={d.x2} y1={d.y1} y2={d.y2} style={{ stroke: FRAME }} strokeWidth="1" strokeDasharray="5 4" />)}
        </g>
      ))}
    </>
  );
}

export const Kind = ({ kind }: { kind: string }) => <span className="atlas-flow-fragment-kind" style={{ width: FRAG.KIND_W - 6 }}>{kind}</span>;

/** A sequence fragment's header tab and the guard under each else divider, as an unobtrusive named group over its frame. */
function SeqFragmentLabels({ f, unit }: { f: SeqFragment; unit: SeqUnit }) {
  return (
    <div role="group" aria-label={fragmentName(f, f.label, unit)} className="pointer-events-none absolute" style={{ left: f.x, top: f.y, width: f.w, height: f.h }}>
      <div className="atlas-flow-fragment-tab" style={{ left: FRAG.PAD, top: 3 }}>
        <Kind kind={f.kind} />
        <div style={{ width: f.w - FRAG.KIND_W - 2 * FRAG.PAD }}>{f.lines.map((l, i) => <div key={i}>{i === 0 ? '[' : ''}{l}{i === f.lines.length - 1 ? ']' : ''}</div>)}</div>
      </div>
      {f.elses.map((e) => (
        <div key={e.at} className="atlas-flow-fragment-guard" title={e.label} style={{ left: FRAG.PAD + FRAG.KIND_W, top: e.y - f.y + 3, width: f.w - FRAG.KIND_W - 2 * FRAG.PAD }}>
          {e.lines.map((l, i) => <div key={i}>{i === 0 ? '[' : ''}{l}{i === e.lines.length - 1 ? ']' : ''}</div>)}
        </div>
      ))}
    </div>
  );
}

/** The arrowheads: plain, and with `marked` (transition mode) one per change kind, in that change's colour. */
export function Markers({ marked }: { marked: boolean }) {
  const heads = [{ suffix: '', ink: LINE }, ...(marked ? CHANGES.map((c) => ({ suffix: `-${c}`, ink: `var(--atlas-change-${c})` })) : [])];
  return (
    <defs>
      {heads.map(({ suffix, ink }) => (
        <Fragment key={suffix}>
          <marker id={`atlas-arrow-filled${suffix}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" orient="auto-start-reverse">
            <path d="M0 0.5 L10 5 L0 9.5 Z" style={{ fill: ink }} />
          </marker>
          <marker id={`atlas-arrow-open${suffix}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" orient="auto-start-reverse">
            <path d="M1 1 L9 5 L1 9" fill="none" style={{ stroke: ink }} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </marker>
        </Fragment>
      ))}
    </defs>
  );
}

export const head = (filled: boolean, change: Change | null | undefined) => `url(#atlas-arrow-${filled ? 'filled' : 'open'}${change ? `-${change}` : ''})`;

/** How a row's arrow is drawn: `sync` filled head, `async` open head, `reply` (a flow's reply, a sequence's return) dashed with an open head. */
export type ArrowKind = 'sync' | 'async' | 'reply';

/** Transition mode: a change per column ref and per row of the merged document. */
export interface SequenceMarks { columns: Record<string, Change | null | undefined>; steps: (Change | null | undefined)[] }

export function SequenceDiagram({ layout, header, label, kindOf, marks }: {
  layout: SequenceLayout;
  /** The header box of column `ref`, centred on `x`, its top at `y` (drawn above the lifelines, and below a long diagram). */
  header: (ref: string, x: number, y: number) => ReactNode;
  /** The content of row `index`'s label box. */
  label: (index: number) => ReactNode;
  kindOf: (index: number) => ArrowKind;
  marks?: SequenceMarks;
}) {
  const { footers } = layout;
  const marker = (index: number) => head(kindOf(index) === 'sync', marks?.steps[index]);
  const dash = (index: number) => (kindOf(index) === 'reply' ? '5 4' : undefined);
  return (
    <>
      <svg className="absolute inset-0 overflow-visible" width={layout.width} height={layout.height} aria-hidden>
        <Markers marked={!!marks} />
        <FragmentFrames boxes={layout.fragments} dividers={(f) => (f as SeqFragment).elses.map((e) => ({ at: e.at, x1: f.x, x2: f.x + f.w, y1: e.y, y2: e.y }))} />
        {layout.columns.map((c) => (
          <line key={c.ref} data-change={marks?.columns[c.ref] ?? undefined} x1={c.x} x2={c.x} y1={layout.lifeTop} y2={footers ? layout.lifeBottom + SEQ.FOOT_GAP : layout.lifeBottom} style={{ stroke: LIFE }} strokeWidth="1.25" strokeDasharray="4 4" />
        ))}
        {layout.steps.map((s) => {
          const dir = s.x2 >= s.x1 ? 1 : -1;
          const half = numW(s.index + 1) / 2;
          return (
            <g key={s.index} className="atlas-flow-arrow" data-change={marks?.steps[s.index] ?? undefined}>
              {s.self ? (
                <path d={`M${s.x1 + half} ${s.y} H${s.x1 + SEQ.SELF_W} V${s.y + s.selfH} H${s.x1 + 3}`} fill="none" style={{ stroke: LINE }} strokeWidth="1.5" strokeDasharray={dash(s.index)} markerEnd={marker(s.index)} strokeLinejoin="round" />
              ) : (
                <line x1={s.x1 + dir * half} y1={s.y} x2={s.x2 - dir * 2} y2={s.y} style={{ stroke: LINE }} strokeWidth="1.5" strokeDasharray={dash(s.index)} markerEnd={marker(s.index)} />
              )}
              <rect className="atlas-flow-num-badge" x={s.x1 - half} y={s.y - SEQ.NUM_R} width={2 * half} height={2 * SEQ.NUM_R} rx={SEQ.NUM_R} style={{ fill: 'var(--primary)' }} />
              <text x={s.x1} y={s.y} dy="0.35em" textAnchor="middle" className="atlas-flow-num">{s.index + 1}</text>
            </g>
          );
        })}
      </svg>
      {layout.columns.map((c) => <Fragment key={c.ref}>{header(c.ref, c.x, 8)}</Fragment>)}
      {footers && layout.columns.map((c) => <Fragment key={`f-${c.ref}`}>{header(c.ref, c.x, layout.lifeBottom + SEQ.FOOT_GAP)}</Fragment>)}
      {layout.fragments.map((f) => <SeqFragmentLabels key={f.index} f={f} unit={layout.unit} />)}
      {layout.steps.map((s) => (
        <div
          key={s.index}
          data-step={s.index}
          data-change={marks?.steps[s.index] ?? undefined}
          className="atlas-flow-label whitespace-normal [overflow-wrap:anywhere]"
          style={s.self ? { left: s.labelX, top: s.labelY, transform: 'translate(0, -50%)', textAlign: 'left', width: s.labelW, maxWidth: s.labelW } : { left: s.labelX, top: s.labelY, width: s.labelW, maxWidth: s.labelW }}
        >
          {label(s.index)}
        </div>
      ))}
    </>
  );
}
