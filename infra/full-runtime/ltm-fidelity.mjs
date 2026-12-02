import {nativeSelection} from './dominance-evidence.mjs';

const finite = Number.isFinite;
const sameMembers = (a, b) => a.length === b.length && a.every(id => b.includes(id));
const unknown = reason => ({status:'unverified', reason});
const result = (matches, observed) => ({status:matches ? 'supported' : 'contradicted', observed});

function extrema(values, time, choose) {
  const value = values.reduce(choose === 'min' ? (a,b) => Math.min(a,b) : (a,b) => Math.max(a,b));
  return {value, times:time.filter((_,i) => values[i] === value)};
}

// Both inputs come from the same immutable simulation. All intervals refer to inclusive saved samples.
export function computeLtmFacts(series, evidence) {
  const time = series.time;
  if (!Array.isArray(time) || !time.length || !time.every((t,i) => finite(t) && (!i || time[i-1] < t)) ||
      !Array.isArray(evidence.time) || evidence.time.length !== time.length ||
      time.some((t,i) => t !== evidence.time[i])) throw Error('Incompatible saved time grid');
  const variables = new Map();
  for (const [name, values] of Object.entries(series)) {
    if (name === 'time') continue;
    if (!Array.isArray(values) || values.length !== time.length || !values.every(finite)) throw Error('Invalid series: ' + name);
    variables.set(name, {values, min:extrema(values,time,'min'), max:extrema(values,time,'max')});
  }

  const groups = new Map(), activity = new Map();
  for (const {id, partition, polarity, signed} of evidence.loops) {
    const identifier = 'P' + partition + '/' + id.toUpperCase();
    if (activity.has(identifier) || !['R','B','Rux','Bux','U'].includes(polarity) ||
        (signed != null && (!Array.isArray(signed) || signed.length !== time.length ||
          !signed.every(x => x === null || finite(x))))) throw Error('Invalid loop: ' + identifier);
    const key = partition ?? identifier; // Simlin gives each unpartitioned loop its own group.
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({identifier, polarity, signed});
    const observed = signed?.filter(finite) ?? [];
    activity.set(identifier, {activeSamples:observed.filter(x => x !== 0).length,
      observedSamples:observed.length, totalSamples:time.length});
  }

  const periods = new Map();
  if (evidence.mode === 'exhaustive') {
    for (const [key, loops] of groups) {
      const intervals = [];
      for (const [i,t] of time.entries()) {
        const coalition = nativeSelection(loops,i);
        const previous = intervals.at(-1);
        if (previous && (coalition === null ? previous.loops === null :
            previous.loops !== null && sameMembers(coalition,previous.loops))) previous.end = t;
        else intervals.push({start:t,end:t,loops:coalition});
      }
      periods.set(key, intervals);
    }
  }
  return {time, variables, activity, periods};
}

// Decimal precision is explicit in each annotation. Multiple saved samples in a
// rounding bin are ambiguous. Never interpolate or silently pick the closest one.
function matchesPrecision(actual, claimed, decimals) {
  if (!finite(claimed)) return false;
  if (decimals === undefined) return actual === claimed;
  return Math.abs(actual - claimed) <= 0.5 * 10 ** -decimals;
}

export function checkLtmClaim(facts, claim) {
  const {kind, variable, at, value, decimals, timeDecimals} = claim;
  if ([decimals,timeDecimals].some(n => n !== undefined && (!Number.isInteger(n) || n < 0 || n > 15)))
    return unknown('invalid_precision');
  if (kind === 'dominance') {
    const {partition, loops, start, end} = claim;
    if (!Array.isArray(loops) || !loops.every(x => typeof x === 'string') ||
        new Set(loops).size !== loops.length || start > end || !facts.time.includes(start) ||
        !facts.time.includes(end)) return unknown('invalid_interval_or_coalition');
    const intervals = facts.periods.get(partition);
    if (!intervals) return unknown('unavailable_partition');
    const covered = intervals.filter(p => p.end >= start && p.start <= end);
    const mismatch = covered.find(p => p.loops !== null && !sameMembers(p.loops, loops));
    if (mismatch) return result(false, {time:Math.max(start,mismatch.start), loops:mismatch.loops});
    if (covered.some(p => p.loops === null)) return unknown('incomplete_scores');
    return result(true, {start,end,loops});
  }
  if (kind === 'active') {
    const activity = facts.activity.get(claim.loop);
    if (!activity || typeof value !== 'boolean') return unknown('missing_activity');
    if (!activity.activeSamples && activity.observedSamples !== activity.totalSamples) return unknown('incomplete_scores');
    return result((activity.activeSamples > 0) === value, activity);
  }
  if (!['min','max','value','above'].includes(kind)) return unknown('interpretation_outside_contract');
  const data = facts.variables.get(variable);
  if (!data || !finite(value)) return unknown('missing_variable_or_value');
  if (kind === 'min' || kind === 'max') {
    const observed = data[kind];
    if (at !== undefined && !finite(at)) return unknown('invalid_time');
    return result(matchesPrecision(observed.value,value,decimals) &&
      (at === undefined || observed.times.some(t => matchesPrecision(t,at,timeDecimals))), observed);
  }
  const samples = facts.time.filter(t => matchesPrecision(t,at,timeDecimals));
  if (samples.length !== 1) return unknown(samples.length ? 'ambiguous_time' : 'time_off_grid');
  const t = samples[0], actual = data.values[facts.time.indexOf(t)];
  return result(kind === 'above' ? actual > value : matchesPrecision(actual,value,decimals), {time:t,value:actual});
}


