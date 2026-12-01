#!/usr/bin/env node
// Builds runs/index.json for Pages. The latest adding commit supplies the
// author, including a Builder line when the desk App authored the commit.
import { writeFileSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkRun, loadCourse, loadSpec, readRunFile, SLOT_IDS, tapeKey } from '../desk-check/run.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const HANDLE_RE = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;
const NOREPLY_RE = /^(?:[0-9]+\+)?([A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38})@users\.noreply\.github\.com$/i;
const DESK_APP_RE = /^\d+\+loopfunder-desk\[bot\]@users\.noreply\.github\.com$/;
const BUILDER_LINE_RE = /^Builder: ~([A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38})$/;

export function handleFrom({ email, name }) {
  const m = NOREPLY_RE.exec(email ?? '');
  if (m) return m[1].toLowerCase();
  if (typeof name === 'string' && HANDLE_RE.test(name)) return name.toLowerCase();
  return null;
}

export function authorFrom({ email, name, message }) {
  if (DESK_APP_RE.test(email ?? '')) {
    for (const line of String(message ?? '').split(/\r?\n/)) {
      const m = BUILDER_LINE_RE.exec(line);
      if (m) return `~${m[1].toLowerCase()}`;
    }
  }
  return handleFrom({ email, name });
}

// git log output, one record per adding commit ("e-mail NUL name NUL message RS"), newest first
// (--topo-order: a commit is listed before its ancestors whatever its date says). The commit that
// added the file as it exists now is the first record.
export function parseLog(out) {
  const records = String(out).split('\x1e').map((r) => r.replace(/^\n/, '')).filter((r) => r.trim());
  const newest = records[0];
  if (!newest) return {};
  const [email, name, message] = newest.split('\0');
  return { email, name, message };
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
  try {
    return parseLog(execFileSync('git', ['log', '--topo-order', '--diff-filter=A', '--format=%ae%x00%an%x00%B%x1e', '--', `runs/${file}`], { cwd, stdio: ['ignore', 'pipe', 'ignore'] }).toString());
  } catch {
    return {};
  }
}

function main() {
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

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
