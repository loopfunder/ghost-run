import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { crestEvidence, crestTargets } from '../src/crest-marks.js';
import { compileCourse } from '../src/engine.js';
import { ghostFrames } from '../src/race.js';
import { renderLanes, renderRecord } from '../src/catalogue.js';
import { renderPlate } from '../tools/make-thumbs.mjs';
import { buildRunsIndex } from '../tools/registry/registry-format.mjs';
import { loadCourse, loadSpec, installedIds } from '../tools/desk-check/run.mjs';

const readJson = rel => JSON.parse(readFileSync(new URL('../' + rel, import.meta.url), 'utf8'));

// Synthetic miniature course (finish 220, far shorter than every live course)
// so public unit tests verify marker rendering without shipping any live-course tape.
const MINI_COURSE = Object.freeze({
  id: 'mini-crest',
  title: 'Mini Crest',
  finish: 220,
  spans: [
    [36, 46, 'barrier', 8],
    [96, 112, 'pit'],
    [156, 166, 'barrier', 12],
  ],
});

const MINI_ITEM = Object.freeze({
  item_id: 'g999',
  title: 'Mini Crest · barrier at x=36 above pit at x=96',
  detail: {
    summary: 'Synthetic miniature two-mark fixture for visual marker verification.',
    tier: 'starter',
    effort: { minutes: 6, model: 'light', why: 'Synthetic miniature fixture.' },
    preview: 'thumbs/slot-g999.svg',
    needs: ['Finish Mini Crest and clear span 0 higher than span 1.'],
  },
  spec: {
    course: 'mini-crest',
    crest: { high: 0, low: 1 },
  },
});

// 55-tick synthetic tapes for MINI_COURSE: Jump 1 apex 26 over barrier@36,
// Jump 2 apex 19 over pit@96, Jump 3 apex 28 over barrier@156 (overall highest).
const MINI_ELIGIBLE_RUN = Object.freeze({
  id: 'g999',
  title: 'Mini twin-crest study',
  course: 'mini-crest',
  author: '~mini-fixture',
  tape: [[1, 6], [3, 5], [1, 12], [3, 2], [1, 11], [3, 7], [1, 12]],
});

const MINI_FLAT_RUN = Object.freeze({
  id: 'g999',
  title: 'Mini flat-crest control',
  course: 'mini-crest',
  author: '~mini-fixture',
  tape: [[1, 6], [3, 2], [1, 15], [3, 2], [1, 11], [3, 4], [1, 15]],
});

function fakeDom() {
  function makeNode(tag) {
    return {
      tag,
      className: '',
      textContent: '',
      children: [],
      attributes: {},
      setAttribute(k, v) { this.attributes[k] = String(v); },
      append(...items) { this.children.push(...items); },
      replaceChildren(...items) { this.children = [...items]; },
      createTHead() {
        const thead = makeNode('thead');
        thead.insertRow = () => { const r = makeNode('tr'); thead.children.push(r); return r; };
        this.children.push(thead);
        return thead;
      },
      createTBody() {
        const tbody = makeNode('tbody');
        tbody.insertRow = () => {
          const r = makeNode('tr');
          r.insertCell = () => { const c = makeNode('td'); r.children.push(c); return c; };
          tbody.children.push(r);
          return r;
        };
        this.children.push(tbody);
        return tbody;
      },
    };
  }
  return { createElement: makeNode };
}

function collectText(node) {
  if (!node) return '';
  return [node.textContent || '', ...(node.children || []).map(collectText)].join(' ').replace(/\s+/g, ' ').trim();
}

function findAll(node, pred, out = []) {
  if (!node) return out;
  if (pred(node)) out.push(node);
  for (const child of node.children || []) findAll(child, pred, out);
  return out;
}

test('crestEvidence ties two jump marks strictly to actual authored landings on eligible flights', () => {
  const course = compileCourse(MINI_COURSE);
  const frames = ghostFrames(course, MINI_ELIGIBLE_RUN.tape);
  assert.equal(frames.at(-1).status, 'finished');

  const evidence = crestEvidence(course, frames, MINI_ITEM.spec.crest);
  assert.ok(evidence, 'eligible synthetic run should produce authored evidence');
  assert.equal(evidence.high.label, 'barrier at x=36');
  assert.equal(evidence.low.label, 'pit at x=96');
  assert.equal(evidence.high.arc.apex, 26);
  assert.equal(evidence.low.arc.apex, 19);
  assert.equal(evidence.delta, 7);

  // Non-crest lanes and reversed/flat flights receive no fabricated marks.
  assert.equal(crestTargets(course, undefined), null);
  assert.equal(crestEvidence(course, frames, undefined), null);
  assert.equal(crestEvidence(course, frames, { high: 1, low: 0 }), null);

  const flatFrames = ghostFrames(course, MINI_FLAT_RUN.tape);
  assert.equal(flatFrames.at(-1).status, 'finished');
  assert.equal(crestEvidence(course, flatFrames, MINI_ITEM.spec.crest), null);
});

