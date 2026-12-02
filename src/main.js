import { mountGrid } from './starting-grid.js';
import { plate, renderRecord } from './catalogue.js';
import { crestEvidence } from './crest-marks.js';
import { compileCourse, JUMP, SPRINT, startRun, step, TICKS_PER_SECOND } from './engine.js';
import { frameAt, ghostFrames, heldMask, seconds, selectionFor } from './race.js';
import { drawCourse } from './view.js';

const courseIds = ['switchyard', 'viaduct', 'terminus'];
const seedIds = ['g003', 'g002', 'g034', 'g001'];
// The racetrack opens on the strongest accepted tape: the showcase run that lands
// exactly on the Last Terminus target, then the original terminus run.
const featuredIds = ['g030', 'g003'];
const keyBits = new Map([['ArrowRight', SPRINT], ['KeyD', SPRINT], ['Space', JUMP], ['ArrowUp', JUMP], ['KeyW', JUMP]]);
const tickMs = 1000 / TICKS_PER_SECOND;
const el = (id) => document.getElementById(id);
const canvas = el('track');
const launch = el('launch');
const watch = el('watch');
const pauseButton = el('pause');
const controls = new Map();
const controlButtons = new Map([[el('sprint'), SPRINT], [el('jump'), JUMP]]);

async function fetchJson(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(8000), cache: 'no-cache' });
  if (!response.ok) throw new Error(`Could not load ${url}`);
  return response.json();
}

async function loadRuns(courses) {
  try {
    const index = await fetchJson('./runs/index.json');
    if (index.version !== 1 || !Array.isArray(index.runs) || (index.open != null && !Array.isArray(index.open))) throw new Error('Invalid run registry');
    return { ...index, preview: false };
  } catch {
    const candidates = await Promise.allSettled(seedIds.map((id) => fetchJson(`./runs/${id}.json`)));
    const runs = candidates.flatMap((candidate) => {
      if (candidate.status !== 'fulfilled') return [];
      const data = candidate.value;
      const course = courses.find(({ id }) => id === data.course);
      if (!course) return [];
      const finish = ghostFrames(course, data.tape).at(-1);
      if (finish.status !== 'finished') return [];
      return [{ ...data, author: 'Loopfunder', ticks: finish.tick }];
    });
    return { runs, open: undefined, preview: true };
  }
}

function appendLink(list, href, className, label) {
  const link = document.createElement('a');
  link.href = href;
  if (className) link.className = className;
  if (label) link.textContent = label;
  list.append(link);
  return link;
}

function addText(node, className, text) {
  const span = document.createElement('span');
  span.className = className;
  span.textContent = text;
  node.append(span);
}

function tapeStrip(tape) {
  const strip = document.createElement('span');
  strip.className = 'tape-strip';
  strip.setAttribute('aria-hidden', 'true');
  for (const [mask, duration] of tape) {
    const segment = document.createElement('i');
    segment.dataset.mask = mask;
    segment.style.flexGrow = duration;
    strip.append(segment);
  }
  return strip;
}

function flightPath(frames, course, evidence = null) {
  const svgNode = (name, attributes) => {
    const node = document.createElementNS('http://www.w3.org/2000/svg', name);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    return node;
  };
  const plot = svgNode('svg', { viewBox: '0 0 188 38', 'aria-hidden': 'true' });
  const toX = x => 4 + 180 * x / course.finish;
  const toY = y => 33 - y * .74;
  const points = frames.map(({ x, y }) => `${toX(x).toFixed(2)},${toY(y).toFixed(2)}`);
  if (evidence) {
    for (const [entry, color] of [[evidence.high, '#b87410'], [evidence.low, '#1e7b70']]) {
      const mx = toX(entry.arc.summit).toFixed(2);
      const my = toY(entry.arc.apex).toFixed(2);
      plot.append(svgNode('line', { x1: mx, y1: my, x2: mx, y2: '35', stroke: color, 'stroke-width': 1.2, 'stroke-dasharray': '2 2' }));
    }
  }
  plot.append(svgNode('polyline', { points: points.join(' '), fill: 'none', stroke: 'currentColor', 'stroke-width': 1.5 }));
  if (evidence) {
    for (const [entry, fill, stroke] of [[evidence.high, '#ffd78d', '#23342f'], [evidence.low, '#8ee6d8', '#23342f']]) {
      plot.append(svgNode('circle', {
        cx: toX(entry.arc.summit).toFixed(2),
        cy: toY(entry.arc.apex).toFixed(2),
        r: 3.4,
        fill,
        stroke,
        'stroke-width': 1.2,
      }));
    }
  }
  const dot = svgNode('circle', { r: 3, fill: 'currentColor', cx: 4, cy: 33 });
  plot.append(dot);
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    dot.setAttribute('cx', '0');
    dot.setAttribute('cy', '0');
    const motion = svgNode('animateMotion', { values: points.map(point => point.replace(',', ' ')).join(';'), calcMode: 'linear', dur: `${Math.min(4.5, (frames.length - 1) / TICKS_PER_SECOND)}s`, begin: 'indefinite', fill: 'freeze' });
    dot.append(motion);
    requestAnimationFrame(() => { if (motion.isConnected) motion.beginElement(); });
  }
  return plot;
}

