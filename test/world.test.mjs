import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { renderLanes } from '../src/catalogue.js';

function node(tag) {
  return { tag, children: [], append(...children) { this.children.push(...children); } };
}

test('an illustrated open lane leads to a claim for that specific lane', () => {
  const previous = globalThis.document;
  globalThis.document = { createElement: node };
  try {
    const { item_id: id, title, detail } = JSON.parse(readFileSync(new URL('../desk/items/g018.json', import.meta.url)));
    const list = node('div');
    renderLanes(list, [{ id, title, detail }], "open");
    const link = list.children[0].children.find(child => child.tag === 'a');
    assert.equal(link.href, 'https://loopfunder.com/help-build/ghost-run?claim=g018');
    assert.equal(link.textContent, 'Claim this spot');
  } finally {
    globalThis.document = previous;
  }
});

import { countLine, LeagueWorld, makeReplay, watchLeague } from '../src/league-world.js';
import { presence } from '../src/league-presence.js';
import { buildRunsIndex } from '../tools/registry/registry-format.mjs';

const json = file => JSON.parse(readFileSync(new URL(file, import.meta.url)));
const recorded = json('./fixtures/league-history.json');
const fixture = id => json('../desk/items/' + id + '.json');
const lane = id => ({ id, title: fixture(id).title, detail: fixture(id).detail, course: fixture(id).spec.course });
const openBoard = (...ids) => ({project:{slug:'ghost-run',state:'open'}, items:ids.map(id=>({...fixture(id),state:'open',live_agents:0}))});
const run = id => ({ id, author: '~ada', tape: [[1, 42]] });
const index = (...ids) => ({ version: 1, lanes: ['g004', 'g006', 'g018', 'g030'].map(lane), open: [], runs: ids.map(run) });
const event = (seq, kind, id = 'g006') => ({ seq, kind, at: '2026-12-01T10:00:00Z', item_id: id, handle: '~ada' });
const page = (cursor, live = [], events = []) => ({ now: '2026-12-01T10:00:01Z', cursor: String(cursor), live, events });
const marker = state => ({ state, item_id: 'g006', title: lane('g006').title, handle: '~ada', since: '2026-12-01T10:00:00Z' });

test('leases, checks, release and rejection replace the previous live snapshot', () => {
  const w = new LeagueWorld();
  w.publish(index());
  w.availability(openBoard('g006'));
  for (const [n, state] of ['claimed','submitted','checked','agreeing'].entries()) {
    w.activity(page(n, [marker(state)]));
    assert.equal(w.slot('g006').state, state);
    assert.equal(w.slot('g006').handle, '~ada');
  }
  for (const [n, kind] of ['released', 'rejected'].entries()) {
    w.activity(page(10 + n, [marker('claimed')]));
    w.activity(page(12 + n, [], [event(12 + n, kind)]));
    assert.equal(w.slot('g006').state, 'open');
  }
});

test('a desk acceptance waits for published bytes and withdrawal suppresses stale Pages copies', () => {
  const w = new LeagueWorld();
  w.publish(index());
  w.availability(openBoard('g006'));
  w.activity(page(1, [marker('claimed')]));
  w.activity(page(2, [marker('submitted')]));
  w.activity(page(3, [], [{ ...event(3, 'accepted'), tape: [[9, 999]] }]));
  assert.equal(w.slot('g006').state, 'pending');
  assert.deepEqual(w.visibleRuns(), []);
  w.publish(index('g006'));
  assert.deepEqual(w.slot('g006').run.tape, [[1,42]]);
  w.activity(page(4, [], [event(4, 'removed')]));
  w.publish(index('g006'));
  assert.equal(w.slot('g006').state, 'open');
  assert.deepEqual(w.visibleRuns(), []);
  w.activity(page(5, [], [event(3, 'accepted'), event(5,'accepted')]));
  w.publish(index('g006'));
  assert.equal(w.slot('g006').state, 'pending');
  const next = index('g006');
  next.runs[0].tape = [[2, 31]];
  w.publish(next);
  assert.deepEqual(w.slot('g006').run.tape, [[2, 31]]);
});

