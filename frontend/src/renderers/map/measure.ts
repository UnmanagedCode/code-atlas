// Edge label widths in the fonts the map renders with, so ELK reserves exactly the room a label needs.
import { textMeasurer } from '@/lib/measureText';
import type { TextWidth } from './toElkGraph';

/** Measures a label line or a technology line as `.atlas-map .atlas-edge` renders it. */
export function edgeTextMeasurer(): { measure: TextWidth; key: string; fonts: string[] } {
  const { measure, key, fonts } = textMeasurer([['atlas-map', 'atlas-edge', ''], ['atlas-map', 'atlas-edge', 'atlas-edge-tech']]);
  return { measure: (text, line) => measure(text, line === 'label' ? 0 : 1), key, fonts };
}
