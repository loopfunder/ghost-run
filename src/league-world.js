// Pages owns the tapes. Desk rows describe occupancy and history only.
export const deskUrl = action => 'https://loopfunder.com/api/desk?' + new URLSearchParams({ action, project: 'ghost-run' });
export const claimUrl = id => 'https://loopfunder.com/help-build/ghost-run?claim=' + encodeURIComponent(id);
const awaitingReply = Symbol('awaiting desk reply');
const laneId = /^g\d{3}$/;
const inFlight = new Set(['claimed', 'submitted', 'checked', 'agreeing']);

export function publicHandle(value) {
  return typeof value === 'string' && /^[~@]?[a-z0-9][a-z0-9-]{0,38}$/i.test(value) && value !== 'unknown' ? value : '';
}

export function relativeTime(at, now = Date.now()) {
  const minutes = Math.floor(Math.max(0, now - Date.parse(at)) / 60000);
  if (!Number.isFinite(minutes)) return 'Date unrecorded';
  if (!minutes) return 'Just now';
  if (minutes < 60) return minutes + ' min ago';
  if (minutes < 1440) return Math.floor(minutes / 60) + ' hr ago';
  return Math.floor(minutes / 1440) + ' days ago';
}

function laneBrief(detail) {
  if (!detail) return null;
  return JSON.stringify([detail.summary, detail.tier, detail.preview, detail.effort?.minutes,
    detail.effort?.model, detail.effort?.why, detail.needs]);
}

export class LeagueWorld {
  runs = new Map();
  lanes = new Map();
  live = new Map();
  accepted = new Map();
  board = null;
  claimsPending = false;
  claimsConfirmed = false;
  removed = new Map();
  observed = new Map();
  cursor = null;
  seq = -1;
  preview = true;
  initialized = false;

  publish(index, now = Date.now()) {
    if (index.version !== 1 || !Array.isArray(index.runs) || (index.open != null && !Array.isArray(index.open))) throw Error('Missing lane index');
    const runs = new Map(index.runs.map(run => [run.id, run]));
    const lanes = new Map((index.lanes || []).map(lane => [lane.id, lane]));
    for (const lane of index.open || []) lanes.set(lane.id, { ...lanes.get(lane.id), ...lane });
    this.lanes = lanes;
    const previous = this.runs;
    for (const [id, run] of runs) {
      if (!this.lanes.has(id)) this.lanes.set(id, { id, title: run.title, course: run.course });
      if (this.initialized && !previous.has(id)) this.observed.set(id, new Date(now).toISOString());
    }
    for (const id of previous.keys()) {
      if (!runs.has(id)) {
        this.observed.delete(id);
        if (!this.removed.has(id)) this.accepted.delete(id);
      }
    }
    for (const [id, oldTape] of this.removed) {
      // Wait for Pages to drop old bytes or deliver a distinct replacement.
      if (!runs.has(id) || (this.accepted.has(id) && JSON.stringify(runs.get(id)) !== oldTape)) this.removed.delete(id);
    }
    this.runs = runs;
    this.preview = Boolean(index.preview);
    this.initialized = true;
  }

  activity(page) {
    if (typeof page?.cursor !== 'string' || !Array.isArray(page.events) || !Array.isArray(page.live)) throw Error('Missing activity');
    this.live = new Map(page.live.filter(row => laneId.test(row?.item_id) && inFlight.has(row.state)).map(row => [row.item_id, row]));
    for (const e of [...page.events].sort((a, b) => a?.seq - b?.seq)) {
      if (!laneId.test(e?.item_id) || !Number.isSafeInteger(e.seq) || e.seq <= this.seq) continue;
      this.seq = e.seq;
      if (e.kind === 'removed') {
        this.removed.set(e.item_id, JSON.stringify(this.runs.get(e.item_id)));
        this.accepted.delete(e.item_id);
        this.observed.delete(e.item_id);
      }
      if (e.kind === 'accepted') {
        this.accepted.set(e.item_id, e);
        // A cursorless batch may contain both an old withdrawal and the placement
        // already in today's index. Match the published credit in that case.
        const run = this.runs.get(e.item_id);
        if (this.cursor === null && run && publicHandle(run.author) && run.author === e.handle) this.removed.delete(e.item_id);
      }
    }
    this.cursor = page.cursor;
  }

