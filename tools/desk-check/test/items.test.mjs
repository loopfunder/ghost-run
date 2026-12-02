import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { compileCourse } from '../../../src/engine.js';

import { edition } from '../../make-items.mjs';
import { ghostFrames } from '../../../src/race.js';
import { COURSE_IDS, makeItems } from '../make-items.mjs';
import { loadCourse } from '../run.mjs';
import { loadProject, matchSlot } from '../lib/common.mjs';

test('the 34 items match the slot config and all thirty lanes have fixed achievable targets', () => {
  const root = new URL('../../../', import.meta.url);
  const project = loadProject(new URL('desk/project.json', root));
  const items = makeItems();
  assert.equal(items.length, 34);
  const files = readdirSync(new URL('desk/items/', root)).sort();
  const installed = edition(200).filter(item => files.includes(item.item_id + '.json'));
  assert.deepEqual(files, [...items,...installed].map(item => item.item_id + '.json'));
  for (const item of installed) {
    assert.deepEqual(JSON.parse(readFileSync(new URL('desk/items/'+item.item_id+'.json',root))), item);
  }
  assert.deepEqual([1, 3, 6].map((points) => items.slice(3,33).filter((item) => item.points === points).length), [10, 10, 10]);
  const courses = new Map(COURSE_IDS.map((id) => [id, loadCourse(id)]));
  // Four units per tick is the speed ceiling. The opening runs attain that bound.
  const best = new Map();
  for (const item of items.slice(0,3)) {
    const course = courses.get(item.spec.course), minimum = Math.ceil(course.finish / 4);
    const tape = JSON.parse(readFileSync(new URL(item.slot_path,root))).tape;
    const finish = ghostFrames(compileCourse(course),tape).at(-1);
    assert.equal(finish.tick,minimum);
    assert.equal(finish.status,'finished');
    best.set(course.id,minimum);
  }

  for (const [i, item] of items.entries()) {
    const id = `g${String(i + 1).padStart(3, '0')}`;
    assert.equal(id, item.item_id);
    assert.deepEqual(JSON.parse(readFileSync(new URL(`desk/items/${id}.json`, root), 'utf8')), item);
    assert.equal(matchSlot(project, item.slot_path)?.itemId, id);
    assert.ok(item.spec.target_ticks >= best.get(item.spec.course), id);
    if (item.points === 6 && i >= 3) assert.equal(item.spec.target_ticks, best.get(item.spec.course), id);
  }
  for (const bad of ['runs/g000.json', 'runs/g035.json', 'runs/index.json', 'courses/switchyard.json']) {
    assert.equal(matchSlot(project, bad), null);
  }
});
