// Headers every backend response carries (docs/security.md). The canvas route replaces the CSP with CANVAS_CSP.

/** The viewer page's policy: its own scripts, worker and frames only; inline styles for React Flow, Mermaid and radix. */
export const VIEWER_CSP = "default-src 'none'; script-src 'self'; worker-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; connect-src 'self'; frame-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'";

export const SECURITY_HEADERS = {
  'content-security-policy': VIEWER_CSP,
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
};
