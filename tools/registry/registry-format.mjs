#!/usr/bin/env node
import { credit, addedCredit } from './history.mjs';
import { loadProject } from '../desk-check/lib/common.mjs';
// Builds runs/index.json for Pages. The latest adding commit supplies the
// author, including a Builder line when the desk App authored the commit.
import { writeFileSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkRun, loadCourse, loadSpec, readRunFile, SLOT_IDS, tapeKey } from '../desk-check/run.mjs';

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
      const spec = loadSpec(join(ROOT, 'desk', 'items'), id);
      if (!courses.has(spec.course)) courses.set(spec.course, loadCourse(spec.course));
      const replay = checkRun(entry.text, { itemId: id, spec, course: courses.get(spec.course), existing });
      if (!replay.ok) throw new Error(replay.reason);
      const { title, course, tape } = JSON.parse(Buffer.isBuffer(entry.text) ? entry.text.toString('utf8') : entry.text);
      existing.push({ name: entry.file, key: tapeKey(tape) });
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
  return { index: { version: 1, runs }, skipped };
}

export function addedBy(file, cwd = ROOT) {
  return addedCredit("runs/" + file, cwd);
}

export function main() {
  const flags = new Set(process.argv.slice(2));
  const entries = [];
  for (const id of SLOT_IDS) {
    const file = `${id}.json`;
    let text;
    try {
      text = readRunFile(join(ROOT, 'runs', file));
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw error;
    }
    const author = flags.has('--no-history') ? { credit: Number(id.slice(1)) <= 3 ? 'Loopfunder' : 'unknown' } : addedBy(file);
    entries.push({ file, text, ...author });
  }
  const { index, skipped } = buildRunsIndex(entries);
  for (const entry of skipped) console.error(`${entry.file}: ${entry.reason}`);
  if (skipped.length > 0) {
    process.exitCode = 1;
    return;
  }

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
