import { ArrowRightLeft, Boxes, FileQuestion, LayoutTemplate, Network, PenTool, Workflow, type LucideProps } from 'lucide-react';
import type { TierKey } from '@/lib/derive';

const ICONS = { map: Network, flow: Workflow, class: Boxes, sequence: ArrowRightLeft, sketch: PenTool, canvas: LayoutTemplate, unreadable: FileQuestion };

export function TierIcon({ tier, ...props }: { tier: TierKey } & LucideProps) {
  const Icon = ICONS[tier];
  return <Icon {...props} />;
}
