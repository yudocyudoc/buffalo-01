import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {validateGroup,validateSelections,classifySelection,hasWitness} from './runner-oracle.mjs';
const group=names=>({path:'research/buffalo-lab/brg/fixture.test.mjs',names});
function actual(body,pattern='.*'){
 const dir=mkdtempSync(join(tmpdir(),'brg-meta-'));
 try{const p=join(dir,'fixture.test.mjs');writeFileSync(p,"import test from 'node:test';import assert from 'node:assert/strict';\n"+body);
 return spawnSync(process.execPath,['--test','--test-reporter=tap','--test-name-pattern='+pattern,p],{encoding:'utf8',timeout:10000,env:{PATH:process.env.PATH??'',HOME:tmpdir(),LANG:'C',CI:'true'}});}
 finally{rmSync(dir,{recursive:true,force:true});}
}
test('BRG meta empty selection rejected even with zero exit and skipped file',()=>{
 const r=actual("test('skipped',{skip:true},()=>{});");
 assert.equal(r.status,0);assert.match(r.stdout,/# pass 0/);
 assert.throws(()=>validateGroup(group([])),/BRG_EMPTY_SELECTION/);
 assert.equal(classifySelection(group([]),r).status,'ERROR');
});
test('BRG meta duplicate invalid path and missing names rejected',()=>{
 for(const g of [group(['a','a']),group(['']),group([' a']),group(['a\nb']),{...group(['a']),path:'../fixture.test.mjs'},{...group(['a']),path:'research/buffalo-lab/../fixture.test.mjs'}])assert.throws(()=>validateGroup(g));
 assert.throws(()=>validateSelections([{tests:[group(['a']),group(['b'])]}]),/BRG_DUPLICATE_GROUP/);
 assert.throws(()=>validateSelections([{tests:[group(['a'])]},{tests:[group(['a'])]}]),/BRG_DUPLICATE_CONTROL/);
 assert.throws(()=>validateGroup(group(['a']),()=>{throw Error('missing file')}));
 assert.equal(validateSelections([{tests:[group(['a','b'])]}]),2);
});
test('BRG meta real positive, skipped, todo, nonexistent and infrastructure failure',()=>{
 const positive=actual("test('positive',()=>assert.equal(1,1));",'^positive$');
 assert.equal(classifySelection(group(['positive']),positive).status,'PASS');
 for(const [source,name] of [["test('skipped',{skip:true},()=>{});",'skipped'],["test('todo',{todo:true},()=>{});",'todo'],["test('other',()=>{});",'missing'],["throw Error('import error');",'positive']]){
  assert.equal(classifySelection(group([name]),actual(source,'^'+name+'$')).status,'ERROR');
 }
});
test('BRG meta exact failure and witness, not a different test or infrastructure',()=>{
 const r=actual("test('control',()=>{});test('target',()=>assert.equal(1,2,'WITNESS_TARGET'));");
 const e={...classifySelection(group(['control','target']),r),stdout:r.stdout};
 assert.equal(e.status,'FAIL');assert.deepEqual(e.failures,['target']);
 const spec={failure:'target',operator:'strictEqual',witness_type:'assertion_message',witness:'WITNESS_TARGET'};
 assert.equal(hasWitness(e,spec),true);
 assert.equal(hasWitness(e,{...spec,failure:'control'}),false);
 assert.equal(hasWitness(e,{...spec,witness:'WRONG'}),false);
 assert.equal(hasWitness(e,{...spec,operator:'throws'}),false);
});
test('BRG meta inconsistent TAP counts and duplicated results cannot pass',()=>{
 const r=actual("test('positive',()=>{});");
 assert.equal(classifySelection(group(['positive']),r).status,'PASS');
 for(const stdout of [r.stdout.replace('# pass 1','# pass 0'),r.stdout.replace('# skipped 0','# skipped 1'),r.stdout.replace('1..1','1..0'),r.stdout.replace('ok 1 - positive','ok 1 - positive\nok 2 - positive')]){
  assert.equal(classifySelection(group(['positive']),{...r,stdout}).status,'ERROR');
 }
});
