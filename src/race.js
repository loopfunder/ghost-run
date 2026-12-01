import { decodeTape, startRun, step, TICKS_PER_SECOND } from './engine.js';

export function ghostFrames(course, tape) {
  const frames = [startRun()];
  for (const mask of decodeTape(tape)) {
    const state = step(course, frames.at(-1), mask);
    frames.push(state);
    if (state.status !== 'running') break;
  }
  return frames;
}

export function frameAt(frames, tick) {
  return frames[Math.min(tick, frames.length - 1)];
}

export function heldMask(controls) {
  let mask = 0;
  for (const bit of controls.values()) mask |= bit;
  return mask;
}

export function selectionFor(hash, courses, runs) {
  const selected = runs.find(({ id }) => `#${id}` === hash);
  const courseId = selected?.course ?? courses.find(({ id }) => `#course-${id}` === hash)?.id ?? courses[0].id;
  return { courseId, runId: selected?.id ?? runs.find(({ course }) => course === courseId)?.id ?? null };
}

export const seconds = (ticks) => (ticks / TICKS_PER_SECOND).toFixed(2);
