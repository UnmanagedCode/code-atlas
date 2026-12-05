// A large, realistic atlas for the readability scenario: a 26-node, 36-edge system map with hubs and a 22-step
// sequence flow with long self-step labels, the size at which a real project's map stops being readable at fit.
// Synthetic text; seed.mjs imports CONDUCTOR_FILES (the checkout) and seedConductor (the atlas).

const FILE = (...fns) => fns.map((f) => `export function ${f}() {\n  return '${f}';\n}\n`).join('\n');

export const CONDUCTOR_FILES = {
  'src/http.js': FILE('createHttpApi'),
  'src/ws.js': FILE('attachSocket', 'broadcast'),
  'src/sessions.js': FILE('startSession', 'resumeSession', 'closeSession'),
  'src/runner.js': FILE('runAgent', 'resolveBackend'),
  'src/backend.js': FILE('spawnBackend'),
  'src/gate.js': FILE('askPermission'),
  'src/exec.js': FILE('execIn'),
  'src/plugins.js': FILE('loadPlugins'),
};

const a = (path, symbol) => ({ path, symbol });

const ELEMENTS = [
  { id: 'operator', kind: 'actor', name: 'Operator', description: 'The person steering agent sessions.' },
  { id: 'app-ui', kind: 'ui', name: 'Web app', technology: 'React', description: 'The single page the operator works in.' },
  { id: 'http-api', kind: 'service', name: 'HTTP server', technology: 'Node.js', description: 'Serves the API, the app and plugin pages.', anchors: [a('src/http.js', 'createHttpApi')] },
  { id: 'ws-hub', kind: 'module', name: 'Socket hub', technology: 'WebSocket', description: 'Streams session events to open pages.', anchors: [a('src/ws.js', 'attachSocket'), a('src/ws.js', 'broadcast')] },
  { id: 'rest-routes', kind: 'module', name: 'REST routes', description: 'Projects, worktrees, settings.' },
  { id: 'mcp-bridge', kind: 'module', name: 'MCP bridge', technology: 'MCP', description: 'Serves plugin tools to agents.' },
  { id: 'session-manager', kind: 'module', name: 'Session manager', description: 'Owns every live session.', anchors: [a('src/sessions.js', 'startSession'), a('src/sessions.js', 'resumeSession')] },
  { id: 'session-store', kind: 'store', name: 'Session store', technology: 'SQLite', description: 'Session state on disk.' },
  { id: 'transcript', kind: 'store', name: 'Transcript log', technology: 'JSONL', description: 'Every message of every session.' },
  { id: 'agent-runner', kind: 'module', name: 'Agent runner', description: 'Drives one agent turn by turn.', anchors: [a('src/runner.js', 'runAgent'), a('src/runner.js', 'resolveBackend')] },
  { id: 'backend-adapter', kind: 'module', name: 'Backend adapter', description: 'Speaks one backend CLI protocol.', anchors: [a('src/backend.js', 'spawnBackend')] },
  { id: 'permission-gate', kind: 'module', name: 'Permission gate', description: 'Asks before a tool runs.', anchors: [a('src/gate.js', 'askPermission')] },
  { id: 'prompt-builder', kind: 'module', name: 'Prompt builder', description: 'Assembles the system prompt.' },
  { id: 'project-registry', kind: 'module', name: 'Project registry', description: 'Which projects exist, and where.' },
  { id: 'worktree-manager', kind: 'module', name: 'Worktree manager', description: 'Creates, merges and removes worktrees.' },
  { id: 'exec-runner', kind: 'module', name: 'Exec runner', description: 'Runs commands in a checkout, local or remote.', anchors: [a('src/exec.js', 'execIn')] },
  { id: 'plugin-host', kind: 'module', name: 'Plugin host', description: 'Mounts plugins into the app.', anchors: [a('src/plugins.js', 'loadPlugins')] },
  { id: 'plugin-loader', kind: 'module', name: 'Plugin loader', description: 'Finds plugins in project checkouts.' },
  { id: 'plugin-bridge', kind: 'module', name: 'Plugin bridge', technology: 'postMessage', description: 'Relays theme, links and navigation into plugin frames.' },
  { id: 'claude-cli', kind: 'external', name: 'Agent CLI', technology: 'stdio', description: 'The agent backend process.' },
  { id: 'git', kind: 'external', name: 'git', description: 'Version control in every checkout.' },
  { id: 'remote-host', kind: 'external', name: 'Remote machine', technology: 'SSH', description: 'A machine a project lives on.' },
  { id: 'config-store', kind: 'store', name: 'Settings', technology: 'JSON', description: 'Settings and conventions.' },
  { id: 'event-bus', kind: 'queue', name: 'Event bus', description: 'Session and board events.' },
  { id: 'card-board', kind: 'module', name: 'Card board', description: 'Cards the workers pick up.' },
  { id: 'scheduler', kind: 'module', name: 'Scheduler', description: 'Triages the board on a cadence.' },
];

