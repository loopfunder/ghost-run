const limit = (n, max) => Math.max(0, Math.min(max, n));
export function worldPoint(raw) {
  if (!Number.isFinite(raw?.x) || !Number.isFinite(raw.y)) return null;
  const p = { x: limit(raw.x, 2048), y: Math.round(limit(raw.y, 2)) };
  if (typeof raw.slot === 'string' && /^g\d{3}$/.test(raw.slot)) p.slot = raw.slot;
  return p;
}

export function presence(onChange, load = () => import('https://loopfunder.com/js/world-presence.js'), now = Date.now) {
  let generation = 0, enabled = false, channel, queue = Promise.resolve(), last = -Infinity, latest, timer;
  function move(raw) {
    const point = worldPoint(raw);
    if (!point) return;
    latest = point;
    if (!channel) return;
    clearTimeout(timer);
    const wait = 200 - (now() - last);
    if (wait > 0) {
      timer = setTimeout(() => move(latest), wait);
      return;
    }
    last = now();
    try { Promise.resolve(channel.move(point)).catch(() => {}); } catch { /* optional transport */ }
  }
  function enable(next) {
    if (next === enabled) return queue;
    enabled = next;
    const turn = ++generation;
    clearTimeout(timer);
    try { Promise.resolve(channel?.leave()).catch(() => {}); } catch { /* optional transport */ }
    channel = null;
    last = -Infinity;
    onChange([], null);
    // The hosted module can be a singleton. Finish an old join and leave it
    // before opening another channel.
    queue = queue.then(async () => {
      if (!next || turn !== generation) return;
      const api = await load();
      if (turn !== generation) return;
      const joined = await api.join('ghost-run', { initialPoint: latest, onChange(state) {
        if (turn !== generation) return;
        if (!state?.enabled || !Array.isArray(state.visitors)) return onChange([], null);
        const peers = [];
        for (const visitor of state.visitors.slice(0, 100)) {
          if (state.selfKey && state.selfKey === visitor?.key) continue;
          const p = worldPoint(visitor);
          if (p) peers.push(p);
          if (peers.length === 50) break;
        }
        onChange(peers, Number.isSafeInteger(state.count) && state.count >= 0 ? state.count : null);
      }});
      const active = joined?.move ? joined : api;
      if (turn !== generation) { active.leave(); return; }
      if (joined?.active === false || joined === false) return;
      channel = active;
      if (latest) move(latest);
    }).catch(() => { if (turn === generation) onChange([], null); });
    return queue;
  }
  return { enable, move };
}
