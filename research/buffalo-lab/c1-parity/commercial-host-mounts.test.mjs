import test from 'node:test';
import assert from 'node:assert/strict';
import {parseMountInfo,requireReadOnlyTrees,inspectHostMounts} from './commercial-host-mounts.mjs';
const line=(id,target,opts)=>id+' 1 0:1 / '+target+' '+opts+' - ext4 /dev/test rw';
test('mount witness rejects writable and stacked roots, parses escapes and path boundaries',()=>{
 const good=parseMountInfo([line(1,'/','rw'),line(2,'/srv/repo','ro,nosuid'),line(3,'/srv/repo/deps','ro'),line(4,'/srv/repo-other','rw'),line(5,'/srv/input\\040files','ro')].join('\n'));
 assert.deepEqual(requireReadOnlyTrees(['/srv/repo','/srv/input files'],good),[{path:'/srv/repo',readonly:true,descendants:1},{path:'/srv/input files',readonly:true,descendants:0}]);
 assert.throws(()=>requireReadOnlyTrees(['/srv/repo'],[...good,{target:'/srv/repo/hidden',readonly:false}]),/HOST_WRITABLE_DESCENDANT/);
 assert.throws(()=>requireReadOnlyTrees(['/srv/repo'],[...good,{target:'/srv/repo',readonly:true}]),/HOST_EXACT_READONLY_MOUNT/);
 assert.throws(()=>requireReadOnlyTrees(['/srv/missing'],good),/HOST_EXACT_READONLY_MOUNT/);
});

test('actual mount reader canonicalizes without passing array index as fs options',()=>{
 assert.doesNotThrow(()=>inspectHostMounts([]));
 assert.throws(()=>inspectHostMounts([process.cwd()]),/HOST_EXACT_READONLY_MOUNT/);
});
