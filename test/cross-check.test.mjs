import assert from 'node:assert/strict';
import test from 'node:test';
import * as engine from '../src/engine.js';

import * as checker from '../tools/desk-check/run.mjs';

const flat = { id: 'test', finish: 16, spans: [] };
const sample = (tape, fields = {}) => ({ id: 'g004', title: 'Test Run', course: 'test', tape, ...fields });
const spec = { quality: {flights:0, peaks:0, widths:0, crossingPeaks:0, samples:0}, course: 'test', target_ticks: 8, max_input_ticks: 12 };
const judge = (data, { course = flat, limits = spec, existing = [] } = {}) => {
  assert.equal(typeof checker.checkRun, 'function', 'the replay checker must exist');
  const bytes = typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data);
  return checker.checkRun(bytes, { itemId: 'g004', spec: limits, course, existing });
};

// Reference uses raw intervals, an array of intermediate world positions, and
// fully decoded tape. It shares no collision, replay, schema or copy code.
function reference(course, buttons) {
  let x = 0, y = 0, speed = 0;
  const states = [{ x, y, vy: speed, tick: 0, status: 'running' }];
  const tileAt = (at) => course.spans.find(([left, right]) => left <= at && at < right)?.slice(2) ?? [];
  const solidAt = (at) => tileAt(at)[0] !== 'pit';
  for (const button of buttons) {
    const sprint = button === 1 || button === 3;
    const lift = button >= 2;
    if (solidAt(x) && y === 0 && speed === 0) {
      if (lift) {
        speed = 7;
        y = 7;
      }
    } else {
      speed -= lift ? 1 : 2;
      y += speed;
      if (solidAt(x) && y <= 0) {
        y = 0;
        speed = 0;
      }
    }

    const probes = Array.from({ length: 1 + (sprint ? 4 : 2) }, (_, offset) => x + offset);
    let status = 'running';
    for (const at of probes) {
      x = at;
      const [tile, height] = tileAt(at);
      if (y <= -18 || (solidAt(at) && y < 0) || (tile === 'barrier' && y < height)
        || (tile === 'beam' && y >= height)) {
        status = 'crashed';
        break;
      }
      if (x === course.finish) {
        status = 'finished';
        break;
      }
    }
    states.push({ x, y, vy: speed, tick: states.length, status });
    if (status !== 'running') break;
  }
  return states;
}

test('whole-number engine samples collision between tick endpoints and freezes at the first terminal state', () => {
  assert.equal(typeof engine.step, 'function', 'the shared integer step must exist');
  const course = engine.compileCourse({ ...flat, spans: [[2, 3, 'barrier', 1]] });
  const start = engine.startRun();
  const hit = engine.step(course, start, 1);
  assert.deepEqual(hit, { x: 2, y: 0, vy: 0, tick: 1, status: 'crashed' });
  assert.equal(engine.step(course, hit, 3), hit);
  assert.deepEqual(engine.step(course, start, 3), { x: 4, y: 7, vy: 7, tick: 1, status: 'running' });
  assert.deepEqual(start, { x: 0, y: 0, vy: 0, tick: 0, status: 'running' });
});

test('finish equality passes, a one-tick miss fails, and prefixes or suffixes fail', () => {
  assert.equal(judge(sample([[1, 4]])).stats.ticks, 4);
  assert.equal(judge(sample([[0, 8]])).ok, true);
  assert.match(judge(sample([[0, 8]]), { limits: { ...spec, target_ticks: 7 } }).reason, /8 ticks.*7/);
  assert.match(judge(sample([[0, 7]])).reason, /ends before/);
  assert.match(judge(sample([[1, 5]])).reason, /ends on tick 5.*finish on tick 4/);
  assert.match(judge(sample([[0, 13]])).reason, /too large to verify.*12/);
});

