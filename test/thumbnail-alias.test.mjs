import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeThumbs } from '../tools/make-thumbs.mjs';

test('reserve previews use the same numbered drawing before and after a run lands', t => {
  const root = mkdtempSync(join(tmpdir(), 'ghost-reserve-'));
  t.after(() => rmSync(root,{recursive:true,force:true}));
  for (const directory of ['courses','desk/items']) cpSync(directory,join(root,directory),{recursive:true});
  mkdirSync(join(root,'runs'));
  const preview = name => readFileSync(join(root,'thumbs',name + '.svg'),'utf8');
  makeThumbs({root});
  for (const id of ['g001','g006','g018']) {
    assert.equal(preview(id),preview('slot-' + id));
    assert.doesNotMatch(preview(id),/<polyline/);
  }
  cpSync('runs/g001.json',join(root,'runs/g001.json'));
  makeThumbs({root});
  assert.equal(preview('g001'),preview('slot-g001'));
  assert.match(preview('g001'),/<polyline/);
  makeThumbs({root,check:true});
});
