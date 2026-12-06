import test from 'node:test';
import assert from 'node:assert/strict';
import {projectDominanceFeedback,dominanceTitle} from './feedback-dominance-source.mjs';
import {invalidateTemplateComparison,recordTemplateFeedback,requireTemplateComparison,consumeTemplateComparison} from '../../agent/tools/builtin/templateComparisonScope.js';
const id='00000000-0000-4000-8000-000000000001',hash='a'.repeat(64),time=[0,1,2];
const fixture=()=>({evidence:{time,loops:[{id:'a',partition:0,signed:[0,.3,.4]},{id:'b',partition:0,signed:[0,-.7,-.6]}]},
 content:{valid:true,provenance:{run_id:id},scoreTimes:[0,2],feedbackLoops:[{identifier:'P0/A',partition:0,signedRelativeScores:[0,.4]},{identifier:'P0/B',partition:0,signedRelativeScores:[0,-.6]}]}});
const project=f=>projectDominanceFeedback(f.content,f.evidence,time,'years',hash);
test('native projection retains full-grid magnitudes without changing signed sampled scores',()=>{
 const f=fixture(),c=project(f),key='Percent of Model Behavior Explained By Loop';
 assert.deepEqual(c.feedbackLoops.map(l=>l[key].map(p=>p.value)),[[0,30,40],[0,70,60]]);
 assert.deepEqual(c.feedbackLoops[1].signedRelativeScores,[0,-.6]);
 assert.equal(f.content.feedbackLoops[0][key],undefined);
});
test('projection rejects missing scores, mixed partitions, altered sampled scores, bad normalization and grids',()=>{
 for(const mutate of [f=>f.evidence.loops[0].signed[1]=null,f=>f.evidence.loops[1].partition=1,
  f=>f.content.feedbackLoops[0].signedRelativeScores[1]=.9,f=>f.evidence.loops[1].signed[1]=-.5,
  f=>f.evidence.time=[0,1,3]]){const f=fixture();mutate(f);assert.throws(()=>project(f),/VIZ_DOMINANCE_/);}
});
test('feedback template scope requires separate opt-in, exact full-grid acquisition, empty units map and one use',()=>{
 const a=process.env.BUFFALO_TEMPLATE_COMPARISON,b=process.env.BUFFALO_TEMPLATE_FEEDBACK;
 process.env.BUFFALO_TEMPLATE_COMPARISON='true';delete process.env.BUFFALO_TEMPLATE_FEEDBACK;
 try{
  const session={},filePath='/session/feedback.json',content=project(fixture()),data={runIds:[id],feedbackContent:content};
  const args={type:'feedback_dominance',filePath,variables:['P0/A','P0/B'],title:dominanceTitle,usePython:true,useAICustom:false,options:{timeUnits:'years',seriesUnits:{},width:800,height:600}};
  recordTemplateFeedback(session,filePath,data,[id]);assert.throws(()=>requireTemplateComparison(session,args),/SOURCE_NOT_ACQUIRED/);
  process.env.BUFFALO_TEMPLATE_FEEDBACK='true';
  const bad=structuredClone(data);bad.feedbackContent.feedbackLoops[1]['Percent of Model Behavior Explained By Loop'].pop();
  recordTemplateFeedback(session,filePath,bad,[id]);assert.throws(()=>requireTemplateComparison(session,args),/SOURCE_NOT_ACQUIRED/);
  recordTemplateFeedback(session,filePath,data,['wrong']);assert.throws(()=>requireTemplateComparison(session,args),/SOURCE_NOT_ACQUIRED/);
  recordTemplateFeedback(session,filePath,data,[id]);
  for(const change of [{useAICustom:true},{variables:['P0/B','P0/A']},{options:{...args.options,timeUnits:'days'}},{title:'Other'}])
   assert.throws(()=>requireTemplateComparison(session,{...args,...change}),/TEMPLATE_ONLY/);
  assert.throws(()=>consumeTemplateComparison(requireTemplateComparison(session,args),bad),/SOURCE_CHANGED/);
  consumeTemplateComparison(requireTemplateComparison(session,args),data);
  assert.throws(()=>requireTemplateComparison(session,args),/SOURCE_NOT_ACQUIRED/);
  invalidateTemplateComparison(session);
 }finally{if(a===undefined)delete process.env.BUFFALO_TEMPLATE_COMPARISON;else process.env.BUFFALO_TEMPLATE_COMPARISON=a;if(b===undefined)delete process.env.BUFFALO_TEMPLATE_FEEDBACK;else process.env.BUFFALO_TEMPLATE_FEEDBACK=b;}
});
