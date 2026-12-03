'use strict';
// Read-only association of observed surface areas. No diagnosis, mask or history is rewritten.
const CarriagewaySurfaces=(()=>{
 const EPS=1e-10, hash=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s), num=n=>typeof n==='number'&&Number.isFinite(n);
 const point=p=>Array.isArray(p)&&p.length===2&&p.every(num);
 const sameTime=(a,b)=>num(a)&&num(b)&&Math.abs(a-b)<=8*Number.EPSILON*Math.max(1,Math.abs(a),Math.abs(b));
 function inside(p,ring) {
  let yes=false;
  for(let i=0,j=ring.length-1;i<ring.length;j=i++) {
   const a=ring[i],b=ring[j];
   if((a[1]>p[1])!==(b[1]>p[1]) &&
      p[0]<(b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1])+a[0])yes=!yes;
  }
  return yes;
 }
 const inShape=(p,paths)=>paths.some(rings=>rings.reduce((yes,ring)=>inside(p,ring)!==yes,false));
 const edges=rings=>rings.flatMap(r=>r.map((a,i)=>[a,r[(i+1)%r.length]]));
 function regions(road){
  if(!road||!['parcial','completa'].includes(road.estado))return null;
  const result=[];
  for(const [key,status,zone] of [['carriles','own','lane'],['margenes','own','margin'],['calzadas_ajenas','foreign','carriageway']]){
   if(!Array.isArray(road[key]))return null;
   for(const item of road[key]){
    const p=item?.poligono;
    if(!Array.isArray(p)||p.length<3||!p.every(v=>point(v)&&v.every(n=>n>=0&&n<=1))||
      (zone==='lane'&&(!Number.isSafeInteger(item.id)||item.id<1))||
      (zone==='margin'&&!['izquierda','derecha'].includes(item.lado)))return null;
    let area=0;
    for(let i=0;i<p.length;i++) {
     area+=p[i][0]*p[(i+1)%p.length][1]-p[(i+1)%p.length][0]*p[i][1];
    }
    if(Math.abs(area)<EPS)return null;
    result.push({status,zone,lane_id:zone==='lane'?item.id:null,margin_side:zone==='margin'?item.lado:null,polygon:p});
   }
  }
  if(!Number.isSafeInteger(road.carril_vehiculo) ||
     !road.carriles.some(lane=>lane.id===road.carril_vehiculo))return null;
  return result;
 }
 const unknown=reason=>({status:'indeterminate',reason,lane_ids:[],margin_sides:[],review:'automatic_proposal'});
 const bounds=points=>points.reduce((b,p)=>[
  Math.min(b[0],p[0]),Math.min(b[1],p[1]),
  Math.max(b[2],p[0]),Math.max(b[3],p[1])
 ],[Infinity,Infinity,-Infinity,-Infinity]);
 const overlap=(a,b)=>a[0]<=b[2]&&a[2]>=b[0]&&a[1]<=b[3]&&a[3]>=b[1];
 // Vertical decomposition checks the whole area, including interior gaps and foreign
 // islands. Corner/centroid tests alone would incorrectly accept these cases.
 function classify(paths,road){
  const allZones=regions(road);
  if(!allZones)return unknown('carriageway_geometry_unavailable');
  const shapeBounds=bounds(paths.flat(2));
  const zones=allZones.filter(zone=>overlap(bounds(zone.polygon),shapeBounds));
  const shapeEdges=edges(paths.flat());
  // Faraway lanes and margins must not consume a local surface's budget.
  // Edges enclosing the whole surface may be absent here: point membership
  // still uses each complete region polygon below.
  const zoneEdges=edges(zones.map(z=>z.polygon)).filter(edge=>overlap(bounds(edge),shapeBounds));
  if(shapeEdges.length>1024)return unknown('geometry_complexity_limit');
  const all=[...shapeEdges,...zoneEdges],ys=[0,1];
  for(const [a,b]of all)ys.push(a[1],b[1]);
  const edgeBounds=all.map(bounds);
  let relevantPairs=0;
  for(let i=0;i<all.length;i++) {
   for(let j=i+1;j<all.length;j++) {
    // Surface rings were validated by the owning mask converter.
    if(i<shapeEdges.length&&j<shapeEdges.length)continue;
    if(!overlap(edgeBounds[i],edgeBounds[j]))continue;
    if(++relevantPairs>200000)return unknown('geometry_complexity_limit');
    const [a,b]=all[i],[c,d]=all[j];
    const dx=b[0]-a[0],dy=b[1]-a[1],ex=d[0]-c[0],ey=d[1]-c[1];
    const den=dx*ey-dy*ex;
    if(Math.abs(den)<EPS)continue;
    const t=((c[0]-a[0])*ey-(c[1]-a[1])*ex)/den;
    const u=((c[0]-a[0])*dy-(c[1]-a[1])*dx)/den;
    if(t>0&&t<1&&u>0&&u<1)ys.push(a[1]+t*dy);
   }
  }
  const sorted=[...new Set(ys.filter(y=>y>=0&&y<=1))].sort((a,b)=>a-b);
  const statuses=new Set(),lanes=new Set(),margins=new Set();
  let area=0,cells=0;
  for(let k=1;k<sorted.length;k++){
   if(sorted[k]-sorted[k-1]<EPS)continue;
   const y=(sorted[k]+sorted[k-1])/2,xs=[0,1];
   for(const [a,b]of all) {
    if((a[1]>y)===(b[1]>y))continue;
    const x=a[0]+(b[0]-a[0])*(y-a[1])/(b[1]-a[1]);
    if(x>0&&x<1)xs.push(x);
   }
   xs.sort((a,b)=>a-b);
   for(let j=1;j<xs.length;j++){
    if(++cells>200000)return unknown('geometry_complexity_limit');
    if(xs[j]-xs[j-1]<EPS)continue;
    const p=[(xs[j]+xs[j-1])/2,y];
    if(!inShape(p,paths))continue;
    area+=(xs[j]-xs[j-1])*(sorted[k]-sorted[k-1]);
    const hit=zones.filter(z=>inside(p,z.polygon));
    const own=hit.filter(z=>z.status==='own'),foreign=hit.some(z=>z.status==='foreign');
    if(!hit.length||foreign&&own.length)statuses.add('indeterminate');
    else statuses.add(foreign?'foreign':'own');
    for(const z of own) {
     if(z.lane_id!==null)lanes.add(z.lane_id);
     if(z.margin_side)margins.add(z.margin_side);
    }
   }
  }
  if(area<EPS)return unknown('empty_visible_surface');
  const status=statuses.size===1?[...statuses][0]:'indeterminate';
  return{status,reason:status==='own'?'whole_observed_surface_within_own_regions':status==='foreign'?'whole_observed_surface_within_foreign_region':'mixed_or_unsupported_surface',lane_ids:status==='own'?[...lanes].sort((a,b)=>a-b):[],margin_sides:status==='own'?[...margins]:[],review:'automatic_proposal'};
 }
 function shape(item,maskRings){
  if(item.segmentation){
   const m=maskRings?.(item.segmentation);if(!m||!Array.isArray(m.paths))return null;
   if(!m.paths.length||!m.paths.every(r=>Array.isArray(r)&&r.length&&r.every(p=>Array.isArray(p)&&p.length>=3&&p.every(point))))return null;
   return{paths:m.paths,kind:'original_model_mask',mask_version:m.version};
  }
  const b=item.bbox;if(!Array.isArray(b)||b.length!==4||!b.every(num)||b[0]<0||b[1]<0||b[2]<=0||b[3]<=0||b[0]+b[2]>1+EPS||b[1]+b[3]>1+EPS)return null;
  const[x,y,w,h]=b;return{paths:[[[[x,y],[x+w,y],[x+w,y+h],[x,y+h]]]],kind:'original_model_box',mask_version:null};
 }
 function spatialCompatibility(geometry,detections) {
  const expected=geometry.image_geometry,observed=detections.image_geometry;
  if(!expected)return {compatible:true,reason:'legacy_geometry_without_rotation_declaration'};
  const size=value=>Array.isArray(value)&&value.length===2&&value.every(n=>Number.isInteger(n)&&n>0);
  if(expected.coordinate_reference!=='display_normalized' ||
     ![0,90,180,270].includes(expected.source_rotation_deg) ||
     !size(expected.source_size)||!size(expected.display_size)) {
   return {compatible:false,reason:'geometry_image_reference_invalid'};
  }
  // Legacy detections carry no proof that rotation was applied. A shared SHA
  // and timestamp cannot establish that two masks use the same image axes.
  if(!observed) {
   return {compatible:expected.source_rotation_deg===0,
    reason:expected.source_rotation_deg===0?'unrotated_source':'rotated_detection_image_reference_unproven'};
  }
  const compatible=observed.coordinate_reference===expected.coordinate_reference &&
   observed.source_rotation_deg===expected.source_rotation_deg &&
   size(observed.source_size)&&size(observed.display_size) &&
   observed.source_size.every((n,i)=>n===expected.source_size[i]) &&
   observed.display_size.every((n,i)=>n===expected.display_size[i]);
  return {compatible,reason:compatible?'matching_display_image_references':'detection_image_reference_mismatch'};
 }
 function build({geometry,detections,maskRings=(typeof visionMaskRings==='function'?visionMaskRings:null)}={}){
  if(geometry?.schema!==1||geometry.domain!=='carriles'||!hash(geometry.video_sha256)||!Array.isArray(geometry.frames)||!hash(detections?.video_sha256)||detections.video_sha256!==geometry.video_sha256||!Array.isArray(detections.observations))throw Error('Surface sources do not identify the same video');
  let last=-1;
  for(const frame of geometry.frames) {
   if(!num(frame.t)||frame.t<0||frame.t<=last)throw Error('Invalid geometry timestamps');
   last=frame.t;
  }
  const observations=[],counts={own:0,foreign:0,indeterminate:0,total:0};
  const spatial=spatialCompatibility(geometry,detections);
  for(const item of detections.observations){
   if(!item||typeof item!=='object')throw Error('Invalid surface observation');
   if(!['firme','firmes','marcas_viales'].includes(item.domain))continue;
   const frame=geometry.frames.find(f=>sameTime(f.t,item.t)),observed=shape(item,maskRings);
   let association;
   if(!num(item.t)||item.t<0)association=unknown('invalid_observation_time');
   else if(!spatial.compatible)association=unknown(spatial.reason);
   else if(!frame)association=unknown('same_frame_geometry_unavailable');
   else if(item.origin&&item.origin!=='model')association=unknown('original_model_observation_required');
   else if(!observed)association=unknown('surface_geometry_invalid');
   else association=classify(observed.paths,frame.calzada);
   const boxShape=shape({...item,segmentation:null},null),boxAllowed=association.status==='own'&&boxShape&&classify(boxShape.paths,frame.calzada).status==='own';
   observations.push({id:item.id,domain:item.domain,t:item.t,frame:item.frame,observation:item,association:{...association,geometry_frame_t:frame?.t??null},display_bbox_allowed:Boolean(boxAllowed),surface:association.status==='own'?observed:null});counts[association.status]++;counts.total++;
  }
  return{schema:1,scope:'vehicle_carriageway_surfaces',video_sha256:geometry.video_sha256,review:'automatic_proposal',policy:'whole_surface_inside_observed_own_regions_no_clipping_no_propagation',position_reference:'image_only_no_object_geolocation',image_geometry:geometry.image_geometry??null,spatial_compatibility:spatial,sources:detections.sources??[],geometry_source:{method:geometry.method??null,adapter_command_hash:geometry.adapter_command_hash??null},geometry_frames:geometry.frames.map(f=>({t:f.t,calzada:f.calzada??null})),observations,counts};
 }
 function select(result,status='own'){if(!['own','foreign','indeterminate'].includes(status))throw Error('Invalid surface selection');return{...result,selection:status,observations:result.observations.filter(r=>r.association.status===status)};}
 function lookup(result,item){return result?.observations.find(r=>r.observation===item)??null;}
 function frameAt(result,time){return result?.geometry_frames.find(f=>sameTime(f.t,time))??null;}
 function drawPlan(svg,result,time){
  svg.replaceChildren();const frame=frameAt(result,time),road=frame?.calzada;if(!regions(road)||!road.carriles.length)return false;
  const doc=svg.ownerDocument||document,ns='http://www.w3.org/2000/svg',make=(tag,attrs,text)=>{const n=doc.createElementNS(ns,tag);for(const[k,v]of Object.entries(attrs))n.setAttribute(k,String(v));if(text!==undefined)n.textContent=text;svg.appendChild(n);return n;};
  const lanes=road.carriles, width=140+lanes.length*90;svg.setAttribute('viewBox',`0 0 ${width} 240`);svg.setAttribute('role','img');svg.setAttribute('aria-label','Esquema de todos los carriles observados, sin escala ni posición longitudinal');
  make('text',{x:12,y:20,fill:'var(--text0)','font-size':12},'Calzada observada · esquema sin escala');
  lanes.forEach((lane,i)=>{
   const x=70+i*90;
   make('rect',{x,y:40,width:90,height:130,
    fill:lane.id===road.carril_vehiculo?'var(--bg2)':'var(--bg1)',stroke:'var(--border)'});
   make('text',{x:x+10,y:65,fill:'var(--text0)','font-size':12},'Carril '+lane.id);
   if(lane.id===road.carril_vehiculo) {
    make('text',{x:x+10,y:90,fill:'var(--text0)','font-size':11},'Vehículo');
   }
   if(result.coverage_known!==false) {
    const records=result.observations.filter(r=>r.association.status==='own' &&
     sameTime(r.t,time)&&r.association.lane_ids.includes(lane.id));
    make('text',{x:x+10,y:145,fill:'var(--text0)','font-size':11},records.length+' superficies');
   }
  });
  for(const [side,x] of [['izquierda',5],['derecha',width-65]]) {
   const supported=road.margenes.some(m=>m.lado===side);
   make('rect',{x,y:40,width:60,height:130,fill:'var(--bg1)',stroke:'var(--border)','stroke-dasharray':supported?'':'3 3'});
   make('text',{x:x+3,y:105,fill:'var(--text0)','font-size':9},supported?(side==='izquierda'?'Margen izq.':'Margen der.'):'Sin apoyo');
   const count=result.margin_observations?.[side];
   if (supported && count>0) make('text',{x:x+3,y:128,fill:'var(--text0)','font-size':9},count+' observ.');
  }
  make('text',{x:12,y:195,fill:'var(--text2)','font-size':11},'Sólo este fotograma · sin anchuras ni distancias');make('text',{x:12,y:215,fill:'var(--text2)','font-size':11},'Las superficies pueden afectar a varios carriles');return true;
 }
 return{VERSION:1,build,select,lookup,frameAt,drawPlan,classify};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=CarriagewaySurfaces;
