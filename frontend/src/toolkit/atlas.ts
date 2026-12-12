// The canvas toolkit (docs/canvas.md → Toolkit behaviour), loaded as a classic script in the composed canvas document.
// Every `[data-atlas-el]` and `[data-atlas-anchor]` becomes a link with its status and, when stale, a badge; clicks follow
// the viewer's activation rule through window.parent.codeAtlasHost. Standalone (no host) it does nothing and never throws.
import { formatAnchor, parseAnchor } from '@shared/model/anchorString.js';
import type { CodeAtlasHost } from '@/lib/host';
import type { AnchorStatus, Status } from '@/lib/types';
import type { ElementInfo } from '@/lib/context';
import { isStale, STATUS_INFO } from '@/theme/status';
import './atlas.css';

interface AtlasApi {
  elements: Record<string, ElementInfo>;
  anchors: Record<string, AnchorStatus>;
  open: (href: string) => void;
  drill: (ref: string) => void;
  onUpdate: (fn: () => void) => () => void;
}

declare global {
  interface Window { atlas?: AtlasApi }
}

const BADGE = 'data-atlas-toolkit';

function findHost(win: Window): CodeAtlasHost | null {
  try {
    if (win.parent === win) return null;
    return win.parent.codeAtlasHost ?? null;
  } catch {
    return null; // a cross-origin parent
  }
}

function parentRootOf(win: Window): HTMLElement | null {
  try {
    return win.parent === win ? null : win.parent.document.documentElement;
  } catch {
    return null;
  }
}

/** The normalised string form of an anchor attribute value (the key the host's anchors use), or null. */
export function anchorKeyOf(value: string): string | null {
  const a = parseAnchor(value);
  return 'error' in a ? null : formatAnchor(a as { project?: string; path: string; symbol?: string });
}

/** Starts the toolkit in `win`; `host` and `parentRoot` default to the parent viewer's (tests inject their own). */
export function initToolkit({ win = window, host = findHost(win), parentRoot = parentRootOf(win) }: { win?: Window; host?: CodeAtlasHost | null; parentRoot?: HTMLElement | null } = {}): AtlasApi {
  const viewId = new URLSearchParams(win.location.search).get('view') ?? '';
  const api: AtlasApi = {
    elements: {},
    anchors: {},
    open: (href) => host?.open(href),
    drill: (ref) => host?.drill(ref),
    onUpdate: (fn) => (host ? host.onUpdate(fn) : () => {}),
  };
  win.atlas = api;
  if (!host) return api;

  const refresh = () => {
    const ctx = host.context(viewId);
    api.elements = ctx.elements;
    api.anchors = ctx.anchors;
  };

  const activate = (el: HTMLElement) => {
    const ref = el.getAttribute('data-atlas-el');
    if (ref !== null) {
      const info = api.elements[ref];
      if (info?.drill) host.drill(ref);
      else if (info?.primary?.editorLink) host.open(info.primary.editorLink);
      return;
    }
    const key = anchorKeyOf(el.getAttribute('data-atlas-anchor') ?? '');
    const link = key ? api.anchors[key]?.editorLink : null;
    if (link) host.open(link);
  };

  const mark = (el: HTMLElement, status: Status | undefined, label: string, approximate = false) => {
    el.classList.add('atlas-link');
    if (status) el.setAttribute('data-atlas-status', status);
    else el.removeAttribute('data-atlas-status');
    if (!/^(A|BUTTON)$/.test(el.tagName)) el.setAttribute('role', 'link');
    if (!el.hasAttribute('tabindex')) el.tabIndex = 0;
    if (!el.hasAttribute('aria-label') && label) el.setAttribute('aria-label', label);
    el.querySelectorAll(`:scope > .atlas-badge[${BADGE}]`).forEach((b) => b.remove());
    if (status && isStale(status)) {
      const b = win.document.createElement('span');
      b.className = 'atlas-badge';
      b.setAttribute(BADGE, '');
      b.dataset.status = status;
      b.textContent = approximate ? `≈ ${STATUS_INFO[status].label}` : STATUS_INFO[status].label;
      if (approximate) b.title = 'approximate: matched by text, no parser for this language';
      el.appendChild(b);
    }
    if (!el.hasAttribute('data-atlas-bound')) {
      el.setAttribute('data-atlas-bound', '');
      el.addEventListener('click', (e) => { e.preventDefault(); activate(el); });
      el.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); activate(el); } });
    }
  };

  const decorate = () => {
    for (const el of win.document.querySelectorAll<HTMLElement>('[data-atlas-el]')) {
      const ref = el.getAttribute('data-atlas-el') ?? '';
      const info = api.elements[ref];
      mark(el, info?.status, '');
    }
    for (const el of win.document.querySelectorAll<HTMLElement>('[data-atlas-anchor]')) {
      const key = anchorKeyOf(el.getAttribute('data-atlas-anchor') ?? '');
      mark(el, key ? api.anchors[key]?.status : undefined, '', key ? api.anchors[key]?.approximate === true : false);
    }
  };

  refresh();
  host.onUpdate(() => { refresh(); decorate(); });
  if (win.document.readyState === 'loading') win.document.addEventListener('DOMContentLoaded', decorate);
  else decorate();

  // Follow the viewer's theme (the canvas has no bridge of its own).
  if (parentRoot) {
    const sync = () => win.document.documentElement.classList.toggle('dark', parentRoot.classList.contains('dark'));
    sync();
    new MutationObserver(sync).observe(parentRoot, { attributes: true, attributeFilter: ['class'] });
  }
  return api;
}

// Loaded as the canvas document's classic script: start. Imported as a module (tests): wait to be called.
if (document.currentScript) initToolkit();