  availability(reply, activityReady = true) {
    this.board = reply?.project?.slug === 'ghost-run' && reply.project.state === 'open' && Array.isArray(reply.items)
      ? new Map(reply.items.filter(row => laneId.test(row?.item_id)).map(row => [row.item_id, row])) : null;
    this.claimsConfirmed = activityReady === true;
    // Only a still-outstanding successful reply could turn this check into a
    // claim. A failed read, malformed board or mismatched row is definitive.
    this.claimsPending = this.board ? activityReady === awaitingReply : reply === awaitingReply && activityReady !== false;
  }

  visibleRuns() {
    return [...this.runs.values()].filter(run => !this.removed.has(run.id));
  }

  slot(id) {
    const run = !this.removed.has(id) && this.runs.get(id);
    const event = this.accepted.get(id);
    if (run) return { state: 'built', run, handle: publicHandle(event?.handle) || publicHandle(run.author), at: event?.at || this.observed.get(id) };
    if (this.live.has(id)) return { ...this.live.get(id), handle: publicHandle(this.live.get(id).handle) };
    if (event) return { state: 'pending', handle: publicHandle(event.handle), at: event.at };
    const lane = this.lanes.get(id);
    if (!lane?.detail || lane.reserved) return { state: 'empty' };
    if (!this.board) return { state: 'unconfirmed', provisional: this.claimsPending };
    const ticket = this.board.get(id);
    if (!ticket) return { state: 'study' };
    if (ticket.state === 'taken' || ticket.live_agents > 0) return { state: 'claimed' };
    if (ticket.state === 'merged') return { state: 'pending' };
    if (['submitted', 'review'].includes(ticket.state)) return { state: 'submitted' };
    if (ticket.state !== 'open' || ticket.live_agents !== 0 || ticket.slot_path !== 'runs/' + id + '.json' ||
        ticket.title !== lane.title || laneBrief(ticket.detail) !== laneBrief(lane.detail)) return { state: 'unconfirmed' };
    return this.claimsConfirmed ? { state: 'open' } : { state: 'unconfirmed', provisional: this.claimsPending };
  }
}

// One honest count line. Founding tapes are built runs that are not desk tickets; the contributors'
// built number and the open and ticket numbers come only from the desk's board read. Without that read
// the line keeps the founding/built part (founding = reserved lanes) and states no open or ticket numbers.
export function countLine(runs, board, lanes) {
  const word = n => n === 1 ? 'run' : 'runs';
  if (!(board instanceof Map)) {
    const founding = runs.filter(run => lanes?.get(run.id)?.reserved).length;
    return runs.length + ' ' + word(runs.length) + ' built: ' + founding + ' founding, ' + (runs.length - founding) + ' by contributors';
  }
  const rows = [...board.values()];
  const founding = runs.filter(run => !board.has(run.id)).length;
  const merged = rows.filter(row => row.state === 'merged').length;
  const open = rows.filter(row => row.state === 'open').length;
  const built = founding + merged;
  return built + ' ' + word(built) + ' built: ' + founding + ' founding, ' + merged + ' by contributors · ' + open + ' open of ' + rows.length + ' tickets';
}

export function slotLabel({ state, handle }) {
  if (state === 'claimed') return handle ? 'Claimed by ' + handle : 'Claimed';
  if (inFlight.has(state)) return 'Being checked' + (handle ? ' · ' + handle : '');
  if (state === 'built' || state === 'historical') return (state === 'historical' ? 'Historical tape · ' : '') + (handle ? 'Placed by ' + handle : 'Placed · runner name unavailable');
  if (state === 'pending') return 'Accepted · awaiting published tape';
  if (state === 'unconfirmed') return 'Desk availability unconfirmed';
  if (state === 'study') return 'Lane study · no desk ticket';
  return state === 'open' ? 'Open lane' : 'Empty lane';
}

export async function readJson(url, signal) {
  const response = await fetch(url, { credentials: 'omit', cache: 'no-cache', signal });
  if (!response.ok) throw Error('Data unavailable');
  return response.json();
}

