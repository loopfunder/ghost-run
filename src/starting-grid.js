import { appendClaim, plate, renderCrestPair, renderLanes } from './catalogue.js';
import { crestEvidence } from './crest-marks.js';
import { countLine, deskUrl, LeagueWorld, makeReplay, readJson, relativeTime, slotLabel, watchLeague } from './league-world.js';
import { presence } from './league-presence.js';
import { ghostFrames } from './race.js';

const el = id => document.getElementById(id);
const make = (tag, text) => Object.assign(document.createElement(tag), { textContent: text });
const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' });

export function mountGrid({ courses, initial, updateRace, chooseRun, redraw }) {
  const world = new LeagueWorld();
  world.publish({ version: 1, ...initial });
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const buttons = new Map(), rows = new Map();
  const courseById = new Map(courses.map(course => [course.id, course]));
  const dialog = el('lane-dialog'), range = el('history-step');
  let slots = new Map(), locations = new Map(), selectedLane, detailKey, peers = [];
  let replay = false, historyRead, plan, position = 0, playing = false, timer, epoch = 0, wanted = !reduced.matches;
  let oldStatuses = new Map(), listKey, lastStep;
  for (const course of courses) {
    const row = document.createElement('section');
    row.className = 'grid-row';
    const cells = document.createElement('div');
    cells.className = 'grid-cells';
    row.append(make('h4', course.title), cells);
    el('world-lanes').append(row);
    rows.set(course.id, cells);
  }

  const people = presence((value, count) => {
    peers = value;
    el('people-count').textContent = count === null ? '' : count + (count === 1 ? ' person here' : ' people here');
    for (const [id, button] of buttons) button.classList.toggle('visited', peers.some(p => p.slot === id));
    redraw();
  });

  function activityStrip() {
    const lines = [], arrivals = [];
    for (const [id, slot] of slots) {
      const title = slot.run?.title || world.lanes.get(id).title;
      const line = { id, text: title + ' · ' + slotLabel(slot), at: slot.since || slot.at };
      if (slot.state === 'built') arrivals.push(line);
      else if (!['open', 'empty', 'study', 'unconfirmed'].includes(slot.state)) lines.push(line);
    }
    arrivals.sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0) || a.id.localeCompare(b.id));
    lines.push(...arrivals.slice(0, 5));
    const labels = lines.map(line => line.text + ' · ' + relativeTime(line.at));
    const key = JSON.stringify(labels);
    if (key !== listKey) {
      el('activity-list').replaceChildren(...(labels.length ? labels : ['Waiting for the first arrival.']).map(label => make('li', label)));
      listKey = key;
    }
    const next = new Map([...slots].map(([id, slot]) => [id, slotLabel(slot)]));
    const changes = [];
    for (const [id, label] of next) {
      if (oldStatuses.has(id) && oldStatuses.get(id) !== label) changes.push(id.toUpperCase() + ' · ' + label);
    }
    if (changes.length) el('world-announcement').textContent = changes.length > 5 ? changes.length + ' lane statuses updated.' : changes.join('. ');
    oldStatuses = next;
  }

  const status = el('dialog-state'), body = el('lane-detail');
  const closeButton = dialog.querySelector('form[method="dialog"] button');
  let claimContent = [], returnToClaim = false;
  status.addEventListener('blur', () => { returnToClaim = false; });

  function detail(id) {
    const lane = world.lanes.get(id), slot = slots.get(id);
    if (!lane || !slot) {
      body.replaceChildren();
      dialog.close();
      return;
    }
    el('dialog-title').textContent = slot.run?.title || lane.title;
    status.textContent = slotLabel(slot);
    const open = !replay && slot.state === 'open';
    const historyNote = replay && ['historical','empty'].includes(slot.state);
    // Desk status changes only affect the status line and the claim. Keep the
    // disclosure, its expanded state and its keyboard position across replies.
    const key = JSON.stringify([id, lane, Boolean(slot.run), historyNote && slot.state]);
    if ((!open || key !== detailKey) && claimContent.includes(document.activeElement)) {
      status.focus({ preventScroll: true });
      returnToClaim = true;
    }

    if (key !== detailKey) {
      if (body.contains(document.activeElement)) {
        // A published race removes the disclosure. Keep its reader on a working control.
        (slot.run ? closeButton : status).focus({ preventScroll: true });
      }
      detailKey = key;
      claimContent = [];
      body.replaceChildren();
      if (slot.run) {
        const course = courseById.get(slot.run.course || lane.course);
        const evidence = course && lane.crest ? crestEvidence(course, ghostFrames(course, slot.run.tape), lane.crest) : null;
        const alt = evidence
          ? `Published flight path marking HIGH ${evidence.high.arc.apex} over ${evidence.high.label} and LOW ${evidence.low.arc.apex} over ${evidence.low.label}`
          : 'Published flight path';
        const view = make('button', 'View race');
        view.className = 'secondary';
        view.onclick = () => { dialog.close(); chooseRun(id); };
        body.append(plate('./thumbs/' + id + '.svg', alt), ...(evidence ? [renderCrestPair(evidence)] : []), view);
      } else if (historyNote) {
        body.append(make('p', slot.state === 'historical' ? 'This earlier tape is no longer in the published library.' : 'No tape had arrived in this lane.'));
      } else if (lane.detail) {
        renderLanes(body, [lane], 'study', courseById);
      }
    }
    if (open && !claimContent.length) {
      claimContent = appendClaim(body.firstElementChild, id);
      if (returnToClaim && document.activeElement === status) body.querySelector('a').focus({ preventScroll: true });
    } else if (!open && claimContent.length) {
      for (const node of claimContent) node.remove();
      claimContent = [];
    }
    if (!open && !slot.provisional && returnToClaim) {
      // The status can hold focus while a reply is outstanding. Once the
      // denial is final, the disclosure is the next useful keyboard stop.
      returnToClaim = false;
      if (document.activeElement === status) {
        const next = body.querySelector('summary') || closeButton;
        next.focus({ preventScroll: true });
      }
    }
  }

  function open(id) {
    const slot = slots.get(id);
    if (!slot) return;
    if (slot.run) { chooseRun(id); return; }
    selectedLane = id;
    detail(id);
    if (!dialog.open) dialog.showModal();
  }
  dialog.addEventListener('close', () => { selectedLane = null; detailKey = null; returnToClaim = false; });
  function buttonFor(lane, course) {
    let button = buttons.get(lane.id);
    if (button) return button;
    button = document.createElement('button');
    button.type = 'button';
    button.dataset.lane = lane.id;
    const code = make('strong', lane.id.toUpperCase());
    const status = make('span', '');
    button.append(code, status);
    button.onclick = () => open(lane.id);
    const point = () => {
      el('lane-tip').textContent = button.title;
      if (locations.has(lane.id)) people.move(locations.get(lane.id));
    };
    const clearTip = () => {
      const focused = document.activeElement?.closest('[data-lane]');
      el('lane-tip').textContent = focused?.title || '';
    };
    button.onblur = () => { el('lane-tip').textContent = ''; };
    button.onpointerleave = clearTip;
    button.onfocus = point;
    button.onpointerenter = point;
    rows.get(course.id).append(button);
    buttons.set(lane.id, button);
    return button;
  }

  function layout() {
    const all = [...world.lanes.values()].sort((a, b) => a.id.localeCompare(b.id));
    const next = new Map();
    for (const [y, course] of courses.entries()) {
      const lanes = all.filter(lane => {
        // Version-one indexes published before lane coordinates still carry
        // their course name in every unfilled commission title.
        const owner = lane.course || world.runs.get(lane.id)?.course || courses.find(c => lane.title.startsWith(c.title))?.id;
        return owner === course.id;
      });
      lanes.forEach((lane, i) => {
        const slot = slots.get(lane.id);
        const button = buttonFor(lane, course);
        const previous = button.dataset.state;
        const label = slotLabel(slot);
        button.dataset.state = slot.state;
        button.title = (slot.run?.title || lane.title) + ' · ' + label;
        button.setAttribute('aria-label', lane.id.toUpperCase() + ' · ' + button.title);
        if (document.activeElement === button) el('lane-tip').textContent = button.title;
        const image = button.querySelector('img');
        if (slot.run && !image) button.prepend(plate('./thumbs/' + lane.id + '.svg', ''));
        if (!slot.run && image) image.remove();
        button.lastChild.textContent = ({ built: 'Placed', historical: 'Past tape', empty: 'Empty', study: 'Study', unconfirmed: 'Study', open: 'Open', claimed: 'Claimed', pending: 'Landing' })[slot.state] || 'Checking';
        button.classList.toggle('visited', peers.some(p => p.slot === lane.id));
        if (previous && previous !== 'built' && slot.state === 'built' && !reduced.matches) {
          button.animate([{ transform: 'translateY(-4px)', outline: '3px solid var(--gold)' }, { transform: 'none', outline: '0 solid transparent' }], 700);
        }
        next.set(lane.id, { slot: lane.id, x: course.finish * (i + .5) / lanes.length, y, state: slot.state, label });
      });
    }
    for (const [id, button] of buttons) if (!next.has(id)) { button.remove(); buttons.delete(id); }
    locations = next;
  }

  function render(step = null) {
    const frame = replay && plan ? plan.frame(position) : null;
    slots = new Map([...world.lanes.keys()].map(id => [id, replay ? frame?.get(id) || { state: 'empty' } : world.slot(id)]));
    layout();
    if (!replay) activityStrip();
    const runs = world.visibleRuns().filter(run => slots.get(run.id)?.run);
    updateRace(runs, replay, step?.id, world.preview, replay && plan && position === plan.steps.length, world.lanes,
      countLine(world.visibleRuns(), world.board, world.lanes));
    if (selectedLane && dialog.open) detail(selectedLane);
    redraw();
  }

  const watch = watchLeague(world, () => { if (!replay) render(); });
  let focusPending = false;
  function sync() {
    const live = !document.hidden && !replay;
    if (!live) focusPending = false;
    void watch(live);
    void people.enable(live && wanted);
    el('visitors').setAttribute('aria-pressed', String(wanted));
    el('visitors').textContent = wanted ? 'Hide visitors' : 'Show visitors';
  }
  el('visitors').onclick = () => { wanted = !wanted; sync(); };
  function pause() {
    clearTimeout(timer);
    playing = false;
    el('history-play').textContent = plan && position === plan.steps.length ? 'Play again' : 'Play';
  }
  function seek(n) {
    position = n;
    range.value = n;
    const step = plan.steps[n - 1];
    lastStep = step?.id;
    render(step);
    const count = [...slots.values()].filter(s => s.run || s.state === 'historical').length;
    const when = step?.at ? date.format(new Date(step.at)) + ' UTC' : 'Date unrecorded';
    const event = step ? step.id.toUpperCase() + ' · ' + slotLabel({ state: 'built', handle: slots.get(step.id)?.handle }) : 'Before the first tape';
    el('history-caption').textContent = [when, count + (count === 1 ? ' tape' : ' tapes'), event, n === plan.steps.length ? 'Present grid' : ''].filter(Boolean).join(' · ');
    range.setAttribute('aria-valuetext', el('history-caption').textContent);
  }
  function scheduleStep() {
    clearTimeout(timer);
    const start = performance.now(), speed = Number(el('history-speed').value), from = position;
    const interval = plan.duration / plan.steps.length / speed;
    function next() {
      if (!playing) return;
      seek(Math.min(plan.steps.length, from + Math.max(position - from + 1, Math.floor((performance.now() - start) / interval))));
      if (position === plan.steps.length) pause();
      else timer = setTimeout(next, Math.max(0, start + (position - from + 1) * interval - performance.now()));
    }
    timer = setTimeout(next, interval);
  }
  function play() {
    if (!plan?.steps.length) return;
    if (position === plan.steps.length) seek(0);
    playing = true;
    el('history-play').textContent = 'Pause';
    scheduleStep();
  }
  range.oninput = () => { seek(Number(range.value)); pause(); };
  el('history-play').onclick = () => playing ? pause() : play();
  el('history-speed').onchange = () => { if (playing) scheduleStep(); };

  async function mode(next, focus = true) {
    if (next === replay) return;
    const turn = ++epoch;
    replay = next;
    pause();
    plan = null;
    lastStep = null;
    position = 0;
    const url = new URL(location.href);
    if (next) url.searchParams.set('replay', '1');
    else url.searchParams.delete('replay');
    history.replaceState(null, '', url);
    el('history-panel').hidden = !next;
    for (const id of ['history-link', 'happening', 'visitors', 'people-count']) el(id).hidden = next;
    if (focus) el(next ? 'back-live' : 'history-link').focus({ preventScroll: true });
    if (dialog.open) dialog.close();
    render();
    sync();
    if (!next) return;
    range.disabled = el('history-play').disabled = true;
    range.value = 0;
    el('history-source').textContent = '';
    el('history-caption').textContent = 'Reading league history…';
    historyRead ??= readJson(deskUrl('timeline'), AbortSignal.timeout(7000)).then(data =>
      data?.project === 'ghost-run' && Array.isArray(data.items) ? data : null).catch(() => null);
    // A direct replay link can open before the first live poll. Capture its
    // occupancy once so a withdrawn tape in a lagging index stays withdrawn.
    const occupancy = world.cursor === null && !document.hidden
      ? readJson(deskUrl('activity'), AbortSignal.timeout(7000)).catch(() => null) : null;
    const [data, snapshot] = await Promise.all([historyRead, occupancy]);
    if (turn !== epoch) return;
    if (snapshot) {
      try { world.activity(snapshot); } catch { /* replay from the published index */ }
    }
    plan = makeReplay(world, data);
    range.max = plan.steps.length;
    range.disabled = el('history-play').disabled = !plan.steps.length;
    el('history-source').textContent = !data ? 'Published tapes · dates unavailable' : data.truncated ? 'Partial desk history' : '';
    seek(0);
    if (!reduced.matches && !document.hidden) play();
  }
  el('history-link').onclick = e => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
    e.preventDefault();
    void mode(true);
  };
  el('back-live').onclick = () => void mode(false);
  document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); sync(); });
  reduced.addEventListener('change', () => {
    wanted = !reduced.matches;
    if (reduced.matches) { pause(); for (const animation of el('world-lanes').getAnimations({subtree:true})) animation.cancel(); }
    sync();
  });
  window.addEventListener('blur', () => { focusPending = !document.hidden && !replay; });
  window.addEventListener('focus', () => {
    if (focusPending && !document.hidden && !replay) void watch(true, { focusReturn: true });
    focusPending = false;
  });
  window.addEventListener('pagehide', () => { focusPending = false; pause(); void watch(false); void people.enable(false); });
  window.addEventListener('pageshow', sync);
  render();
  if (new URLSearchParams(location.search).get('replay') === '1') {
    void mode(true, false);
    el('starting-grid').scrollIntoView({ block: 'center' });
  } else sync();
  return { open, has: id => slots.has(id), focus: point => people.move(point), scene: () => ({ locations, peers, lastStep }) };
}
