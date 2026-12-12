// Text widths in the fonts a class view renders with: member rows (mono), type names, and edge labels.
import { textMeasurer } from '@/lib/measureText';
import type { ClassMeasure } from './toClassElkGraph';

export function classTextMeasurer(): { measure: ClassMeasure; fonts: string[] } {
  const { measure, fonts } = textMeasurer([['atlas-class', 'atlas-edge', ''], ['atlas-class', 'atlas-type', 'atlas-type-row'], ['atlas-class', 'atlas-type', 'atlas-type-name']]);
  return { measure: { label: (t) => measure(t, 0), row: (t) => measure(t, 1), name: (t) => measure(t, 2) }, fonts };
}
