// A common scale preserves the terrain and the recorded flight over each span.
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ghostFrames } from '../src/race.js';
import { compileCourse } from '../src/engine.js';
import { laneNotes } from './desk-check/lane-notes.mjs';
import { SLOT_IDS } from './desk-check/run.mjs';

const root = fileURLToPath(new URL('../',import.meta.url));
const read = file => JSON.parse(readFileSync(join(root,file),'utf8'));
const studies = read('tools/lane-studies.json');
export function renderPlate(item, course, run) {
  const id = item.item_id;
  const x = u => Math.round(10 + 300*u/course.finish);
  const y = h => Math.round(82 - h*1.75);
  const frames = run ? ghostFrames(compileCourse(course),run.tape) : null;
  const points = frames ? frames.map(p => [x(p.x),y(p.y)]) :
    studies[id].map((h,i) => [x(course.finish*(i+.5)/128),y(h)]);
  const spans = course.spans.map(([a,b,k,h]) => {
    const width = Math.max(1,x(b)-x(a));
    if (k==='pit') return `<rect x="${x(a)}" y="82" width="${width}" height="11" fill="#101c22"/>`;
    if (k==='beam') return `<path d="M${x(a)} ${y(h)}h${width}" stroke="#f8ae5c" stroke-width="4"/>`;
    return `<rect x="${x(a)}" y="${y(h)}" width="${width}" height="${82-y(h)}" fill="#8aa397"/>`;
  }).join('');
  const [a,b] = course.spans[laneNotes[Number(id.slice(1))-1][0]];
  const focus = run ? '' : `<rect x="${x(a)-3}" y="23" width="${x(b)-x(a)+6}" height="69" fill="#ffe8b4" opacity=".14"/>`;
  const tag = run ? 'REPLAY' : item.detail.tier.toUpperCase();
  const title = `${id.toUpperCase()} · ${course.title} · ${tag}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 102" role="img"><title>${title}</title><rect width="320" height="102" rx="4" fill="#18282e"/><g font-family="monospace" font-size="15" fill="#f8efd7"><text x="10" y="18">${id.toUpperCase()} · ${course.title}</text><text x="310" y="18" text-anchor="end" font-size="13">${tag}</text></g>${focus}<path d="M10 82h300v11H10z" fill="#586f66"/>${spans}<polyline points="${points.map(p=>p.join(',')).join(' ')}" fill="none" stroke="${run?'#ffd78d':'#c5e4df'}" stroke-width="2"${run?'':' stroke-dasharray="4 2"'}/></svg>\n`;
}

export function makeThumbs({check=false}={}) {
  const dir=join(root,'thumbs');
  if (!check) mkdirSync(dir,{recursive:true});
  for (const id of SLOT_IDS) {
    const item=read('desk/items/'+id+'.json'), course=read('courses/'+item.spec.course+'.json');
    const run=existsSync(join(root,item.slot_path)) ? read(item.slot_path) : null;
    const svg=renderPlate(item,course,run);
    if (Buffer.byteLength(svg)>=20000) throw Error(id+' exceeds the thumbnail budget');
    for (const file of [item.detail.preview,...(run?['thumbs/'+id+'.svg']:[])]) {
      if (check) {
        if (readFileSync(join(root,file),'utf8')!==svg) throw Error(file+' is stale');
      } else writeFileSync(join(root,file),svg);
    }
    const retired=join(dir,id+'.svg');
    if (!run && existsSync(retired)) {
      if (check) throw Error(id+' has a stale replay plate');
      unlinkSync(retired);
    }
  }
}
if (import.meta.main) makeThumbs({check:process.argv.includes('--check')});
