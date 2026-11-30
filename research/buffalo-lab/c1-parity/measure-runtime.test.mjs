import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,symlinkSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {measureTree} from './measure-runtime.mjs';
test('runtime tree measures actual file bytes and link targets, does not traverse links',async()=>{
 const d=mkdtempSync(join(tmpdir(),'buffalo-runtime-measure-'));
 try{
  const root=join(d,'root');mkdirSync(root);writeFileSync(join(root,'x'),'abc');writeFileSync(join(d,'outside'),'hidden');symlinkSync('../outside',join(root,'link'));
  const a=await measureTree(root);assert.equal(a.files,1);assert.equal(a.bytes,3);assert.equal(a.symlinks,1);assert.deepEqual(await measureTree(root),a);
  writeFileSync(join(d,'outside'),'changed');assert.deepEqual(await measureTree(root),a);
  writeFileSync(join(root,'x'),'abd');assert.notEqual((await measureTree(root)).sha256,a.sha256);
  writeFileSync(join(root,'x'),'abc');rmSync(join(root,'link'));symlinkSync('../other',join(root,'link'));assert.notEqual((await measureTree(root)).sha256,a.sha256);
 }finally{rmSync(d,{recursive:true,force:true});}
});
