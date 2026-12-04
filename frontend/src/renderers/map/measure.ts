// Edge label widths from the fonts the map actually renders with (cc's Geist embedded, a system font standalone), so
// ELK reserves exactly the room a label needs.
import type { TextWidth } from './toElkGraph';

/** Measures with a canvas in the computed fonts of a hidden `.atlas-map .atlas-edge` probe; `key` names those fonts. */
export function edgeTextMeasurer(): { measure: TextWidth; key: string } {
  const probe = document.createElement('div');
  probe.className = 'atlas-map';
  probe.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;left:-9999px;top:0';
  const pill = probe.appendChild(document.createElement('div'));
  pill.className = 'atlas-edge';
  const label = pill.appendChild(document.createElement('span'));
  const tech = pill.appendChild(document.createElement('span'));
  tech.className = 'atlas-edge-tech';
  document.body.appendChild(probe);
  const fontOf = (el: Element) => {
    const cs = getComputedStyle(el);
    return `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  };
  const fonts = { label: fontOf(label), tech: fontOf(tech) };
  probe.remove();
  const ctx = document.createElement('canvas').getContext('2d');
  const measure: TextWidth = (text, line) => {
    if (!ctx) return text.length * 7.6;
    ctx.font = fonts[line];
    return ctx.measureText(text).width;
  };
  return { measure, key: `${fonts.label}|${fonts.tech}` };
}
