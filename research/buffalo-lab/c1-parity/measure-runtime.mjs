// Actual bytes of installed dependency trees and executable binaries, measured on a trusted host.
// Symlinks are recorded, not followed recursively. External targets and OS libraries are not attested.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {lstatSync,readdirSync,readlinkSync,readFileSync,realpathSync,createReadStream} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';
import {measureCheckout} from './measure-checkout.mjs';
const hash=x=>createHash('sha256').update(x).digest('hex');
async function fileHash(path){const h=createHash('sha256');for await(const b of createReadStream(path))h.update(b);return h.digest('hex');}
export async function measureTree(root){
 assert(lstatSync(root).isDirectory(),'RUNTIME_TREE_REQUIRED');
 const h=createHash('sha256');let files=0,bytes=0,symlinks=0,dirs=0;
 const record=a=>h.update(JSON.stringify(a)+'\n');
 async function visit(dir,rel){
  for(const name of readdirSync(dir).sort()){
   const p=join(dir,name),r=rel?rel+'/'+name:name,s=lstatSync(p),mode=s.mode&0o777;
   if(s.isSymbolicLink()){symlinks++;record(['link',r,readlinkSync(p)]);}
   else if(s.isDirectory()){dirs++;record(['dir',r,mode]);await visit(p,r);}
   else if(s.isFile()){files++;bytes+=s.size;record(['file',r,mode,s.size,await fileHash(p)]);}
   else throw Error('RUNTIME_SPECIAL_ENTRY');
  }
 }
 await visit(root,'');return {sha256:h.digest('hex'),files,bytes,symlinks,dirs};
}
export async function measureRuntime(root,head,tools,venv){
 const checkout=measureCheckout(root,head);
 const node=realpathSync(process.execPath),python=realpathSync(join(venv,'bin','python'));
 const py=execFileSync(join(venv,'bin','python'),['-I','-c','import sys, importlib.metadata as m; print(sys.version.split()[0]); print(m.version("pysimlin"))'],{encoding:'utf8',env:{PATH:'/usr/bin:/bin',HOME:'/tmp'},timeout:10000}).trim().split('\n');
 assert.equal(py[1],'0.8.5','SIMLIN_VERSION_MISMATCH');
 return {contract:'BUFFALO_RUNTIME_WITNESS_V1',checkout,node:{path:node,version:process.version,sha256:await fileHash(node)},python:{path:python,version:py[0],simlin_version:py[1],sha256:await fileHash(python)},locks:{root:hash(readFileSync(join(root,'package-lock.json'))),tools:hash(readFileSync(join(tools,'package-lock.json')))},trees:{root:await measureTree(join(root,'node_modules')),tools:await measureTree(join(tools,'node_modules')),simlin:await measureTree(venv)},scope:'TRUSTED_HOST_SNAPSHOT_NOT_OS_ATTESTATION_OR_IMMUTABILITY',authorization:false};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 assert.equal(process.argv.length,6,'measure-runtime ROOT EXPECTED_HEAD TOOLS VENV');
 console.log(JSON.stringify(await measureRuntime(...process.argv.slice(2))));
}
