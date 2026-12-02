import { flightStudy } from './flight.js';

function validIndex(spans, index) {
  return Number.isInteger(index) && index >= 0 && index < spans.length && spans[index][2] !== 'beam';
}

function obstacleInfo(spans, index) {
  const span = spans[index];
  const [start, end, kind] = span;
  return {
    index,
    span,
    kind,
    start,
    end,
    center: (start + end) / 2,
    label: `${kind} at x=${start}`,
  };
}

export function crestTargets(course, crest) {
  const spans = course?.spans;
  if (!Array.isArray(spans) || !crest || typeof crest !== 'object') return null;
  const { high, low } = crest;
  if (high === low || !validIndex(spans, high) || !validIndex(spans, low)) return null;
  return {
    high: obstacleInfo(spans, high),
    low: obstacleInfo(spans, low),
  };
}

// Tie the two jump marks strictly to landed crossings in actual replayed frames.
export function crestEvidence(course, frames, crest) {
  const targets = crestTargets(course, crest);
  if (!targets || !Array.isArray(frames) || frames.length === 0) return null;
  const { arcs } = flightStudy(frames, course.finish, course.spans);
  const highIdx = arcs.findIndex(arc => arc.launch < targets.high.center && arc.land > targets.high.center);
  const lowIdx = arcs.findIndex(arc => arc.launch < targets.low.center && arc.land > targets.low.center);
  if (highIdx < 0 || lowIdx < 0 || highIdx === lowIdx) return null;
  const highArc = arcs[highIdx];
  const lowArc = arcs[lowIdx];
  const delta = highArc.apex - lowArc.apex;
  if (delta < 2) return null;
  return {
    high: { ...targets.high, arc: highArc, jump: highIdx + 1 },
    low: { ...targets.low, arc: lowArc, jump: lowIdx + 1 },
    delta,
  };
}
