import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveTarget } from '../src/target.js';
import { fakeCc } from './_fakeCc.js';

// Which atlas a call lands in: an agent in a worktree writes its own checkout's atlas; a conductor must name the project.

async function cc(t, instances = []) {
  const fake = await fakeCc({ projects: {} });
  fake.state.instances = instances;
  t.after(() => fake.close());
  return fake;
}
const worker = { sessionId: 's-1', project: 'app', worktree: { worktreeName: 'feat', branch: 'code-conductor/feat' }, status: 'idle' };
const mainSession = { sessionId: 's-2', project: 'app', worktree: null, status: 'idle' };
const conductor = { sessionId: 's-c', project: '.conduct', worktree: null, status: 'idle' };

test('explicit project and worktree win', async (t) => {
  const fake = await cc(t, [worker]);
  assert.deepEqual(await resolveTarget({ project: 'other', worktree: 'w' }, { sessionId: 's-1', project: 'app' }, { ccUrl: fake.url }), { scope: 'project', project: 'other', worktree: 'w' });
});

test('a session in a worktree targets that worktree', async (t) => {
  const fake = await cc(t, [worker]);
  assert.deepEqual(await resolveTarget({}, { sessionId: 's-1', project: 'app' }, { ccUrl: fake.url }), { scope: 'project', project: 'app', worktree: 'feat' });
});

test('an explicit project equal to the caller’s keeps the caller’s worktree; another project is its main checkout', async (t) => {
  const fake = await cc(t, [worker]);
  assert.deepEqual(await resolveTarget({ project: 'app' }, { sessionId: 's-1' }, { ccUrl: fake.url }), { scope: 'project', project: 'app', worktree: 'feat' });
  assert.deepEqual(await resolveTarget({ project: 'lib' }, { sessionId: 's-1' }, { ccUrl: fake.url }), { scope: 'project', project: 'lib', worktree: null });
});

test('a main-checkout session, and a caller with only a project', async (t) => {
  const fake = await cc(t, [mainSession]);
  assert.deepEqual(await resolveTarget({}, { sessionId: 's-2' }, { ccUrl: fake.url }), { scope: 'project', project: 'app', worktree: null });
  assert.deepEqual(await resolveTarget({}, { sessionId: 'gone', project: 'app' }, { ccUrl: fake.url }), { scope: 'project', project: 'app', worktree: null });
});

test('a conductor, or nobody, without a project is PROJECT_REQUIRED', async (t) => {
  const fake = await cc(t, [conductor]);
  await assert.rejects(resolveTarget({}, { sessionId: 's-c', project: '.conduct' }, { ccUrl: fake.url }), { code: 'PROJECT_REQUIRED' });
  await assert.rejects(resolveTarget({}, {}, { ccUrl: fake.url }), { code: 'PROJECT_REQUIRED' });
  assert.deepEqual(await resolveTarget({ project: 'app' }, { sessionId: 's-c' }, { ccUrl: fake.url }), { scope: 'project', project: 'app', worktree: null });
});

test('a worktree without a project applies to the caller’s project', async (t) => {
  const fake = await cc(t, [worker, mainSession]);
  assert.deepEqual(await resolveTarget({ worktree: 'other' }, { sessionId: 's-1' }, { ccUrl: fake.url }), { scope: 'project', project: 'app', worktree: 'other' });
  assert.deepEqual(await resolveTarget({ worktree: 'other' }, { sessionId: 's-2' }, { ccUrl: fake.url }), { scope: 'project', project: 'app', worktree: 'other' });
  assert.deepEqual(await resolveTarget({ worktree: 'other' }, { project: 'app' }, { ccUrl: fake.url }), { scope: 'project', project: 'app', worktree: 'other' });
});

test('the cross atlas takes no project', async (t) => {
  const fake = await cc(t);
  assert.deepEqual(await resolveTarget({ atlas: 'cross' }, { sessionId: 's-1' }, { ccUrl: fake.url }), { scope: 'cross', project: null, worktree: null });
  await assert.rejects(resolveTarget({ atlas: 'cross', project: 'app' }, {}, { ccUrl: fake.url }), { code: 'INVALID_ARGUMENT' });
});

test('cc down while looking up the session is CONDUCTOR_UNAVAILABLE', async (t) => {
  const fake = await cc(t);
  fake.state.instancesHook = () => ({ status: 500, body: { error: 'x' } });
  await assert.rejects(resolveTarget({}, { sessionId: 's-1' }, { ccUrl: fake.url }), { code: 'CONDUCTOR_UNAVAILABLE' });
  await assert.rejects(resolveTarget({}, { sessionId: 's-1' }, { ccUrl: null }), { code: 'CONDUCTOR_UNAVAILABLE' });
});

test('"@main" from a worktree session targets the main checkout of the session’s project', async (t) => {
  const fake = await cc(t, [worker]);
  assert.deepEqual(await resolveTarget({ worktree: '@main' }, { sessionId: 's-1', project: 'app' }, { ccUrl: fake.url }), { scope: 'project', project: 'app', worktree: null });
  assert.deepEqual(await resolveTarget({ worktree: '@main' }, { project: 'app' }, { ccUrl: fake.url }), { scope: 'project', project: 'app', worktree: null });
});

test('"@main" with an explicit project is that project’s main checkout, whatever the session', async (t) => {
  const fake = await cc(t, [worker]);
  assert.deepEqual(await resolveTarget({ project: 'app', worktree: '@main' }, { sessionId: 's-1' }, { ccUrl: fake.url }), { scope: 'project', project: 'app', worktree: null });
  assert.deepEqual(await resolveTarget({ project: 'lib', worktree: '@main' }, { sessionId: 's-1' }, { ccUrl: fake.url }), { scope: 'project', project: 'lib', worktree: null });
  await assert.rejects(resolveTarget({ atlas: 'cross', worktree: '@main' }, {}, { ccUrl: fake.url }), { code: 'INVALID_ARGUMENT' });
});

test('"@main" with an explicit project needs no session lookup: it resolves with no cc URL and with cc down', async () => {
  for (const ccUrl of [null, 'http://127.0.0.1:1']) {
    assert.deepEqual(await resolveTarget({ project: 'app', worktree: '@main' }, { sessionId: 's-1' }, { ccUrl }), { scope: 'project', project: 'app', worktree: null }, String(ccUrl));
  }
});
