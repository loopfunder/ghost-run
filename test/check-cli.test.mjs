// Exercise the unchanged gate decision, run CLI and final verdict without a
// Git subprocess. The retained Git fixture suite covers the real plumbing.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, symlinkSync, truncateSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { readRunFile } from '../tools/desk-check/run.mjs';
import { evaluateGate } from '../tools/desk-check/gate.mjs';
import { loadProject } from '../tools/desk-check/lib/common.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const project = loadProject(join(root, 'desk/project.json'));
const bytes = readFileSync(join(root, 'runs/g001.json'));
const original = JSON.parse(bytes);
const duplicate = { ...original, id: 'g004', title: 'Renamed Run' };
const copy = (value) => Buffer.from(JSON.stringify(value));
const exec = (program, args) => spawnSync(process.execPath, [join(root, 'tools/desk-check', program), ...args], {
  cwd: root, env: { PATH: process.env.PATH }, encoding: 'utf8',
});

test('gated run and final verdict rely on fixed base course, item and copy paths', () => {
  const scratch = mkdtempSync(join(tmpdir(), 'ghost-cli-'));
  const base = join(scratch, 'base-runs');
  mkdirSync(base);
  const gatePath = join(scratch, 'gate.json');
  const path = 'runs/g004.json';
  function stage(input) {
    const gate = evaluateGate({
      project, nameStatus: `A\0${path}\0`, title: 'g004',
      git: { entryAt: () => ({ mode: '100644', type: 'blob', oid: 'blob' }), existsOnBase: () => false, size: () => input.length, read: () => input },
    });
    assert.equal(gate.ok, true, gate.reason);
    writeFileSync(gatePath, JSON.stringify({ kind: gate.kind, item_id: gate.itemId, path: gate.path, file: 'submission.json' }));
    writeFileSync(join(scratch, 'submission.json'), gate.bytes);
    const run = exec('run.mjs', ['--gate', gatePath, '--existing', base, '--specs', join(root, 'desk/items'), '--out', scratch]);
    const final = exec('final.mjs', ['--stage', 'run', '--out', scratch]);
    assert.equal(run.status, final.status, run.stderr + final.stderr);
    return run;
  }
  try {
    const witness = JSON.parse(readFileSync(join(root,'runs/g034.json')));
    const good = stage(copy({...witness,id:'g004'}));
    assert.equal(good.status, 0, good.stdout);
    assert.match(good.stdout, /^ACCEPTED: g004 \(switchyard, 216 ticks, target \d+, \d+ pairs\)/);
    writeFileSync(join(base, 'g001.json'), bytes);
    const copied = stage(copy(duplicate));
    assert.equal(copied.status, 1);
    assert.match(copied.stdout, /g001\.json has the same decoded inputs/);
    const courseSwap = stage(copy({ ...duplicate, course: 'viaduct' }));
    assert.equal(courseSwap.status, 1);
    assert.match(courseSwap.stdout, /course must be switchyard/);

    writeFileSync(join(base, 'g001.json'), 'broken');
    assert.match(stage(copy(duplicate)).stdout, /invalid base run/);
    writeFileSync(gatePath, JSON.stringify({ kind: 'remove', path, item_id: 'g004' }));
    rmSync(join(scratch, 'submission.json'));
    assert.equal(exec('run.mjs', ['--gate', gatePath, '--out', scratch]).status, 0);
    assert.equal(exec('final.mjs', ['--stage', 'run', '--out', scratch]).status, 0);
    assert.equal(exec('final.mjs', ['--stage', 'gate', '--out', scratch]).status, 1);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

function copyChecker(scratch) {
  mkdirSync(join(scratch, 'runs'));
  for (const path of ['package.json', 'src/engine.js', 'tools/desk-check/run.mjs',
    'tools/desk-check/retired-flights.mjs', 'src/flight.js','src/race.js', 'tools/desk-check/local.mjs', 'tools/desk-check/template-check.mjs',
    'tools/desk-check/lib/strict-json.mjs', 'tools/desk-check/lib/common.mjs',
    'courses/switchyard.json', 'desk/project.json', 'desk/items/g001.json']) {
    mkdirSync(dirname(join(scratch, path)), { recursive: true });
    copyFileSync(join(root, path), join(scratch, path));
  }
}

test('local slot CLI enforces regular data-file mode and a bounded byte read', () => {
  const scratch = mkdtempSync(join(tmpdir(), 'ghost-local-'));
  const slot = join(scratch, 'runs/g001.json');
  try {
    copyChecker(scratch);
    const check = () => spawnSync(process.execPath, ['tools/desk-check/local.mjs', 'runs/g001.json'], {
      cwd: scratch, encoding: 'utf8', timeout: 20_000,
    });
    const trial = JSON.parse(readFileSync(join(root,'runs/g034.json')));
    writeFileSync(slot, copy({...trial,id:'g001'}), { mode: 0o644 });
    assert.equal(check().status, 0);
    chmodSync(slot, 0o755);
    const mode = check();
    assert.equal(mode.status, 1);
    assert.match(mode.stdout, /REJECTED: .*executable/);
    chmodSync(slot, 0o644);
    truncateSync(slot, 64 * 1024 * 1024);
    assert.equal(readRunFile(slot).length, 4097);
    const oversized = check();
    assert.equal(oversized.status, 1);
    assert.match(oversized.stdout, /REJECTED: too large to verify/);
    rmSync(slot);
    symlinkSync(join(root, 'runs/g001.json'), slot);
    const link = check();
    assert.equal(link.status, 1);
    assert.match(link.stdout, /REJECTED: .*symlink/);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

test('a full-size replay against 32 full-size base tapes completes within 20 seconds', t => {
  const scratch = mkdtempSync(join(tmpdir(), 'ghost-budget-'));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  copyChecker(scratch);
  const course = {
    id: 'switchyard', finish: 2048,
    spans: Array.from({ length: 64 }, (_, i) => [2 + 3 * i, 3 + 3 * i, 'beam', 28]),
  };
  writeFileSync(join(scratch, 'courses/switchyard.json'), JSON.stringify(course));
  const spec = { quality: {flights:0, peaks:0, widths:0, crossingPeaks:0, samples:0}, course: course.id, target_ticks: 900, max_input_ticks: 900 };
  writeFileSync(join(scratch, 'desk/items/g033.json'), JSON.stringify({
    item_id: 'g033', slot_path: 'runs/g033.json', spec,
  }));
  for (let n = 1; n <= 33; n++) {
    const id = 'g' + String(n).padStart(3, '0');
    const tape = Array.from({ length: 360 }, (_, i) => [i < 62 ? 1 : 0, i < 180 ? 2 : 3]);
    tape[200 + n][0] = 2;
    const json = JSON.stringify({ id, title: 'Pace', course: course.id, tape }).padEnd(4096);
    writeFileSync(join(scratch, 'runs', id + '.json'), json);
  }
  const durations = [];
  for (let i = 0; i < 5; i++) {
    const start = performance.now();
    const cli = spawnSync(process.execPath, ['tools/desk-check/local.mjs', 'runs/g033.json'], {
      cwd: scratch, encoding: 'utf8', timeout: 20_000,
    });
    durations.push(Math.round(performance.now() - start));
    assert.ifError(cli.error);
    assert.equal(cli.status, 0, cli.stdout + cli.stderr);
    assert.match(cli.stdout, /ACCEPTED: g033 \(switchyard, 900 ticks, target 900, 360 pairs\)/);
  }
  t.diagnostic('Fresh-process elapsed milliseconds: ' + durations.join(', '));
});

test('the checker compares decoded buttons across courses in the base catalog', t => {
  const scratch = mkdtempSync(join(tmpdir(), 'ghost-courses-'));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  copyChecker(scratch);
  for (const [id, course] of [['g001', 'switchyard'], ['g002', 'viaduct']]) {
    writeFileSync(join(scratch, 'courses', course + '.json'), JSON.stringify({ id: course, finish: 16, spans: [] }));
    writeFileSync(join(scratch, 'desk/items', id + '.json'), JSON.stringify({
      item_id: id, slot_path: 'runs/' + id + '.json',
      spec: { quality: {flights:0, peaks:0, widths:0, crossingPeaks:0, samples:0}, course, target_ticks: 4, max_input_ticks: 4 },
    }));
    writeFileSync(join(scratch, 'runs', id + '.json'), JSON.stringify({
      id, course, title: id, tape: id === 'g001' ? [[1, 4]] : [[1, 2], [1, 2]],
    }));
  }
  const cli = spawnSync(process.execPath, ['tools/desk-check/local.mjs', 'runs/g002.json'], {
    cwd: scratch, encoding: 'utf8', timeout: 20_000,
  });
  assert.equal(cli.status, 1);
  assert.match(cli.stdout, /REJECTED: runs\/g001\.json has the same decoded inputs/);
});
