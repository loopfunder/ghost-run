// The course renderer accepts engine states and never feeds back into physics.
const palette = {
  switchyard: ['#40534c', '#c6b38a', '#34453f'],
  viaduct: ['#304752', '#acc8c4', '#263b43'],
  terminus: ['#514244', '#d8ad82', '#403738'],
};

function skyline(ctx, width, ground, camera, color, layer) {
  ctx.fillStyle = color;
  const step = layer === 1 ? 53 : 36;
  const shift = camera * (layer === 1 ? .23 : .49);
  const from = Math.floor(shift / step);
  for (let i = from - 1; i < from + Math.ceil(width / step) + 2; i++) {
    const seed = Math.abs(i * 53 + layer * 17);
    const x = i * step - shift;
    const height = 18 + (seed * seed % (layer === 1 ? 74 : 59));
    const top = ground - height;
    ctx.fillRect(x, top, step - (seed % 9) - 4, height + 1);
    if (layer === 2) {
      ctx.fillStyle = seed % 3 === 0 ? '#a68b733c' : '#8099ad2b';
      for (let dy = 8; dy < height - 5; dy += 10) {
        ctx.fillRect(x + 8, top + dy, 3, 3);
        if (seed % 4) ctx.fillRect(x + 17, top + dy, 3, 3);
      }
      ctx.fillStyle = color;
    }
  }
}

function sky(ctx, width, ground, camera, colors) {
  const wash = ctx.createLinearGradient(0, 0, 0, ground);
  wash.addColorStop(0, '#131724');
  wash.addColorStop(1, colors[0]);
  ctx.fillStyle = wash;
  ctx.fillRect(0, 0, width, ground + 1);
  ctx.fillStyle = '#d6d9ed55';
  for (let i = 0; i < 57; i++) {
    const x = ((i * 131 + i * i * 17 - camera * .045) % width + width) % width;
    const y = 14 + (i * 37 % Math.max(1, ground - 78));
    ctx.fillRect(x, y, i % 8 === 0 ? 2 : 1, 1);
  }
  ctx.beginPath();
  ctx.arc(width * .76, ground * .30, 16, 0, Math.PI * 2);
  ctx.fillStyle = colors[1];
  ctx.shadowBlur = 28;
  ctx.shadowColor = colors[1];
  ctx.fill();
  ctx.shadowBlur = 0;
  skyline(ctx, width, ground, camera, colors[0], 1);
  skyline(ctx, width, ground, camera, colors[2], 2);
}

function platform(ctx, x1, x2, y, bottom, topColor) {
  ctx.fillStyle = '#202730';
  ctx.fillRect(x1, y, x2 - x1, bottom - y);
  ctx.fillStyle = '#292f39';
  for (let x = x1 + 11; x < x2 - 3; x += 19) ctx.fillRect(x, y + 12, 2, Math.max(0, bottom - y - 14));
  ctx.fillStyle = topColor;
  ctx.fillRect(x1, y, x2 - x1, 3);
  ctx.fillStyle = '#141923';
  ctx.fillRect(x1, y + 5, x2 - x1, 4);
}

