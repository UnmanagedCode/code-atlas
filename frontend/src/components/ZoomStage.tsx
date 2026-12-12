// Pan and zoom over a fixed-size picture (flows, sketches): wheel zooms around the pointer, a drag pans, and the
// controls zoom or fit. Starts fitted (never above 100%). The map renderer uses React Flow's own viewport with the same controls.
import { Focus, Maximize, Minus, Plus } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

const MIN = 0.2;
const MAX = 2.5;
const PAD = 40;
/** The most a floor fit may run past the stage's width and still be centred (its two margins): a wider one starts at the left, so its
 *  first column stays whole. */
export const SPLIT_MAX = 2 * PAD;
const clamp = (k: number) => Math.min(MAX, Math.max(MIN, k));
/** Whether a `w`×`h` picture drawn at `k` from (`x`, `y`) runs past a `cw`×`ch` stage (half a pixel of rounding allowed). */
export const runsPast = (x: number, y: number, k: number, w: number, h: number, cw: number, ch: number) =>
  x < -0.5 || y < -0.5 || x + w * k > cw + 0.5 || y + h * k > ch + 0.5;

/** The optional neighbourhood-focus toggle of a map's controls: `enabled` when an element of the map is selected. */
export interface FocusControl { active: boolean; enabled: boolean; onToggle: () => void }

export function StageControls({ onZoomIn, onZoomOut, onFit, focus }: { onZoomIn: () => void; onZoomOut: () => void; onFit: () => void; focus?: FocusControl }) {
  const btn = 'flex size-8 items-center justify-center text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset [&_svg]:size-4';
  return (
    <div className="atlas-stage-controls absolute right-3 bottom-3 z-10 flex flex-col overflow-hidden rounded-lg border bg-card shadow-sm" role="group" aria-label="Zoom">
      <button type="button" className={btn} onClick={onZoomIn} aria-label="Zoom in"><Plus /></button>
      <button type="button" className={cn(btn, 'border-t')} onClick={onZoomOut} aria-label="Zoom out"><Minus /></button>
      <button type="button" className={cn(btn, 'border-t')} onClick={onFit} aria-label="Fit to view"><Maximize /></button>
      {focus && (
        <button type="button" className={cn(btn, 'border-t', focus.active && 'bg-accent text-foreground')} onClick={focus.onToggle} disabled={!focus.enabled} aria-pressed={focus.active} aria-label="Focus on neighbours" title={focus.enabled ? 'Show only the selected element and its neighbours' : 'Select an element to focus on its neighbours'}><Focus /></button>
      )}
    </div>
  );
}

/** The pan and zoom a stage draws at: the picture's top-left at (`x`, `y`) on the stage, scaled by `k`. */
export interface StageTransform { x: number; y: number; k: number }

/**
 * The fit of a `width`×`height` picture on a `cw`×`ch` stage: the whole picture, centred, never above 100%. With `minFit`, a picture
 * that would need less zoom is drawn at the larger of `minFit` and its width's fit instead, from the top, and runs past the stage
 * below. Across, it is centred while it overflows the stage's width by at most `SPLIT_MAX` (split on both sides), and starts at the
 * left margin when it overflows by more.
 */
export function fitTransform(width: number, height: number, cw: number, ch: number, minFit?: number): StageTransform {
  const fitW = (cw - PAD * 2) / width;
  const whole = Math.min(1, fitW, (ch - PAD * 2) / height);
  if (minFit === undefined || whole >= minFit) {
    const k = clamp(whole);
    return { k, x: Math.max(PAD, (cw - width * k) / 2), y: height * k > ch - PAD * 2 ? PAD : (ch - height * k) / 2 };
  }
  const k = clamp(Math.max(minFit, Math.min(1, fitW)));
  const over = width * k - cw;
  return { k, x: over > SPLIT_MAX ? PAD : -over / 2, y: PAD };
}

/** `controls`: draw the zoom controls (false in a headless render). For render_view the root publishes the picture's
 *  natural size, the size `fit` uses, as `data-atlas-picture` (`<w>x<h>`); the zoom the last fit drew at as
 *  `data-atlas-zoom`; and `data-atlas-cropped` when that fit could not show the whole picture (its MIN zoom, or `minFit`).
 *  `minFit`: the lowest zoom the fit goes to (`fitTransform`). `overlay`: drawn over the stage, outside the pan and zoom, from the
 *  current transform and the stage's size. */
