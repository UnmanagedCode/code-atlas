// The REST routes (docs/protocol.md → REST surface). Every URL is relative, so it resolves under cc's /plugins/<id>/.
import type { AtlasReply, AtlasesReply, CheckReply, Target, ViewReply } from './types';

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code: string | null) {
    super(message);
    this.name = 'ApiError';
  }
}

/** The query naming `t`, plus `extra` pairs. */
export function targetQuery(t: Target, extra: [string, string][] = []): string {
  const p = new URLSearchParams(t.scope === 'cross' ? [['atlas', 'cross']] : [['project', t.project], ...(t.worktree ? [['worktree', t.worktree]] as [string, string][] : [])]);
  for (const [k, v] of extra) p.append(k, v);
  return p.toString();
}

async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { signal, headers: { accept: 'application/json' } });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new ApiError('The Code Atlas backend did not answer.', 0, null);
  }
  let body: unknown = null;
  try { body = await res.json(); } catch { /* not JSON */ }
  if (!res.ok) {
    const b = body as { error?: string; code?: string } | null;
    throw new ApiError(b?.error ?? `HTTP ${res.status}`, res.status, b?.code ?? null);
  }
  // A 200 whose body did not parse (a page navigating away mid-read) is an error, not data every caller would have to null-check.
  if (body === null) throw new ApiError('The Code Atlas backend sent an unreadable reply.', res.status, null);
  return body as T;
}

/** The `transition` query pair, when one is given. */
const tq = (transition?: string): [string, string][] => (transition ? [['transition', transition]] : []);

export const api = {
  atlases: (signal?: AbortSignal) => getJson<AtlasesReply>('api/atlases', signal),
  atlas: (t: Target, transition?: string, signal?: AbortSignal) => getJson<AtlasReply>(`api/atlas?${targetQuery(t, tq(transition))}`, signal),
  view: (t: Target, view: string, transition?: string, signal?: AbortSignal) => getJson<ViewReply>(`api/view?${targetQuery(t, [['view', view], ...tq(transition)])}`, signal),
  check: (t: Target, transition?: string, signal?: AbortSignal) => getJson<CheckReply>(`api/check?${targetQuery(t, tq(transition))}`, signal),
};

/** The canvas document's URL for view `view` of `t` (the iframe's src); in transition mode, that side's source. */
export const canvasUrl = (t: Target, view: string, transition?: string, side?: 'before') => `canvas?${targetQuery(t, [['view', view], ...tq(transition), ...(transition && side ? [['side', side]] as [string, string][] : [])])}`;
