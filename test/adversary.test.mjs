// Independent model from docs/FORMAT.md. Geometry is evaluated as intersections
// with half-open intervals; there is no production engine or column map here.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { checkRun, parseRun } from '../tools/desk-check/run.mjs';

function judge(course, buttons, target, inputLimit, previous = []) {
  let x = 0, y = 0, velocity = 0;
  const outcome = (kind, tick) => ({ kind, tick, x });
  if (buttons.length > inputLimit) return outcome('input', 0);
  for (const [index, button] of buttons.entries()) {
    const jumping = button >= 2;
    const inPit = course.spans.some(([a, b, type]) => type === 'pit' && a <= x && x < b);
    if (!inPit && y === 0 && velocity === 0) velocity = jumping ? 7 : 0;
    else velocity -= jumping ? 1 : 2;
    y += velocity;
    if (!inPit && y <= 0) y = velocity = 0;

    const end = Math.min(course.finish, x + [2, 4, 2, 4][button]);
    let firstHit = Infinity;
    if (y <= -18) firstHit = x;
    else if (y < 0) {
      // Only a continuous stretch of pit can be crossed below grade.
      let firstSolid = x;
      for (const [a, b, type] of course.spans) {
        if (type === 'pit' && a <= firstSolid && firstSolid < b) firstSolid = b;
      }
      firstHit = firstSolid;
    } else {
      for (const [a, b, type, height] of course.spans) {
        if (b <= x || a > end) continue;
        if ((type === 'beam' && y >= height) || (type === 'barrier' && y < height)) {
          firstHit = Math.min(firstHit, Math.max(x, a));
        }
      }
    }
    const tick = index + 1;
    if (firstHit <= end) {
      x = firstHit;
      return outcome('crash', tick);
    }
    x = end;
    if (x !== course.finish) continue;
    if (tick < buttons.length) return outcome('trailing', tick);
    if (tick > target) return outcome('late', tick);
    const copy = previous.some(tape => tape.length === tick && tape.every((mask, i) => mask === buttons[i]));
    return outcome(copy ? 'copy' : 'accepted', tick);
  }
  return outcome('short', buttons.length);
}

function encode(buttons) {
  const pairs = [];
  for (const mask of buttons) {
    if (pairs.at(-1)?.[0] === mask) pairs.at(-1)[1]++;
    else pairs.push([mask, 1]);
  }
  return pairs;
}

test('independent interval oracle agrees on 1800 generated course and tape judgements', t => {
  let seed = 413997;
  function choose(limit) {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return Math.floor((seed / 2 ** 32) * limit);
  }
  const counts = {};
  for (let n = 0; n < 1800; n++) {
    const buttons = Array.from({ length: 6 + choose(85) }, () => choose(4));
    // Anchor the finish to independently summed travel. Offsets create both
    // incomplete tapes and early finishes, including odd finish coordinates.
    const travel = buttons.reduce((sum, mask) => sum + (mask % 2 ? 4 : 2), 0);
    const finish = travel + [0, -1, 0, 2, -5][n % 5];
    const course = { id: 'switchyard', finish, spans: [] };
    if (n % 3 !== 0) {
      for (let a = 2 + choose(12); a < finish; ) {
        const b = Math.min(finish, a + 1 + choose(24));
        const type = ['pit', 'beam', 'barrier'][choose(3)];
        course.spans.push(type === 'pit' ? [a, b, type] : [a, b, type, 1 + choose(28)]);
        a = b + choose(18);
      }
    }
    const limit = buttons.length + (n % 11 === 0 ? -1 : 2);
    const target = Math.min(limit, buttons.length + (n % 7 === 0 ? -1 : 0));
    const previous = n % 13 === 0 ? [buttons.slice()] : [];
    const predicted = judge(course, buttons, target, limit, previous);
    const result = checkRun(JSON.stringify({ id: 'g004', title: 'Trial', course: course.id, tape: encode(buttons) }), {
      itemId: 'g004', course, spec: { quality: {flights:0, peaks:0, widths:0, crossingPeaks:0, samples:0}, course: course.id, target_ticks: target, max_input_ticks: limit },
      existing: previous.map(tape => ({ name: 'g001.json', key: tape.join('') })),
    });
    const { kind, tick, x } = predicted;
    const detail = 'case ' + n + ', expected ' + kind + ', got ' + (result.reason ?? 'accepted');
    assert.equal(result.ok, kind === 'accepted', detail);
    const reasons = {
      input: 'item input limit', crash: `crashed on tick ${tick} at x=${x};`,
      trailing: `first finish on tick ${tick}`, late: `finish took ${tick} ticks`,
      short: `(tick ${tick}, x=${x} of ${finish})`, copy: 'same decoded inputs',
    };
    if (result.ok) assert.equal(result.stats.ticks, tick, detail);
    else assert.ok(result.reason.includes(reasons[kind]), detail);
    counts[kind] = (counts[kind] ?? 0) + 1;
  }
  assert.equal(Object.keys(counts).length, 7);
  t.diagnostic(JSON.stringify(counts));
});

const trial = { id: 'g033', title: '0', course: 'terminus', tape: [[0, 4]] };
const flat = { id: trial.course, finish: 8, spans: [] };
const exact = { quality: {flights:0, peaks:0, widths:0, crossingPeaks:0, samples:0}, course: trial.course, target_ticks: 4, max_input_ticks: 4 };
const inspect = data => parseRun(JSON.stringify(data), data.id);