function terrain(ctx, course, screenX, width, height, ground, unit) {
  ctx.fillStyle = '#100f1b';
  ctx.fillRect(0, ground, width, height - ground);
  let cursor = 0;
  const end = Math.max(width, screenX(course.finish) + 14);
  for (const [from, to, kind, size] of course.spans) {
    const left = screenX(from), right = screenX(to);
    if (right < 0) {
      cursor = right;
      continue;
    }
    if (left > width) break;
    if (cursor < left) platform(ctx, Math.max(0, cursor), Math.min(width, left), ground, height, '#79869f');

    if (kind === 'barrier') {
      const top = ground - size * unit;
      platform(ctx, left, right, top, height, '#f18182');
      ctx.fillStyle = '#f181823e';
      for (let y = top + 8; y < ground - 2; y += 8) ctx.fillRect(left + 4, y, Math.max(1, right - left - 8), 2);
    } else if (kind === 'beam') {
      platform(ctx, left, right, ground, height, '#79869f');
      const underside = ground - size * unit;
      ctx.fillStyle = '#fab86b54';
      ctx.fillRect(left + 1, Math.max(0, underside - 66), 2, 62);
      ctx.fillRect(right - 2, Math.max(0, underside - 66), 2, 62);
      ctx.fillStyle = '#b8775a';
      ctx.fillRect(left, underside - 8, right - left, 7);
      ctx.fillStyle = '#fbc578';
      ctx.fillRect(left, underside - 2, right - left, 2);
      ctx.fillStyle = '#3e3040';
      for (let x = left + 4; x < right - 2; x += 8) ctx.fillRect(x, underside - 7, 3, 3);
    } else {
      ctx.fillStyle = '#f18182';
      ctx.fillRect(left - 3, ground + 2, 3, 10);
      ctx.fillRect(right, ground + 2, 3, 10);
    }
    cursor = right;
  }
  if (cursor < width) platform(ctx, Math.max(0, cursor), Math.min(width, end), ground, height, '#79869f');
}

function post(ctx, x, ground, finish) {
  ctx.strokeStyle = finish ? '#d5fa81' : '#b6bbd4';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x, ground);
  ctx.lineTo(x, ground - 47);
  ctx.lineTo(x + 14, ground - 47);
  ctx.stroke();
  ctx.fillStyle = finish ? '#d5fa81' : '#b6bbd4';
  ctx.font = '700 9px monospace';
  ctx.fillText(finish ? 'FINISH' : 'START', x + 19, ground - 44);
}

function runner(ctx, x, y, color, ghost = false, tick = 0) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = color;
  ctx.shadowBlur = 5;
  ctx.shadowColor = color;
  ctx.globalAlpha = ghost ? .88 : 1;
  const stride = Math.sin(tick * .55) * 5;
  ctx.beginPath();
  ctx.arc(4, -19, 3.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 3.3;
  ctx.strokeStyle = color;
  ctx.beginPath();
  ctx.moveTo(-7,-11); ctx.lineTo(-3,-15); ctx.lineTo(2,-14); ctx.lineTo(6,-10); ctx.lineTo(10,-14);
  ctx.moveTo(2,-14); ctx.lineTo(-2,-8); ctx.lineTo(2+stride,-5); ctx.lineTo(stride,-1);
  ctx.moveTo(-2,-8); ctx.lineTo(-6-stride,-3); ctx.lineTo(-10-stride,-4);
  ctx.stroke();
  ctx.restore();
}

function crestOverlay(ctx, screenX, width, ground, unit, evidence) {
  if (!evidence) return;
  const items = [
    { entry: evidence.high, label: `HIGH ${evidence.high.arc.apex}`, fill: '#ffd78d', ink: '#101c22' },
    { entry: evidence.low, label: `LOW ${evidence.low.arc.apex}`, fill: '#8ee6d8', ink: '#101c22' },
  ];
  ctx.save();
  ctx.font = '700 11px monospace';
  const placed = [];
  for (const item of items) {
    const [start, end, kind, size] = item.entry.span;
    const left = screenX(start), right = screenX(end);
    const ax = screenX(item.entry.arc.summit);
    const ay = Math.round(ground - item.entry.arc.apex * unit);
    if (right < -40 || left > width + 40) continue;

    // Highlight the marked obstacle span on the track itself.
    const capY = kind === 'barrier' ? ground - size * unit : ground;
    ctx.fillStyle = item.fill;
    ctx.fillRect(left, capY - 2, Math.max(4, right - left), 4);

    // Dashed vertical guide from the obstacle/ground up to the actual authored apex.
    ctx.strokeStyle = item.fill;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(ax, capY - 2);
    ctx.lineTo(ax, ay);
    ctx.stroke();
    ctx.setLineDash([]);

    // Measured apex ring on the flight line.
    ctx.beginPath();
    ctx.arc(ax, ay, 4.2, 0, Math.PI * 2);
    ctx.fillStyle = item.fill;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#101c22';
    ctx.stroke();

    const pillW = Math.ceil(ctx.measureText(item.label).width) + 12;
    const pillH = 18;
    const pillX = Math.max(6, Math.min(width - pillW - 6, Math.round(ax - pillW / 2)));
    let pillY = Math.max(28, ay - pillH - 8);
    if (placed.some(p => !(pillX + pillW + 4 < p.x || p.x + p.w + 4 < pillX) && Math.abs(pillY - p.y) < pillH + 3)) {
      pillY = Math.min(ground - pillH - 12, pillY + pillH + 4);
    }
    placed.push({ x: pillX, y: pillY, w: pillW });

    ctx.fillStyle = item.fill;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(pillX, pillY, pillW, pillH, 4);
    else ctx.rect(pillX, pillY, pillW, pillH);
    ctx.fill();
    ctx.fillStyle = item.ink;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(item.label, pillX + pillW / 2, pillY + pillH / 2 + 0.5);
  }
  ctx.restore();
}

