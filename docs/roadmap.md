# Roadmap: v1 units not yet built

The scope still to build. Each unit removes its own section when it lands.

## Convention, skill and `.atlas` scaffold

- `conventions/atlas.md`: a project-scope fragment with a `<!-- cc:skill … -->` part. Rule: when a change adds or alters a flow or component, update or create the affected view; run `check` (and stamp) before hand-off. Worded to degrade gracefully when the scaffold never ran.
- `scaffolds/atlas.md`, modelled on code-wiki's `scaffolds/project-wiki.md`: ask in-tree or linked. For linked: add `/.atlas` to `info/exclude`, append `.atlas` to `LINKS` in `.code-conductor/post-worktree-create.sh`, add the delete hook, and run the create hook by hand for existing worktrees.
- A manifest `conventions` entry for both.
- Tests that pin every tool name the convention text uses against the manifest.
