import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { compileCourse, startRun, step } from '../src/engine.js';

import * as race from '../src/race.js';
const flat = compileCourse({ finish: 16, spans: [] });

test('ghost snapshots use the same clock as a live runner and stay frozen at their finish', () => {
  assert.equal(typeof race.ghostFrames, 'function', 'browser race helpers must exist');
  const frames = race.ghostFrames(flat, [[1, 4]]);
  let live = startRun();
  for (let tick = 0; tick <= 4; tick++) {
    assert.deepEqual(race.frameAt(frames, tick), live);
    live = step(flat, live, 1);
  }
  assert.deepEqual(race.frameAt(frames, 8), frames[4]);
});

test('input bitmask combines independently held keyboard or touch controls', () => {
  assert.equal(race.heldMask(new Map([['KeyX', 1], ['pointer-1', 1], ['Space', 2]])), 3);
  assert.equal(race.heldMask(new Map([['pointer-1', 1]])), 1);
  assert.equal(race.heldMask(new Map()), 0);
});

test('deep links select one run or one course and invalid hashes return to the default', () => {
  const courses = [{ id: 'switchyard' }, { id: 'viaduct' }];
  const runs = [{ id: 'g001', course: 'switchyard' }, { id: 'g002', course: 'viaduct' }];
  assert.deepEqual(race.selectionFor('#g002', courses, runs), { courseId: 'viaduct', runId: 'g002' });
  assert.deepEqual(race.selectionFor('#course-viaduct', courses, runs), { courseId: 'viaduct', runId: 'g002' });
  assert.deepEqual(race.selectionFor('#league', courses, runs), { courseId: 'switchyard', runId: 'g001' });
  assert.deepEqual(race.selectionFor('#course-viaduct', courses, runs.slice(0, 1)), { courseId: 'viaduct', runId: null });
});

test('site exposes an accessible course description, race status and native keyboard entry points', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /<html lang="en">/);
  assert.match(html, /<canvas[^>]+tabindex="0"[^>]+aria-describedby="course-description race-instructions"/);
  assert.match(html, /id="race-status"[^>]+role="status"/);
  assert.match(html, /<button[^>]+id="launch"/);
  assert.match(html, /<button[^>]+id="watch"/);
  assert.match(html, /<button[^>]+id="sprint"/);
  assert.match(html, /<button[^>]+id="jump"/);
  assert.match(html, /href="https:\/\/loopfunder\.com\/help-build\/ghost-run">Add this piece with your own agent</);
  for (const [, url] of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
    if (url.startsWith('https://loopfunder.com/')) continue;
    assert.ok(!/^(?:\/|https?:|\/\/)/.test(url), url);
  }
});

test('race status wraps uninterrupted legal titles and pause is available on touch screens', () => {
  const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
  assert.match(css, /#race-status\s*\{[^}]*overflow-wrap:\s*anywhere/);
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /<button[^>]+id="pause"[^>]*>Pause</);
});
