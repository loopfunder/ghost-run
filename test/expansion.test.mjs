import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadProject, matchSlot } from '../tools/desk-check/lib/common.mjs';
import { loadSpec } from '../tools/desk-check/run.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const project = loadProject(join(root, 'desk/project.json'));
const generator = join(root, 'tools/make-items.mjs');
const emit = (count, dest) => spawnSync(process.execPath, [generator, '--count', String(count), '--out', dest], {encoding:'utf8'});

test('the full edition reserves all original ids, with stable prefix artwork and distinct measured commissions', t => {
  const tmp = mkdtempSync(join(tmpdir(), 'lane-edition-'));
  t.after(() => rmSync(tmp, {recursive:true,force:true}));
  const full = join(tmp,'edition'), prefix = join(tmp,'prefix');
  for (const [count,path] of [[12,prefix],[200,full]]) {
    const result = emit(count,path);
    assert.equal(result.status,0,result.stderr);
  }
  const originals = new Set(Array.from({length:34}, (_,i) => 'g'+String(i+1).padStart(3,'0')));
  const specs = new Set(), pictures = new Set();
  for (const [i,name] of readdirSync(join(full,'desk/items')).sort().entries()) {
    const path = 'desk/items/'+name, bytes = readFileSync(join(full,path),'utf8');
    const item = JSON.parse(bytes), id = item.item_id;
    assert.equal(id,'g'+(100+i));
    assert.equal(originals.has(id),false);
    assert.equal(matchSlot(project,item.slot_path)?.itemId,id);
    const spec = loadSpec(join(full,'desk/items'),id);
    specs.add(JSON.stringify([spec.course,spec.crest]));
    assert.equal(spec.quality.samples,24);
    const image = readFileSync(join(full,item.detail.preview),'utf8');
    assert.match(image,/<svg /);
    assert.doesNotMatch(image,/polyline|tape|<script/i);
    pictures.add(image.replaceAll(id.toUpperCase(),'LANE').replace(/<title>.*?<\/title>/,''));
    if (i<12) {
      assert.equal(readFileSync(join(prefix,path),'utf8'),bytes);
      assert.equal(readFileSync(join(prefix,item.detail.preview),'utf8'),image);
    }
  }
  assert.equal(specs.size,200);
  assert.equal(pictures.size,200);
  assert.throws(()=>loadSpec(join(prefix,'desk/items'),'g299'),/base item/);
  const slot = join(prefix,'desk/items/g100.json');
  writeFileSync(slot,'keep');
  assert.notEqual(emit(12,prefix).status,0);
  assert.equal(readFileSync(slot,'utf8'),'keep');
  assert.notEqual(emit(201,join(tmp,'too-many')).status,0);
  const empty = join(tmp,'empty');
  mkdirSync(empty);
  assert.throws(()=>loadSpec(empty,'g299'));
});

test('expanded slots require their own base item and the comparison and separation floors', t => {
  const dir = mkdtempSync(join(tmpdir(),'lane-base-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const path = join(dir,'g299.json');
  const item = JSON.parse(readFileSync(join(root,'desk/items/g033.json')));
  writeFileSync(path,JSON.stringify(item));
  assert.throws(()=>loadSpec(dir,'g299'),/own id and slot/);
  Object.assign(item,{item_id:'g299',slot_path:'runs/g299.json'});
  for (const crest of [undefined,null,{high:1,low:1},{high:1,low:64}]) {
    item.spec.crest = crest;
    writeFileSync(path,JSON.stringify(item));
    assert.throws(()=>loadSpec(dir,'g299'),/crest|obstacle/);
  }
  item.spec.crest = {high:1,low:2};
  item.spec.quality.samples = 23;
  writeFileSync(path,JSON.stringify(item));
  assert.throws(()=>loadSpec(dir,'g299'),/quality floor/);
});
