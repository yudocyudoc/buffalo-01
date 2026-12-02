import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {join,resolve,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import {loadFullPilotInputs} from './pilot-permit-handoff.mjs';
import {prepareFullReview,lintFullReview} from './full-review-evidence.mjs';

export const V3_ARCHIVE_SHA='455e4e801e356f35a6477af04911262355dd66e2b2e08592e6ef148f36046fe7';
const amplitude='the intervention alters the amplitude and phase of these oscillations.';
const shift='The intervention shifts **when** and **for how long** specific loops dominate.';
const tentative='the exact heights and timing of the peaks may differ.';
const es='In the intervention, the coalition shifts toward the deer-food resource relationship.';
const ns='In contrast, the **intervention run** shifts the focus toward the food supply.';
// Explicit projections of exact archived language, not automatic extraction.
const specifications=[
 ['A','Merlin',amplitude,{kind:'peak_to_peak_changed',variable:'inventory',changed:true},'contradicted'],
 ['A','Merlin',amplitude,{kind:'peak_to_peak_changed',variable:'workers',changed:true},'contradicted'],
 ['A','Merlin',amplitude,{kind:'extrema_times_changed',variable:'inventory',changed:true},'contradicted'],
 ['A','Merlin',amplitude,{kind:'extrema_times_changed',variable:'workers',changed:true},'contradicted'],
 ['A','Merlin',shift,{kind:'dominance_changed',changed:true},'contradicted'],
 ['A','nested_engine',tentative,{kind:'extrema_times_changed',variable:'inventory',changed:true,extrema:['max'],modality:'tentative'},'unverified'],
 ['E','Merlin','The underlying feedback structure (the "structural cycles") changes significantly:',{kind:'structural_cycles_changed',changed:true},'contradicted'],
 ['E','Merlin','Because these runs utilize different normalization groups',{kind:'normalization_groups_changed',changed:true},'contradicted'],
 ['E','nested_engine','Because these runs use different normalization methods',{kind:'normalization_method_changed',changed:true},'contradicted'],
 ['E','Merlin',es,{kind:'coalition_membership_shift',baseline_partition:0,comparison_partition:0,leaving:'P0/B1',entering:'P0/B3',interval:{start:1810.125,end:1812}},'supported'],
 ['E','nested_engine',ns,{kind:'coalition_membership_shift',baseline_partition:0,comparison_partition:0,leaving:'P0/B1',entering:'P0/B3',interval:{start:1810.125,end:1812}},'supported']
];
export async function auditV3(input,zip){
 assert.equal(createHash('sha256').update(readFileSync(zip)).digest('hex'),V3_ARCHIVE_SHA);
 const bytes=execFileSync('unzip',['-p',zip,'bound-pilot-report.json'],{maxBuffer:32*1024*1024});
 const report=JSON.parse(bytes);
 const {ledger,cases}=await loadFullPilotInputs(input,{recovery:true});
 const packet=prepareFullReview(report,ledger,cases);
 assert.equal(report.status,'PASS');
 assert.deepEqual(report.accounting.cases.map(c=>[c.status,c.reservations,c.reconciled_attempts,c.tool_errors]),[['VERIFIED',5,5,0],['VERIFIED',5,5,0]]);
 const annotations=specifications.map(([caseId,actor,quote,claim])=>{
  const c=packet.cases.find(x=>x.caseId===caseId),o=c.review.outputs.find(o=>o.actor===actor);
  const start=o.text.indexOf(quote);assert(start>=0&&o.text.indexOf(quote,start+1)===-1,'V3_EXACT_QUOTE');
  return {caseId,output_id:o.id,start,end:start+quote.length,quote,...claim};
 });
 const lint=lintFullReview(packet,annotations);
 assert.deepEqual(lint.results.map(r=>r.reference_verdict.status),specifications.map(s=>s[4]));
 assert.equal(lint.acceptance.status,'REVIEW_REQUIRED');assert.equal(lint.acceptance.complete_analysis_certified,false);
 for(const row of lint.results){
  const expected=row.actor==='nested_engine'&&row.sufficiency.required_kind==='feedback'?'SUFFICIENT_DIRECT_EVIDENCE':'DIRECT_EVIDENCE_NOT_ESTABLISHED';
  assert.equal(row.sufficiency.status,expected);
  if(row.kind==='coalition_membership_shift'){
   assert.deepEqual(row.reference_verdict.observed.retained_members,['P0/B6']);
   assert.equal(row.reference_verdict.observed.samples,16);
  }
 }
 const omissions=packet.cases.flatMap(c=>c.review.outputs.map(o=>({
  caseId:c.caseId,actor:o.actor,output_id:o.id,missing:['quantified_paired_trajectories',...(c.caseId==='E'?['retained_B6_membership']:[])],
  basis:'manual_review_of_exact_archived_output'
 })));
 const scratch=mkdtempSync(join(tmpdir(),'buffalo-v3-review-'));
 let cli;
 try{
  const source=join(scratch,'report.json'),ann=join(scratch,'annotations.json'),out=join(scratch,'review.json');
  writeFileSync(source,bytes);writeFileSync(ann,JSON.stringify(annotations));
  execFileSync(process.execPath,['--import',new URL('../c1/offline-guard.mjs',import.meta.url).href,decodeURIComponent(new URL('./full-review-evidence.mjs',import.meta.url).pathname),input,source,out,ann],{maxBuffer:1024*1024});
  cli=JSON.parse(readFileSync(out,'utf8'));assert.deepEqual(cli.factual_lint,lint);
 }finally{rmSync(scratch,{recursive:true,force:true});}
 return {contract:'BUFFALO_FULL_V3_ARCHIVED_REGRESSION_V1',source_run:46784892074,source_sha256:V3_ARCHIVE_SHA,annotations,lint,omissions,cli,live_provider_calls:0,new_simulations:0};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 assert.equal(process.argv.length,5,'INPUT_DIR V3_ZIP OUTPUT_JSON');
 const r=await auditV3(process.argv[2],process.argv[3]);
 writeFileSync(process.argv[4],JSON.stringify(r,null,2)+'\n',{flag:'wx'});
 writeFileSync(join(dirname(process.argv[4]),'v3-annotations.json'),JSON.stringify(r.annotations,null,2)+'\n',{flag:'wx'});
 writeFileSync(join(dirname(process.argv[4]),'v3-review-cli.json'),JSON.stringify(r.cli,null,2)+'\n',{flag:'wx'});
 console.log('BUFFALO_FULL_V3_FIDELITY '+JSON.stringify({results:r.lint.results.map(x=>[x.caseId,x.actor,x.kind,x.sufficiency.status,x.reference_verdict.status]),acceptance:r.lint.acceptance,live_provider_calls:0}));
}