test('hand-made malformed files fail closed with actionable errors', () => {
  const good = JSON.stringify(sample([[1, 4]]));
  const cases = [
    ['', /empty/],
    [good + ' '.repeat(4096), /too large to verify.*4096/],
    [Buffer.from([0xef, 0xbb, 0xbf, 123]), /byte order mark/],
    [Buffer.from([0xc0, 0xaf]), /UTF-8/],
    ['{\u0000}', /NUL/],
    ['{} trailing', /trailing/],
    ['{', /JSON/],
    ['null', /JSON object/],
    ['[[]]', /JSON object/],
    ['[[[[[]]]]]', /nesting/],
    [good.replace('"title":', '"ti\\u0074le":"Fake","title":'), /duplicate key/],
    [good.replace('"title":', '"__proto__":0,"title":'), /forbidden key/],
    [good.replace('"title":', '"constructor":0,"title":'), /forbidden key/],
    [good.replace('"title":', '"prototype":0,"title":'), /forbidden key/],
    [good.replace('"title":"Test Run",', ''), /fields/],
    [JSON.stringify(sample([[1, 4]], { target_ticks: 900 })), /fields/],
    [JSON.stringify(sample([[1, 4]], { id: 'g005' })), /id must be g004/],
    [JSON.stringify(sample([[1, 4]], { course: 'wrong' })), /course must be test/],
    [JSON.stringify(sample([[1, 4]], { course: '../test' })), /lowercase course id/],
    [JSON.stringify(sample([[1, 4]], { title: ' ' })), /title/],
    [JSON.stringify(sample([[1, 4]], { title: 'x'.repeat(61) })), /title/],
    [JSON.stringify(sample([[1, 4]], { title: '<script>' })), /title/],
    [JSON.stringify(sample([[1, 4]], { title: 'Hidden\u202e' })), /title/],
    [JSON.stringify(sample([[1, 4]], { title: 'Line\n' })), /title/],
    [JSON.stringify(sample([[1, 4]], { title: 3 })), /title/],
    [JSON.stringify(sample(null)), /tape must/],
    [JSON.stringify(sample([])), /tape must/],
    [JSON.stringify(sample(Array.from({ length: 361 }, () => [1, 1]))), /too large to verify.*360/],
    [JSON.stringify(sample([[1, 2, 4]])), /pair/],
    [JSON.stringify(sample(['14'])), /pair/],
    [JSON.stringify(sample([[true, 4]])), /mask/],
    [JSON.stringify(sample([[4, 4]])), /mask/],
    [JSON.stringify(sample([[1, '4']])), /count/],
    [JSON.stringify(sample([[1, 0]])), /count/],
    [JSON.stringify(sample([[1, 901]])), /too large to verify.*900/],
    [good.replace('[1,4]', '[1,-4]'), /unsigned integer/],
    [good.replace('[1,4]', '[1,4.00000000000000001]'), /unsigned integer/],
    [good.replace('[1,4]', '[1e0,4]'), /unsigned integer/],
    [good.replace('[1,4]', '[1,1e400]'), /unsigned integer/],
    [good.replace('[1,4]', '[1,9007199254740993]'), /safe integer/],
  ];
  for (const [data, reason] of cases) {
    const result = judge(data);
    assert.equal(result.ok, false, String(data));
    assert.match(result.reason, reason, String(data));
  }
});

test('resegmentation, whitespace and retitling cannot disguise the same decoded inputs', () => {
  const key = checker.tapeKey([[1, 4]]);
  const existing = [{ name: 'g001.json', key }];
  assert.equal(checker.tapeKey([[1, 2], [1, 1], [1, 1]]), key);
  assert.match(judge(JSON.stringify(sample([[1, 2], [1, 2]], { title: 'Different Name' }), null, 2), { existing }).reason, /runs\/g001\.json.*same decoded/);
  assert.equal(judge(sample([[3, 1], [1, 3]]), { existing }).ok, true);
});

test('pit sides, floor equality, beam edges and fatal fall cannot be skipped', () => {
  const scenarios = [
    [[[2, 6, 'barrier', 7]], [3, 1, 1, 1], 'finished'],
    [[[2, 6, 'barrier', 8]], [3, 1, 1, 1], 'crashed'],
    [[[2, 3, 'beam', 7]], [3, 1, 1, 1], 'crashed'],
    [[[2, 3, 'beam', 8]], [3, 1, 1, 1], 'finished'],
    [[[2, 6, 'pit']], [1, 1, 1, 1], 'crashed'],
    [[[2, 14, 'pit']], [0, 0, 0, 0, 0, 0, 0, 0], 'crashed'],
    [[[2, 14, 'pit']], [3, 3, 3, 3], 'finished'],
    [[[2, 3, 'pit']], [1, 1, 1, 1], 'finished'],
  ];
  for (const [spans, inputs, status] of scenarios) {
    const course = { ...flat, spans };
    const expected = reference(course, inputs).at(-1);
    assert.equal(expected.status, status);
    const result = judge(sample(inputs.map((button) => [button, 1])), { course });
    assert.equal(result.ok, status === 'finished', JSON.stringify([spans, inputs]));
    if (status === 'crashed') assert.match(result.reason, new RegExp(`crashed on tick ${expected.tick}`));
  }
});

