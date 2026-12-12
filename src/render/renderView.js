// The render_view op: validates, reads the atlas once, has the viewer's stage captured, stores the PNG, replies with its path.
import { uiBuilt } from '../http/static.js';
import { isId } from '../model/schema.js';
import { Refusal } from '../refusals.js';
import { writeRender } from './files.js';
import { snapshotResponder } from './snapshot.js';

export const RENDER_THEMES = ['light', 'dark'];
export const RENDER_VIEWPORTS = ['1920x1080', '2560x1440', '3440x1440'];
/** The sides of a transition a render can draw (`side`, with `transition`); `after` is the default. */
export const RENDER_SIDES = ['before', 'after'];
const invalid = (msg) => new Refusal('INVALID_ARGUMENT', msg);

/**
 * `renderView(args, caller)`. `ops` is createOps's, `origin()` this backend's own base URL (read per call: tests listen
 * on port 0), `capture` the screenshot step (render/capture.js), `distDir` the built viewer.
 */
export function createRenderer({ ops, origin, ccUrl, dataDir, distDir, capture, now = () => Date.now() }) {
  return {
    async renderView(args, caller) {
      if (!isId(args.view)) throw invalid('view must be a view id');
      const theme = args.theme ?? 'light';
      if (!RENDER_THEMES.includes(theme)) throw invalid(`theme must be one of ${RENDER_THEMES.join(', ')}`);
      const viewport = args.viewport ?? RENDER_VIEWPORTS[0];
      if (!RENDER_VIEWPORTS.includes(viewport)) throw invalid(`viewport must be one of ${RENDER_VIEWPORTS.join(', ')}`);
      if (args.side !== undefined && args.transition === undefined) throw invalid('side picks a side of a transition: pass transition too');
      if (args.side !== undefined && !RENDER_SIDES.includes(args.side)) throw invalid(`side must be one of ${RENDER_SIDES.join(', ')}`);
      if (args.transition !== undefined && !isId(args.transition)) throw invalid('transition must be a transition id (lowercase kebab)');
      if (!dataDir) throw new Refusal('STORE_UNCONFIGURED', 'render_view writes its image under the plugin data dir, which is not configured');
      const snapshot = await ops.renderSnapshot(args, caller, args.view);
      const read = snapshot.atlas;
      // A transition's view may be on one side only: its snapshot answered for the side drawn, or refused.
      const listed = args.transition !== undefined ? { tier: snapshot.tier } : read.views.find((v) => v.id === args.view);
      if (!listed) throw new Refusal('VIEW_UNKNOWN', `no view '${args.view}' in this atlas`);
      if (!(await uiBuilt(distDir))) throw new Refusal('RENDER_UNAVAILABLE', 'the viewer is not built: run npm run prepare in the code-atlas checkout', { install: 'npm run prepare (in the code-atlas checkout)' });

      const { atlas } = read;
      const query = new URLSearchParams(atlas.scope === 'cross' ? { atlas: 'cross' } : { project: atlas.project, ...(atlas.worktree ? { worktree: atlas.worktree } : {}) });
      const target = new URLSearchParams(query);
      if (args.transition !== undefined) target.set('transition', args.transition);
      const answer = snapshotResponder({ query: target, view: args.view, snapshot });
      query.set('view', args.view);
      // In the viewer's own key order (frontend/src/lib/route.ts): view, then transition and side, then render and snapshot.
      if (args.transition !== undefined) query.set('transition', args.transition);
      if (snapshot.side === 'before') query.set('side', 'before');
      // The page loads only what the snapshot holds: no atlas list, probes or check (frontend/src/lib/route.ts → snapshot).
      query.set('snapshot', '1');
      // A map, flow or sketch is drawn in render mode and sized to its picture (capture's first pass loads it at the
      // default size); a canvas reflows at the display's real view area inside the viewer, so it keeps the page.
      const canvas = listed.tier === 'canvas';
      if (!canvas) query.set('render', '1');
      const [width, height] = (canvas ? viewport : RENDER_VIEWPORTS[0]).split('x').map(Number);
      // A request the snapshot does not hold is aborted, never read afresh: a logged degradation.
      const respond = (url) => {
        const r = answer(url);
        if (!r) console.error(`code-atlas: the render page requested ${url} outside its snapshot`);
        return r;
      };
      const shot = await capture({ url: `${origin()}/?${query}`, viewport: { width, height }, theme, ccUrl, respond });
      const path = await writeRender(dataDir, { view: args.view, theme, png: shot.png, nowMs: now() });
      return {
        atlas, view: args.view, tier: listed.tier, path, width: shot.width, height: shot.height, bytes: shot.png.length, theme,
        viewport: canvas ? { width, height } : null, state: shot.state, fonts: shot.fonts, overflow: shot.overflow, scale: shot.scale,
      };
    },
  };
}
