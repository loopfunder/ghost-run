// A common scale preserves the terrain and the recorded flight over each span.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ghostFrames } from '../src/race.js';
import { compileCourse } from '../src/engine.js';
import { crestEvidence, crestTargets } from '../src/crest-marks.js';
import { laneNotes } from './desk-check/lane-notes.mjs';
import { installedIds } from './desk-check/run.mjs';

const projectRoot = fileURLToPath(new URL('../', import.meta.url));
const GROUND = 112;
const SCALE_Y = 1.4;
const PILL_H = 22;

const STYLE = {
  high: { fill: '#ffd78d', ink: '#101c22', stroke: '#ffd78d', pillY: 22 },
  low: { fill: '#8ee6d8', ink: '#101c22', stroke: '#8ee6d8', pillY: 47 },
  study: { fill: '#d9efe9', ink: '#101c22', stroke: '#c5e4df', pillY: 25 },
};

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function pillWidth(label) {
  return Math.round(label.length * 10 + 14);
}

function placePair(anchorA, widthA, anchorB, widthB) {
  let leftA = clamp(Math.round(anchorA - widthA / 2), 8, 312 - widthA);
  let leftB = clamp(Math.round(anchorB - widthB / 2), 8, 312 - widthB);
  // Nudge horizontally close pills away from each other's leader drop line
  // while keeping each anchor well inside its own pill span.
  if (Math.abs(anchorA - anchorB) < (widthA + widthB) / 2 + 4) {
    if (anchorA <= anchorB) {
      leftA = clamp(anchorA - widthA + 10, 8, Math.min(312 - widthA, anchorA - 6));
      leftB = clamp(anchorB - 10, Math.max(8, anchorB - widthB + 6), 312 - widthB);
    } else {
      leftB = clamp(anchorB - widthB + 10, 8, Math.min(312 - widthB, anchorB - 6));
      leftA = clamp(anchorA - 10, Math.max(8, anchorA - widthA + 6), 312 - widthA);
    }
  }
  return [leftA, leftB];
}

function spanBracket(span, x, color) {
  const [start, end, kind, height] = span;
  const left = x(start);
  const width = Math.max(2, x(end) - left);
  const capY = kind === 'barrier' ? Math.round(GROUND - height * SCALE_Y) : GROUND;
  return `<path d="M${left} ${capY}h${width}" stroke="${color}" stroke-width="2.5"/><path d="M${left} 118v6h${width}v-6" fill="none" stroke="${color}" stroke-width="2"/>`;
}

function badgeMarkup({ label, kind, left, width, anchorX, targetY, showDot }) {
  const { fill, ink, stroke, pillY } = STYLE[kind];
  const lineStart = pillY + PILL_H;
  const centerX = Math.round(left + width / 2);
  const textY = pillY + 16;
  const guide = `<path d="M${anchorX} ${lineStart}V${targetY}" stroke="${stroke}" stroke-width="1.5" stroke-dasharray="3 2"/>`;
  const dot = showDot
    ? `<circle cx="${anchorX}" cy="${targetY}" r="3.5" fill="${fill}" stroke="#101c22" stroke-width="1.5"/>`
    : '';
  const pill = `<rect x="${left}" y="${pillY}" width="${width}" height="${PILL_H}" rx="4" fill="${fill}"/><text x="${centerX}" y="${textY}" text-anchor="middle" fill="${ink}" font-family="monospace" font-size="16" font-weight="700">${label}</text>`;
  return { guide, dot, pill };
}

