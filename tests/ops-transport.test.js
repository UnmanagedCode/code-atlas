import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { exec } from '../src/cc/exec.js';
import { OPS_SCRIPT, opsInvocation, parseAtlasFrames, runOp } from '../src/store/opsScript.js';
import { fakeCc } from './_fakeCc.js';
import { mkTmp } from './_fixtures.js';

// How the helper reaches the target: on stdin behind a short bootstrap, never in argv or env.
const LIMITS = { timeoutMs: 20_000, maxOutputBytes: 1 << 20 };

async function targets(t) {
  const loc = mkTmp(t);
  const rem = mkTmp(t);
  const fake = await fakeCc({ projects: { loc: { dir: loc }, rem: { dir: rem, system: 'box' } } });
  t.after(() => fake.close());
  return [
    { fake, target: { project: 'loc', worktree: null }, dir: loc },
    { fake, target: { project: 'rem', worktree: null }, dir: rem },
  ];
}

test('runOp sends the ops script on stdin, never in argv or env', async (t) => {
  const payload = 'a\\b\nno trailing newline';
  for (const { fake, target, dir } of await targets(t)) {
    const before = fake.state.execCalls.length;
    await runOp(fake.url, target, 'read-atlas', ['1000'], LIMITS);
    await runOp(fake.url, target, 'write', ['elements/a.json'], { stdin: payload, ...LIMITS });
    const calls = fake.state.execCalls.slice(before);
    assert.equal(calls.length, 2);
    const [read, write] = calls;
    for (const [call, op, args, expected] of [
      [read, 'read-atlas', ['1000'], OPS_SCRIPT],
      [write, 'write', ['elements/a.json'], OPS_SCRIPT + payload],
    ]) {
      for (const a of call.argv) assert.ok(a.length <= 1024, `${target.project} ${op}: an argv element is ${a.length} chars`);
      for (const v of Object.values(call.env ?? {})) assert.ok(v.length <= 1024, `${target.project} ${op}: an env value is ${v.length} chars`);
      assert.deepEqual(call.argv.slice(-(args.length + 1)), [op, ...args]);
      assert.equal(Buffer.from(call.stdinB64 ?? '', 'base64').toString('utf8'), expected);
    }
    assert.equal(fs.readFileSync(path.join(dir, '.atlas/elements/a.json'), 'utf8'), payload);
  }
});

test('a script past Linux’s per-argument cap still arrives whole and runs, local and remote', async (t) => {
  // Over the 128 KiB MAX_ARG_STRLEN; the dispatcher sits on OPS_SCRIPT's last lines, so a working op ran the whole script.
  const big = `${Array.from({ length: 4000 }, (_, i) => `# ${String(i).padStart(48, 'x')}`).join('\n')}\n${OPS_SCRIPT}`;
  assert.ok(big.length > 128 * 1024);
  const payload = '{"id":"a"}\n';
  for (const { fake, target, dir } of await targets(t)) {
    const w = opsInvocation(big, 'write', ['elements/a.json'], payload);
    const wrote = await exec(fake.url, target, w.argv, { env: { LC_ALL: 'C' }, stdin: w.stdin, ...LIMITS });
    assert.equal(wrote.exitCode, 0, `${target.project}: ${wrote.stderr}`);
    assert.equal(fs.readFileSync(path.join(dir, '.atlas/elements/a.json'), 'utf8'), payload);
    const r = opsInvocation(big, 'read-atlas', ['1000']);
    const read = await exec(fake.url, target, r.argv, { env: { LC_ALL: 'C' }, stdin: r.stdin, ...LIMITS });
    assert.equal(read.exitCode, 0, `${target.project}: ${read.stderr}`);
    assert.deepEqual(parseAtlasFrames(read.stdout).files, [{ rel: 'elements/a.json', text: payload }]);
  }
});

test('a script cut short runs nothing and exits 70', (t) => {
  const dir = mkTmp(t);
  const { argv, stdin } = opsInvocation(OPS_SCRIPT, 'write', ['elements/a.json'], 'x');
  const r = spawnSync(argv[0], argv.slice(1), { cwd: dir, input: stdin.subarray(0, stdin.length >> 1), env: { ...process.env, LC_ALL: 'C' } });
  assert.equal(r.status, 70);
  assert.match(r.stderr.toString(), /arrived \d+ lines short/);
  assert.equal(fs.existsSync(path.join(dir, '.atlas')), false);
});

test('opsInvocation counts a script without a trailing newline', () => {
  const { argv, stdin } = opsInvocation('printf %s "$1"', 'x', []);
  const r = spawnSync(argv[0], argv.slice(1), { input: stdin });
  assert.equal(r.stdout.toString(), 'x');
});

test('the bootstrap keeps each script line’s leading and trailing whitespace', () => {
  // Pins `IFS=` on the bootstrap's `read -r`: without it read trims the line, which would corrupt here-doc bodies and multi-line strings.
  const { argv, stdin } = opsInvocation('printf "%s|" "  lead  "\ncat <<EOF\n   indented  \nEOF\n', 'x', []);
  const r = spawnSync(argv[0], argv.slice(1), { input: stdin });
  assert.equal(r.stdout.toString(), '  lead  |   indented  \n');
});

// Invariant: an exec cc never answers is the exec's TIMEOUT (the System behind it hangs), never CONDUCTOR_UNAVAILABLE,
// which stays for cc itself failing: a refused connection, a reply that is not JSON, no exec route.
test('an exec cc never answers is refused TIMEOUT; cc failing outright stays CONDUCTOR_UNAVAILABLE', async (t) => {
  const [{ fake, target }] = await targets(t);
  fake.state.execHook = () => 'hold';
  await assert.rejects(exec(fake.url, target, ['true'], { timeoutMs: 20, maxOutputBytes: 1024 }), { code: 'TIMEOUT', message: /loc/ });
  fake.state.execHook = () => ({ status: 502, raw: '<html>bad gateway</html>' });
  await assert.rejects(exec(fake.url, target, ['true'], LIMITS), { code: 'CONDUCTOR_UNAVAILABLE' });
  fake.state.execHook = () => ({ status: 404, body: {} });
  await assert.rejects(exec(fake.url, target, ['true'], LIMITS), { code: 'CONDUCTOR_UNAVAILABLE' });
  await assert.rejects(exec('http://127.0.0.1:1', target, ['true'], LIMITS), { code: 'CONDUCTOR_UNAVAILABLE' });
  await assert.rejects(exec(null, target, ['true'], LIMITS), { code: 'CONDUCTOR_UNAVAILABLE' });
});
