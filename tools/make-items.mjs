// Print-ready obstacle comparisons. The two marks describe a relative height
// constraint. Neither their positions nor their labels describe any inputs.
import { mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { COURSE_IDS, makeItems } from './desk-check/make-items.mjs';
import { loadCourse } from './desk-check/run.mjs';
import { renderPlate } from './make-thumbs.mjs';

const tiers = ['starter','standard','showcase'];
const courses = COURSE_IDS.map(id => loadCourse(id));
const originals = makeItems();

function comparisons(course) {
  const spans = course.spans.map((span,index) => ({kind:span[2],index})).filter(s => s.kind !== 'beam');
  const pairs = [];
  for (const {index:high} of spans) {
    for (const {index:low} of spans) {
      const [start] = course.spans[high], lower = course.spans[low];
      if (high === low || lower[3] >= 24) continue;
      // At the short Terminus hurdle between the pit and canopy, compare
      // its crest with a pit crossing when it carries the HIGH marker.
      if (course.id === 'terminus' && start === 392 && lower[2] !== 'pit') continue;
      pairs.push({high,low});
    }
  }
  return pairs;
}

export function edition(count) {
  if (!Number.isInteger(count) || count < 1 || count > 200) throw Error('count must be from 1 to 200');
  const lists = courses.map(comparisons);
  const items = [];
  for (let row = 0; row < Math.max(...lists.map(list => list.length)) && items.length < count; row++) {
    for (const [i,course] of courses.entries()) {
      const crest = lists[i][row];
      if (!crest || items.length === count) continue;
      const tier = tiers[(row + i) % tiers.length];
      const base = originals.find(item => item.spec.course === course.id && item.detail.tier === tier &&
        Number(item.item_id.slice(1)) >= 4);
      const id = 'g' + (100 + items.length);
      const obstacle = index => course.spans[index][2] + ' at x=' + course.spans[index][0];
      const high = obstacle(crest.high), low = obstacle(crest.low);
      const summary = `Give the ${high} the higher crest. Cross the ${low} with a lower arc so a spectator can compare the two landed jumps.`;
      const needs = [...base.detail.needs, `Land both jumps. Crest at least 2 units higher over the ${high} than over the ${low}.`];
      const slot_path = 'runs/' + id + '.json';
      items.push({...base, item_id:id, slot_path, title:`${course.title} · ${high} above ${low}`,
        brief:summary+' '+needs.join(' ')+' Check '+slot_path+' with the local checker. Your public handle appears beside the accepted replay.',
        acceptance:tier+' · '+needs.join(' ')+' Decoded inputs must be unique. The local check must print ACCEPTED.',
        detail:{...base.detail, summary, needs, preview:'thumbs/slot-'+id+'.svg'},
        spec:{...base.spec, crest}});
    }
  }
  if (items.length !== count) throw Error('insufficient obstacle comparisons');
  return items;
}

function emit(count, destination) {
  const items = edition(count);
  const parent = realpathSync(dirname(destination));
  const project = realpathSync(fileURLToPath(new URL('../',import.meta.url)));
  const rel = relative(project, parent);
  if (!rel || !(rel === '..' || rel.startsWith('..'+sep))) throw Error('use a fresh output directory outside the project');
  // Exclusive directory creation gives concurrent writers one owner.
  mkdirSync(destination);
  try {
    mkdirSync(join(destination,'desk/items'),{recursive:true});
    mkdirSync(join(destination,'thumbs'));
    for (const item of items) {
      const course = courses.find(c => c.id === item.spec.course);
      writeFileSync(join(destination,'desk/items',item.item_id+'.json'), JSON.stringify(item,null,2)+'\n',{flag:'wx'});
      writeFileSync(join(destination,item.detail.preview),renderPlate(item,course,null),{flag:'wx'});
    }
  } catch (error) {
    rmSync(destination,{recursive:true,force:true});
    throw error;
  }
}

if (import.meta.main) {
  try {
    const {values} = parseArgs({options:{count:{type:'string'},out:{type:'string'}}});
    if (!values.out || !/^[1-9][0-9]*$/.test(values.count)) throw Error('use --count N --out NEW_DIRECTORY');
    emit(Number(values.count),resolve(values.out));
    console.log(values.count+' commissions written');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
