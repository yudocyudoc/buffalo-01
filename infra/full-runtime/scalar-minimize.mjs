// Deterministic scalar bounded minimization. Golden section requires a
// unimodal objective for its usual interval-contraction interpretation.
// Endpoint scores are included; never claim a certified global optimum.
const require=(ok,code)=>{if(!ok)throw Error(code);};
const finite=Number.isFinite;
const ratio=(Math.sqrt(5)-1)/2;
export function validateSearchBounds({min,max,tolerance,numSims}){
 require(finite(min)&&finite(max)&&min<max&&finite(max-min)&&finite(tolerance)&&tolerance>0&&tolerance<max-min&&Number.isInteger(numSims)&&numSims>=4&&numSims<=32,'OPTIMIZATION_INVALID_BOUNDS_OR_BUDGET');
 require(min+(1-ratio)*(max-min)>min&&min+ratio*(max-min)<max&&min+(1-ratio)*(max-min)<min+ratio*(max-min),'OPTIMIZATION_DEGENERATE_INTERVAL');
}
export async function minimizeScalar(bounds,objective){
 const {min,max,tolerance,numSims}=structuredClone(bounds);
 validateSearchBounds({min,max,tolerance,numSims});
 const trace=[],cache=new Map();
 async function evaluate(x){
  require(finite(x)&&x>=min&&x<=max,'OPTIMIZATION_CANDIDATE_OUT_OF_RANGE');
  if(cache.has(x))return cache.get(x);
  require(trace.length<numSims,'OPTIMIZATION_BUDGET_EXCEEDED');
  const score=await objective(x);
  require(finite(score)&&score>=0,'OPTIMIZATION_INVALID_OBJECTIVE');
  const item={parameter_value:x,score};cache.set(x,item);trace.push(item);return item;
 }
 let lo=min,hi=max;
 await evaluate(lo);await evaluate(hi);
 let left=await evaluate(lo+(1-ratio)*(hi-lo)),right=await evaluate(lo+ratio*(hi-lo));
 let reason='evaluation_budget';
 while(hi-lo>tolerance&&trace.length<numSims){
  if(left.score<=right.score){
   hi=right.parameter_value;right=left;
   const x=lo+(1-ratio)*(hi-lo);
   if(!(x>lo&&x<right.parameter_value)||cache.has(x)){reason='floating_point_resolution';break;}
   left=await evaluate(x);
  }else{
   lo=left.parameter_value;left=right;
   const x=lo+ratio*(hi-lo);
   if(!(x>left.parameter_value&&x<hi)||cache.has(x)){reason='floating_point_resolution';break;}
   right=await evaluate(x);
  }
 }
 if(hi-lo<=tolerance)reason='interval_tolerance';
 const minimum=Math.min(...trace.map(r=>r.score));
 return {termination:reason,evaluations:trace.length,final_interval:[lo,hi],trace,best_evaluated:{score:minimum,parameter_values:trace.filter(r=>r.score===minimum).map(r=>r.parameter_value)}};
}
