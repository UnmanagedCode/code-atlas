import { views } from './text.js';

/** The MCP tools, keyed by the manifest's tool names: `run(args, caller)` → the json reply; `text(data)` → prose. */
export function createTools(ops, renderer) {
  return {
    read_atlas: { run: ops.readAtlas, text: views.readAtlas },
    get_view: { run: ops.getView, text: views.getView },
    put_elements: { run: ops.putElements, text: views.putElements },
    put_view: { run: ops.putView, text: views.putView },
    delete: { run: ops.remove, text: views.remove },
    check: { run: ops.check, text: views.check },
    draft_class_view: { run: ops.draftClassView, text: views.draftClassView },
    render_view: { run: renderer?.renderView, text: views.renderView },
    put_transition: { run: ops.putTransition, text: views.putTransition },
    import_transition: { run: ops.importTransition, text: views.importTransition },
    apply_transition: { run: ops.applyTransition, text: views.applyTransition },
    discard_transition: { run: ops.discardTransition, text: views.discardTransition },
  };
}
