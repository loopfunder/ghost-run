// Spatial samples compare the same fraction of two courses, regardless of pace.
export function flightStudy(frames, finish, spans = []) {
  const arcs = [];
  let active;
  let cursor = 1;
  for (const [i, frame] of frames.entries()) {
    if (frame.y > 0 && !active) active = { launch: frames[i - 1].x, apex: 0, summit: frame.x };
    if (!active) continue;
    if (frame.y > active.apex) {
      active.apex = frame.y;
      active.summit = frame.x;
    }
    if (frame.y === 0 && frame.vy === 0) {
      arcs.push({ ...active, land: frame.x, width: frame.x - active.launch });
      active = undefined;
    }
  }
  const heights = Array.from({length:128}, (_, i) => {
    const x = finish * (i + 0.5) / 128;
    while (cursor < frames.length - 1 && frames[cursor].x < x) cursor++;
    return frames[cursor]?.y ?? 0;
  });
  const crossings = arcs.filter(arc => spans.some(([start, end, kind]) =>
    kind !== 'beam' && arc.launch < (start + end) / 2 && arc.land > (start + end) / 2));
  const crossingPeaks = new Set(crossings.map(arc => arc.apex)).size;
  return { arcs, heights, crossingPeaks, flights: arcs.length, peaks: new Set(arcs.map(a => a.apex)).size,
    widths: new Set(arcs.map(a => a.width)).size };
}

export function differingSamples(a, b) {
  return a.reduce((count, h, i) => count + Number(Math.abs(h - b[i]) >= 4), 0);
}
