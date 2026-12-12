// The refusal codes every surface answers with (docs/protocol.md → Refusal codes). MCP replies carry them as
// HTTP 200 `{error, code, details?}`; the status here is for the REST surface.
export const CODES = {
  INVALID_ARGUMENT: 400,
  PROJECT_REQUIRED: 400,
  PROJECT_UNKNOWN: 404,
  WORKTREE_UNKNOWN: 404,
  SYSTEM_UNREACHABLE: 502,
  CONDUCTOR_UNAVAILABLE: 503,
  STORE_UNCONFIGURED: 503,
  STORE_FAILED: 500,
  ATLAS_INVALID: 422,
  SKETCH_PARSE_ERROR: 422,
  ATLAS_TOO_LARGE: 413,
  VIEW_UNKNOWN: 404,
  ELEMENT_UNKNOWN: 404,
  REFERENCED: 409,
  STAMP_REFUSED: 409,
  LINK_MISSING: 409,
  TRANSITION_UNKNOWN: 404,
  TRANSITION_CONFLICT: 409,
  TRANSITION_UNBUILT: 409,
  TRANSITION_BLOCK_INVALID: 422,
  RENDER_UNAVAILABLE: 503,
  RENDER_FAILED: 500,
  TIMEOUT: 504,
  TOOL_UNKNOWN: 404,
  INTERNAL: 500,
};

export class Refusal extends Error {
  /** `details` must be a JSON object (cc refuses any other shape as PLUGIN_REPLY_INVALID). */
  constructor(code, message, details = undefined) {
    if (!(code in CODES)) throw new Error(`Refusal: unknown code ${code}`);
    super(message);
    this.name = 'Refusal';
    this.code = code;
    this.status = CODES[code];
    if (details) this.details = details;
  }
}

/** The body for a refusal: `{error, code, details?}`. */
export const refusalBody = (r) => ({ error: r.message, code: r.code, ...(r.details ? { details: r.details } : {}) });
