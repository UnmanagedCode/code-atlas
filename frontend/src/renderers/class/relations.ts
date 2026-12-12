// The class view's relation vocabulary: how each kind is drawn (UML line and end) and what it means. `RELATION_KINDS` is the schema's one list.
import { RELATION_KINDS } from '@shared/model/schema.js';
import type { ClassRelation } from '@/lib/types';

export const RELATIONS = RELATION_KINDS as ClassRelation['kind'][];
/** `end`: the marker at the end of the line (the diamonds sit at `from`, the others at `to`). */
export type RelationEnd = 'triangle' | 'diamond' | 'diamond-hollow' | 'open';

export const RELATION_INFO: Record<ClassRelation['kind'], { dashed: boolean; end: RelationEnd; meaning: string }> = {
  inherits: { dashed: false, end: 'triangle', meaning: 'inherits: extends a class' },
  implements: { dashed: true, end: 'triangle', meaning: 'implements an interface, trait or protocol' },
  composes: { dashed: false, end: 'diamond', meaning: 'composes: owns it as a field' },
  aggregates: { dashed: false, end: 'diamond-hollow', meaning: 'aggregates: holds it, without owning it' },
  uses: { dashed: true, end: 'open', meaning: 'uses: calls or depends on it' },
};
