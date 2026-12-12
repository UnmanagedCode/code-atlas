// An element box in the shared `.atlas-node` look: map nodes, flow participants, the legend. Canvases get the same
// classes from the toolkit.
import type { ElementInfo } from '@/lib/context';
import type { Change, ElementDoc } from '@/lib/types';
import { CHANGE_INFO } from '@/theme/change';
import { cn, str } from '@/lib/utils';
import { kindLabel } from '@/theme/kinds';
import { isStale, STATUS_INFO } from '@/theme/status';
import { APPROXIMATE_TITLE } from './ApproximateMark';

interface Props {
  ref_: string;
  info: ElementInfo | undefined;
  doc: ElementDoc | undefined;
  size?: 'sm';
  fixed?: boolean;
  selected?: boolean;
  drillTitle?: string | null;
  onActivate?: (ref: string) => void;
  className?: string;
  /** What a transition does to this element here (transition mode, after side): marked, with a text tag. */
  change?: Change | null;
}

/** Whether a node shows a status badge: stale, a missing element, or an unreachable one. Calm statuses stay unbadged on diagrams. */
const badged = (s: string | undefined) => !!s && (isStale(s) || s === 'unreachable');

export function NodeBox({ ref_, info, doc, size, fixed, selected, drillTitle, onActivate, className, change }: Props) {
  const ghost = !doc;
  // The element's primary anchor was read by the text fallback: its status is a text match, not a parse.
  const approximate = info?.primary?.approximate === true;
  const status = info?.status;
  const meta = ghost ? (status === 'unreachable' ? 'project unreachable' : 'missing element') : [kindLabel(doc.kind), str(doc.technology)].filter(Boolean).join(' · ');
  const name = str(doc?.name) || ref_;
  const activate = onActivate ? () => onActivate(ref_) : undefined;
  const hint = info?.drill ? `Opens ${drillTitle ?? info.drill.view}` : info?.primary?.editorLink ? 'Opens its code' : undefined;
  return (
    <div
      className={cn('atlas-node', activate && 'atlas-link', fixed && 'atlas-node--fixed', className)}
      data-kind={doc?.kind}
      data-size={size}
      data-atlas-status={status}
      data-atlas-el={ref_}
      data-ghost={ghost ? '' : undefined}
      data-drill={info?.drill ? '' : undefined}
      data-selected={selected ? '' : undefined}
      data-change={change ?? undefined}
      role={activate ? 'link' : undefined}
      tabIndex={activate ? 0 : undefined}
      aria-label={activate ? `${name}${change ? `, ${CHANGE_INFO[change].tag}` : ''}${status && badged(status) ? ` (${status})` : ''}${hint ? `: ${hint.toLowerCase()}` : ''}` : undefined}
      title={hint}
      onClick={activate}
      onKeyDown={activate ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activate(); } } : undefined}
    >
      {change && <span className="atlas-change-tag" data-change={change} aria-hidden>{CHANGE_INFO[change].tag}</span>}
      <span className="atlas-node-name">{name}</span>
      {size !== 'sm' && <span className="atlas-node-meta">{meta}</span>}
      {badged(status) && <span className="atlas-badge" data-status={status} title={approximate ? APPROXIMATE_TITLE : undefined}>{approximate ? '≈ ' : ''}{STATUS_INFO[status!].label}</span>}
      {approximate && !badged(status) && <span className="atlas-approximate atlas-approximate-corner" role="img" aria-label="approximate" title={APPROXIMATE_TITLE}>≈</span>}
      {info?.drill && <span className="atlas-drill" aria-hidden />}
    </div>
  );
}
