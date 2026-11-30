// Read-only checkout witness. Trusted external runner supplies expected SHA.
// Not an attestation of host, executable dependencies, ignored files or credentials.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {realpathSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

export function measureCheckout(root,expectedHead){
 assert(typeof expectedHead==='string'&&/^[a-f0-9]{40}$/.test(expectedHead),'EXPECTED_HEAD_REQUIRED');
 const cwd=realpathSync(root);
 const env={PATH:process.env.PATH,HOME:process.env.HOME,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_NO_REPLACE_OBJECTS:'1',GIT_OPTIONAL_LOCKS:'0',LC_ALL:'C'};
 const git=(...args)=>execFileSync('git',['-C',cwd,...args],{env,encoding:'utf8',timeout:30000,maxBuffer:16*1024*1024,stdio:['ignore','pipe','pipe']});
 assert.equal(realpathSync(git('rev-parse','--show-toplevel').trim()),cwd,'CHECKOUT_ROOT_REQUIRED');
 const actual=git('rev-parse','--verify','HEAD^{commit}').trim();
 assert.equal(actual,expectedHead,'CHECKOUT_HEAD_MISMATCH');
 // Refuse index flags that can hide tracked-file modifications from status.
 const flags=git('ls-files','-v','-z').split('\0').filter(Boolean);
 assert(flags.every(row=>!(/^[a-zS] /.test(row))),'CHECKOUT_HIDDEN_INDEX_ENTRIES');
 assert.equal(git('status','--porcelain=v1','--untracked-files=all','--ignore-submodules=none'),'','CHECKOUT_DIRTY');
 const tree=git('rev-parse','--verify','HEAD^{tree}').trim();
 assert.match(tree,/^[a-f0-9]{40}$/);
 assert.equal(git('rev-parse','--verify','HEAD^{commit}').trim(),actual,'CHECKOUT_HEAD_CHANGED');
 return {contract:'BUFFALO_CHECKOUT_WITNESS_V1',expected_head:expectedHead,actual_head:actual,tree_sha:tree,tracked_and_nonignored_clean:true,scope:'TRUSTED_GIT_CHECKOUT_ONLY_NOT_RUNTIME_ATTESTATION',authorization:false};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 assert.equal(process.argv.length,4,'usage: node measure-checkout.mjs ROOT EXPECTED_HEAD');
 console.log(JSON.stringify(measureCheckout(process.argv[2],process.argv[3])));
}
