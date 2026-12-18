// Regression test for session ownership in Workspace File Curator.
// Run with: node test/ownership.test.mjs
//
// Covers the case from the real bug: a session built a report with a script
// and published it via `present`; workspace/changes only knew the script, so
// the delivered report was absent from "This session". Also guards against
// re-introducing the old read/grep attribution leak.
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { apply } from '../index.js';

const SID = 'session-test-owner';
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'wfc-ownership-'));
const relFiles = [
  'reports/final.html', 'reports/also-presented.html', 'scripts/generator.mjs',
  'scripts/relative.mjs', 'scripts/edit-fallback.mjs', 'docs/edited.md',
  'patch/a.txt', 'patch/moved.txt', 'from-wc.txt', 'failed/not-written.md',
  'unrelated/other.txt', 'notes/read-only.txt',
];
for (const rel of relFiles) {
  await fs.mkdir(path.dirname(path.join(root, rel)), { recursive: true });
  await fs.writeFile(path.join(root, rel), rel, 'utf8');
}
const abs = (rel) => path.join(root, rel);
const calls = [];
let seq = 0;
function addCall(name, args, resultMeta, opts = {}) {
  const id = `call-${++seq}`;
  calls.push({ type: 'tool/call', seq: seq++, time: 1, data: { turn: 1, step: 1, callId: id, name, arguments: JSON.stringify(args) } });
  calls.push({
    type: 'tool/result', seq: seq++, time: 1,
    data: {
      turn: 1, step: 1,
      message: { role: 'tool', toolCallId: id, content: [], isError: !!opts.isError },
      meta: resultMeta || {},
    },
  });
  calls.push(...(opts.extra || []));
}
const state = { events: [] };
addCall('write', { file_path: abs('scripts/generator.mjs'), content: '// script' }, { operation: 'create', path: abs('scripts/generator.mjs') });
addCall('write', { file_path: abs('scripts/relative.mjs'), content: '// script' }, { operation: 'create', path: 'scripts/relative.mjs' });
addCall('edit', { file_path: abs('docs/edited.md'), old_string: 'x', new_string: 'y' }, { path: abs('docs/edited.md') });
addCall('apply_patch', { input: '*** Update File: patch/a.txt' }, { diffs: [{ path: abs('patch/a.txt') }, { path: abs('patch/moved.txt') }] });
// A successful edit whose host metadata has no path yet: args.file_path is the fallback.
addCall('edit', { file_path: abs('scripts/edit-fallback.mjs'), old_string: 'x', new_string: 'y' }, {});
// Failed mutations are not ownership evidence.
addCall('write', { file_path: abs('failed/not-written.md') }, { path: abs('failed/not-written.md') }, { isError: true });
addCall('read', { file_path: abs('notes/read-only.txt') }, { path: abs('notes/read-only.txt'), lines: ['secret'] });
addCall('grep', { path: root, pattern: 'x' }, { files: [{ path: abs('unrelated/other.txt') }] });
// A tool result can mention a path in plain output; it is not a write.
{
  const id = `call-${++seq}`;
  calls.push({ type: 'tool/call', seq: seq++, data: { turn: 1, step: 1, callId: id, name: 'pwsh', arguments: JSON.stringify({ command: 'echo unrelated/other.txt' }) } });
  calls.push({ type: 'tool/result', seq: seq++, data: { turn: 1, message: { role: 'tool', toolCallId: id, isError: false, content: [{ type: 'text', text: 'unrelated/other.txt' }] }, meta: { cwd: root } } });
}
// The host's publication record is authoritative for deliverables.
calls.push({ type: 'deliverables/presented', seq: seq++, data: { turn: 1, callId: 'old-call', files: [{ path: abs('reports/final.html'), description: 'final report' }] } });
// Fallback for streams with present call but no publication event yet.
addCall('present', { files: [{ path: abs('reports/also-presented.html'), description: 'another report' }] }, {});
// A deliverable outside the workspace is not a workspace-owned file.
calls.push({ type: 'deliverables/presented', seq: seq++, data: { files: [{ path: path.join(os.tmpdir(), 'outside-workspace-file.html') }] } });
state.events = [
  { type: 'workspace/changes', seq: 0, time: 1, data: { turn: 1 } },
  ...calls,
];
// The real report was absent from the change summary; only an ordinary file is listed there.
const wc = { summary() { return { files: [{ path: 'from-wc.txt' }] }; } };
const routes = [];
const disposers = [];
const ctx = {
  webServer: { register(route) { routes.push(route); return () => {}; } },
  sessions: { get(id) { return id === SID ? { header: { cwd: root }, snapshotEvents: () => state.events } : undefined; } },
  connection: {},
  get(name) { if (name === 'workspaceChanges') return wc; return undefined; },
  effect(fn) { const d = fn(); if (typeof d === 'function') disposers.push(d); return d; },
};
apply(ctx);
assert.equal(routes.length, 1, 'host route registered');
const route = routes[0];

async function tree(scope = 'session') {
  const body = JSON.stringify({ sessionId: SID, scope });
  const req = {
    method: 'POST', url: '/wfc-api?method=tree', headers: {},
    async *[Symbol.asyncIterator]() { yield Buffer.from(body, 'utf8'); },
  };
  let resolveBody;
  const done = new Promise((resolve) => { resolveBody = resolve; });
  const res = {
    writeHead() {},
    end(buf) { resolveBody(JSON.parse(buf.toString('utf8'))); },
  };
  await route.handler(req, res, {});
  return done;
}

try {
  const first = await tree();
  assert.equal(first.ok, true, `tree ok: ${first.error || ''}`);
  const owned = new Set(first.files.map((f) => f.path.replace(/\\/g, '/')));
  const expected = [
    'from-wc.txt', 'scripts/generator.mjs', 'scripts/relative.mjs',
    'scripts/edit-fallback.mjs', 'docs/edited.md', 'patch/a.txt', 'patch/moved.txt',
    'reports/final.html', 'reports/also-presented.html',
  ];
  for (const rel of expected) assert.ok(owned.has(rel), `session should own ${rel}`);
  for (const rel of ['failed/not-written.md', 'unrelated/other.txt', 'notes/read-only.txt']) {
    assert.ok(!owned.has(rel), `session must not own ${rel}`);
  }
  assert.ok(first.files.some((f) => f.path === 'reports/final.html' && f.human === true), 'report classified as human output');
  const meta = JSON.parse(await fs.readFile(path.join(root, '.dsh-file-curator', 'meta.json'), 'utf8'));
  for (const rel of expected) assert.ok(meta.files[rel].producedBy.includes(SID), `persisted ${rel}`);
  for (const rel of ['failed/not-written.md', 'unrelated/other.txt', 'notes/read-only.txt']) {
    assert.ok(!(meta.files[rel]?.producedBy || []).includes(SID), `not persisted ${rel}`);
  }
  // Cold/second call with no events still scopes the session from meta.json.
  state.events = [];
  const second = await tree();
  assert.equal(second.ok, true);
  const again = new Set(second.files.map((f) => f.path.replace(/\\/g, '/')));
  for (const rel of expected) assert.ok(again.has(rel), `persisted session scope ${rel}`);
  // Whole workspace lists everything, including unowned files.
  const ws = await tree('workspace');
  assert.equal(ws.ok, true);
  assert.ok(ws.files.some((f) => f.path === 'unrelated/other.txt'));
  console.log(`ownership regression: PASS (${expected.length} owned files, ${first.files.length} session rows, ${ws.files.length} workspace rows)`);
} finally {
  for (const d of disposers) { try { d(); } catch {} }
  await fs.rm(root, { recursive: true, force: true });
}
