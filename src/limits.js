// Every cap code-atlas enforces. Docs name these constants instead of restating their values.

// Model text and counts (src/model/validate.js).
export const ID_MAX = 64;
export const NAME_MAX = 200;
export const TITLE_MAX = 200;
export const DESCRIPTION_MAX = 4000;
export const LABEL_MAX = 500;
export const TAG_MAX = 50;
export const TAGS_MAX = 32;
export const ANCHORS_MAX = 32;
export const ANCHOR_PATH_MAX = 1024;
export const SYMBOL_MAX = 256;
export const PROJECT_NAME_MAX = 100;
export const ELEMENTS_MAX = 2000;
export const VIEWS_MAX = 500;
export const VIEW_ITEMS_MAX = 1000; // per list in a view: nodes, edges, group members, participants, steps, sketch nodes, fragments and a fragment's else entries, canvas refs

// File sizes (bytes) a stored file may have; a larger one is a TOO_LARGE problem and is not parsed.
export const ELEMENT_BYTES_MAX = 64 * 1024;
export const VIEW_BYTES_MAX = 512 * 1024;
export const SKETCH_SOURCE_BYTES_MAX = 256 * 1024;
export const CANVAS_SOURCE_BYTES_MAX = 1024 * 1024;
export const META_BYTES_MAX = 4 * 1024;
export const TRANSITION_BYTES_MAX = 8 * 1024 * 1024; // a transition file (`transitions/<id>.json`): the size of an MCP request body
// The largest of the above: what ops.sh read-atlas is told to frame in full.
export const ATLAS_FILE_BYTES_MAX = Math.max(ELEMENT_BYTES_MAX, VIEW_BYTES_MAX, SKETCH_SOURCE_BYTES_MAX, CANVAS_SOURCE_BYTES_MAX, META_BYTES_MAX, TRANSITION_BYTES_MAX);
// Transitions per atlas (docs/schema.md → Transition document).
export const TRANSITIONS_MAX = 50;
// A whole read-atlas reply; past it the read is refused ATLAS_TOO_LARGE.
export const ATLAS_MAX_BYTES = 64 * 1024 * 1024;

// Anchor resolution (src/anchors/).
export const SOURCE_MAX_BYTES = 2 * 1024 * 1024; // a source file larger than this is `unsupported`
export const SOURCES_PER_READ_MAX = 50; // paths per ops.sh read-files call; more are split into several calls
export const PARSE_BUDGET_MS = 2000; // a parse running longer is aborted: `unsupported`
export const SUGGESTIONS_MAX = 3; // near definitions a `missing` symbol's reason names
export const SUGGEST_EDITS_MAX = 2; // the most edits between a symbol and a suggested spelling
export const SKETCH_PARSE_BUDGET_MS = 5000; // a Mermaid parse running longer is a parse failure

// The change description of a `changed` anchor (src/anchors/change.js).
export const CHANGE_DIFF_LINES_MAX = 2000; // lines per side of the differing middle that are diffed line by line; a larger middle is counted wholesale
export const CHANGE_DIFF_BYTES_MAX = 8 * 1024; // the unified diff a reply carries; longer is cut at a line and marked truncated
export const CHANGE_MEMBERS_MAX = 8; // the innermost symbols a change names

// Requests to cc. CC_EXEC_OUTPUT_MAX is cc's own cap on an exec reply (EXEC_MAX_OUTPUT_BYTES in cc's src/hostExec.ts).
export const CC_EXEC_OUTPUT_MAX = 128 * 1024 * 1024;
export const EXEC_TIMEOUT_MS = 30_000;
export const CC_FETCH_TIMEOUT_MS = 15_000;
// The atlas list's presence probes (src/atlasList.js): each one's exec deadline, and how many run at once.
export const PRESENCE_TIMEOUT_MS = 3_000;
export const PRESENCE_CONCURRENCY = 8;

// The MCP request body (put_view carries a canvas source).
export const MCP_BODY_MAX_BYTES = 8 * 1024 * 1024;

// render_view (src/render/).
export const RENDER_TIMEOUT_MS = 30_000; // queue, launch, load, settle and screenshot together; under the manifest's mcp.timeoutMs
export const RENDER_IDLE_MS = 60_000; // the pooled browser closes after this long without a render
export const RENDERS_KEEP = 50; // the newest render PNGs kept in the data dir's renders/
// The image a map, flow or sketch render is sized to (src/render/budget.js).
export const RENDER_MAX_EDGE = 2000; // Claude Code's Read rejects a larger side when a request carries many images
export const RENDER_MAX_TOKENS = 4784; // the model's high-resolution image tier, in visual tokens; a larger image is downscaled first
export const RENDER_MIN_SCALE = 0.75; // the viewer's 12 px labels draw at 9 px or more, the smallest size measured legible when Read

// Code facts (src/anchors/facts.js).
export const SIGNATURE_MAX_CHARS = 200; // a member's signature text; longer is cut and ends with an ellipsis
export const CALL_RECEIVER_MAX_CHARS = 80; // a call's receiver text; longer is cut and ends with an ellipsis
