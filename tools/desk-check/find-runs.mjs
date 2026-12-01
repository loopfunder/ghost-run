// Offline witness search. Every running state advances by at least two units,
// so the state graph is acyclic and the remaining minimum is an exact DP.
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileCourse, startRun, step } from '../../src/engine.js';
import { loadCourse, tapeKey } from './run.mjs';
import { COURSE_IDS, makeItems } from './make-items.mjs';

const MASKS = [0, 1, 2, 3];

export function makeSearch(course, allowed = () => MASKS) {
  const memo = new Map();
  const key = ({ x, y, vy }) => `${x},${y},${vy}`;
  function distance(state) {
    if (state.status === 'finished') return 0;
    if (state.status === 'crashed') return Infinity;
    const id = key(state);
    if (!memo.has(id)) {
      let best = Infinity;
      for (const mask of allowed(state.x)) best = Math.min(best, 1 + distance(step(course, state, mask)));
      memo.set(id, best);
    }
    return memo.get(id);
  }

  const best = distance(startRun());
  function sample(limit, variant = null) {
    if (!Number.isInteger(limit) || limit < best) return null;
    const buttons = [];
    let state = startRun();
    while (state.status === 'running') {
      const candidates = allowed(state.x).map((mask) => ({ mask, next: step(course, state, mask) }));
      let mix = Math.imul(state.x + 1, 0x91e10da5) ^ Math.imul(variant + 1, 0x85ebca6b)
        ^ Math.imul(state.y + 32, 0xc2b2ae35) ^ state.tick;
      mix = Math.imul(mix ^ (mix >>> 16), 0x7feb352d);
      mix = Math.imul(mix ^ (mix >>> 15), 0x846ca68b);
      const offset = variant === null ? 0 : ((mix ^ (mix >>> 16)) >>> 0) % candidates.length;
      for (let i = 0; i < candidates.length; i++) {
        const { mask, next } = candidates[(offset + i) % candidates.length];
        if (1 + distance(next) > limit - buttons.length) continue;
        buttons.push(mask);
        state = next;
        break;
      }
    }
    return buttons;
  }
  return { best, sample, states: memo.size };
}

function encode(buttons) {
  const tape = [];
  for (const mask of buttons) {
    const pair = tape.at(-1);
    if (pair?.[0] === mask) pair[1]++;
    else tape.push([mask, 1]);
  }
  return tape;
}

// Conservative play plan. Coast on the marked straightaways and sprint the
// obstacle sections. The search fills in the jump and release timing.
const COAST_ZONES = {
  switchyard: [[0, 66], [109, 150], [260, 278], [331, 384], [555, 584], [631, 720]],
  viaduct: [[0, 70], [275, 309], [322, 330], [547, 558], [790, 864]],
  terminus: [[0, 44], [231, 239], [556, 567], [933, 1008]],
};

function calibrate() {
  const courses = new Map();
  for (const id of COURSE_IDS) {
    const runtime = compileCourse(loadCourse(id));
    const full = makeSearch(runtime);
    const plan = makeSearch(runtime, (x) => COAST_ZONES[id].some(([lo, hi]) => x >= lo && x < hi) ? [0, 2] : [1, 3]);
    console.log(`${id}: planned drive ${plan.best}, fastest ${full.best}; searched ${full.states} distinct running states`);
    courses.set(id, { full, plan });
  }
  return courses;
}

const SEED_TITLES = ['Night Dispatch', 'Rainline Express', 'Last Train Home'];

function main() {
  const courses = calibrate();
  if (!process.argv.includes('--write')) return;

  const items = makeItems();
  const used = new Set();
  const bronzeCourses = new Set();
  mkdirSync('witnesses', { recursive: true });
  for (const item of items) {
    const seed = Number(item.item_id.slice(1)) <= 3;
    const { course, target_ticks: target } = item.spec;
    const { full, plan } = courses.get(course);
    if (item.points === 10 && plan.best + 12 !== target) throw new Error(`${course}: bronze must give the planned drive 12 ticks of slack`);
    if (item.points === 20 && Math.floor((plan.best + full.best) / 2) !== target) throw new Error(`${course}: silver must split bronze drive and gold pace`);
    if (item.points === 30 && full.best !== target) throw new Error(`${course}: gold must match the verified fastest pace`);
    const showPlan = item.points === 10 && !bronzeCourses.has(course);
    if (showPlan) bronzeCourses.add(course);
    let data;
    for (let attempt = 0; attempt < 100; attempt++) {
      const variant = Number(item.item_id.slice(1)) + attempt * 131;
      const buttons = seed ? full.sample(full.best)
        : showPlan ? plan.sample(plan.best, attempt === 0 ? null : variant)
        : full.sample(target, variant);
      if (!buttons) throw new Error(`${item.item_id}: target ${target} is unreachable`);
      const tape = encode(buttons);
      const key = tapeKey(tape);
      if (used.has(key)) continue;
      used.add(key);
      data = { id: item.item_id, title: seed ? SEED_TITLES[Number(item.item_id.slice(1)) - 1] : `Pace trial ${item.item_id}`, course, tape };
      break;
    }
    if (!data) throw new Error(`${item.item_id}: could not find a distinct tape`);
    const folder = seed ? 'runs' : 'witnesses';
    const body = `{\n  "id": ${JSON.stringify(data.id)},\n  "title": ${JSON.stringify(data.title)},\n  "course": ${JSON.stringify(data.course)},\n  "tape": [\n    ${data.tape.map((pair) => JSON.stringify(pair)).join(',\n    ')}\n  ]\n}\n`;
    writeFileSync(`${folder}/${data.id}.json`, body);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
