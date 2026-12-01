// The run list credits the commit that added each file as it exists now. A
// run can be removed by the desk and later added again by someone else; the
// credit must follow the most recent addition, not the first one ever.
// The index builder replays every tape and publishes its finish stats.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addedBy, authorFrom, buildRunsIndex } from '../tools/registry/build-runs-index.mjs';

const noGit = process.env.GHOST_RUN_NO_GIT === '1';
const gitSkip = noGit ? 'Git commands disabled for this run'
  : spawnSync('git', ['--version']).status !== 0 && 'Git is unavailable';

function makeRepo() {
  const root = mkdtempSync(join(tmpdir(), 'registry-git-'));
  const repo = join(root, 'repo');
  mkdirSync(join(repo, 'runs'), { recursive: true });
  const git = (email, name, date, ...args) =>
    execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], {
      cwd: repo,
      env: { PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
      stdio: ['ignore', 'pipe', 'pipe'],
    }).toString();
  git('t@example.invalid', 't', '2026-01-01T00:00:00Z', 'init', '-q', '-b', 'main', '--template=');
  return { root, repo, git };
}

const ALICE = '11+alice@users.noreply.github.com';
const BOB = '22+bob@users.noreply.github.com';
const DESK = '363262555+loopfunder-desk[bot]@users.noreply.github.com';

test('run registry credits authors, sorts by slot, and replays every finish', () => {
  assert.equal(typeof buildRunsIndex, 'function', 'the run registry builder must exist');
  const seeds = ['g001', 'g002'].map((id) =>
    JSON.parse(readFileSync(new URL(`../runs/${id}.json`, import.meta.url), 'utf8')));
  const entries = [
    { file: 'g002.json', text: JSON.stringify(seeds[1]), email: BOB, name: 'Bob' },
    { file: 'g001.json', text: readFileSync(new URL('../runs/g001.json', import.meta.url)), email: DESK, message: 'Builder: ~carol' },
    { file: 'g003.json', text: '{broken' },
  ];
  const { index, skipped } = buildRunsIndex(entries);
  assert.equal(index.version, 1);
  assert.deepEqual(index.runs.map(({ id, course, author, ticks }) => ({ id, course, author, ticks })), [
    { id: 'g001', course: 'switchyard', author: '~carol', ticks: 180 },
    { id: 'g002', course: 'viaduct', author: 'bob', ticks: 216 },
  ]);
  assert.deepEqual(index.runs[0].tape, seeds[0].tape);
  assert.equal(skipped[0].file, 'g003.json');
});

test('authorFrom honours Builder: ~name only from the desk App', () => {
  assert.equal(authorFrom({ email: DESK, name: 'loopfunder-desk[bot]', message: 'g004 (#1)\n\nBuilder: ~carol' }), '~carol');
  assert.equal(authorFrom({ email: ALICE, name: 'Alice', message: 'g004 (#1)\n\nBuilder: ~carol' }), 'alice');
});

test('real git: a run removed by the desk and added again is credited to the newest adder', { skip: gitSkip }, () => {
  const { root, repo, git } = makeRepo();
  try {
    const commit = (email, name, date, msg) => (git(email, name, date, 'add', '-A'), git(email, name, date, 'commit', '-q', '-m', msg));
    writeFileSync(join(repo, 'runs', 'g004.json'), '{"id":"g004","v":1}');
    commit(ALICE, 'Alice', '2026-02-01T00:00:00Z', 'g004 (#1)');
    assert.equal(authorFrom(addedBy('g004.json', repo)), 'alice');

    rmSync(join(repo, 'runs', 'g004.json'));
    commit(DESK, 'loopfunder-desk[bot]', '2026-03-01T00:00:00Z', 'Remove g004 (#2)');
    writeFileSync(join(repo, 'runs', 'g004.json'), '{"id":"g004","v":2}');
    // Credit follows history, not dates: a re-adding commit with an earlier date is still the newest addition.
    commit(BOB, 'Bob', '2026-01-15T00:00:00Z', 'g004 (#3)');
    assert.equal(authorFrom(addedBy('g004.json', repo)), 'bob');

    rmSync(join(repo, 'runs', 'g004.json'));
    commit(DESK, 'loopfunder-desk[bot]', '2026-04-01T00:00:00Z', 'Remove g004 (#4)');
    writeFileSync(join(repo, 'runs', 'g004.json'), '{"id":"g004","v":3}');
    commit(DESK, 'loopfunder-desk[bot]', '2026-05-01T00:00:00Z', 'g004 (#5)\n\nBuilder: ~carol');
    assert.equal(authorFrom(addedBy('g004.json', repo)), '~carol');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('real git: a run never removed keeps its only adder, and a missing file gives no author', { skip: gitSkip }, () => {
  const { root, repo, git } = makeRepo();
  try {
    writeFileSync(join(repo, 'runs', 'g004.json'), '{}');
    git(ALICE, 'Alice', '2026-02-01T00:00:00Z', 'add', '-A');
    git(ALICE, 'Alice', '2026-02-01T00:00:00Z', 'commit', '-q', '-m', 'g004 (#1)');
    writeFileSync(join(repo, 'runs', 'g004.json'), '{"edited":true}');
    git(BOB, 'Bob', '2026-03-01T00:00:00Z', 'commit', '-q', '-am', 'edit g004');
    assert.equal(authorFrom(addedBy('g004.json', repo)), 'alice', 'an edit is not an addition');
    assert.deepEqual(addedBy('g033.json', repo), {});
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the registry flags duplicate decoded inputs across merged lanes before publication', () => {
  const seed = JSON.parse(readFileSync(new URL('../runs/g001.json', import.meta.url)));
  const entries = ['g001', 'g004'].map(id => ({
    file: id + '.json', text: id === 'g001' ? readFileSync(new URL('../runs/g001.json', import.meta.url)) : JSON.stringify({ ...seed, id }),
  }));
  const { index, skipped } = buildRunsIndex(entries);
  assert.deepEqual(index.runs.map(run => run.id), ['g001']);
  assert.equal(skipped.length, 1);
  assert.equal(skipped[0].file, 'g004.json');
  assert.match(skipped[0].reason, /g001\.json has the same decoded inputs/);
});
