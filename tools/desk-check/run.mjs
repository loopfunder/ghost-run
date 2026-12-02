#!/usr/bin/env node
// Replay one bounded input tape. Course, item limits and existing tapes are
// read from the base checkout in CI. See docs/FORMAT.md for the data format.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { retiredFlights } from './retired-flights.mjs';
import { flightStudy, differingSamples } from '../../src/flight.js';
import { ghostFrames } from '../../src/race.js';
import { parseArgs } from 'node:util';
import { compileCourse } from '../../src/engine.js';
import { decodeUtf8, finish, readPrefix, readBoundedFile, safeText, summary } from './lib/common.mjs';
import { parseStrictJson } from './lib/strict-json.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const MAX_BYTES = 4096;
const MAX_SEGMENTS = 360;
const MAX_TICKS = 900;
const RUN_FIELDS = ['id', 'title', 'course', 'tape'];
const SPEC_FIELDS = ['course', 'target_ticks', 'max_input_ticks', 'quality'];
const COURSE_ID = /^[a-z][a-z0-9-]{0,31}$/;
const originalIds = Array.from({ length: 34 }, (_, i) => `g${String(i + 1).padStart(3, '0')}`);
const editionIds = Array.from({ length: 200 }, (_, i) => 'g' + (100 + i));
export const SLOT_IDS = Object.freeze([...originalIds, ...editionIds]);
const slotIds = new Set(SLOT_IDS);
const edition = new Set(editionIds);
// Only an exact item loaded from the trusted base can authorize an edition run.
const commissionIds = new WeakMap();
export function installedIds(dir) {
  return [...originalIds, ...editionIds.filter(id => existsSync(join(dir, id + '.json')))];
}
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const hasExactFields = (value, fields) => isRecord(value) && Object.keys(value).length === fields.length
  && fields.every((field) => Object.hasOwn(value, field));
const isBoundedInteger = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;
const isCourseId = (id) => typeof id === 'string' && id === id.trim() && COURSE_ID.test(id);
const rejected = (reason, stats) => ({ ok: false, reason, stats });

export function validateSpec(spec) {
  const hasCrest = spec && Object.hasOwn(spec, 'crest');
  const fields = hasCrest ? [...SPEC_FIELDS, 'crest'] : SPEC_FIELDS;
  if (!hasExactFields(spec, fields) || !isCourseId(spec.course)) {
    return 'base item spec must give course, target_ticks and max_input_ticks';
  }
  if (!isBoundedInteger(spec.max_input_ticks, 1, MAX_TICKS)
    || !isBoundedInteger(spec.target_ticks, 1, spec.max_input_ticks)) {
    return `base item spec must have 1 <= target_ticks <= max_input_ticks <= ${MAX_TICKS}`;
  }
  const q = spec.quality;
  if (!hasExactFields(q, ['flights', 'peaks', 'widths', 'crossingPeaks', 'samples']) ||
      !Object.values(q).every(n => isBoundedInteger(n, 0, 128))) return 'base item spec needs bounded flight quality limits';
  if (hasCrest) {
    const c = spec.crest;
    if (!hasExactFields(c, ['high', 'low']) || ![c.high, c.low].every(n => isBoundedInteger(n, 0, 63)) ||
        c.high === c.low) return 'base item needs two distinct obstacle indices';
  }
  return null;
}

export function loadSpec(dir, itemId) {
  if (!slotIds.has(itemId)) throw new Error('unknown lane id');
  let item;
  try {
    item = JSON.parse(readBoundedFile(join(dir, `${itemId}.json`), 16384).toString('utf8'));
  } catch {
    throw new Error(`could not read base item desk/items/${itemId}.json`);
  }
  if (!isRecord(item) || item.item_id !== itemId || item.slot_path !== `runs/${itemId}.json`) {
    throw new Error(`base item desk/items/${itemId}.json must name its own id and slot`);
  }
  const reason = validateSpec(item.spec);
  if (reason) throw new Error(reason);
  if (edition.has(itemId)) {
    if (!item.spec.crest) throw new Error('base edition item needs a crest comparison');
    const quality = item.spec.quality;
    const floor = { starter:[6,3,3,3], standard:[8,4,4,4], showcase:[10,6,4,5] }[item.detail?.tier];
    if (!Array.isArray(floor) || quality.samples < 24 ||
        [quality.flights,quality.peaks,quality.widths,quality.crossingPeaks].some((value,i) => value < floor[i])) {
      throw new Error('base edition item needs the tier quality floor');
    }
    Object.freeze(quality);
    Object.freeze(item.spec.crest);
    commissionIds.set(Object.freeze(item.spec), itemId);
  } else if (item.spec.crest) throw new Error('unexpected crest comparison on original lane');
  return item.spec;
}

