import { claimUrl } from './league-world.js';
import { flightStudy } from './flight.js';
import { crestEvidence, crestTargets } from './crest-marks.js';

function element(tag, text) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

function markPill(text, tone) {
  const pill = element('span', text);
  pill.className = 'mark-pill mark-' + tone;
  return pill;
}

function renderCrestTargets(targets) {
  const list = element('ul');
  list.className = 'crest-marks';
  if (list.setAttribute) list.setAttribute('aria-label', 'Marked jump comparison');
  const highRow = element('li');
  highRow.append(markPill('HIGH', 'high'), element('span', `${targets.high.label} · higher landed crest`));
  const lowRow = element('li');
  lowRow.append(markPill('LOW', 'low'), element('span', `${targets.low.label} · at least 2 units lower`));
  list.append(highRow, lowRow);
  return list;
}

export function renderCrestPair(evidence) {
  const box = element('section');
  box.className = 'crest-compare';
  if (box.setAttribute) box.setAttribute('aria-label', 'Marked jump comparison');
  const summary = element('p', `Marked crests · +${evidence.delta} units (${evidence.high.arc.apex} vs ${evidence.low.arc.apex})`);
  summary.className = 'crest-compare-heading';
  const list = element('ul');
  list.className = 'crest-marks';
  for (const [tone, label, entry] of [
    ['high', `HIGH ${evidence.high.arc.apex}`, evidence.high],
    ['low', `LOW ${evidence.low.arc.apex}`, evidence.low],
  ]) {
    const row = element('li');
    row.append(
      markPill(label, tone),
      element('span', `Jump ${entry.jump} · ${entry.label} · takeoff ${entry.arc.launch} to ${entry.arc.land} (width ${entry.arc.width})`),
    );
    list.append(row);
  }
  box.append(summary, list);
  return box;
}

export function plate(src, alt) {
  const image = element('img');
  image.src = src;
  image.alt = alt;
  image.loading = 'lazy';
  image.width = 320;
  image.height = 132;
  image.className = 'trace-plate';
  return image;
}

export function renderLanes(parent, lanes, status = 'study', courses = null) {
  for (const lane of lanes) {
    const { id, title, detail } = lane;
    const card = element('article');
    const { minutes, model, why } = detail.effort;
    const course = courses?.get?.(lane.course) ?? null;
    const targets = course && lane.crest ? crestTargets(course, lane.crest) : null;
    const alt = targets
      ? `Course diagram for ${course.title} marking HIGH at ${targets.high.label} and LOW at ${targets.low.label}`
      : 'Course diagram marking the obstacles in the brief';
    card.append(
      plate(detail.preview, alt),
      ...(targets ? [renderCrestTargets(targets)] : []),
      element('small', id.toUpperCase() + ' · ' + detail.tier),
      element('h3', title),
      element('p', detail.summary),
      element('strong', 'Estimated effort · ' + minutes + ' min · ' + model + ' effort'),
    );
    const more = element('details');
    const needs = element('ul');
    for (const line of detail.needs) needs.append(element('li', line));
    more.append(element('summary', 'Lane requirements'), element('p', why), needs);
    card.append(more);
    if (status === 'open') appendClaim(card, id);
    parent.append(card);
  }
}

export function appendClaim(card, id) {
  const link = element('a', 'Claim this spot');
  link.href = claimUrl(id);
  const content = [element('h4', 'How it works'), element('p', 'Reserve this lane on the board and give its instructions to your agent.'), link];
  card.append(...content);
  return content;
}

export function renderRecord(parent, run, course, frames, lane = null) {
  parent.replaceChildren();
  parent.hidden = !run;
  if (!run) return;
  const { arcs, peaks, widths } = flightStudy(frames, course.finish, course.spans);
  const evidence = lane?.crest ? crestEvidence(course, frames, lane.crest) : null;
  const heading = element('h3', run.title);
  const credit = element('p', 'Recorded by ' + run.author + ' · ' + course.title + ' · ' + run.id.toUpperCase());
  const stats = element('dl');
  const ticks = frames.at(-1).tick;
  for (const [label, val] of [['Finish', ticks + ' ticks'], ['Landed jumps', arcs.length], ['Apex heights', peaks], ['Jump widths', widths]]) {
    const cell = element('div');
    cell.append(element('dt', label), element('dd', val));
    stats.append(cell);
  }
  parent.append(heading, credit, stats);
  if (evidence) parent.append(renderCrestPair(evidence));
  const highest = arcs.reduce((best, arc) => !best || arc.apex > best.apex ? arc : best, null);
  if (highest) {
    const feature = course.spans.find(([a, b, k]) => k !== 'beam' && highest.launch < (a + b) / 2 && highest.land > (a + b) / 2);
    const separate = evidence && highest !== evidence.high.arc
      ? ' The highest overall jump is separate from the two marked crossings above.'
      : '';
    parent.append(element('p', `The highest landed jump crests at ${highest.apex} units near x=${highest.summit}. From takeoff at ${highest.launch} to landing at ${highest.land}, it covers ${highest.width} units${feature ? ' across the ' + feature[2] + ' at ' + feature[0] : ''}.${separate}`));
  }
  const log = element('details');
  const table = element('table');
  const header = table.createTHead().insertRow();
  const columns = evidence ? ['Jump', 'Mark', 'Takeoff', 'Peak height', 'Landing'] : ['Jump', 'Takeoff', 'Peak height', 'Landing'];
  for (const label of columns) header.append(element('th', label));
  const body = table.createTBody();
  for (const [index, arc] of arcs.entries()) {
    const row = body.insertRow();
    const jumpNumber = index + 1;
    row.insertCell().textContent = jumpNumber;
    if (evidence) {
      const markCell = row.insertCell();
      if (jumpNumber === evidence.high.jump) markCell.append(markPill('HIGH', 'high'));
      else if (jumpNumber === evidence.low.jump) markCell.append(markPill('LOW', 'low'));
      else markCell.textContent = '—';
    }
    for (const value of [arc.launch, arc.apex, arc.land]) row.insertCell().textContent = value;
  }
  log.append(element('summary', 'Flight log'), table);
  parent.append(log);
}
