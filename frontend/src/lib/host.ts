// The canvas host API (docs/canvas.md → Host API): what a same-origin canvas frame calls on window.parent.
import { drill, openLink, type Nav } from './activate';
import type { ViewContext } from './context';
import { EMPTY_CONTEXT } from './context';

export interface CodeAtlasHost {
  context: (viewId: string) => ViewContext;
  open: (href: string) => void;
  drill: (ref: string) => void;
  onUpdate: (fn: () => void) => () => void;
}

declare global {
  interface Window { codeAtlasHost?: CodeAtlasHost }
}

export interface HostDeps {
  /** The current view's id and context, or null when no view is shown. */
  current: () => { viewId: string; ctx: ViewContext } | null;
  nav: Nav;
  /** Subscribes to re-checks; returns an unsubscribe function. */
  subscribe: (fn: () => void) => () => void;
}

/** Installs window.codeAtlasHost; returns a function that removes it. */
export function installHost(deps: HostDeps): () => void {
  const host: CodeAtlasHost = {
    context: (viewId) => {
      const cur = deps.current();
      return cur && cur.viewId === viewId ? cur.ctx : EMPTY_CONTEXT;
    },
    open: (href) => openLink(String(href)),
    drill: (ref) => {
      const cur = deps.current();
      if (cur) drill(String(ref), cur.ctx, deps.nav);
    },
    onUpdate: (fn) => deps.subscribe(() => fn()),
  };
  window.codeAtlasHost = host;
  return () => {
    if (window.codeAtlasHost === host) delete window.codeAtlasHost;
  };
}