export function ZoomStage({ width, height, children, className, label, controls, minFit, overlay }: { width: number; height: number; children: ReactNode; className?: string; label: string; controls: boolean; minFit?: number; overlay?: (t: StageTransform, stage: { w: number; h: number }) => ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [t, setT] = useState<StageTransform>({ x: 0, y: 0, k: 1 });
  const [stage, setStage] = useState({ w: 0, h: 0 });
  const [fitted, setFitted] = useState<{ k: number; cropped: boolean } | null>(null);
  const touched = useRef(false);
  const drag = useRef<{ x: number; y: number; tx: number; ty: number; moved: boolean; id: number } | null>(null);
  const dragged = useRef(false);
  const [grabbing, setGrabbing] = useState(false);

  const fit = useCallback(() => {
    const el = box.current;
    if (!el || !width || !height) return;
    const cw = el.clientWidth;
    const ch = el.clientHeight;
    const f = fitTransform(width, height, cw, ch, minFit);
    setT(f);
    setFitted({ k: f.k, cropped: runsPast(f.x, f.y, f.k, width, height, cw, ch) });
  }, [width, height, minFit]);

  useLayoutEffect(() => {
    touched.current = false;
    fit();
  }, [fit]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setStage((p) => (p.w === el.clientWidth && p.h === el.clientHeight ? p : { w: el.clientWidth, h: el.clientHeight }));
    measure();
    const ro = new ResizeObserver(() => { measure(); if (!touched.current) fit(); });
    ro.observe(el);
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      touched.current = true;
      const r = el.getBoundingClientRect();
      const mx = e.clientX - r.left;
      const my = e.clientY - r.top;
      setT((p) => {
        const k = clamp(p.k * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)));
        return { k, x: mx - ((mx - p.x) * k) / p.k, y: my - ((my - p.y) * k) / p.k };
      });
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => {
      ro.disconnect();
      el.removeEventListener('wheel', wheel);
    };
  }, [fit]);

  const zoomBy = (f: number) => {
    touched.current = true;
    const el = box.current!;
    const cx = el.clientWidth / 2;
    const cy = el.clientHeight / 2;
    setT((p) => {
      const k = clamp(p.k * f);
      return { k, x: cx - ((cx - p.x) * k) / p.k, y: cy - ((cy - p.y) * k) / p.k };
    });
  };

  return (
    <div
      ref={box}
      role="region"
      aria-label={label}
      data-atlas-picture={`${Math.ceil(width)}x${Math.ceil(height)}`}
      data-atlas-zoom={fitted?.k}
      data-atlas-cropped={fitted?.cropped ? '' : undefined}
      className={cn('atlas-stage relative h-full w-full touch-none overflow-hidden select-none', className)}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        dragged.current = false;
        drag.current = { x: e.clientX, y: e.clientY, tx: t.x, ty: t.y, moved: false, id: e.pointerId };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const dx = e.clientX - d.x;
        const dy = e.clientY - d.y;
        if (!d.moved && Math.hypot(dx, dy) < 4) return;
        if (!d.moved) {
          d.moved = true;
          dragged.current = true;
          touched.current = true;
          setGrabbing(true);
          box.current?.setPointerCapture(d.id);
        }
        setT((p) => ({ ...p, x: d.tx + dx, y: d.ty + dy }));
      }}
      onPointerUp={() => { drag.current = null; setGrabbing(false); }}
      onPointerCancel={() => { drag.current = null; setGrabbing(false); }}
      onClickCapture={(e) => {
        // A drag that ends over a link is a pan, not a click.
        if (dragged.current) e.stopPropagation();
      }}
      style={{ cursor: grabbing ? 'grabbing' : undefined }}
    >
      <div className="absolute top-0 left-0 origin-top-left" style={{ width, height, transform: `translate(${t.x}px, ${t.y}px) scale(${t.k})` }}>
        {children}
      </div>
      {overlay?.(t, stage)}
      {controls && <StageControls onZoomIn={() => zoomBy(1.25)} onZoomOut={() => zoomBy(0.8)} onFit={() => { touched.current = false; fit(); }} />}
    </div>
  );
}
