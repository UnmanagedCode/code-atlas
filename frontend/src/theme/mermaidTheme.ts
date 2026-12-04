// Mermaid's theme from cc's tokens. Mermaid parses only hex/rgb/hsl colours and cc's tokens are oklch, so each token is
// resolved to the sRGB colour the browser actually paints, through a 1×1 canvas.

/** The token name each Mermaid `base` theme variable takes. */
export const THEME_TOKENS = {
  background: '--card',
  mainBkg: '--muted',
  primaryColor: '--muted',
  primaryTextColor: '--foreground',
  primaryBorderColor: '--border',
  secondaryColor: '--accent',
  secondaryTextColor: '--foreground',
  secondaryBorderColor: '--border',
  tertiaryColor: '--card',
  tertiaryTextColor: '--foreground',
  tertiaryBorderColor: '--border',
  lineColor: '--muted-foreground',
  textColor: '--foreground',
  titleColor: '--foreground',
  nodeBorder: '--border',
  clusterBkg: '--background',
  clusterBorder: '--border',
  edgeLabelBackground: '--card',
  noteBkgColor: '--muted',
  noteTextColor: '--foreground',
  noteBorderColor: '--border',
  actorBkg: '--muted',
  actorBorder: '--border',
  actorTextColor: '--foreground',
  labelBoxBkgColor: '--muted',
  labelBoxBorderColor: '--border',
  labelTextColor: '--foreground',
  signalColor: '--muted-foreground',
  signalTextColor: '--foreground',
  attributeBackgroundColorOdd: '--card',
  attributeBackgroundColorEven: '--muted',
} as const;

export type ThemeVariables = Record<keyof typeof THEME_TOKENS, string> & { fontFamily: string; fontSize: string; darkMode: boolean };

/** The theme variables, each from `resolve(token)`. */
export function themeVariables(resolve: (token: string) => string, dark: boolean): ThemeVariables {
  const out = { fontFamily: "'Geist Variable', ui-sans-serif, system-ui, sans-serif", fontSize: '13px', darkMode: dark } as ThemeVariables;
  for (const [k, token] of Object.entries(THEME_TOKENS)) (out as Record<string, unknown>)[k] = resolve(token);
  return out;
}

let ctx: CanvasRenderingContext2D | null = null;

/** The painted sRGB hex colour of custom property `token` on <html>. */
export function resolveToken(token: string): string {
  const raw = getComputedStyle(document.documentElement).getPropertyValue(token).trim();
  ctx ??= Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
  if (!ctx || !raw) return raw;
  ctx.clearRect(0, 0, 1, 1);
  ctx.fillStyle = 'transparent';
  ctx.fillStyle = raw;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return `#${[r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('')}`;
}