let entropy = 20261201;
function pick(max) {
  entropy ^= entropy << 13;
  entropy ^= entropy >>> 17;
  entropy ^= entropy << 5;
  return (entropy >>> 0) % max;
}

test('1,200 generated small courses and tapes agree on every state and on exact acceptance', () => {
  const counts = { pass: 0, crash: 0, suffix: 0, short: 0, slow: 0 };
  for (let i = 0; i < 1200; i++) {
    const finish = 12 + pick(46);
    const spans = [];
    for (let x = 2 + pick(5); x < finish - 1;) {
      const end = Math.min(finish, x + 1 + pick(9));
      const type = ['pit', 'barrier', 'beam'][pick(3)];
      spans.push(type === 'pit' ? [x, end, type] : [x, end, type, 1 + pick(26)]);
      x = end + 2 + pick(20);
    }
    if (i % 4 === 0) spans.length = 0;
    const course = { ...flat, finish, spans };
    let buttons = Array.from({ length: 1 + pick(25) }, () => pick(4));
    let states = reference(course, buttons);
    const last = states.at(-1);
    if (i % 2 === 0 && last.status === 'finished') {
      buttons = buttons.slice(0, last.tick);
      states = reference(course, buttons);
    }
    const target = i % 3 === 0 ? 1 + pick(22) : 25;
    const outcome = last.status === 'crashed' ? 'crash'
      : last.status !== 'finished' ? 'short'
      : last.tick !== buttons.length ? 'suffix'
      : last.tick > target ? 'slow' : 'pass';
    counts[outcome]++;

    const runtime = engine.compileCourse(course);
    let state = engine.startRun();
    for (const expected of states.slice(1)) {
      state = engine.step(runtime, state, buttons[expected.tick - 1]);
      assert.deepEqual(state, expected, `state in generated case ${i}`);
    }
    const tape = buttons.map((button) => [button, 1]);
    const got = judge(sample(tape), { course, limits: { ...spec, target_ticks: target, max_input_ticks: 25 } });
    assert.equal(got.ok, outcome === 'pass', `case ${i} (${outcome}): ${got.reason}`);
    if (got.ok) assert.equal(got.stats.ticks, last.tick);
  }
  for (const [outcome, count] of Object.entries(counts)) assert.ok(count >= 20, `${outcome}: only ${count}`);
});

test('accepts exactly 4,096 bytes, 360 pairs and 900 ticks including a finish on the budget edge', () => {
  const course = { ...flat, finish: 1800 };
  const limits = { ...spec, target_ticks: 900, max_input_ticks: 900 };
  const tape = Array.from({ length: 360 }, (_, i) => [i % 2 === 0 ? 0 : 2, i < 180 ? 3 : 2]);
  const json = JSON.stringify(sample(tape)).padEnd(4096);
  assert.equal(judge(json, { course, limits }).stats.ticks, 900);
  const outcomes = [
    [json + ' ', /4096/],
    [sample([[0, 540], [2, 361]]), /900/],
    [sample([...tape.slice(0, -1), [2, 1], [2, 1]]), /360/],
  ];
  for (const [data, reason] of outcomes) assert.match(judge(data, { course, limits }).reason, reason);
});

test('invalid base course geometry and limits cannot result in an accepted verdict', () => {
  for (const patch of [
    { finish: 9000 }, { finish: 3 }, { spans: null }, { spans: Array(65).fill([2, 3, 'pit']) },
    { spans: [[3, 7, 'pit'], [5, 8, 'pit']] }, { spans: [[0, 2, 'pit']] },
    { spans: [[15, 17, 'pit']] }, { spans: [[2, 4, 'barrier', 29]] }, { spans: [[2, 4, 'beam', 0]] },
    { spans: [[2, 4, 'gravel']] }, { spans: [{ start: 2, end: 4 }] },
  ]) assert.match(judge(sample([[1, 4]]), { course: { ...flat, ...patch } }).reason, /invalid base course/);
  assert.match(judge(sample([[1, 4]]), { course: { ...flat, id: 'other' } }).reason, /base course does not match/);
  for (const patch of [{ course: '../test' }, { target_ticks: 0 }, { target_ticks: 13 }, { max_input_ticks: 901 }, { speed: 4 }]) {
    assert.match(judge(sample([[1, 4]]), { limits: { ...spec, ...patch } }).reason, /base item spec/);
  }
});
