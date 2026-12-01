#!/usr/bin/env node
// Runs the same checks CI runs, on one local file.
//   node tools/desk-check/local.mjs <path-to-your-file>
//
// What it cannot check locally: that your pull request changes nothing else,
// that the path does not exist on main yet, and the pull request title. It
// prints the title CI will expect.
import { realpathSync } from 'node:fs';
import { join, dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isSafePath, isProtected, matchSlot, readPrefix, loadProject, finish } from './lib/common.mjs';
import { runTemplateCheck } from './template-check.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

async function main() {
  const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  if (args.length !== 1) {
    console.log('usage: node tools/desk-check/local.mjs <path-to-your-file> [--docker]');
    process.exit(2);
  }
  const reject = (reason) => process.exit(finish(null, { accepted: false, reason }));
  const abs = resolve(args[0]);
  const rel = relative(ROOT, abs).split(sep).join('/');
  if (rel.startsWith('..')) reject('the file must be inside this repository, at its slot path');

  const project = loadProject(join(ROOT, 'desk', 'project.json'));
  const unsafe = isSafePath(rel);
  if (unsafe) reject(`bad path: ${unsafe}`);
  if (isProtected(project, rel)) reject(`path ${rel} is protected`);
  const match = matchSlot(project, rel);
  if (!match) reject(`path ${rel} is not a slot this project accepts`);
  let bytes;
  try {
    if (realpathSync(abs) !== join(realpathSync(ROOT), rel)) reject('the slot path must not contain a symlink');
    bytes = readPrefix(abs, match.slot.max_bytes + 1, { nonExecutable: true });
  } catch (error) {
    reject(error.code ? 'could not read a regular file at the slot path' : error.message);
  }
  if (bytes.length > match.slot.max_bytes) reject(`too large to verify: file exceeds ${match.slot.max_bytes} bytes`);

  console.log(`path: ${rel}`);
  console.log(`item: ${match.itemId}  (your pull request title must be exactly: ${match.itemId})`);
  console.log('not checked locally: the pull request adds only this file, and the path is not on main yet');

  const verdict = await runTemplateCheck({ text: bytes, path: rel, itemId: match.itemId, root: ROOT });
  process.exitCode = finish(null, verdict);
}

main();