test('thumbnails draw legible pill badges on open lanes and retain measured marks only on eligible finished flights', () => {
  const courses = Object.fromEntries(['switchyard', 'viaduct', 'terminus'].map(id => [id, loadCourse(id)]));
  const g100 = readJson('desk/items/g100.json');
  const g197 = readJson('desk/items/g197.json');
  const g001 = readJson('desk/items/g001.json');

  // Open two-mark plates have pill rects, bold font-size 16 labels, dashed guides, and no polyline.
  const open100 = renderPlate(g100, courses.switchyard, null);
  assert.match(open100, /font-size="16" font-weight="700">HIGH<\/text>/);
  assert.match(open100, /font-size="16" font-weight="700">LOW<\/text>/);
  assert.match(open100, /stroke-dasharray=/);
  assert.doesNotMatch(open100, /<polyline/);

  // Tightest pair (g197, dx=11 on Terminus) keeps pills on distinct vertical rows.
  const open197 = renderPlate(g197, courses.terminus, null);
  assert.match(open197, /y="22"[^>]*fill="#ffd78d"/);
  assert.match(open197, /y="47"[^>]*fill="#8ee6d8"/);

  // Eligible synthetic finished flight preserves polyline and measured HIGH/LOW apex pills + apex circles.
  const doneMini = renderPlate(MINI_ITEM, MINI_COURSE, MINI_ELIGIBLE_RUN);
  assert.match(doneMini, /<polyline/);
  assert.match(doneMini, />HIGH 26</);
  assert.match(doneMini, />LOW 19</);
  assert.equal((doneMini.match(/<circle /g) || []).length, 2);
  assert.ok(Buffer.byteLength(doneMini) < 20000);

  // Non-crest public run (g001) and ineligible synthetic flight never receive fabricated HIGH/LOW pills.
  const done001 = renderPlate(g001, courses.switchyard, readJson('runs/g001.json'));
  assert.match(done001, /<polyline/);
  assert.doesNotMatch(done001, />HIGH|>LOW/);

  const doneFlat = renderPlate(MINI_ITEM, MINI_COURSE, MINI_FLAT_RUN);
  assert.match(doneFlat, /<polyline/);
  assert.doesNotMatch(doneFlat, />HIGH|>LOW/);
});

test('registry publishes canonical crest pairs for edition lanes and omits them on original lanes', () => {
  const g001Text = readFileSync(new URL('../runs/g001.json', import.meta.url));
  const { index } = buildRunsIndex([{ file: 'g001.json', text: g001Text }]);
  const lane001 = index.lanes.find(l => l.id === 'g001');
  const lane100 = index.lanes.find(l => l.id === 'g100');
  assert.equal(Object.hasOwn(lane001, 'crest'), false);
  assert.deepEqual(lane100.crest, loadSpec(new URL('../desk/items', import.meta.url).pathname, 'g100').crest);
  for (const id of installedIds(new URL('../desk/items', import.meta.url).pathname)) {
    const lane = index.lanes.find(l => l.id === id);
    const spec = loadSpec(new URL('../desk/items', import.meta.url).pathname, id);
    if (spec.crest) assert.deepEqual(lane.crest, spec.crest);
    else assert.equal(Object.hasOwn(lane, 'crest'), false);
  }
});

test('open card and replay detail present paired crest markers only when supported by authored evidence', () => {
  const prev = globalThis.document;
  globalThis.document = fakeDom();
  try {
    const course = compileCourse(MINI_COURSE);
    const courses = new Map([['mini-crest', course]]);
    const lane = {
      id: MINI_ITEM.item_id,
      title: MINI_ITEM.title,
      detail: MINI_ITEM.detail,
      course: 'mini-crest',
      crest: MINI_ITEM.spec.crest,
    };

    // Open card shows marker legend and descriptive alt text.
    const openHost = globalThis.document.createElement('div');
    renderLanes(openHost, [lane], 'open', courses);
    const img = findAll(openHost, n => n.tag === 'img')[0];
    assert.match(img.alt, /HIGH at barrier at x=36 and LOW at pit at x=96/);
    const openLegend = findAll(openHost, n => n.className === 'crest-marks');
    assert.equal(openLegend.length, 1);
    assert.match(collectText(openLegend[0]), /HIGH barrier at x=36.*LOW pit at x=96/);

    // Eligible synthetic replay detail shows paired comparison, flight-log marks, and notes separate overall highest jump.
    const frames = ghostFrames(course, MINI_ELIGIBLE_RUN.tape);
    const rec = globalThis.document.createElement('article');
    renderRecord(rec, MINI_ELIGIBLE_RUN, course, frames, lane);
    const compare = findAll(rec, n => n.className === 'crest-compare');
    assert.equal(compare.length, 1);
    const text = collectText(rec);
    assert.match(text, /Marked crests · \+7 units \(26 vs 19\)/);
    assert.match(text, /HIGH 26 Jump 1 · barrier at x=36/);
    assert.match(text, /LOW 19 Jump 2 · pit at x=96/);
    assert.match(text, /highest overall jump is separate from the two marked crossings above/);
    const pills = findAll(rec, n => n.className?.includes('mark-pill'));
    assert.ok(pills.some(p => p.textContent === 'HIGH'));
    assert.ok(pills.some(p => p.textContent === 'LOW'));

    // Non-crest replay and ineligible synthetic replay show NO .crest-compare and NO HIGH/LOW pills.
    const recNonCrest = globalThis.document.createElement('article');
    renderRecord(recNonCrest, MINI_ELIGIBLE_RUN, course, frames, { id: 'g001', course: 'mini-crest' });
    assert.equal(findAll(recNonCrest, n => n.className === 'crest-compare').length, 0);
    assert.equal(findAll(recNonCrest, n => n.className?.includes('mark-pill')).length, 0);

    const flatFrames = ghostFrames(course, MINI_FLAT_RUN.tape);
    const recFlat = globalThis.document.createElement('article');
    renderRecord(recFlat, MINI_FLAT_RUN, course, flatFrames, lane);
    assert.equal(findAll(recFlat, n => n.className === 'crest-compare').length, 0);
    assert.equal(findAll(recFlat, n => n.className?.includes('mark-pill')).length, 0);
  } finally {
    globalThis.document = prev;
  }
});
