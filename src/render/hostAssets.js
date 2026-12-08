// The two files cc serves to a plugin page by absolute path: its theme sheet and the fonts that sheet loads.
/** The pathnames the viewer page requests from cc: `/pluginTheme.css` and everything under `/pluginTheme/`. */
export const HOST_ASSET_RE = /^\/pluginTheme(?:\.css|\/.+)$/;

/** The URL on cc (which may sit under a base path) for a host asset `pathname`; null for any other path. */
export function hostAssetUrl(ccUrl, pathname) {
  if (!HOST_ASSET_RE.test(pathname)) return null;
  const base = ccUrl.endsWith('/') ? ccUrl : `${ccUrl}/`;
  return new URL(pathname.slice(1), base).href;
}
