// Sketch views: Mermaid at securityLevel 'loose', theme 'base', themed from cc's tokens; click-through only from the
// view's `nodes` and `edges` tables. The rendered SVG is the viewer's one innerHTML (trusted, docs/security.md).
import { Info, OctagonAlert } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ZoomStage } from '@/components/ZoomStage';
import { openLink } from '@/lib/activate';
import { loadFonts } from '@/lib/measureText';
import { useTheme } from '@/lib/theme';
import type { SketchDoc } from '@/lib/types';
import { MERMAID_CONFIG } from '@shared/sketch/config.js';
import { diagramEdges } from '@shared/sketch/edges.js';
import { EDGE_FAMILIES } from '@shared/sketch/families.js';
import { resolveToken, themeVariables } from '@/theme/mermaidTheme';
import { useReportRender } from '../renderState';
import type { RendererProps } from '../types';
import { bindEdges } from './bindEdges';
import { bindNodes } from './bindNodes';
import { familyOf, type Family } from './nodeIds';

let renderCount = 0;

/** What Mermaid drew, and the source and theme it drew it for. */
type Rendered = { source: string; dark: boolean; svg: string; width: number; height: number; family: Family | null; diagramType: string; edges: { id: string; from: string; to: string; label: string }[] };

async function renderSketch(source: string, dark: boolean, withEdges: boolean): Promise<Rendered> {
  const mermaid = (await import('mermaid')).default;
  mermaid.initialize({ ...MERMAID_CONFIG, theme: 'base', themeVariables: themeVariables(resolveToken, dark), fontFamily: "'Geist Variable', ui-sans-serif, system-ui, sans-serif", flowchart: { ...MERMAID_CONFIG.flowchart, curve: 'basis' } });
  const parsed = await mermaid.parse(source);
  // Labels are sized by Mermaid in the font it draws with (cc's Geist), so load it first, as the map and flow do.
  await loadFonts(["400 16px 'Geist Variable'"]);
  const diagramType = parsed ? parsed.diagramType : 'unknown';
  const family = familyOf(diagramType);
  // Edge ids come from Mermaid's edge list, never from the rendered strings (docs/canvas.md → Sketches).
  const edges = withEdges && family && (EDGE_FAMILIES as string[]).includes(family) ? (await diagramEdges(mermaid, source)).edges : [];
  const { svg } = await mermaid.render(`atlas-sketch-${++renderCount}`, source);
  const vb = /viewBox="([-\d.]+) ([-\d.]+) ([\d.]+) ([\d.]+)"/.exec(svg);
  return { source, dark, svg, width: vb ? Math.ceil(Number(vb[3])) : 800, height: vb ? Math.ceil(Number(vb[4])) : 600, family, diagramType, edges };
}

export function SketchView(props: RendererProps) {
  const doc = props.reply.view as SketchDoc;
  const source = props.reply.source ?? '';
  const dark = useTheme() === 'dark';
  const [state, setState] = useState<{ rendered?: Rendered; error?: string }>({});
  const box = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  latest.current = props;

  const withEdges = (doc.edges?.length ?? 0) > 0;
  useEffect(() => {
    let live = true;
    renderSketch(source, dark, withEdges).then(
      (rendered) => live && setState({ rendered }),
      (e: unknown) => live && setState({ error: String((e as Error)?.message ?? e) }),
    );
    return () => { live = false; };
  }, [source, dark, withEdges]);

  const rendered = state.rendered;
  // Ready once the SVG of the current theme and source is inserted and bound (the layout effect below runs before this report).
  useReportRender(props.onRenderState, state.error !== undefined ? 'error' : rendered && rendered.dark === dark && rendered.source === source ? 'ready' : 'pending');
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !rendered) return;
    el.innerHTML = rendered.svg;
    if (!rendered.family) return;
    const p = latest.current;
    bindNodes(el, { family: rendered.family, nodes: doc.nodes ?? {}, ctx: p.ctx, docs: p.docs, onElement: (ref) => latest.current.onActivate(ref), onAnchor: openLink });
    bindEdges(el, { edges: rendered.edges, mappings: doc.edges ?? [], ctx: p.ctx, onAnchor: openLink });
  }, [rendered, doc, props.ctx, props.docs]);

  if (state.error) {
    return (
      <div className="h-full overflow-auto p-6">
        <div className="mx-auto max-w-3xl rounded-xl border border-destructive/40 bg-card p-5">
          <div className="flex items-center gap-2 text-sm font-semibold"><OctagonAlert className="size-4 text-destructive" />Mermaid could not render this sketch</div>
          <p className="mt-2 font-mono text-xs whitespace-pre-wrap text-muted-foreground">{state.error}</p>
          <pre className="mt-4 overflow-x-auto rounded-lg border bg-muted p-3 font-mono text-xs leading-relaxed">{source}</pre>
        </div>
      </div>
    );
  }
  if (!rendered) return <div className="atlas-stage flex h-full items-center justify-center text-sm text-muted-foreground">Drawing…</div>;
  const unsupported = !rendered.family && (Object.keys(doc.nodes ?? {}).length > 0 || (doc.edges?.length ?? 0) > 0);
  return (
    <div className="relative h-full">
      {props.chrome && unsupported && (
        <div role="note" className="absolute top-3 left-1/2 z-10 flex -translate-x-1/2 items-center gap-2 rounded-lg border bg-card px-3 py-1.5 text-xs text-muted-foreground shadow-sm">
          <Info className="size-3.5 text-info" />Links aren't supported for {rendered.diagramType} diagrams
        </div>
      )}
      <ZoomStage width={rendered.width} height={rendered.height} label={`${doc.title}: sketch`} controls={props.chrome}>
        <div ref={box} className="atlas-sketch" style={{ width: rendered.width, height: rendered.height }} />
      </ZoomStage>
    </div>
  );
}
