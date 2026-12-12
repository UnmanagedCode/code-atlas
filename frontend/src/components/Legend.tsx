// What the shapes, badges and arrows mean: in the header's popover and docked on the stage.
import { KIND_INFO, KIND_LIST } from '@/theme/kinds';
import { CHANGE_INFO, CHANGES } from '@/theme/change';
import { STATUS_INFO } from '@/theme/status';
import type { TierKey } from '@/lib/derive';
import type { ViewStatusName } from '@/lib/types';
import { APPROXIMATE_MEANING, ApproximateMark } from './ApproximateMark';
import { StatusBadge } from './StatusBadge';
import { RELATION_INFO, RELATIONS } from '@/renderers/class/relations';

const STALE_SHOWN: ViewStatusName[] = ['changed', 'missing', 'ambiguous', 'differs'];
const CALM: ViewStatusName[] = ['unverified', 'planned', 'unreachable', 'unsupported', 'invalid'];
const h = 'mb-2 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase';

function Arrow({ kind }: { kind: 'sync' | 'async' | 'reply' }) {
  return (
    <svg width="44" height="10" aria-hidden className="shrink-0 overflow-visible text-muted-foreground">
      <line x1="1" y1="5" x2="40" y2="5" stroke="currentColor" strokeWidth="1.5" strokeDasharray={kind === 'reply' ? '4 3' : undefined} />
      {kind === 'sync' ? <path d="M35 1 L42 5 L35 9 Z" fill="currentColor" /> : <path d="M35 1 L42 5 L35 9" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />}
    </svg>
  );
}

/** A relation's line and end as the class view draws it (UML: hollow triangle for inheritance, diamonds for composition). */
function RelationSwatch({ kind }: { kind: (typeof RELATIONS)[number] }) {
  const { dashed, end } = RELATION_INFO[kind];
  const flip = end === 'diamond' || end === 'diamond-hollow';
  return (
    <svg width="56" height="14" aria-hidden className="shrink-0 overflow-visible text-muted-foreground">
      <line x1={flip ? 14 : 1} y1="7" x2={flip ? 54 : 44} y2="7" stroke="currentColor" strokeWidth="1.5" strokeDasharray={dashed ? '4 3' : undefined} />
      {end === 'triangle' && <path d="M43 1.5 L54 7 L43 12.5 Z" fill="var(--card)" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />}
      {end === 'open' && <path d="M45 2 L54 7 L45 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />}
      {(end === 'diamond' || end === 'diamond-hollow') && <path d="M1 7 L7.5 2 L14 7 L7.5 12 Z" fill={end === 'diamond' ? 'currentColor' : 'var(--card)'} stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />}
    </svg>
  );
}

/** The tiers with a legend of their own; any other view shows the whole legend. */
export type LegendTier = 'map' | 'flow' | 'class' | 'sequence' | null;
export const legendTier = (tier: TierKey | null): LegendTier => (tier === 'map' || tier === 'flow' || tier === 'class' || tier === 'sequence' ? tier : null);

/** `transition`: transition mode, which adds what its marks mean. */
export function LegendContent({ tier, transition = false }: { tier?: LegendTier; transition?: boolean }) {
  return (
    <div className="space-y-4 text-xs">
      {transition && (
        <section>
          <h3 className={h}>Transition</h3>
          <dl className="grid grid-cols-[auto_1fr] items-center gap-x-2 gap-y-1.5">
            {CHANGES.map((c) => (
              <div key={c} className="contents"><dt><span className="atlas-change-tag" data-change={c}>{CHANGE_INFO[c].tag}</span></dt><dd className="text-muted-foreground">{CHANGE_INFO[c].meaning}</dd></div>
            ))}
          </dl>
        </section>
      )}
      {tier === 'class' && (
        <section>
          <h3 className={h}>Relations</h3>
          <ul className="space-y-1.5">
            {RELATIONS.map((k) => (
              <li key={k} className="flex items-center gap-2"><RelationSwatch kind={k} /><span className="text-muted-foreground">{RELATION_INFO[k].meaning}</span></li>
            ))}
          </ul>
        </section>
      )}
      {tier !== 'class' && (
      <section>
        <h3 className={h}>Elements</h3>
        <ul className="grid grid-cols-2 gap-x-3 gap-y-2.5">
          {KIND_LIST.map((k) => (
            <li key={k} title={KIND_INFO[k].description}>
              <div className="atlas-node" data-kind={k} data-size="sm"><span className="atlas-node-name">{KIND_INFO[k].label}</span></div>
            </li>
          ))}
        </ul>
      </section>
      )}
      <section>
        <h3 className={h}>Stale: the code moved on</h3>
        {/* Two columns: the badge column takes the widest badge, whatever the font. */}
        <dl className="grid grid-cols-[auto_1fr] items-center gap-x-2 gap-y-1.5">
          {STALE_SHOWN.map((s) => (
            <div key={s} className="contents"><dt><StatusBadge status={s} className="w-full justify-start" /></dt><dd className="text-muted-foreground">{STATUS_INFO[s].meaning}</dd></div>
          ))}
        </dl>
      </section>
      <section>
        <h3 className={h}>Other statuses</h3>
        {/* Two columns: the badge column takes the widest badge, whatever the font. */}
        <dl className="grid grid-cols-[auto_1fr] items-center gap-x-2 gap-y-1.5">
          {CALM.map((s) => (
            <div key={s} className="contents"><dt><StatusBadge status={s} className="w-full justify-start" /></dt><dd className="text-muted-foreground">{STATUS_INFO[s].meaning}</dd></div>
          ))}
          <div className="contents"><dt><span className="atlas-badge w-full justify-start"><ApproximateMark className="text-inherit" />approximate</span></dt><dd className="text-muted-foreground">{APPROXIMATE_MEANING}</dd></div>
        </dl>
      </section>
      {tier === 'sequence' && (
        <section>
          <h3 className={h}>Messages</h3>
          <ul className="space-y-1.5">
            <li className="flex items-center gap-2"><Arrow kind="sync" /><span className="text-muted-foreground">sync: a call that waits</span></li>
            <li className="flex items-center gap-2"><Arrow kind="async" /><span className="text-muted-foreground">async: fire and forget</span></li>
            <li className="flex items-center gap-2"><Arrow kind="reply" /><span className="text-muted-foreground">return: the answer back</span></li>
          </ul>
        </section>
      )}
      {tier !== 'map' && tier !== 'class' && tier !== 'sequence' && (
        <section>
          <h3 className={h}>Flow steps</h3>
          <ul className="space-y-1.5">
            <li className="flex items-center gap-2"><Arrow kind="sync" /><span className="text-muted-foreground">sync: a call that waits</span></li>
            <li className="flex items-center gap-2"><Arrow kind="async" /><span className="text-muted-foreground">async: fire and forget</span></li>
            <li className="flex items-center gap-2"><Arrow kind="reply" /><span className="text-muted-foreground">reply: the answer back</span></li>
          </ul>
        </section>
      )}
      {tier !== 'flow' && tier !== 'class' && tier !== 'sequence' && (
        <section>
          <h3 className={h}>Map groups</h3>
          <div className="grid grid-cols-2 gap-2">
            <div className="atlas-group h-12 !p-0"><span className="atlas-group-label">Boundary</span></div>
            <div className="atlas-group h-12 !p-0" data-kind="layer"><span className="atlas-group-label">Layer</span></div>
          </div>
        </section>
      )}
    </div>
  );
}
