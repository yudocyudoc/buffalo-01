// Linux mount snapshot check; no mutation or credentials.
import assert from 'node:assert/strict';
import {readFileSync,realpathSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const unescape=s=>s.replace(/\\([0-7]{3})/g,(_,n)=>String.fromCharCode(parseInt(n,8)));
const within=(p,r)=>p===r||p.startsWith(r.endsWith('/')?r:r+'/');
export function parseMountInfo(s){
 return s.trim().split('\n').map(line=>{
  const [left,right]=line.split(' - ');assert(left&&right,'HOST_MOUNTINFO_SHAPE');
  const f=left.split(' ');assert(f.length>=6,'HOST_MOUNTINFO_FIELDS');
  return {id:f[0],parent:f[1],target:unescape(f[4]),readonly:f[5].split(',').includes('ro')};
 });
}
export function requireReadOnlyTrees(paths,mounts){
 for(const root of paths){
  assert(root.startsWith('/')&&resolve(root)===root,'HOST_CANONICAL_PATH');
  const base=mounts.filter(m=>m.target===root);
  assert(base.length===1&&base[0].readonly,'HOST_EXACT_READONLY_MOUNT:'+root);
  for(const m of mounts.filter(m=>within(m.target,root)))assert(m.readonly,'HOST_WRITABLE_DESCENDANT:'+m.target);
 }
 return paths.map(path=>({path,readonly:true,descendants:mounts.filter(m=>within(m.target,path)&&m.target!==path).length}));
}
export function inspectHostMounts(paths){
 const canonical=paths.map(path=>realpathSync(path));
 assert(new Set(canonical).size===canonical.length,'HOST_DUPLICATE_MOUNT_PATH');
 return requireReadOnlyTrees(canonical,parseMountInfo(readFileSync('/proc/self/mountinfo','utf8')));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 assert(process.argv.length>2,'HOST_MOUNT_PATHS_REQUIRED');
 console.log(JSON.stringify({contract:'BUFFALO_READONLY_MOUNT_WITNESS_V1',mounts:inspectHostMounts(process.argv.slice(2)),authorization:false}));
}