test('legal slot, title, key escape, whitespace and byte endpoints survive the complete judge', () => {
  for (const id of ['g001', 'g033']) {
    for (const title of ['0', "A !'(),-9", 'W'.repeat(59), 'W'.repeat(60)]) {
      const ordered = JSON.stringify({ tape: trial.tape, course: trial.course, title, id })
        .replace('"title"', '"ti\\u0074le"');
      for (const limit of [4095, 4096]) {
        const bytes = Buffer.from(('\t\r\n' + ordered).padEnd(limit, ' '));
        const result = checkRun(bytes, { itemId: id, course: flat, spec: exact });
        assert.equal(result.ok, true, result.reason);
      }
    }
  }
  for (const id of ['g000', 'g035', 'g33']) assert.equal(inspect({ ...trial, id }).ok, false);
  for (const title of ['', '-start', 'ends ', 'W'.repeat(61), 'a_', 'é']) {
    assert.equal(inspect({ ...trial, title }).ok, false, title);
  }
});

test('rejects missing fields, wrong pair arities and noncanonical integers', () => {
  for (const key of Object.keys(trial)) {
    const partial = { ...trial };
    delete partial[key];
    assert.match(parseRun(JSON.stringify(partial), trial.id).reason, /fields/);
  }
  for (const pair of [[], [0], [0, 4, 4], [null, 4], [0, false]]) {
    assert.equal(inspect({ ...trial, tape: [pair] }).ok, false);
  }
  const json = JSON.stringify(trial);
  for (const literal of ['00', '-0', '+0', '0.0', '0E0', '0x0']) {
    assert.equal(parseRun(json.replace('[0,4]', '[' + literal + ',4]'), trial.id).ok, false, literal);
  }
  for (const input of ['['.repeat(1500) + ']'.repeat(1500), Buffer.from([0xe2, 0x82]), '{}{}']) {
    assert.equal(parseRun(input, trial.id).ok, false);
  }
});

test('replays honest near-limit pair counts, tick counts and one long hold', () => {
  for (const ticks of [899, 900]) {
    for (const pairs of [1, 359, 360]) {
      const tape = Array.from({ length: pairs }, () => [0, 1]);
      tape[0][1] += ticks - pairs;
      const result = checkRun(JSON.stringify({ ...trial, tape }), {
        itemId: trial.id, course: { ...flat, finish: ticks * 2 },
        spec: { ...exact, target_ticks: ticks, max_input_ticks: ticks },
      });
      assert.equal(result.ok, true, result.reason);
      assert.equal(result.stats.pairs, pairs);
    }
  }
});

test('the four constant controls cannot finish any published course', () => {
  for (const courseId of ['switchyard', 'viaduct', 'terminus']) {
    const course = JSON.parse(readFileSync(new URL('../courses/' + courseId + '.json', import.meta.url)));
    for (const mask of [0, 1, 2, 3]) {
      const ticks = Math.ceil(course.finish / (mask % 2 ? 4 : 2));
      const expected = judge(course, Array(ticks).fill(mask), ticks, ticks);
      assert.equal(expected.kind, 'crash', courseId + '/' + mask);
      const result = checkRun(JSON.stringify({ ...trial, course: courseId, tape: [[mask, ticks]] }), {
        itemId: trial.id, course, spec: { quality: {flights:0, peaks:0, widths:0, crossingPeaks:0, samples:0}, course: courseId, target_ticks: ticks, max_input_ticks: ticks },
      });
      assert.match(result.reason, /crashed/);
    }
  }
});

test('all three opening ghosts retain copy identity after re-encoding at another lane', () => {
  for (const [source, lane] of [['g001', 'g004'], ['g002', 'g008'], ['g003', 'g011']]) {
    const read = path => JSON.parse(readFileSync(new URL('../' + path, import.meta.url)));
    const seed = read('runs/' + source + '.json');
    const buttons = seed.tape.flatMap(([mask, count]) => Array(count).fill(mask));
    const data = { tape: buttons.map(mask => [mask, 1]), course: seed.course, title: 'Re-encoded', id: lane };
    const { spec } = read('desk/items/' + lane + '.json');
    const course = read('courses/' + seed.course + '.json');
    assert.equal(judge(course, buttons, spec.target_ticks, spec.max_input_ticks, [buttons]).kind, 'copy');
    const result = checkRun(JSON.stringify(data), {
      itemId: lane, spec, course, existing: [{ name: source + '.json', key: buttons.join('') }],
    });
    assert.equal(result.ok, false);
    assert.ok(result.reason.includes(source + '.json has the same decoded inputs'), result.reason);
  }
});

test('fall heights of -17, -18 and -19 on the sixth tick straddle the fatal threshold', () => {
  const course = { ...flat, finish: 24, spans: [[2, 23, 'pit']] };
  for (const [buttons, falls] of [
    [[0, 2, 2, 2, 0, 2], false],
    [[0, 2, 2, 2, 0, 0], true],
    [[0, 2, 2, 0, 2, 0], true],
  ]) {
    const expected = judge(course, buttons, 6, 6);
    assert.equal(expected.kind, falls ? 'crash' : 'short');
    const result = checkRun(JSON.stringify({ ...trial, tape: encode(buttons) }), {
      itemId: trial.id, course, spec: { ...exact, target_ticks: 6, max_input_ticks: 6 },
    });
    assert.match(result.reason, falls ? /crashed on tick 6 at x=10/ : /ends before the goal \(tick 6, x=12/);
  }
});