test('recorded replacement, missing seeds, mixed date precision and partial history finish at the current grid', () => {
  const w = new LeagueWorld();
  const published = index('g004', 'g006', 'g030');
  published.runs[0].author = '~sol-seed-a';
  w.publish(published);
  w.activity(recorded.activity);
  assert.equal(w.slot('g004').state, 'built');
  const timeline = { ...recorded.timeline, items: [...recorded.timeline.items].reverse() };
  const plan = makeReplay(w, timeline);
  assert.equal(plan.frame(0).size, 0);
  // Removed tapes are left out entirely: g004 appears once, as the current refill.
  assert.ok(plan.steps.every(step => !step.remove && !step.row.removed_at));
  assert.equal(plan.steps.filter(step => step.id === 'g004').length, 1);
  const first = plan.steps.findIndex(step => step.id === 'g004');
  assert.equal(plan.frame(first+1).get('g004').run.author, '~sol-seed-a');
  for (let i = 0; i <= plan.steps.length; i++) for (const slot of plan.frame(i).values()) assert.notEqual(slot.state, 'historical');
  assert.deepEqual([...plan.frame(plan.steps.length)].map(([id,s])=>[id,s.state]), [...w.lanes.keys()].map(id=>[id,w.slot(id).state]));
  assert.equal(plan.duration, Math.min(40000, plan.steps.length*250));
});

test('visible polling backs off the desk independently, refreshes offline arrivals, resumes the cursor and cancels on hide', async () => {
  const w = new LeagueWorld();
  w.publish(index());
  let time = 0, wake, timer, local = index(), online = true;
  const urls = [], rendered = [];
  const enable = watchLeague(w, () => rendered.push(w.slot('g006').state), {
    now: () => time, schedule(fn, delay) { wake = fn; timer = delay; }, cancel() { wake = null; },
    async read(url) {
      urls.push(String(url));
      if (String(url).startsWith('./')) return local;
      if (!online) throw Error('offline');
      if (String(url).includes('action=board')) return openBoard('g006');
      return page(123, [marker('claimed')]);
    }
  });
  await enable(true);
  assert.equal(timer, 15000);
  assert.ok(rendered.includes('claimed'));
  online = false;
  time += timer;
  await wake();
  assert.equal(w.slot('g006').state, 'unconfirmed');
  assert.match(urls.at(-1), /since=123/);
  local = index('g006');
  const before = urls.length;
  time += timer;
  await wake();
  assert.deepEqual(urls.slice(before), ['./runs/index.json']);
  assert.equal(w.slot('g006').state, 'built');
  assert.equal(w.slot('g006').at, new Date(time).toISOString());
  enable(false);
  assert.equal(wake, null);
});

test('Pages publishes every lane brief including occupied lanes and all three effort tiers', () => {
  const { index: packed } = buildRunsIndex([{ file: 'g001.json', text: readFileSync(new URL('../runs/g001.json', import.meta.url)) }]);
  const installed = readdirSync(new URL('../desk/items/', import.meta.url))
    .filter(name => /^g[0-9]{3}\.json$/.test(name)).map(name => name.slice(0, -5)).sort();
  assert.deepEqual(packed.lanes.map(lane => lane.id).sort(), installed);
  for (const data of packed.lanes) {
    assert.deepEqual(data.detail, fixture(data.id).detail);
    assert.equal(data.course, fixture(data.id).spec.course);
  }
  assert.equal(packed.lanes.find(row => row.id === 'g001').reserved, true);
});

test('optional presence sanitizes coordinates, caps markers, skips self, throttles moves and ignores late messages', async () => {
  let callback, time = 0, leaves = 0, peers, count;
  const sent = [];
  const module = { async join(project, options) {
    assert.equal(project, 'ghost-run');
    callback = options.onChange;
    return { active: true, move: p => sent.push(p), leave: () => leaves++ };
  }};
  const p = presence((rows, n) => { peers = rows; count = n; }, async () => module, () => time);
  await p.enable(true);
  callback({ enabled: true, selfKey: 'self', count: 80, visitors: [{key:'self',x:0,y:0},{x:NaN,y:2}, ...Array(75).fill({ x: 9999, y: -3, slot: '<img>', handle: '<script>' })] });
  assert.equal(peers.length, 50);
  assert.equal(count, 80);
  assert.deepEqual(peers[0], { x: 2048, y: 0 });
  for (let i=0; i<8; i++) { time += 50; p.move({ x: i, y: 1, slot: 'g018' }); }
  assert.equal(sent.length, 2);
  await p.enable(false);
  callback({ enabled: true, count: 3, visitors: [] });
  assert.equal(count, null);
  assert.equal(leaves, 1);
  await presence(()=>{}, async () => { throw Error('offline'); }).enable(true);
});