export function drawCourse(canvas, course, player, ghost, watching, scene, courseRow, evidence = null) {
  const width = canvas.clientWidth, height = canvas.clientHeight;
  if (width === 0 || height === 0) return;
  const ratio = Math.min(devicePixelRatio || 1, 2);
  const pixelWidth = Math.round(width * ratio), pixelHeight = Math.round(height * ratio);
  if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  const unit = width < 520 ? 2.1 : Math.min(3.6, width / 240);
  const ground = Math.round(height * .73);
  const anchor = watching && ghost ? ghost.x : player.x;
  const camera = Math.max(0, Math.min(anchor * unit - width * .28, course.finish * unit - width * .73));
  const screenX = (x) => Math.round(x * unit - camera + 30);
  sky(ctx, width, ground, camera, palette[course.id] ?? palette.switchyard);
  terrain(ctx, course, screenX, width, height, ground, unit);

  post(ctx, screenX(0), ground, false);
  post(ctx, screenX(course.finish), ground, true);
  const posts = [];
  const colors = { claimed: '#ffca77', built: '#a8dbc3', historical: '#c5b6d9', empty: '#8793a3', open: '#c2ccda' };
  for (const mark of scene?.locations.values() || []) {
    const x = screenX(mark.x), y = ground - 62;
    if (mark.y !== courseRow || x < -16 || x > width + 16) continue;
    ctx.fillStyle = colors[mark.state] || '#f5b4a8';
    ctx.fillRect(x - 1, y, 2, 17);
    if (mark.state === 'open' || mark.state === 'empty') {
      ctx.strokeStyle = ctx.fillStyle;
      ctx.strokeRect(x, y, 11, 6);
    } else {
      ctx.fillRect(x, y, 13, 8);
    }
    if (mark.state === 'claimed' || ['submitted','checked','agreeing'].includes(mark.state) || mark.slot === scene.lastStep) {
      ctx.font = 'bold 10px monospace';
      ctx.fillText(mark.slot.toUpperCase(), x - 5, y - 4);
    }
    posts.push({ ...mark, screenX: x, screenY: y });
  }
  for (const p of scene?.peers || []) {
    if (p.y !== courseRow) continue;
    ctx.beginPath();
    ctx.arc(screenX(p.x), ground - 86, 4, 0, Math.PI * 2);
    ctx.fillStyle = '#9de9fc';
    ctx.fill();
  }
  crestOverlay(ctx, screenX, width, ground, unit, evidence);
  if (ghost) runner(ctx, screenX(ghost.x) + (ghost.x === player.x && !watching ? 8 : 0), ground - ghost.y * unit, '#d6eedc', true, ghost.tick);
  if (!watching) runner(ctx, screenX(player.x), ground - player.y * unit, '#ffbb53', false, player.tick);
  return { posts, worldX: x => (x + camera - 30) / unit };
}
