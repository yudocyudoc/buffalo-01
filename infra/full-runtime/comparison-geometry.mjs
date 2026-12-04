// Verify the two full unsimplified polyline coordinate sequences, against
// the exact saved series using a common positive-X/negative-Y affine map.
// This is a geometry consistency check, not a renderer attestation or complete
// SVG semantic validation (e.g. glyphs, transforms, clipping, visibility).
const require=(ok,code)=>{if(!ok)throw Error(code);};
export function verifyVertices(svg,source){
 const lines=[];
 for(const match of svg.matchAll(/<path\b[^>]*>/g)){
  const p=match[0],d=/\bd="([^"]+)"/.exec(p)?.[1];
  if(!d)continue;
  const color=/#1f77b4\b/.test(p)?0:/#ff7f0e\b/.test(p)?1:-1;
  if(color<0)continue;
  const number='-?\\d+(?:\\.\\d+)?';
  const pattern=new RegExp('([ML])\\s*('+number+')\\s+('+number+')','g');
  const tokens=[...d.matchAll(pattern)];
  if(tokens.length!==source.rows[0].samples)continue;
  require(d.replace(pattern,'').trim()===''&&tokens[0][1]==='M'&&tokens.slice(1).every(m=>m[1]==='L'),'VIZ_GEOMETRY_PATH');
  const points=tokens.map(m=>[Number(m[2]),Number(m[3])]);
  require(points.every(p=>p.every(Number.isFinite)),'VIZ_GEOMETRY_PATH');
  lines.push({color,points});
 }
 require(lines.length===2,'VIZ_EXPECTED_TWO_FULL_GRID_PATHS');lines.sort((a,b)=>a.color-b.color);
 require(lines[0].color===0&&lines[1].color===1,'VIZ_GEOMETRY_COLORS');
 const a=source.series[source.rows[0].run_id],b=source.series[source.rows[1].run_id],v=source.variable,n=a.time.length;
 const x0=lines[0].points[0][0],sx=(lines[0].points[n-1][0]-x0)/(a.time[n-1]-a.time[0]);
 let low={value:Infinity,y:0},high={value:-Infinity,y:0};
 for(const [k,data] of [a,b].entries())for(let i=0;i<n;i++){
  const value=data[v][i],y=lines[k].points[i][1];
  if(value<low.value)low={value,y};
  if(value>high.value)high={value,y};
 }
 const sy=(high.y-low.y)/(high.value-low.value);
 require(Number.isFinite(sx)&&sx>0&&Number.isFinite(sy)&&sy<0,'VIZ_GEOMETRY_DEGENERATE');
 for(const [k,data] of [a,b].entries())for(let i=0;i<n;i++){
  const [x,y]=lines[k].points[i];
  require(Math.abs(x-(x0+sx*(data.time[i]-a.time[0])))<0.0002,'VIZ_X_VERTEX');
  require(Math.abs(y-(low.y+sy*(data[v][i]-low.value)))<0.0002,'VIZ_Y_VERTEX');
 }
 return 2*n;
}
