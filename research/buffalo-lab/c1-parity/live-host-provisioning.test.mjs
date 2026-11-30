import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,readFileSync,rmSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {measureCheckout} from './measure-checkout.mjs';

test('checkout witness rejects wrong SHA, dirty files, untracked files and hidden index flags',()=>{
 const dir=mkdtempSync(join(tmpdir(),'buffalo-checkout-'));
 const git=(...args)=>execFileSync('git',['-C',dir,...args],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
 try{
  git('init','-q');git('config','user.name','fixture');git('config','user.email','fixture@example.invalid');
  writeFileSync(join(dir,'tracked'),'original');git('add','tracked');git('commit','-qm','fixture');
  const head=git('rev-parse','HEAD'),tree=git('rev-parse','HEAD^{tree}');
  assert.deepEqual(measureCheckout(dir,head),{contract:'BUFFALO_CHECKOUT_WITNESS_V1',expected_head:head,actual_head:head,tree_sha:tree,tracked_and_nonignored_clean:true,scope:'TRUSTED_GIT_CHECKOUT_ONLY_NOT_RUNTIME_ATTESTATION',authorization:false});
  assert.throws(()=>measureCheckout(dir,'0'.repeat(40)),/CHECKOUT_HEAD_MISMATCH/);
  writeFileSync(join(dir,'tracked'),'changed');assert.throws(()=>measureCheckout(dir,head),/CHECKOUT_DIRTY/);
  git('restore','tracked');writeFileSync(join(dir,'untracked'),'x');assert.throws(()=>measureCheckout(dir,head),/CHECKOUT_DIRTY/);rmSync(join(dir,'untracked'));
  git('update-index','--assume-unchanged','tracked');assert.throws(()=>measureCheckout(dir,head),/CHECKOUT_HIDDEN_INDEX_ENTRIES/);
  git('update-index','--no-assume-unchanged','tracked');git('update-index','--skip-worktree','tracked');assert.throws(()=>measureCheckout(dir,head),/CHECKOUT_HIDDEN_INDEX_ENTRIES/);
  git('update-index','--no-skip-worktree','tracked');mkdirSync(join(dir,'nested'));assert.throws(()=>measureCheckout(join(dir,'nested'),head),/CHECKOUT_ROOT_REQUIRED/);
  assert.equal(measureCheckout(dir,head).authorization,false);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