/** cc's longest edge label; in Geist it fits two lines only with a break inside a token. */
export const CC_LONG_LABEL = 'materialize .conduct/CONVENTIONS.md before a conductor launch';

const edge = (from, to, label, technology) => ({ from, to, label, ...(technology ? { technology } : {}) });

export const SYSTEM_MAP = {
  id: 'system-map', title: 'System map', tier: 'schema', type: 'map',
  description: 'How a prompt travels from the page to an agent and back, and what each part leans on.',
  nodes: ELEMENTS.map((e) => e.id),
  groups: [
    { id: 'browser', label: 'Browser', kind: 'boundary', members: ['app-ui'] },
    { id: 'server', label: 'Server', kind: 'boundary', members: ['http-api'], groups: [
      { id: 'transport', label: 'Transport', kind: 'layer', members: ['ws-hub', 'rest-routes', 'mcp-bridge'] },
      { id: 'sessions', label: 'Sessions', kind: 'layer', members: ['session-manager', 'session-store', 'transcript'] },
      { id: 'agents', label: 'Agents', kind: 'layer', members: ['agent-runner', 'backend-adapter', 'permission-gate', 'prompt-builder'] },
      { id: 'projects', label: 'Projects', kind: 'layer', members: ['project-registry', 'worktree-manager', 'exec-runner'] },
      { id: 'plugins', label: 'Plugins', kind: 'layer', members: ['plugin-host', 'plugin-loader', 'plugin-bridge'] },
    ] },
  ],
  edges: [
    edge('operator', 'app-ui', 'drives the page'),
    edge('app-ui', 'ws-hub', 'streams session events and sends prompts', 'WebSocket'),
    edge('app-ui', 'rest-routes', 'reads projects, worktrees and settings', 'HTTPS/JSON'),
    edge('ws-hub', 'session-manager', 'attaches the page to a running session'),
    edge('rest-routes', 'project-registry', 'lists and registers projects'),
    edge('rest-routes', 'worktree-manager', 'creates and merges worktrees'),
    edge('rest-routes', 'config-store', 'reads and writes settings', 'JSON'),
    edge('mcp-bridge', 'session-manager', 'routes a tool call to the session that made it'),
    edge('session-manager', 'agent-runner', 'spawns one runner per session'),
    edge('session-manager', 'session-store', 'persists session state', 'SQLite'),
    edge('session-manager', 'transcript', 'appends every message'),
    edge('session-manager', 'event-bus', 'publishes session lifecycle events'),
    edge('agent-runner', 'backend-adapter', 'resolves backend + model for the session'),
    edge('agent-runner', 'permission-gate', 'asks before running a tool'),
    edge('agent-runner', 'prompt-builder', 'assembles the system prompt from project conventions'),
    edge('agent-runner', 'mcp-bridge', 'serves plugin tools to the agent'),
    edge('backend-adapter', 'claude-cli', 'spawns and streams the CLI', 'stdio'),
    edge('agent-runner', 'exec-runner', 'runs commands in the project checkout'),
    edge('permission-gate', 'ws-hub', 'prompts the human for approval'),
    edge('exec-runner', 'git', 'runs git in worktrees'),
    edge('exec-runner', 'remote-host', 'runs commands on a remote machine', 'SSH'),
    edge('exec-runner', 'project-registry', 'resolves the directory and system of a project'),
    edge('worktree-manager', 'exec-runner', 'runs git worktree commands'),
    edge('worktree-manager', 'git', 'adds, merges and removes worktrees'),
    edge('plugin-host', 'plugin-loader', 'discovers plugins from project checkouts'),
    edge('plugin-host', 'plugin-bridge', 'injects the host bridge into plugin pages'),
    edge('plugin-host', 'http-api', 'proxies plugin routes and static files', 'HTTP'),
    edge('plugin-bridge', 'app-ui', 'relays navigate, theme and link messages', 'postMessage'),
    edge('plugin-host', 'mcp-bridge', "registers each plugin's tools"),
    edge('http-api', 'rest-routes', 'dispatches API requests'),
    edge('agent-runner', 'transcript', 'replays the history a resumed turn needs'),
    edge('exec-runner', 'config-store', 'reads timeout and output limits'),
    edge('config-store', 'prompt-builder', CC_LONG_LABEL),
    edge('card-board', 'session-manager', 'launches a worker for a card'),
    edge('scheduler', 'card-board', 'triages the board on a cadence'),
    edge('event-bus', 'ws-hub', 'fans events out to open pages'),
  ],
};