export function loadCourse(courseId, dir = join(ROOT, 'courses')) {
  if (!isCourseId(courseId)) throw new Error('invalid base course id');
  let raw;
  try {
    raw = JSON.parse(readFileSync(join(dir, `${courseId}.json`), 'utf8'));
  } catch {
    throw new Error(`could not read base course courses/${courseId}.json`);
  }
  if (!isRecord(raw) || raw.id !== courseId) throw new Error(`base course ${courseId} must name its own id`);
  return raw;
}

export function parseRun(input, itemId, spec) {
  if (typeof input !== 'string' && !Buffer.isBuffer(input)) return rejected('provide the run file as UTF-8 JSON');
  const size = typeof input === 'string' ? Buffer.byteLength(input) : input.length;
  if (size > MAX_BYTES) return rejected(`too large to verify: file exceeds ${MAX_BYTES} bytes`);
  if (size === 0) return rejected('the run file is empty');
  const decoded = decodeUtf8(typeof input === 'string' ? Buffer.from(input) : input);
  if (decoded.reason) return rejected(decoded.reason);

  let data;
  try {
    data = parseStrictJson(decoded.text, { maxDepth: 3, maxLength: MAX_BYTES, unsignedIntegers: true });
  } catch (error) {
    return rejected(`invalid JSON: ${error.message}`);
  }
  if (!isRecord(data)) return rejected('run must be a JSON object');
  if (!hasExactFields(data, RUN_FIELDS)) return rejected('run must contain exactly the fields id, title, course and tape');
  if (!slotIds.has(itemId) || data.id !== itemId || (edition.has(itemId) && commissionIds.get(spec) !== itemId)) return rejected(`id must be ${safeText(itemId, 12)}, matching its slot filename`);
  if (typeof data.title !== 'string' || data.title !== data.title.trim()
    || !/^[A-Za-z0-9][A-Za-z0-9 !'(),-]{0,59}$/.test(data.title)) {
    return rejected('title must be 1 to 60 characters, start with a letter or digit, and use only ASCII letters, digits, spaces, or !\'(),-');
  }
  if (!isCourseId(data.course)) return rejected('course must be a lowercase course id from the item, using letters, digits and hyphens');
  if (!Array.isArray(data.tape) || data.tape.length === 0) return rejected('tape must be a nonempty array of [mask, count] pairs');
  if (data.tape.length > MAX_SEGMENTS) return rejected(`too large to verify: tape exceeds ${MAX_SEGMENTS} pairs; combine consecutive equal masks`);

  let ticks = 0;
  for (let i = 0; i < data.tape.length; i++) {
    const part = data.tape[i];
    if (!Array.isArray(part) || part.length !== 2) return rejected(`tape pair ${i + 1} must be [mask, count]`);
    const [mask, count] = part;
    if (!isBoundedInteger(mask, 0, 3)) return rejected(`tape pair ${i + 1} mask must be 0, 1, 2 or 3`);
    if (!Number.isInteger(count) || count < 1) return rejected(`tape pair ${i + 1} count must be a positive integer`);
    if (count > MAX_TICKS || ticks + count > MAX_TICKS) return rejected(`too large to verify: tape exceeds the ${MAX_TICKS}-tick format limit`);
    ticks += count;
  }
  return { ok: true, data, ticks };
}

// A literal string of decoded mask digits. No hash, rounding or encoding
// boundaries can conflate two distinct input streams.
export function tapeKey(tape) {
  return tape.map(([mask, count]) => String(mask).repeat(count)).join('');
}

export function checkRun(input, { itemId, spec, course, existing = [] }) {
  const badSpec = validateSpec(spec);
  if (badSpec) return rejected(badSpec);
  if (course?.id !== spec.course) return rejected('base course does not match the item spec');
  const parsed = parseRun(input, itemId, spec);
  if (!parsed.ok) return parsed;
  const { data, ticks } = parsed;
  if (data.course !== spec.course) return rejected(`course must be ${spec.course} for this item`);
  if (ticks > spec.max_input_ticks) return rejected(`too large to verify: tape has ${ticks} ticks, item input limit is ${spec.max_input_ticks}`);

  let runtime;
  try {
    runtime = compileCourse(course);
  } catch (error) {
    return rejected(`invalid base course: ${error.message}`);
  }

  const frames = ghostFrames(runtime, data.tape);
  const state = frames.at(-1);
  if (state.status === 'crashed') return rejected(`run crashed on tick ${state.tick} at x=${state.x}; adjust your jump or sprint timing`);
  if (state.status !== 'finished') return rejected(`tape ends before the goal (tick ${ticks}, x=${state.x} of ${runtime.finish})`);
  if (state.tick !== ticks) return rejected(`tape ends on tick ${ticks}; it must end at the first finish on tick ${state.tick}`);

  const stats = { course: spec.course, ticks, target_ticks: spec.target_ticks, pairs: data.tape.length };
  if (ticks > spec.target_ticks) return rejected(`finish took ${ticks} ticks; target is at most ${spec.target_ticks}`, stats);
  const key = tapeKey(data.tape);
  const duplicate = existing.find((entry) => entry.key === key);
  if (duplicate) return rejected(`runs/${duplicate.name} has the same decoded inputs; submit your own run`, stats);
  const study = flightStudy(frames, runtime.finish, runtime.spans);
  for (const [metric, label] of [['flights','completed jumps'], ['peaks','distinct apex heights'], ['widths','distinct jump widths'], ['crossingPeaks','apex heights over pits or barriers']]) {
    const needed = spec.quality[metric];
    if (study[metric] < needed) return rejected(`${study[metric]} ${label}, this lane needs at least ${needed} (add ${needed - study[metric]})`, stats);
  }
  if (spec.crest) {
    const apexAt = index => {
      const span = runtime.spans[index];
      if (!span || span[2] === 'beam') return undefined;
      const center = (span[0] + span[1]) / 2;
      return study.arcs.find(arc => arc.launch < center && arc.land > center)?.apex;
    };
    const high = apexAt(spec.crest.high), low = apexAt(spec.crest.low);
    if (high === undefined || low === undefined || high - low < 2)
      return rejected('the two marked crossings need landed jumps with the high crest at least 2 units above the low crest', stats);
  }
  for (const peer of existing) {
    if (!spec.quality.samples) break;
    const different = differingSamples(study.heights, peer.heights);
    if (different < spec.quality.samples) return rejected(`flight path differs from runs/${peer.name} at ${different}/128 samples; need ${spec.quality.samples} (change ${spec.quality.samples - different} more)`, stats);
  }
  const fingerprint = createHash('sha256').update(JSON.stringify(study.heights)).digest('hex');
  if (retiredFlights.has(fingerprint)) return rejected('this flight matches a retired example or commissioning study', stats);
  return { ok: true, stats };
}

// Read at most one byte beyond the cap, even on the standalone path.
export function readRunFile(path) {
  return readPrefix(path, MAX_BYTES + 1);
}

export function referenceRun(data, course = loadCourse(data.course)) {
  const frames = ghostFrames(compileCourse(course), data.tape);
  return { name: data.id + '.json', key: tapeKey(data.tape), heights: flightStudy(frames, course.finish).heights };
}

// The publication caller alone requests historical revalidation. Keep replay,
// exact-copy, input and finish checks active for those original bytes.
export function publishedSpec(spec, input, id, deskDir) {
  const archive = JSON.parse(readFileSync(join(deskDir, 'legacy.json'), 'utf8'));
  if (archive[id] !== createHash('sha256').update(input).digest('hex')) return spec;
  return { ...spec, quality: { flights:0, peaks:0, widths:0, crossingPeaks:0, samples:0 } };
}

export function loadExistingKeys(dir, { skipName, specsDir = join(dirname(dir), 'desk/items') } = {}) {
  if (!statSync(dir).isDirectory()) throw new Error('base runs path must be a directory');
  const existing = [];
  for (const id of slotIds) {
    const name = `${id}.json`;
    if (name === skipName) continue;
    let bytes;
    try {
      bytes = readRunFile(join(dir, name));
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw new Error(`could not read base run runs/${name}`);
    }
    const parsed = parseRun(bytes, id, edition.has(id) ? loadSpec(specsDir, id) : undefined);
    if (!parsed.ok) throw new Error(`invalid base run runs/${name}: ${parsed.reason}`);
    existing.push(referenceRun(parsed.data));
  }
  return existing;
}

export function judgeFile(input, { itemId, specsDir, existingDir, skipName, publication = false } = {}) {
  let spec = loadSpec(specsDir, itemId);
  if (publication) spec = publishedSpec(spec, input, itemId, dirname(specsDir));
  const course = loadCourse(spec.course);
  const existing = loadExistingKeys(existingDir, { skipName, specsDir });
  return checkRun(input, { itemId, spec, course, existing });
}

export function resultVerdict(itemId, result) {
  const { stats } = result;
  return {
    stage: 'run',
    accepted: result.ok,
    item_id: itemId,
    reason: result.reason,
    summary: stats && `${itemId} (${stats.course}, ${stats.ticks} ticks, target ${stats.target_ticks}, ${stats.pairs} pairs)`,
    stats,
  };
}

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      gate: { type: 'string' }, out: { type: 'string' }, id: { type: 'string' },
      existing: { type: 'string' }, specs: { type: 'string' },
    },
  });
  const out = values.out ? resolve(values.out) : null;
  let itemId;
  let verdict;
  try {
    if (values.gate) {
      const gate = JSON.parse(readFileSync(values.gate, 'utf8'));
      if (!slotIds.has(gate.item_id) || gate.path !== `runs/${gate.item_id}.json`) {
        throw new Error('gate.json has no matching run path and item id');
      }
      itemId = gate.item_id;
      if (gate.kind === 'remove') {
        if (edition.has(itemId)) loadSpec(values.specs, itemId);
        // Only the unchanged gate can authorize a removal. No tape is read.
        verdict = {
          stage: 'run', kind: 'remove', accepted: true, item_id: itemId,
          summary: `removal of runs/${itemId}.json by the desk`,
        };
      } else {
        if (gate.kind !== 'add' || gate.file !== 'submission.json') throw new Error('gate.json must describe an add or a removal');
        if (!values.specs || !values.existing) throw new Error('gated check requires --specs and --existing from base');
        const file = join(dirname(values.gate), 'submission.json');
        verdict = resultVerdict(itemId, judgeFile(readRunFile(file), {
          itemId, specsDir: values.specs, existingDir: values.existing,
        }));
      }
    } else {
      if (positionals.length !== 1) {
        console.log('usage: node tools/desk-check/run.mjs <run.json> [--id g004] [--existing runs] [--specs desk/items]');
        process.exitCode = 2;
        return;
      }
      const [file] = positionals;
      itemId = values.id ?? basename(file, '.json');
      const existingDir = values.existing ?? join(ROOT, 'runs');
      const skipName = resolve(file) === resolve(existingDir, `${itemId}.json`) ? `${itemId}.json` : undefined;
      verdict = resultVerdict(itemId, judgeFile(readRunFile(file), {
        itemId, specsDir: values.specs ?? join(ROOT, 'desk', 'items'), existingDir, skipName,
      }));
    }
  } catch (error) {
    verdict = resultVerdict(itemId, rejected(error.code ? 'could not read the run or its base files' : error.message));
  }
  summary(`### Ghost Run check: ${verdict.accepted ? 'accepted' : 'rejected'}\n\n${safeText(verdict.summary ?? verdict.reason)}`);
  process.exitCode = finish(out, verdict);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