// The local index keeps its own cadence even through a desk outage. Abandon
// in-flight generations on hide/replay so old responses cannot overwrite live.
export function watchLeague(world, render, { read = readJson, schedule = setTimeout, cancel = clearTimeout, now = Date.now } = {}) {
  let session, desk, deskWork, timer, focusTimer, failures = 0, retryAt = 0;

  function cancelFocusRead() {
    if (focusTimer !== undefined) cancel(focusTimer);
    focusTimer = undefined;
  }

  function refreshDesk() {
    cancelFocusRead();
    desk?.abort();
    desk = new AbortController();
    const generation = desk.signal;
    const signal = AbortSignal.any([generation, AbortSignal.timeout(8000)]);
    const url = new URL(deskUrl('activity'));
    if (world.cursor !== null) url.searchParams.set('since', world.cursor);
    let board = awaitingReply, activityReady = awaitingReply;

    // Either reply can revoke a claim. Only matching replies from this read
    // can grant one, including when an intervening index update renders lanes.
    function update() {
      world.availability(board, activityReady);
      render();
    }
    const boardRead = read(deskUrl('board'), signal).catch(() => null).then(reply => {
      if (generation.aborted) return;
      board = reply ?? null;
      update();
    });
    const activityRead = read(url, signal).catch(() => null).then(reply => {
      if (generation.aborted) return;
      try {
        world.activity(reply);
        activityReady = true;
      } catch {
        activityReady = false;
        world.live.clear();
      }
      update();
    });
    deskWork = Promise.all([boardRead, activityRead]).then(() => {
      if (generation.aborted) return;
      deskWork = null;
      if (activityReady === true && world.board) {
        failures = 0;
        retryAt = 0;
      } else {
        retryAt = now() + Math.min(240000, 15000 * 2 ** ++failures);
      }
    });
    return deskWork;
  }

  async function poll(current) {
    const started = now();
    const signal = AbortSignal.any([current.signal, AbortSignal.timeout(8000)]);
    const indexRead = read('./runs/index.json', signal).then(index => {
      if (current.signal.aborted) return;
      world.publish(index, now());
      render();
    }).catch(() => {});
    await Promise.all([indexRead, deskWork ?? (started >= retryAt ? refreshDesk() : null)]);
    if (!current.signal.aborted) timer = schedule(() => poll(current), Math.max(0, 15000 - (now() - started)));
  }
  return (enabled, { focusReturn = false } = {}) => {
    if (enabled === Boolean(session)) {
      if (enabled && focusReturn) {
        desk?.abort();
        deskWork = null;
        cancelFocusRead();
        if (world.board) {
          world.availability(awaitingReply, awaitingReply);
          render();
        }
        // Revoke synchronously, then share one desk read across a burst of returns.
        if (now() >= retryAt) focusTimer = schedule(refreshDesk, 100);
      }
      return;
    }
    cancel(timer);
    cancelFocusRead();
    session?.abort();
    desk?.abort();
    deskWork = null;
    world.availability(awaitingReply, awaitingReply);
    session = enabled ? new AbortController() : null;
    if (session) {
      render();
      return poll(session);
    }
  };
}

export function makeReplay(world, timeline) {
  const runs = new Map(world.visibleRuns().map(run => [run.id, run]));
  const dated = (timeline?.items || []).filter(row => world.lanes.has(row?.item_id) && Number.isFinite(Date.parse(row.accepted_at)));
  // A removed tape never appears in the public replay; a refill arrives as a normal placement.
  const history = dated.filter(row => !row.removed_at);
  const current = new Set(history.map(row => row.item_id));
  const former = new Set(dated.filter(row => row.removed_at).map(row => row.item_id));
  const steps = [];
  const add = (row, at, remove, order) => steps.push({ id: row.item_id, row, at, remove, order });
  for (const row of history) add(row, row.accepted_at, false, Date.parse(row.accepted_at));
  for (const [id, run] of runs) {
    if (!current.has(id)) add({ item_id: id, handle: run.author }, null, false, former.has(id) ? Infinity : -Infinity);
  }
  // The desk returns both millisecond and microsecond ISO timestamps.
  const fraction = at => (at?.match(/\.(\d+)/)?.[1] || '').padEnd(9, '0');
  steps.sort((a, b) => a.order - b.order || fraction(a.at).localeCompare(fraction(b.at)) || a.id.localeCompare(b.id));
  return { steps, duration: Math.min(40000, steps.length * 250), frame(position) {
    const active = new Map();
    for (const { id, row, remove } of steps.slice(0, position)) {
      if (!remove) active.set(id, row);
      else if (active.get(id) === row) active.delete(id);
    }
    const slots = new Map();
    for (const [id, row] of active) {
      const run = !row.removed_at && runs.get(id);
      slots.set(id, { state: run ? 'built' : 'historical', run, handle: publicHandle(row.handle) || publicHandle(run?.author) });
    }
    if (position === steps.length) {
      slots.clear();
      for (const [id] of world.lanes) slots.set(id, world.slot(id));
    }
    return slots;
  }};
}