test('a request cancelled on hide or replay cannot mutate the resumed world', async () => {
  let pending = [];
  const w = new LeagueWorld();
  w.publish(index());
  const enable = watchLeague(w, () => {}, {
    read: () => new Promise(resolve => pending.push(resolve)),
    schedule: () => 1, cancel: () => {},
  });
  const old = enable(true);
  const [oldIndex, oldBoard, oldActivity] = pending;
  enable(false);
  pending = [];
  const fresh = enable(true);
  pending[0](index('g006'));
  pending[1](openBoard('g006'));
  pending[2](page(8));
  await fresh;
  oldIndex(index());
  oldBoard(openBoard('g006'));
  oldActivity(page(5, [marker('claimed')]));
  await old;
  assert.equal(w.cursor, '8');
  assert.equal(w.slot('g006').state, 'built');
  enable(false);
});

test('replay respects submillisecond timestamps and leaves withdrawn tapes out', () => {
  const w = new LeagueWorld();
  w.publish(index('g006','g030'));
  const t = n => '2026-12-01T17:00:00.10000' + n + '+00:00';
  const history = { items: [
    { item_id: 'g006', accepted_at: t(3), handle: '~new' },
    { item_id: 'g006', accepted_at: t(2), removed_at: t(4), handle: '~old' },
    { item_id: 'g030', accepted_at: t(1), handle: '~first' },
    { item_id: 'g018', accepted_at: t(5), removed_at: t(6), handle: '~past' },
  ] };
  const plan = makeReplay(w, history);
  assert.deepEqual(plan.steps.map(s => s.at), [1,3].map(t));
  assert.equal(plan.frame(1).get('g030').handle, '~first');
  assert.equal(plan.steps[1].row.handle, '~new');
  assert.equal(plan.frame(1).has('g018'), false);
  assert.notEqual(plan.frame(2).get('g018')?.state, 'built');
});

test('older run-only and open-list Pages indexes remain playable', () => {
  const w = new LeagueWorld();
  w.publish({ version: 1, runs: [run('g004')] });
  assert.equal(w.slot('g004').state, 'built');
  w.publish({ version: 1, runs: [run('g004')], open: [lane('g018')] });
  assert.equal(w.slot('g018').state,'unconfirmed');
  w.availability(openBoard('g018'));
  assert.equal(w.slot('g018').state, 'open');
});

test('claims require a matching currently open desk row and an available project', () => {
  const w=new LeagueWorld();w.publish(index());
  const candidate=openBoard('g006');const row=candidate.items[0];
  assert.notEqual(w.slot('g006').state,'open','a local commission alone has no claim');
  w.availability(candidate);
  assert.equal(w.slot('g006').state,'open');
  assert.notEqual(w.slot('g018').state,'open','unimported expansion');
  for(const change of [{state:'taken'},{state:'review'},{state:'merged'},{live_agents:1},{title:'Other brief'},
    {detail:{...row.detail,needs:['Different requirement']}},{slot_path:'runs/g007.json'}]){
    w.availability({...candidate,items:[{...row,...change}]});assert.notEqual(w.slot('g006').state,'open');
  }
  w.availability({...candidate,project:{...candidate.project,state:'paused'}});assert.notEqual(w.slot('g006').state,'open');
  w.availability({...candidate,items:[]});assert.notEqual(w.slot('g006').state,'open');
  w.availability(null);assert.notEqual(w.slot('g006').state,'open');
  assert.equal(w.lanes.get('g006').detail.preview, row.detail.preview);
});

test('returning to a visible tab removes the last claim while the new desk read is pending', async () => {
  const w = new LeagueWorld();
  w.publish(index()); w.availability(openBoard('g006'));
  let shown = w.slot('g006').state;
  const pending = [];
  const watch = watchLeague(w, () => { shown = w.slot('g006').state; }, {
    read: url => new Promise(resolve => pending.push({url:String(url), resolve})),
    schedule: () => 1, cancel: () => {},
  });
  const first = watch(true);
  try {
    assert.equal(shown,'unconfirmed');
  } finally {
    for (const {url,resolve} of pending) {
      resolve(url.startsWith('./') ? index() : url.includes('action=board') ? openBoard('g006') : page(1));
    }
    await first;
    watch(false);
  }
  assert.equal(shown, 'open');
});