// Brief plates label the requested terrain without depicting a possible replay.
export function renderPlate(item, course, run) {
  const id = item.item_id;
  const x = u => Math.round(10 + 300 * u / course.finish);
  const y = h => Math.round(GROUND - h * SCALE_Y);
  const frames = run ? ghostFrames(compileCourse(course), run.tape) : null;
  const points = frames?.map(p => [x(p.x), y(p.y)]);
  const spans = course.spans.map(([a, b, k, h]) => {
    const width = Math.max(1, x(b) - x(a));
    if (k === 'pit') return `<rect x="${x(a)}" y="${GROUND}" width="${width}" height="11" fill="#101c22"/>`;
    if (k === 'beam') return `<path d="M${x(a)} ${y(h)}h${width}" stroke="#f8ae5c" stroke-width="4"/>`;
    return `<rect x="${x(a)}" y="${y(h)}" width="${width}" height="${GROUND - y(h)}" fill="#8aa397"/>`;
  }).join('');

  let drawing = '';
  let titleSuffix = '';
  if (points) {
    drawing = `<polyline points="${points.map(p => p.join(',')).join(' ')}" fill="none" stroke="#ffd78d" stroke-width="2"/>`;
    const evidence = item.spec.crest ? crestEvidence(course, frames, item.spec.crest) : null;
    if (evidence) {
      const highLabel = `HIGH ${evidence.high.arc.apex}`;
      const lowLabel = `LOW ${evidence.low.arc.apex}`;
      const highX = x(evidence.high.arc.summit);
      const lowX = x(evidence.low.arc.summit);
      const highW = pillWidth(highLabel);
      const lowW = pillWidth(lowLabel);
      const [leftH, leftL] = placePair(highX, highW, lowX, lowW);
      const highMark = badgeMarkup({ label: highLabel, kind: 'high', left: leftH, width: highW, anchorX: highX, targetY: y(evidence.high.arc.apex), showDot: true });
      const lowMark = badgeMarkup({ label: lowLabel, kind: 'low', left: leftL, width: lowW, anchorX: lowX, targetY: y(evidence.low.arc.apex), showDot: true });
      const brackets = spanBracket(evidence.high.span, x, STYLE.high.stroke) + spanBracket(evidence.low.span, x, STYLE.low.stroke);
      drawing = brackets + highMark.guide + lowMark.guide + drawing + highMark.dot + lowMark.dot + highMark.pill + lowMark.pill;
      titleSuffix = ` · ${highLabel} / ${lowLabel}`;
    }
  } else if (item.spec.crest) {
    const targets = crestTargets(course, item.spec.crest);
    if (targets) {
      const highX = x(targets.high.center);
      const lowX = x(targets.low.center);
      const highW = pillWidth('HIGH');
      const lowW = pillWidth('LOW');
      const [leftH, leftL] = placePair(highX, highW, lowX, lowW);
      const highMark = badgeMarkup({ label: 'HIGH', kind: 'high', left: leftH, width: highW, anchorX: highX, targetY: GROUND - 2, showDot: false });
      const lowMark = badgeMarkup({ label: 'LOW', kind: 'low', left: leftL, width: lowW, anchorX: lowX, targetY: GROUND - 2, showDot: false });
      const brackets = spanBracket(targets.high.span, x, STYLE.high.stroke) + spanBracket(targets.low.span, x, STYLE.low.stroke);
      drawing = brackets + highMark.guide + lowMark.guide + highMark.pill + lowMark.pill;
    }
  } else {
    const span = course.spans[laneNotes[Number(id.slice(1)) - 1][0]];
    const anchorX = x((span[0] + span[1]) / 2);
    const width = pillWidth('STUDY');
    const left = clamp(Math.round(anchorX - width / 2), 8, 312 - width);
    const studyMark = badgeMarkup({ label: 'STUDY', kind: 'study', left, width, anchorX, targetY: GROUND - 2, showDot: false });
    const bracket = spanBracket(span, x, STYLE.study.stroke);
    drawing = bracket + studyMark.guide + studyMark.pill;
  }

  const tag = run ? 'REPLAY' : item.detail.tier.toUpperCase();
  const title = `${id.toUpperCase()} · ${course.title} · ${tag}${titleSuffix}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 132" role="img"><title>${title}</title><rect width="320" height="132" rx="4" fill="#18282e"/><g font-family="monospace" font-size="14" font-weight="600" fill="#f8efd7"><text x="10" y="16">${id.toUpperCase()} · ${course.title}</text><text x="310" y="16" text-anchor="end" font-size="12">${tag}</text></g><path d="M10 ${GROUND}h300v11H10z" fill="#586f66"/>${spans}${drawing}</svg>\n`;
}

export function makeThumbs({ root = projectRoot, check = false } = {}) {
  const read = file => JSON.parse(readFileSync(join(root, file), 'utf8'));
  const dir = join(root, 'thumbs');
  if (!check) mkdirSync(dir, { recursive: true });
  for (const id of installedIds(join(root, 'desk/items'))) {
    const item = read('desk/items/' + id + '.json'), course = read('courses/' + item.spec.course + '.json');
    const run = existsSync(join(root, item.slot_path)) ? read(item.slot_path) : null;
    const svg = renderPlate(item, course, run);
    if (Buffer.byteLength(svg) >= 20000) throw Error(id + ' exceeds the thumbnail budget');
    for (const file of [item.detail.preview, 'thumbs/' + id + '.svg']) {
      if (check) {
        if (readFileSync(join(root, file), 'utf8') !== svg) throw Error(file + ' is stale');
      } else writeFileSync(join(root, file), svg);
    }
  }
}
if (import.meta.main) makeThumbs({ check: process.argv.includes('--check') });
