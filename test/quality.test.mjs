import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { checkRun, loadCourse } from '../tools/desk-check/run.mjs';
import { makeItems } from '../tools/desk-check/make-items.mjs';

const items = makeItems();
test('a finished opening line with two apex heights needs more range for a new starter', () => {
  const item = items.find(i => i.item_id === 'g006');
  const run = JSON.parse(readFileSync(new URL('../runs/g001.json', import.meta.url)));
  const result = checkRun(JSON.stringify({...run, id:item.item_id}), {itemId:item.item_id, spec:item.spec, course:loadCourse(run.course)});
  assert.equal(result.ok, false);
  assert.match(result.reason, /2 distinct apex heights.*3/);
});

test('every commission carries a bounded desk detail and an illustrated brief', () => {
  for (const {detail} of items) {
    assert.ok(detail);
    assert.deepEqual(Object.keys(detail).sort(), ['effort','needs','preview','summary','tier']);
    assert.deepEqual(Object.keys(detail.effort).sort(), ['minutes','model','why']);
    assert.ok(detail.summary.length >= 20 && detail.summary.length <= 600);
    assert.ok(['starter','standard','showcase'].includes(detail.tier));
    assert.ok(['light','standard','heavy'].includes(detail.effort.model));
    assert.ok(Number.isInteger(detail.effort.minutes) && detail.effort.minutes >= 1 && detail.effort.minutes <= 600);
    assert.ok(detail.effort.why.length <= 200);
    assert.ok(detail.needs.length >= 1 && detail.needs.length <= 8 && detail.needs.every(n => n.length > 0 && n.length <= 120));
    assert.match(detail.preview, /^thumbs\/[a-z0-9-]+\.svg$/);
  }
});

const fixture = name => readFileSync(new URL('./fixtures/flights/'+name+'.json', import.meta.url),'utf8');
const references = JSON.parse(fixture('references'));
for (const [id, reason] of [['g006',/apex heights|jump widths/],['g018',/apex heights|jump widths/],['g030',/samples/]]) {
  const {spec,detail} = items.find(i => i.item_id === id);
  const opts = {itemId:id,spec,course:loadCourse(spec.course),existing:references};
  test(detail.tier+' study passes against the frozen original field', () => {
    const result=checkRun(fixture(id),opts);
    assert.ok(result.ok,result.reason);
  });
  test(detail.tier+' shortcut finishes within target and misses a measured requirement', () => {
    const result=checkRun(fixture('lazy-'+id),opts);
    assert.ok(result.stats.ticks<=spec.target_ticks);
    assert.match(result.reason,reason);
  });
}
for (const id of ['g034','g002','g003']) {
  test(id+' teaching replay clears its current tier against the original field', () => {
    const spec=items.find(i=>i.item_id===id).spec;
    const result=checkRun(readFileSync(new URL('../runs/'+id+'.json',import.meta.url)),{
      itemId:id,spec,course:loadCourse(spec.course),existing:references.filter(peer=>peer.name!==id+'.json'),
    });
    assert.ok(result.ok,result.reason);
  });
}

test('only registry revalidation of exact archival bytes receives historical admission', async () => {
  const {runTemplateCheck} = await import('../tools/desk-check/template-check.mjs');
  const {fileURLToPath} = await import('node:url');
  const item=items[0], root=fileURLToPath(new URL('../',import.meta.url));
  // Build an isolated base containing one historical run, with no live neighbours.
  const fs=await import('node:fs'), path=await import('node:path'), os=await import('node:os');
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'ghost-archive-'));
  try {
    fs.mkdirSync(path.join(base,'runs'));
    fs.mkdirSync(path.join(base,'desk/items'),{recursive:true});
    for(const name of ['desk/legacy.json','desk/items/g001.json']) fs.copyFileSync(path.join(root,name),path.join(base,name));
    const text=fs.readFileSync(path.join(root,'runs/g001.json'),'utf8');
    const input={root:base,itemId:item.item_id,path:item.slot_path,text};
    assert.equal((await runTemplateCheck(input)).accepted,false);
    assert.equal((await runTemplateCheck({...input,publication:true})).accepted,true);
    assert.equal((await runTemplateCheck({...input,publication:true,text:text+' '})).accepted,false);
  } finally {fs.rmSync(base,{recursive:true,force:true});}
});

test('a race plate follows actual inputs and a lane plate includes its own terrain and tier', async () => {
  const {renderPlate} = await import('../tools/make-thumbs.mjs');
  const item=items.find(i=>i.item_id==='g006'),course=loadCourse(item.spec.course);
  const run=JSON.parse(fixture('g006'));
  const picture=renderPlate(item,course,run);
  assert.equal(picture,renderPlate(item,course,run));
  assert.notEqual(picture,renderPlate(item,course,JSON.parse(fixture('lazy-g006'))));
  const sketch=renderPlate(item,course,null);
  assert.match(sketch,/STARTER/);
  assert.match(sketch,/stroke-dasharray/);
  assert.notEqual(sketch,renderPlate(items.find(i=>i.item_id==='g007'),course,null));
  assert.ok(Buffer.byteLength(picture)<20000);
});
