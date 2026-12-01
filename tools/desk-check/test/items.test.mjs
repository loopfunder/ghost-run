import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { compileCourse } from '../../../src/engine.js';

import { makeSearch } from '../find-runs.mjs';
import { COURSE_IDS, makeItems } from '../make-items.mjs';
import { checkRun, loadCourse, tapeKey } from '../run.mjs';
import { loadProject, matchSlot } from '../lib/common.mjs';

test('search finds the exact fastest finish and respects chosen driving inputs', () => {
  const course = compileCourse({ id: 'short', finish: 18, spans: [[2, 3, 'barrier', 5]] });
  const fastest = makeSearch(course);
  assert.equal(fastest.best, 5);
  assert.equal(fastest.sample(4), null);
  assert.equal(fastest.sample(5).length, 5);
  const coasting = makeSearch(course, () => [0, 2]);
  assert.equal(coasting.best, 9);
  assert.equal(coasting.sample(9).length, 9);
  assert.equal(makeSearch(course, () => [0, 1]).best, Infinity);
});

test('the 33 items match the slot config and all thirty lanes have fixed achievable targets', () => {
  const root = new URL('../../../', import.meta.url);
  const project = loadProject(new URL('desk/project.json', root));
  const items = makeItems();
  assert.equal(items.length, 33);
  assert.deepEqual(readdirSync(new URL('desk/items/', root)).sort(), items.map((item) => `${item.item_id}.json`));
  assert.deepEqual([10, 20, 30].map((points) => items.slice(3).filter((item) => item.points === points).length), [10, 10, 10]);
  const courses = new Map(COURSE_IDS.map((id) => [id, loadCourse(id)]));
  const best = new Map([...courses].map(([id, course]) => [id, makeSearch(compileCourse(course)).best]));
  const existing = [];
  for (const [i, item] of items.entries()) {
    const id = `g${String(i + 1).padStart(3, '0')}`;
    assert.equal(id, item.item_id);
    assert.deepEqual(JSON.parse(readFileSync(new URL(`desk/items/${id}.json`, root), 'utf8')), item);
    assert.equal(matchSlot(project, item.slot_path)?.itemId, id);
    assert.ok(item.spec.target_ticks >= best.get(item.spec.course), id);
    if (item.points === 30) assert.equal(item.spec.target_ticks, best.get(item.spec.course), id);
    const file = new URL(`${i < 3 ? 'runs' : 'witnesses'}/${id}.json`, root);
    if (i >= 3 && !existsSync(file)) continue;
    const bytes = readFileSync(file);
    const result = checkRun(bytes, { itemId: id, spec: item.spec, course: courses.get(item.spec.course), existing });
    assert.equal(result.ok, true, `${id}: ${result.reason}`);
    existing.push({ name: `${id}.json`, key: tapeKey(JSON.parse(bytes).tape) });
  }
  for (const bad of ['runs/g000.json', 'runs/g034.json', 'runs/index.json', 'courses/switchyard.json']) {
    assert.equal(matchSlot(project, bad), null);
  }
});
