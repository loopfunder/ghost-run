// The fixed-step race rules, shared by the race, the verifier, and the search.
export const TICKS_PER_SECOND = 30;
export const SPRINT = 1;
export const JUMP = 2;
export const MAX_FINISH = 2048;

export function compileCourse(course) {
  const { finish, spans } = course;
  if (!Number.isInteger(finish) || finish < 8 || finish > MAX_FINISH) {
    throw new Error(`course finish must be an integer from 8 to ${MAX_FINISH}`);
  }
  if (!Array.isArray(spans) || spans.length > 64) throw new Error('course must have at most 64 obstacle spans');

  // Floor -1 marks a pit. A zero ceiling means open sky.
  const floor = new Int8Array(finish + 1);
  const ceiling = new Int8Array(finish + 1);
  let previousEnd = 2;
  for (const span of spans) {
    if (!Array.isArray(span)) throw new Error('invalid course obstacle span');
    const [start, end, kind, height] = span;
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < previousEnd || end <= start || end > finish) {
      throw new Error('course obstacle spans must be sorted, disjoint and between start and finish');
    }
    if (kind === 'pit' && span.length === 3) {
      floor.fill(-1, start, end);
    } else if ((kind === 'barrier' || kind === 'beam') && span.length === 4
      && Number.isInteger(height) && height >= 1 && height <= 28) {
      if (kind === 'barrier') floor.fill(height, start, end);
      else ceiling.fill(height, start, end);
    } else {
      throw new Error('course obstacles must be pits, barriers or beams with valid heights');
    }
    previousEnd = end;
  }
  return { ...course, floor, ceiling };
}

export function startRun() {
  return { x: 0, y: 0, vy: 0, tick: 0, status: 'running' };
}

export function step(course, state, buttons) {
  if (state.status !== 'running') return state;
  const { floor, ceiling, finish } = course;
  let { x, y, vy } = state;
  const tick = state.tick + 1;
  const jump = (buttons & JUMP) !== 0;

  if (floor[x] >= 0 && y === 0 && vy === 0) {
    if (jump) y = vy = 7;
  } else {
    vy -= jump ? 1 : 2;
    y += vy;
    if (floor[x] >= 0 && y <= 0) y = vy = 0;
  }

  const end = Math.min(finish, x + ((buttons & SPRINT) ? 4 : 2));
  // Probe the current column and every crossed column, even between endpoints.
  for (; x <= end; x++) {
    if (y <= -18 || (floor[x] >= 0 && y < floor[x]) || (ceiling[x] !== 0 && y >= ceiling[x])) {
      return { x, y, vy, tick, status: 'crashed' };
    }
  }

  return { x: end, y, vy, tick, status: end === finish ? 'finished' : 'running' };
}

export function* decodeTape(tape) {
  for (const [mask, count] of tape) {
    for (let frame = 0; frame < count; frame++) yield mask;
  }
}
