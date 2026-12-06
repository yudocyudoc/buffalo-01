import test from 'node:test';
import assert from 'node:assert/strict';
import {validSingleRunRecord} from './single-run-visualization-record.mjs';
import {validVisualizationRecord} from './visualization-record.mjs';
test('single-run atomic record permits only the ordered two-template pair',()=>{
 const id='00000000-0000-4000-8000-000000000001',hash='a'.repeat(64),sessionId='sess_'+'0'.repeat(32),timestamp='2026-12-02T00:00:00.000Z';
 const frame=(i)=>({sessionId,visualizationId:'viz_123_'+i,title:'Chart',timestamp,format:'svg',data:'<svg/>'});
 const record={kind:'single_run_templates_svg_v1',artifact_id:id,conversation_id:id,turn_id:id,source:{run_id:id,revision:1,model_sha256:hash,run_sha256:hash,variables:['A','B'],units:{A:'items',B:'items'},timeUnits:'days',samples:401,series_sha256:hash},records:['time_series','phase_portrait'].map((type,i)=>({type,frame:frame(i),svg_sha256:hash}))};
 assert(validSingleRunRecord(record));assert(validVisualizationRecord(record));
 for(const change of [r=>r.records.pop(),r=>r.records.reverse(),r=>{r.records[1].frame.visualizationId=r.records[0].frame.visualizationId;},r=>{r.records[1].frame.sessionId='sess_'+'1'.repeat(32);},r=>{r.source.series={};},r=>{r.source.samples=402;},r=>{r.source.units.B='different';},r=>{r.records[1].frame.timestamp='2026-12-01T00:00:00.000Z';}]){
  const bad=structuredClone(record);change(bad);assert(!validVisualizationRecord(bad));
 }
});