for (const [name, reply, expected] of [
  ['removed', openBoard(), 'study'],
  ['taken', { ...openBoard(), items: [{ ...openBoard('g006').items[0], state: 'taken' }] }, 'claimed'],
  ['malformed', {}, 'unconfirmed'],
  ['failed', null, 'unconfirmed'],
]) {
  test('a ' + name + ' board takes effect while activity and the index are pending', async () => {
    const world = new LeagueWorld();
    world.publish(index());
    const requests = [];
    let nextPoll, shown;
    const enable = watchLeague(world, () => { shown = world.slot('g006').state; }, {
      read: () => {
        const request = Promise.withResolvers();
        requests.push(request);
        return request.promise;
      },
      schedule: fn => { nextPoll = fn; }, cancel() {},
    });
    const first = enable(true);
    requests[0].resolve(index());
    requests[1].resolve(openBoard('g006'));
    requests[2].resolve(page(1));
    await first;
    assert.equal(shown, 'open');
    const refresh = nextPoll();
    if (reply) requests[4].resolve(reply);
    else requests[4].reject(Error('HTTP 503'));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(shown, expected);
    requests[3].resolve(index());
    requests[5].resolve(page(2));
    await refresh;
    assert.equal(shown, expected);
    enable(false);
  });
}

test('a matching board cannot expose a new claim before activity, even across an index render', async () => {
  const world = new LeagueWorld();
  world.publish(index());
  const activity = Promise.withResolvers(), registry = Promise.withResolvers();
  const states = [];
  const enable = watchLeague(world, () => states.push(world.slot('g006').state), {
    read: url => String(url).startsWith('./') ? registry.promise
      : String(url).includes('action=board') ? Promise.resolve(openBoard('g006')) : activity.promise,
    schedule: () => 1, cancel() {},
  });
  const refresh = enable(true);
  await new Promise(resolve => setImmediate(resolve));
  registry.resolve(index());
  await new Promise(resolve => setImmediate(resolve));
  activity.resolve(page(3, [marker('claimed')]));
  await refresh;
  assert.ok(!states.includes('open'));
  assert.equal(states.at(-1), 'claimed');
  enable(false);
});

test('a focus return supersedes both old desk replies and shares the outstanding index', async () => {
  const world = new LeagueWorld(), requests = [];
  world.publish(index());
  let focusRead;
  const enable = watchLeague(world, () => {}, {
    read: (url, signal) => {
      const request = Promise.withResolvers();
      requests.push({ url: String(url), signal, ...request });
      return request.promise;
    }, schedule: fn => { focusRead = fn; return 1; }, cancel() {},
  });
  const old = enable(true);
  enable(true, { focusReturn: true });
  const fresh = focusRead();
  assert.equal(requests.length, 5);
  const [registry, oldBoard, oldActivity, board, activity] = requests;
  assert.equal(registry.signal.aborted, false);
  assert.equal(oldBoard.signal.aborted, true);
  assert.equal(oldActivity.signal.aborted, true);
  board.resolve(openBoard());
  activity.resolve(page(20));
  await fresh;
  assert.equal(world.slot('g006').state, 'study');
  registry.resolve(index('g004'));
  oldBoard.resolve(openBoard('g006'));
  oldActivity.resolve(page(21, [marker('claimed')]));
  await old;
  assert.equal(world.cursor, '20');
  assert.equal(world.slot('g006').state, 'study');
  assert.equal(world.slot('g004').state, 'built');
  enable(false);
});

test('one count line separates founding runs from contributors and takes open and ticket numbers only from the desk', () => {
  const runs = ['g001','g002','g003','g034','g004','g005'].map(id => ({ id }));
  const lanes = new Map(['g001','g002','g003','g034'].map(id => [id, { id, reserved: true }]));
  const board = new Map([['g004','merged'],['g005','merged'],['g008','merged'],['g006','open'],['g007','open'],['g009','taken']]
    .map(([item_id, state]) => [item_id, { item_id, state }]));
  assert.equal(countLine(runs, board, lanes), '7 runs built: 4 founding, 3 by contributors · 2 open of 6 tickets');
  assert.equal(countLine(runs, null, lanes), '6 runs built: 4 founding, 2 by contributors');
  assert.doesNotMatch(countLine(runs, null, lanes), /open|ticket/);
});
