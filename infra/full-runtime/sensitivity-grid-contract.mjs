// Shared runtime-neutral definition of the supported sensitivity subset.
const require=(ok,code)=>{if(!ok)throw Error(code);};
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const keys=(x,expected)=>object(x)&&Object.keys(x).length===expected.length&&expected.every(k=>Object.hasOwn(x,k));
const finite=Number.isFinite;
const literal=/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const canonical=x=>x.toLowerCase().replace(/\s+/g,'_');
export function prepareGrid(model,plan,outputs){
 require(object(model)&&Array.isArray(model.variables)&&model.variables.length>0&&model.variables.length<=64&&Array.isArray(model.relationships),'GRID_INVALID_MODEL');
 const spec=model.specs;
 require(object(spec)&&spec.integrationMethod==='Euler'&&[spec.startTime,spec.stopTime,spec.dt].every(finite)&&spec.dt>0&&spec.stopTime>=spec.startTime,'GRID_EULER_REQUIRED');
 const steps=(spec.stopTime-spec.startTime)/spec.dt;
 require(finite(steps)&&Number.isSafeInteger(steps)&&steps<=2000&&(spec.saveStep===undefined||spec.saveStep===spec.dt),'GRID_UNSUPPORTED_TIME_GRID');
 require(!model.modules?.length&&!spec.arrayDimensions?.length&&model.variables.every(v=>object(v)&&typeof v.name==='string'&&v.name.trim()&&['stock','flow','variable'].includes(v.type)&&typeof v.equation==='string'&&v.equation.trim()&&!v.arrayEquations&&!v.dimensions?.length&&!v.subType&&!v.additionalProperties&&!v.crossLevelGhostOf&&!v.graphicalFunction?.points?.length),'GRID_SCALAR_FLAT_ONLY');
 require(new Set(model.variables.map(v=>canonical(v.name))).size===model.variables.length&&!model.variables.some(v=>canonical(v.name)==='time'),'GRID_AMBIGUOUS_NAMES');
 require(keys(plan,['name','method','numRuns','variables'])&&typeof plan.name==='string'&&plan.name.trim()&&plan.name.length<=128&&plan.method==='grid'&&Number.isInteger(plan.numRuns)&&plan.numRuns>=2&&plan.numRuns<=16&&Array.isArray(plan.variables)&&plan.variables.length===1,'GRID_UNSUPPORTED_PLAN');
 const variable=plan.variables[0];
 require(keys(variable,['variableName','distribution','min','max'])&&typeof variable.variableName==='string'&&variable.distribution==='incremental'&&finite(variable.min)&&finite(variable.max)&&variable.min<variable.max&&finite(variable.max-variable.min),'GRID_UNSUPPORTED_DISTRIBUTION');
 const target=model.variables.find(v=>v.name===variable.variableName);
 require(target?.type==='variable'&&literal.test(target.equation.trim())&&finite(Number(target.equation)),'GRID_PARAMETER_NOT_LITERAL_AUXILIARY');
 require(Array.isArray(outputs)&&outputs.length>0&&outputs.length<=8&&new Set(outputs).size===outputs.length&&outputs.every(n=>typeof n==='string'&&model.variables.some(v=>v.name===n)),'GRID_INVALID_OUTPUTS');
 const values=Array.from({length:plan.numRuns},(_,i)=>i===plan.numRuns-1?variable.max:variable.min+(variable.max-variable.min)*i/(plan.numRuns-1));
 require(values.every((v,i)=>finite(v)&&(i===0||v>values[i-1])),'GRID_DEGENERATE_VALUES');
 require(values.length*(steps+1)*(outputs.length+1)<=50000,'GRID_OUTPUT_LIMIT');
 return {parameter:target.name,values,steps};
}