// The reference is the validated full-grid intervention projection, not prose.
// Equality refers to the observed levels, not shape or normalized scores.
export function checkPairedTrajectoryEquality(reference, variable, tolerance = 0) {
  const rows = reference?.trajectories?.filter(t => t.variable === variable);
  if (!Array.isArray(rows) || rows.length !== 1 || !finite(tolerance) || tolerance < 0 ||
      !Number.isSafeInteger(reference.samples) || reference.samples < 1) return unknown('missing_or_ambiguous_paired_trajectory');
  const d = rows[0].delta;
  if (!finite(d?.max_abs) || d.max_abs < 0 || !finite(d.min?.value) || !finite(d.max?.value) ||
      d.min.value > d.max.value || d.max_abs !== Math.max(Math.abs(d.min.value), Math.abs(d.max.value))) return unknown('invalid_paired_delta');
  return result(d.max_abs <= tolerance, {
    variable, samples: reference.samples, min_delta: d.min.value, max_delta: d.max.value,
    max_abs_delta: d.max_abs, tolerance
  });
}


// Comparison of the independently validated native saved-grid reference.
export function checkPairedComparisonClaim(reference, claim, grid) {
  const {kind,variable,start,end,changed}=claim;
  if (!Array.isArray(grid)||grid.length!==reference?.samples||!grid.length||
      !grid.every((t,i)=>finite(t)&&(!i||grid[i-1]<t))) return unknown('invalid_reference_grid');
  const whole=start===grid[0]&&end===grid.at(-1);
  if (!finite(start)||!finite(end)||start>end||!grid.includes(start)||!grid.includes(end))
    return unknown('invalid_saved_interval');
  if (kind==='identical_trajectory') return whole?checkPairedTrajectoryEquality(reference,variable):unknown('interval_not_in_projection');
  if(kind==='constant_offset'){
    if(!whole||!finite(claim.value))return unknown('invalid_full_grid_offset');
    const d=reference.trajectories?.find(t=>t.variable===variable)?.delta;
    if(!finite(d?.min?.value)||!finite(d?.max?.value))return unknown('missing_delta');
    return result(d.min.value===claim.value&&d.max.value===claim.value,{variable,start,end,samples:reference.samples,min_delta:d.min.value,max_delta:d.max.value,value:claim.value});
  }
  if (['peak_to_peak_changed','extrema_times_changed'].includes(kind)) {
    if (!whole||typeof changed!=='boolean') return unknown('invalid_full_grid_change');
    const row=reference.trajectories?.find(t=>t.variable===variable);
    if(!row) return unknown('missing_variable');
    const {baseline:a,comparison:b}=row;
    if(kind==='peak_to_peak_changed'){
      const x=a.max.value-a.min.value,y=b.max.value-b.min.value;
      if(!finite(x)||!finite(y)||x<0||y<0) return unknown('invalid_range');
      const tolerance=1e-10*Math.max(1,Math.abs(x),Math.abs(y));
      const actual=Math.abs(y-x)>tolerance;
      return result(actual===changed,{variable,start,end,baseline_range:x,comparison_range:y,tolerance,changed:actual});
    }
    const extrema=claim.extrema??['min','max'];
    if(!Array.isArray(extrema)||!extrema.length||extrema.some(k=>!['min','max'].includes(k)))return unknown('invalid_extrema');
    const valid=times=>Array.isArray(times)&&times.length>0&&times.every(t=>grid.includes(t));
    if(extrema.some(k=>!valid(a[k]?.times)||!valid(b[k]?.times)))return unknown('invalid_extrema_times');
    const observed=Object.fromEntries(extrema.map(k=>[k,{baseline:a[k].times,comparison:b[k].times}]));
    const actual=extrema.some(k=>!sameMembers(a[k].times,b[k].times));
    return result(actual===changed,{variable,start,end,extrema:observed,changed:actual,scope:'saved_global_extrema_not_general_phase'});
  }
  if (['structural_cycles_changed','normalization_groups_changed','normalization_method_changed'].includes(kind)){
    if(!whole||typeof changed!=='boolean')return unknown('invalid_full_grid_change');
    if(kind==='structural_cycles_changed'){
      const c=reference.structural_cycles;
      if(!c||!['shared','added','removed'].every(k=>Array.isArray(c[k])))return unknown('missing_structure');
      return result((c.added.length+c.removed.length>0)===changed,{shared:c.shared.length,added:c.added,removed:c.removed});
    }
    if(kind==='normalization_groups_changed'){
      if(!Array.isArray(reference.comparableGroups)||!Array.isArray(reference.unmatchedGroups))return unknown('missing_groups');
      return result((reference.unmatchedGroups.length>0)===changed,{comparable_groups:reference.comparableGroups.length,unmatched_groups:reference.unmatchedGroups});
    }
    if(!Array.isArray(reference.normalization_rules)||reference.normalization_rules.length!==2||
      reference.normalization_rules.some(r=>typeof r!=='string'||!r))return unknown('missing_normalization_rule');
    return result((reference.normalization_rules[0]!==reference.normalization_rules[1])===changed,{rules:reference.normalization_rules});
  }
  if(kind==='cycle_active_samples'){
    if(!whole||!['baseline','comparison'].includes(claim.side)||typeof claim.loop!=='string'||
      !Number.isSafeInteger(claim.value)||claim.value<0||claim.value>grid.length)return unknown('invalid_activity_claim');
    const rows=reference.activity?.filter(r=>r[claim.side]?.id===claim.loop)??[];
    if(rows.length!==1)return unknown('unknown_or_ambiguous_shared_cycle');
    const observed=rows[0][claim.side].active_samples;
    if(!Number.isSafeInteger(observed)||observed<0||observed>grid.length)return unknown('missing_activity_count');
    return result(observed===claim.value,{side:claim.side,loop:claim.loop,active_samples:observed,samples:grid.length});
  }
  if(kind==='trajectory_endpoint'){
    if(!whole||!['baseline','comparison'].includes(claim.side)||!['initial','final'].includes(claim.endpoint)||
      !finite(claim.value)||!Number.isInteger(claim.decimals)||claim.decimals<0||claim.decimals>15)return unknown('invalid_endpoint_claim');
    const rows=reference.trajectories?.filter(t=>t.variable===variable)??[];
    if(rows.length!==1||!finite(rows[0][claim.side]?.[claim.endpoint]))return unknown('missing_endpoint');
    const observed=rows[0][claim.side][claim.endpoint];
    return result(matchesPrecision(observed,claim.value,claim.decimals),{variable,side:claim.side,endpoint:claim.endpoint,value:observed,decimals:claim.decimals});
  }
  if(kind==='dominance_changed'){
    if(typeof changed!=='boolean'||!Array.isArray(reference.comparableGroups)||!reference.comparableGroups.length||
      reference.unmatchedGroups?.length!==0)return unknown('incompatible_groups');
    const samples=reference.comparableGroups.map(g=>({baseline_partition:g.baseline_partition,comparison_partition:g.comparison_partition,
      changed_samples:g.dominance_changed_times.filter(t=>t>=start&&t<=end).length}));
    return result(samples.some(g=>g.changed_samples>0)===changed,{start,end,groups:samples});
  }
  if(kind==='coalition_membership_shift'){
    const {baseline_partition,comparison_partition,leaving,entering}=claim;
    const gs=reference.comparableGroups?.filter(g=>g.baseline_partition===baseline_partition&&g.comparison_partition===comparison_partition)??[];
    const g=gs[0];
    if(gs.length!==1||typeof leaving!=='string'||typeof entering!=='string'||leaving===entering)return unknown('ambiguous_coalition_claim');
    const ids=(side,cycles)=>cycles.map(c=>reference.activity.find(a=>JSON.stringify(a.cycle)===JSON.stringify(c))?.[side]?.id);
    const periods=(side)=>g[side+'_periods'].filter(p=>p.start<=end&&p.end>=start).map(p=>({start:Math.max(start,p.start),end:Math.min(end,p.end),loops:ids(side,p.cycles)}));
    const a=periods('baseline'),b=periods('comparison');
    const covered=(ps,t)=>ps.find(p=>p.start<=t&&p.end>=t)?.loops;
    const pairs=grid.filter(t=>t>=start&&t<=end).map(t=>[covered(a,t),covered(b,t)]);
    if(!pairs.length||pairs.some(pair=>pair.some(ls=>!ls?.length||ls.some(id=>typeof id!=='string'))))return unknown('inactive_or_missing_coalition_samples');
    const matches=pairs.every(([x,y])=>x.includes(leaving)&&!y.includes(leaving)&&!x.includes(entering)&&y.includes(entering));
    const retained=[...new Set(pairs[0][0])].filter(id=>pairs.every(([x,y])=>x.includes(id)&&y.includes(id)));
    return result(matches,{start,end,baseline:a,comparison:b,retained_members:retained,samples:pairs.length});
  }
  return unknown('interpretation_outside_contract');
}
