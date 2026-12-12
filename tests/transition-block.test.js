import assert from 'node:assert/strict';
import test from 'node:test';
import { BLOCK_INFO, blockBodies, parseBlocks } from '../src/model/transitionBlock.js';

const BLOCK = { id: 'retry', title: 'Retry', calls: [{ tool: 'put_elements', elements: [{ id: 'q', kind: 'queue', name: 'Q' }] }] };
const fenced = (b, fence = '```') => `${fence}${BLOCK_INFO}\n${JSON.stringify(b, null, 2)}\n${fence}`;
const plan = (...blocks) => ['# Plan', 'Some prose.', '```json\n{"not": "ours"}\n```', ...blocks, 'More prose.'].join('\n\n');

// Invariant: a plan's atlas-transition fences are its blocks, whatever else it fences; a bare JSON text is one block.
test('blockBodies finds atlas-transition fences only, tilde and longer fences included, or a bare block', () => {
  assert.equal(blockBodies(plan(fenced(BLOCK))).length, 1);
  assert.equal(blockBodies(plan(fenced(BLOCK, '~~~~'))).length, 1);
  const nested = `\`\`\`\`${BLOCK_INFO}\n{"id": "a", "title": "\`\`\` inside"}\n\`\`\`\``;
  assert.deepEqual(blockBodies(nested), ['{"id": "a", "title": "``` inside"}'], 'a shorter run inside does not close the fence');
  assert.deepEqual(blockBodies(JSON.stringify(BLOCK)), [JSON.stringify(BLOCK)]);
  assert.deepEqual(blockBodies('# just prose'), []);
  assert.deepEqual(blockBodies('```json\n{"id": "x"}\n```'), [], 'another fence is not a block, and the text is not bare JSON');
});

// Invariant: import accepts exactly the documented block, and every refusal names the block ids it found.
test('parseBlocks: one block; several need an id; each malformed block is refused with the ids found', () => {
  assert.deepEqual(parseBlocks(plan(fenced(BLOCK))), { block: BLOCK, blocks: ['retry'] });
  assert.deepEqual(parseBlocks(JSON.stringify(BLOCK)).block, BLOCK, 'a bare block');
  const two = plan(fenced(BLOCK), fenced({ ...BLOCK, id: 'other' }));
  assert.deepEqual(parseBlocks(two), { error: parseBlocks(two).error, blocks: ['retry', 'other'] });
  assert.match(parseBlocks(two).error, /2 atlas-transition blocks.*id/);
  assert.equal(parseBlocks(two, 'other').block.id, 'other');
  assert.match(parseBlocks(two, 'nope').error, /no atlas-transition block with id 'nope'/);
  assert.deepEqual(parseBlocks('# no block here'), { error: parseBlocks('# no block here').error, blocks: [] });
  const bad = parseBlocks(`\`\`\`${BLOCK_INFO}\n{"id": "x",\n\`\`\``);
  assert.match(bad.error, /not valid JSON/);
  assert.deepEqual(bad.blocks, [null], 'an unreadable block counts, without an id');
  const refused = {
    'an unknown tool': { ...BLOCK, calls: [{ tool: 'render_view', view: 'v' }] },
    'a target argument': { ...BLOCK, calls: [{ tool: 'delete', views: ['v'], project: 'other' }] },
    'a transition argument': { ...BLOCK, calls: [{ tool: 'delete', views: ['v'], transition: 'retry' }] },
    'an argument the tool does not take': { ...BLOCK, calls: [{ tool: 'put_elements', elements: [], verbose: true }] },
    'links outside the cross atlas': { ...BLOCK, links: { shop: {} } },
    'an unknown key': { ...BLOCK, steps: [] },
    'no title': { id: 'retry', calls: [] },
    'no calls': { id: 'retry', title: 'Retry' },
    'a bad id': { ...BLOCK, id: 'Retry' },
    'a bad scope': { ...BLOCK, atlas: 'global' },
  };
  for (const [why, b] of Object.entries(refused)) {
    const r = parseBlocks(fenced(b));
    assert.ok(r.error && !r.block, why);
    assert.deepEqual(r.blocks, [typeof b.id === 'string' ? b.id : null], why);
  }
  assert.ok(parseBlocks(fenced({ ...BLOCK, atlas: 'cross', links: { shop: { worktree: 'w' } } })).block, 'links in a cross block');
});