const SELF_LONG = 'resolve backend + model, merge project conventions and plugin tools into the system prompt';
const SELF_NOTE = 'check the permission mode for this worktree before the first tool call of the turn';

export const SESSION_FLOW = {
  id: 'session-flow', title: 'Session flow', tier: 'schema', type: 'flow', style: 'sequence',
  description: 'From pressing Send to the agent running a tool, with the long steps a real project has.',
  participants: ['operator', 'app-ui', 'ws-hub', 'session-manager', 'agent-runner', 'backend-adapter', 'permission-gate', 'exec-runner'],
  steps: [
    { from: 'operator', to: 'app-ui', label: 'types a prompt and presses Send' },
    { from: 'app-ui', to: 'ws-hub', label: 'send prompt over the session socket' },
    { from: 'ws-hub', to: 'session-manager', label: 'deliver to the live session', anchor: a('src/sessions.js', 'resumeSession') },
    { from: 'session-manager', to: 'session-manager', label: 'load the session, its worktree and the saved transcript tail from disk', note: 'cold sessions only' },
    { from: 'session-manager', to: 'agent-runner', label: 'start a turn', anchor: a('src/runner.js', 'runAgent') },
    { from: 'agent-runner', to: 'agent-runner', label: SELF_LONG, anchor: a('src/runner.js', 'resolveBackend') },
    { from: 'agent-runner', to: 'backend-adapter', label: 'spawn the backend process with the assembled prompt', anchor: a('src/backend.js', 'spawnBackend') },
    { from: 'backend-adapter', to: 'agent-runner', label: 'first token', kind: 'reply' },
    { from: 'agent-runner', to: 'ws-hub', label: 'stream the assistant text to the page', kind: 'async' },
    { from: 'backend-adapter', to: 'agent-runner', label: 'tool call requested: run a shell command', kind: 'reply' },
    { from: 'agent-runner', to: 'permission-gate', label: 'may this tool run?', anchor: a('src/gate.js', 'askPermission') },
    { from: 'permission-gate', to: 'permission-gate', label: SELF_NOTE, note: 'bypass skips this' },
    { from: 'permission-gate', to: 'ws-hub', label: 'ask the operator' },
    { from: 'ws-hub', to: 'app-ui', label: 'show the approval card', kind: 'async' },
    { from: 'operator', to: 'app-ui', label: 'approve' },
    { from: 'app-ui', to: 'ws-hub', label: 'approval' },
    { from: 'ws-hub', to: 'permission-gate', label: 'decision', kind: 'reply' },
    { from: 'permission-gate', to: 'agent-runner', label: 'allowed', kind: 'reply' },
    { from: 'agent-runner', to: 'exec-runner', label: 'run the command in the checkout', anchor: a('src/exec.js', 'execIn') },
    { from: 'exec-runner', to: 'exec-runner', label: 'pick local or remote exec, apply the timeout and cap the output' },
    { from: 'exec-runner', to: 'agent-runner', label: 'stdout, stderr and exit code', kind: 'reply' },
    { from: 'agent-runner', to: 'session-manager', label: 'persist the tool result and the new transcript entries', kind: 'async' },
  ],
};

/** Writes the conductor project's atlas, stamped so every view reads ok. */
export async function seedConductor(ops) {
  const p = { project: 'conductor' };
  await ops.putElements({ ...p, elements: ELEMENTS }, {});
  await ops.putView({ ...p, view: SYSTEM_MAP }, {});
  await ops.putView({ ...p, view: SESSION_FLOW }, {});
  await ops.check({ ...p, stamp: true }, {});
}
