// The REST replies (docs/protocol.md → Shapes, REST surface). Documents are the stored JSON (docs/schema.md).

export type Scope = 'project' | 'cross';
export type Mode = 'in-tree' | 'out-of-tree' | 'absent';
export type Status = 'missing' | 'ambiguous' | 'differs' | 'changed' | 'unreachable' | 'unsupported' | 'planned' | 'unverified' | 'ok';
export type ViewStatusName = 'invalid' | Status;

export interface AtlasInfo { scope: Scope; project: string | null; worktree: string | null; root: string; mode: Mode; ignored?: boolean; /** Writes reach every checkout of the project at once (docs/storage.md). */ shared?: boolean }
export interface Anchor { project?: string; path: string; symbol?: string; hash?: string; blob?: string }
export interface ElementDoc { id: string; kind: string; name: string; description?: string; technology?: string; tags?: string[]; anchors?: Anchor[]; drill?: string }
export interface VerifiedAt { commit: string | null; at: string; dirty?: true; worktree?: string; arrangement?: string }
export interface ViewSummary { id: string; title: string | null; tier: string | null; type?: string; verifiedAt?: VerifiedAt }
export interface Problem { severity: 'error' | 'warning'; code: string; file: string; path: string; message: string }

export interface Group { id: string; label: string; kind: 'boundary' | 'layer'; members?: string[]; groups?: Group[] }
export interface Edge { from: string; to: string; label?: string; technology?: string }
export interface Step { from: string; to: string; label: string; kind?: 'sync' | 'async' | 'reply'; note?: string; anchor?: Anchor }
interface ViewBase { id: string; title: string; description?: string; verifiedAt?: VerifiedAt }
export interface MapDoc extends ViewBase { tier: 'schema'; type: 'map'; nodes: string[]; groups?: Group[]; edges?: Edge[] }
export interface FragmentElse { at: number; label: string }
export interface Fragment { kind: 'alt' | 'opt' | 'loop'; label: string; first: number; last: number; else?: FragmentElse[] }
export interface FlowDoc extends ViewBase { tier: 'schema'; type: 'flow'; style?: 'sequence' | 'swimlane'; participants: string[]; steps: Step[]; fragments?: Fragment[] }
export interface SketchEdge { from: string; to: string; label?: string; anchor: Anchor }
export interface SketchDoc extends ViewBase { tier: 'sketch'; nodes: Record<string, { element?: string; anchor?: Anchor }>; edges?: SketchEdge[] }
export interface CanvasDoc extends ViewBase { tier: 'canvas' }
export interface ClassMember { name: string; kind: string; visibility?: string; signature?: string; anchor?: Anchor }
export interface ClassType { id: string; name: string; kind: string; description?: string; anchor?: Anchor; members?: ClassMember[] }
export interface ClassRelation { from: string; to: string; kind: 'inherits' | 'implements' | 'composes' | 'aggregates' | 'uses'; label?: string; anchor?: Anchor }
export interface ClassDoc extends ViewBase { tier: 'schema'; type: 'class'; types: ClassType[]; relations?: ClassRelation[] }
/** A sequence participant: an element ref, a class-view type `{view, type}`, or neither (an actor, named by `name`). */
export interface SequenceParticipant { id: string; name?: string; element?: string; type?: { view: string; type: string } }
export interface SequenceMessage { from: string; to: string; label: string; kind?: 'sync' | 'async' | 'return'; call?: string; note?: string; anchor?: Anchor }
export interface SequenceDoc extends ViewBase { tier: 'schema'; type: 'sequence'; participants: SequenceParticipant[]; messages: SequenceMessage[]; fragments?: Fragment[] }
export type ViewDoc = MapDoc | FlowDoc | ClassDoc | SequenceDoc | SketchDoc | CanvasDoc;

export interface AnchorOwner { element?: string; view?: string; step?: number; node?: string; edge?: number; type?: string; member?: number; relation?: number; message?: number; participant?: string }
/** What changed in a `changed` anchor since its stamp (docs/protocol.md → Shapes). */
export interface AnchorChange { added: number; removed: number; lines: number; in: string[]; diff: string; truncated: boolean }
export interface AnchorStatus { ref: string; owner: AnchorOwner; status: Status; line: number | null; endLine: number | null; editorLink: string | null; reason: string | null; change: AnchorChange | null; /** Read by approximate text match (no grammar for the file type). */ approximate?: boolean; /** A class item whose cited lines are in another file than `ref`'s. */ evidencePath?: string; /** A class relation item (`From — kind To`) or a sequence message item (`From → To: call`). */ label?: string }
export interface ViewStatus { id: string; status: ViewStatusName; verifiedAt: VerifiedAt | null; rearranged: boolean; commitReachable: boolean | null; elements: { ref: string; status: Status }[]; anchors: AnchorStatus[]; /** Class and sequence views only: each type, member, relation or checked message against the code. */ items?: AnchorStatus[]; problems: Problem[] }

/** What a transition does to an item (`CHANGE_KINDS`). */
export type Change = 'added' | 'removed' | 'changed';
export interface ChangeCounts { added: number; changed: number; removed: number }
export interface Counts { elements: ChangeCounts; views: ChangeCounts }
/** A transition of an atlas (docs/protocol.md → Shapes). */
export interface TransitionSummary { id: string; title: string | null; description: string | null; changes: Counts | null; conflicts: number; valid: boolean }
export interface TransitionDetail extends TransitionSummary { links: Record<string, { worktree?: string; transition?: string }> | null; entries: { elements: { id: string; change: Change }[]; views: { id: string; change: Change }[] }; problems: Problem[] }
export type Verdict = 'resolved' | 'pending' | 'diverged' | 'unknown';
export interface ConformanceItem { ref: string; owner: AnchorOwner; status: Status; verdict: Verdict; reason: string | null; approximate?: boolean; label?: string }
export interface Conformance {
  id: string;
  counts: Record<Verdict, number>;
  anchors: ConformanceItem[];
  /** Class and sequence views among the transition's entries only. */
  items?: ConformanceItem[];
  conflicts: { kind: 'element' | 'view'; id: string; change: 'add' | 'replace' | 'delete'; reason: string }[];
  notices: string[];
}
/** `get_view`'s `transition`: the view's change, its elements' changes, and the base reply (`before`). */
export interface ViewTransition { id: string; change: Change | null; elements: Record<string, Change>; before: { view: ViewDoc | null; source: string | null; elements: ElementDoc[]; status: ViewStatus } | null }

export interface AtlasReply { atlas: AtlasInfo; elements: ElementDoc[]; views: ViewSummary[]; problems: Problem[]; transitions: TransitionSummary[]; transition?: TransitionDetail }
export interface ViewReply { atlas: AtlasInfo; view: ViewDoc | null; source: string | null; elements: ElementDoc[]; status: ViewStatus; transition?: ViewTransition }
export interface CheckReply { atlas: AtlasInfo; valid: boolean; problems: Problem[]; views: ViewStatus[]; stamped: null; transition?: Conformance }
/** A listed project: `atlas` is whether its main checkout has one; `worktrees` names only the worktrees that do. */
export interface ProjectRow { name: string; system: string; atlas: boolean; worktrees: string[] }
/** `api/atlases`: only the checkouts that have an atlas (docs/protocol.md → REST surface); `cross.atlas` whether the cross atlas exists. */
export interface AtlasesReply { projects: ProjectRow[]; cross: { available: boolean; atlas: boolean } }

/** Which atlas: the cross atlas, or a project's checkout (worktree null = the main checkout). */
export type Target = { scope: 'cross' } | { scope: 'project'; project: string; worktree: string | null };
