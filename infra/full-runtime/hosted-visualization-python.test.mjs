import test from 'node:test';
import assert from 'node:assert/strict';
import {hostedVisualizationPython} from '../../agent/utilities/hostedVisualizationPython.js';
test('visualization Python prefix is opt-in; arbitrary library paths are not accepted',()=>{
 assert.equal(hostedVisualizationPython('/opt/hostedtoolcache/Python/3.11.18/x64/bin',false),null);
 for(const path of ['/usr/bin','/session/bin','/opt/hostedtoolcache/Python/3.11.18/x64/bin/..','/opt/hostedtoolcache/Python/3.12.0/x64/bin','/tmp/opt/hostedtoolcache/Python/3.11.18/x64/bin'])
  assert.equal(hostedVisualizationPython(path,true),null);
 assert.throws(()=>hostedVisualizationPython('/opt/hostedtoolcache/Python/3.11.999999/x64/bin',true),/BUFFALO_VIZ_PYTHON_PREFIX_INCOMPLETE/);
});
