#!/usr/bin/env node
import { makeThumbs } from '../make-thumbs.mjs';
import { credit, addedCredit } from './history.mjs';
import { loadProject } from '../desk-check/lib/common.mjs';
// Builds runs/index.json for Pages. The latest adding commit supplies the
// author, including a Builder line when the desk App authored the commit.
import { writeFileSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkRun, loadCourse, loadSpec, readRunFile, installedIds, publishedSpec, referenceRun } from '../desk-check/run.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export { handleFrom, parseLog } from './history.mjs';
export function authorFrom(record) {
  return credit(record, loadProject(join(ROOT, 'desk/project.json')).desk_bot_id);
}

export function buildRunsIndex(entries) {
  const runs = [];
  const skipped = [];
  const courses = new Map();
  const existing = [];
  for (const entry of [...entries].sort((a, b) => a.file.localeCompare(b.file))) {
    const id = entry.file.replace(/\.json$/, '');
    try {
      let spec = loadSpec(join(ROOT, 'desk', 'items'), id);
      spec = publishedSpec(spec, entry.text, id, join(ROOT, 'desk'));
      if (!courses.has(spec.course)) courses.set(spec.course, loadCourse(spec.course));
      const replay = checkRun(entry.text, { itemId: id, spec, course: courses.get(spec.course), existing });
      if (!replay.ok) throw new Error(replay.reason);
      const { title, course, tape } = JSON.parse(Buffer.isBuffer(entry.text) ? entry.text.toString('utf8') : entry.text);
      existing.push(referenceRun({id, course, tape}, courses.get(course)));
      runs.push({
        id, title, course, tape,
        author: authorFrom(entry) ?? entry.credit ?? 'unknown',
        ticks: replay.stats.ticks,
        target_ticks: replay.stats.target_ticks,
        pairs: replay.stats.pairs,
      });
    } catch (error) {
      skipped.push({ file: entry.file, reason: error.message });
    }
  }
  const filled = new Set(runs.map(run => run.id));
  const kit = JSON.parse(readFileSync(join(ROOT,'desk/kit.json'),'utf8'));
  // Publish lane briefs even when occupied, so a withdrawal can reopen the
  // correct card before the next build. The static viewer cannot read desk/.
  const lanes = installedIds(join(ROOT, 'desk/items')).map(id => {
    const { title, detail, spec } = JSON.parse(readFileSync(join(ROOT, 'desk/items', id + '.json'), 'utf8'));
    return {
      id, title, detail, course: spec.course, reserved: kit.seedIds.includes(id),
      ...(spec.crest ? { crest: spec.crest } : {}),
    };
  });
  const open = lanes.filter(lane => !filled.has(lane.id) && !lane.reserved)
    .map(({ id, title, detail }) => ({ id, title, detail }));
  return { index: { version: 1, runs, open, lanes }, skipped };
}

export function addedBy(file, cwd = ROOT) {
  return addedCredit("runs/" + file, cwd);
}

export function main() {
  const flags = new Set(process.argv.slice(2));
  const entries = [];
  for (const id of installedIds(join(ROOT, 'desk/items'))) {
    const file = `${id}.json`;
    let text;
    try {
      text = readRunFile(join(ROOT, 'runs', file));
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw error;
    }
    const author = flags.has('--no-history') ? { credit: ['g001','g002','g003','g034'].includes(id) ? 'Loopfunder' : 'unknown' } : addedBy(file);
    entries.push({ file, text, ...author });
  }
  const { index, skipped } = buildRunsIndex(entries);
  for (const entry of skipped) console.error(`${entry.file}: ${entry.reason}`);
  if (skipped.length > 0) {
    process.exitCode = 1;
    return;
  }

  makeThumbs({check:flags.has('--check')});
  const target = join(ROOT, 'runs', 'index.json');
  const body = `${JSON.stringify(index, null, 2)}\n`;
  if (flags.has('--check')) {
    let current;
    try { current = readFileSync(target, 'utf8'); } catch { /* missing index */ }
    if (body !== current) {
      console.error('runs/index.json is out of date');
      process.exitCode = 1;
    }
    return;
  }
  writeFileSync(target, body);
  console.log(`runs/index.json: ${index.runs.length} runs`);
}