async function copyRun(link, button, run) {
  try {
    await navigator.clipboard.writeText(link.href);
    button.textContent = 'Copied';
    el('copy-status').textContent = `Link copied for ${run.title}.`;
    setTimeout(() => { button.textContent = 'Copy link'; }, 2000);
  } catch {
    const field = document.createElement('input');
    field.readOnly = true;
    field.value = link.href;
    field.setAttribute('aria-label', `Link to ${run.title}`);
    button.after(field);
    field.focus();
    field.select();
    field.addEventListener('blur', () => field.remove(), { once: true });
    el('copy-status').textContent = 'Link selected. Use your device’s Copy command.';
  }
}

async function main() {
  const courses = await Promise.all(courseIds.map(async (id) => compileCourse(await fetchJson(`./courses/${id}.json`))));
  const initial = await loadRuns(courses);
  let runs = [], replaying = false, grid, renderedRuns, trackMap, liveSelection;
  let laneMap = new Map(), selectedEvidence = null, selectedCrestKey = null;
  let course, selected, ghost;
  let player = startRun(), tick = 0;
  let phase = 'idle', mode = 'race';
  let frame = 0, previous = null, accumulator = 0;

  const nav = el('courses');
  const courseLinks = new Map(courses.map((entry, i) => {
    const link = appendLink(nav, `#course-${entry.id}`, 'course');
    addText(link, '', String(i + 1).padStart(2, '0'));
    link.append(document.createTextNode(entry.title));
    link.onclick = event => {
      if (!replaying || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      selectFromHash(false, link.hash);
    };
    return [entry.id, link];
  }));
  const runLinks = new Map();
  function addRun(run) {
    const item = document.createElement('li');
    el('run-list').append(item);
    const link = appendLink(item, `#${run.id}`);
    link.append(plate('./thumbs/'+run.id+'.svg','Flight path on '+run.course));
    addText(link, 'tape-id', `Tape ${run.id.toUpperCase()} / ${courses.find(({ id }) => id === run.course)?.title ?? run.course}`);
    addText(link, 'run-name', run.title);
    addText(link, 'run-meta', `Recorded by ${run.author}`);
    link.append(tapeStrip(run.tape));
    addText(link, 'run-time', `${seconds(run.ticks)}s`);
    addText(link, 'run-stats', `${run.ticks} ticks · ${run.tape.length} input pairs`);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'copy';
    button.textContent = 'Copy link';
    button.setAttribute('aria-label', `Copy link to ${run.title}`);
    button.addEventListener('click', () => copyRun(link, button, run));
    item.append(button);
    link.onclick = () => {
      if (replaying) { chooseRun(run.id); return false; }
      if (link.hash === location.hash) canvas.focus();
    };
    return link;
  }

  function chooseRun(id) {
    if (!runs.some(run => run.id === id)) return;
    if (!replaying) history.replaceState(null, '', '#' + id);
    selectFromHash(false, '#' + id);
    canvas.focus({ preventScroll: true });
    el('race').scrollIntoView({ block: 'start' });
  }
  function updateRace(next, historyMode, lastId, preview, atEnd, lanes, countText) {
    if (lanes) laneMap = lanes;
    const changedMode = historyMode !== replaying;
    if (changedMode && historyMode) liveSelection = selected ? '#' + selected.id : '#course-' + course.id;
    replaying = historyMode;
    const key = JSON.stringify(next);
    if (renderedRuns !== key) {
      const old = new Map(runs.map(run => [run.id, run]));
      for (const [id, link] of runLinks) {
        const replacement = next.find(run => run.id === id);
        if (!replacement || JSON.stringify(old.get(id)) !== JSON.stringify(replacement)) {
          link.closest('li').remove();
          runLinks.delete(id);
        }
      }
      // Reuse unchanged run objects so a poll cannot interrupt a race.
      runs = next.map(run => runLinks.has(run.id) ? old.get(run.id) : run);
      for (const run of runs) if (!runLinks.has(run.id)) runLinks.set(run.id, addRun(run));
      for (const [i, run] of runs.entries()) {
        const list = el('run-list'), row = runLinks.get(run.id).closest('li');
        if (list.children[i] !== row) list.insertBefore(row, list.children[i] || null);
      }
      renderedRuns = key;
    }
    el('empty').hidden = Boolean(runs.length);
    el('empty').textContent = replaying ? 'No tapes at this point in the replay.' : preview ? 'The tape library could not load. Try a practice race.' : 'No tapes on file yet. Try a practice race.';
    el('run-count').textContent = replaying ? runs.length + ' in replay' : preview ? runs.length + ' preview ghosts' : countText || runs.length + (runs.length === 1 ? ' verified run' : ' verified runs');
    const lead = featuredIds.find(id => runs.some(r => r.id === id));
    const fallback = lead ? '#' + lead : '';
    let hash = changedMode && !replaying ? liveSelection || fallback : location.hash || fallback;
    if (atEnd && liveSelection) hash = liveSelection;
    else if (replaying && lastId && runs.some(r => r.id === lastId)) hash = '#' + lastId;
    else if (!changedMode && selected && runs.some(r => r.id === selected.id)) hash = '#' + selected.id;
    else if (!changedMode && course && !location.hash.match(/^#g[0-9]{3}$/)) hash = '#course-' + course.id;
    selectFromHash(false, hash);
  }

  function syncControls() {
    pauseButton.hidden = phase !== 'running' && phase !== 'paused';
    pauseButton.textContent = phase === 'paused' ? 'Resume' : 'Pause';
    const mask = heldMask(controls);
    for (const [button, bit] of controlButtons) {
      button.disabled = phase !== 'running' || mode !== 'race';
      button.dataset.held = String((mask & bit) !== 0);
    }
  }

  function paint() {
    const ghostState = ghost && frameAt(ghost, tick);
    const leader = mode === 'watch' ? ghostState : player;
    trackMap = drawCourse(canvas, course, player, ghostState, mode === 'watch', grid?.scene(), courseIds.indexOf(course.id), selectedEvidence);
    el('time').textContent = `${seconds(tick)}s`;
    el('track-progress').textContent = `${Math.floor((leader?.x ?? 0) * 100 / course.finish)}%`;
  }

  function stopClock() {
    cancelAnimationFrame(frame);
    previous = null;
    accumulator = 0;
    controls.clear();
  }

  function report(message) {
    el('race-status').textContent = message;
  }

  function finishRace() {
    phase = 'result';
    stopClock();
    syncControls();
    if (mode === 'watch') {
      report(`${selected.title} finished in ${seconds(tick)} seconds.`);
    } else if (player.status === 'crashed') {
      const span = course.spans.find(([left, right]) => player.x >= left && player.x < right);
      const kind = span?.[2];
      report(`Crash at ${seconds(tick)} seconds${kind ? ` at a ${kind}` : ''}. Restart to try again.`);
    } else {
      const delta = selected ? tick - selected.ticks : 0;
      const comparison = !selected ? '' : delta === 0 ? ' You tied the ghost.'
        : delta < 0 ? ` You beat the ghost by ${seconds(-delta)} seconds.`
        : ` The ghost was ${seconds(delta)} seconds faster.`;
      report(`Finished in ${seconds(tick)} seconds.${comparison}`);
    }
  }

  function advance(now) {
    if (phase !== 'running') return;
    if (previous === null) previous = now;
    accumulator += Math.min(now - previous, 100);
    previous = now;
    while (accumulator >= tickMs && phase === 'running') {
      accumulator -= tickMs;
      tick++;
      if (mode === 'race') {
        player = step(course, player, heldMask(controls));
        if (player.status !== 'running') finishRace();
      } else if (tick >= ghost.length - 1) {
        finishRace();
      }
    }
    paint();
    if (phase === 'running') frame = requestAnimationFrame(advance);
  }

  function start(nextMode) {
    if (nextMode === 'watch' && !ghost) return;
    stopClock();
    player = startRun();
    tick = 0;
    phase = 'running';
    mode = nextMode;
    launch.textContent = 'Restart race';
    watch.textContent = 'Watch ghost';
    el('pilot-label').parentElement.hidden = mode === 'watch';
    syncControls();
    report(mode === 'watch' ? `Watching ${selected.title} by ${selected.author}.`
      : selected ? `Racing ${selected.title} by ${selected.author}.` : `Racing ${course.title}.`);
    canvas.focus({ preventScroll: true });
    paint();
    frame = requestAnimationFrame(advance);
  }

  function selectFromHash(moveFocus = false, hash = location.hash) {
    const { courseId, runId } = selectionFor(hash, courses, runs);
    const nextCourse = courses.find(({ id }) => id === courseId);
    const nextRun = runs.find(({ id }) => id === runId);
    const nextLane = nextRun ? laneMap.get(nextRun.id) : null;
    const nextCrestKey = JSON.stringify(nextLane?.crest ?? null);
    if (moveFocus) canvas.focus();
    if (nextCourse === course && nextRun === selected && nextCrestKey === selectedCrestKey) return;
    stopClock();
    course = nextCourse;
    selected = nextRun;
    selectedCrestKey = nextCrestKey;
    ghost = selected && ghostFrames(course, selected.tape);
    selectedEvidence = selected ? crestEvidence(course, ghost, nextLane?.crest) : null;
    renderRecord(el('record'), selected, course, ghost, nextLane);
    phase = 'idle';
    mode = 'race';
    tick = 0;
    player = startRun();
    el('course-name').textContent = course.title;
    document.title = selected ? `${selected.title} · ${course.title} | Ghost Run` : `${course.title} | Ghost Run`;
    el('lane-code').textContent = selected ? `Course ${String(courses.indexOf(course) + 1).padStart(2, '0')} / Tape ${selected.id.toUpperCase()}` : 'Practice lane';
    el('featured').replaceChildren();
    if (selected) {
      const caption = document.createElement('div');
      addText(caption, 'kicker', `Replay trace / ${selected.id}`);
      addText(caption, 'featured-title', selected.title);
      addText(caption, 'featured-credit', `Recorded by ${selected.author} · ${seconds(selected.ticks)}s`);
      if (selectedEvidence) {
        const crests = document.createElement('p');
        crests.className = 'featured-crests';
        addText(crests, 'mark-pill mark-high', `HIGH ${selectedEvidence.high.arc.apex}`);
        addText(crests, 'mark-pill mark-low', `LOW ${selectedEvidence.low.arc.apex}`);
        addText(crests, 'featured-delta', `+${selectedEvidence.delta} units`);
        caption.append(crests);
      }
      el('featured').append(caption, flightPath(ghost, course, selectedEvidence));
    } else addText(el('featured'), 'kicker', 'Open track / Practice mode');
    el('hero-watch').disabled = !selected;
    el('course-description').textContent = course.description;
    el('ghost-legend').hidden = !selected;
    el('pilot-label').parentElement.hidden = false;
    launch.disabled = false;
    launch.textContent = 'Start race ↗';
    watch.disabled = !selected;
    watch.textContent = 'Watch ghost';
    report(selected ? `${selected.title} by ${selected.author} · ${seconds(selected.ticks)}s` : 'Start a practice race.');
    for (const [id, link] of courseLinks) {
      if (id === courseId) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
    }
    for (const [id, link] of runLinks) {
      if (id === runId) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
    }
    syncControls();
    paint();
  }

  function clearControls() {
    controls.clear();
    syncControls();
  }

  function pause() {
    if (phase !== 'running') return;
    phase = 'paused';
    stopClock();
    syncControls();
    if (mode === 'race') launch.textContent = 'Resume race';
    else watch.textContent = 'Resume ghost';
    report('Paused. Resume when you are ready.');
  }

  function resume(nextMode) {
    if (phase !== 'paused' || mode !== nextMode) {
      start(nextMode);
      return;
    }
    phase = 'running';
    launch.textContent = 'Restart race';
    watch.textContent = 'Watch ghost';
    report(mode === 'watch' ? `Watching ${selected.title}.` : 'Race resumed.');
    syncControls();
    canvas.focus({ preventScroll: true });
    frame = requestAnimationFrame(advance);
  }

  launch.addEventListener('click', () => resume('race'));
  watch.addEventListener('click', () => resume('watch'));
  el('hero-watch').addEventListener('click', () => {
    el('race').scrollIntoView({ block: 'start' });
    start('watch');
  });
  pauseButton.addEventListener('click', () => phase === 'paused' ? resume(mode) : pause());
  window.addEventListener('hashchange', () => {
    const id = location.hash.slice(1);
    if (grid.has(id) && !runs.some(run => run.id === id)) { grid.open(id); return; }
    // In-page navigation links such as #league retain the current race.
    if (!location.hash || /^#(?:g\d{3}|course-)/.test(location.hash)) {
      selectFromHash(/^#g\d{3}$/.test(location.hash));
    }
  });
  canvas.addEventListener('keydown', (event) => {
    if (event.code === 'Escape' && !event.repeat) {
      event.preventDefault();
      if (phase === 'running') pause();
      else if (phase === 'paused') resume(mode);
    }
    if (event.code === 'Enter' && !event.repeat && phase !== 'running') {
      event.preventDefault();
      resume(phase === 'paused' ? mode : 'race');
    }
  });
  window.addEventListener('keydown', (event) => {
    if (phase !== 'running' || mode !== 'race' || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.target !== canvas && event.target !== document.body && !controlButtons.has(event.target)) return;
    const bit = keyBits.get(event.code);
    if (!bit) return;
    event.preventDefault();
    controls.set(event.code, bit);
    syncControls();
  });
  window.addEventListener('keyup', (event) => {
    if (controls.delete(event.code)) syncControls();
  });
  window.addEventListener('blur', clearControls);
  document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
  for (const [button, bit] of controlButtons) {
    button.addEventListener('pointerdown', (event) => {
      if (button.disabled || event.button !== 0) return;
      event.preventDefault();
      button.setPointerCapture(event.pointerId);
      controls.set(`pointer-${event.pointerId}`, bit);
      syncControls();
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      button.addEventListener(type, (event) => {
        controls.delete(`pointer-${event.pointerId}`);
        syncControls();
      });
    }
  }

  grid = mountGrid({ courses, initial, updateRace, chooseRun, redraw: () => { if (course) paint(); } });
  paint();
  const deepLink = location.hash.slice(1);
  if (!replaying && grid.has(deepLink) && !runs.some(run => run.id === deepLink)) grid.open(deepLink);
  function trackPoint(event) {
    if (!trackMap) return;
    const bounds = canvas.getBoundingClientRect();
    const x = event.clientX - bounds.left, y = event.clientY - bounds.top;
    const post = trackMap.posts.find(p => Math.abs(p.screenX - x) <= 15 && Math.abs(p.screenY - y) <= 18);
    return { post, point: { x: Math.max(0, Math.min(course.finish, trackMap.worldX(x))), y: courseIds.indexOf(course.id), slot: post?.slot } };
  }
  canvas.addEventListener('pointermove', event => {
    const hit = trackPoint(event);
    if (!hit) return;
    grid.focus(hit.point);
    canvas.title = hit.post ? hit.post.slot.toUpperCase() + ' · ' + hit.post.label : '';
  });
  canvas.addEventListener('click', event => { const post = trackPoint(event)?.post; if (post) grid.open(post.slot); });
  canvas.addEventListener('focus', () => grid.focus({ x: player.x, y: courseIds.indexOf(course.id), slot: selected?.id }));
  matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', () => {
    if (selected) el('featured').querySelector('svg')?.replaceWith(flightPath(ghost, course, selectedEvidence));
  });
  new ResizeObserver(paint).observe(canvas);
}

main().catch((error) => {
  el('course-name').textContent = 'Track offline';
  el('lane-code').textContent = 'Course data unavailable';
  el('featured').textContent = 'Replay unavailable';
  el('run-count').textContent = 'Unavailable';
  el('empty').hidden = false;
  el('empty').textContent = 'The track data did not load. Reload the page to reconnect.';
  el('race-status').textContent = 'The courses could not load. Reload the page to try again.';
  console.error(error);
});
