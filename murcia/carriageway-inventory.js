'use strict';

// Association is an image-space proposal. It never creates an object GPS position,
// extrapolates sampled geometry, or interprets the left half of an image as a margin.
const CarriagewayInventory = (() => {
    const VERSION=1, EPS=1e-9, TIME_EPS=.001, indexes=new WeakMap();
    const validPoint=p=>Array.isArray(p) && p.length===2 && p.every(v=>typeof v==='number' && Number.isFinite(v) && v>=0 && v<=1);
    const cross=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
    function onSegment(p,a,b) {
        return Math.abs(cross(a,b,p))<=EPS && p.every((v,i)=>v>=Math.min(a[i],b[i])-EPS && v<=Math.max(a[i],b[i])+EPS);
    }
    function contains(p,polygon) {
        let inside=false;
        for(let i=0,j=polygon.length-1;i<polygon.length;j=i++) {
            const a=polygon[j],b=polygon[i];
            if(onSegment(p,a,b))return true;
            if((a[1]>p[1])!==(b[1]>p[1]) && p[0]<(b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1])+a[0])inside=!inside;
        }
        return inside;
    }
    function validPolygon(polygon) {
        if(!Array.isArray(polygon) || polygon.length<3 || polygon.length>4096 || !polygon.every(validPoint))return false;
        let area=0;
        for(let i=0;i<polygon.length;i++) {
            const a=polygon[i],b=polygon[(i+1)%polygon.length];area+=a[0]*b[1]-b[0]*a[1];
        }
        return Math.abs(area)>EPS;
    }
    function zones(calzada) {
        if(!calzada || !['parcial','completa'].includes(calzada.estado))return null;
        if(!Number.isSafeInteger(calzada.carril_vehiculo) || !Array.isArray(calzada.carriles) ||
            !calzada.carriles.some(lane=>lane?.id===calzada.carril_vehiculo))return null;
        const result=[];
        for(const [field,status,zone] of [['carriles','own','lane'],['margenes','own','margin'],['calzadas_ajenas','foreign','carriageway']]) {
            if(!Array.isArray(calzada[field]))return null;
            for(const entity of calzada[field]) {
                if(!entity || !validPolygon(entity.poligono) ||
                    (zone==='lane' && (!Number.isSafeInteger(entity.id) || entity.id<1)) ||
                    (zone==='margin' && !['izquierda','derecha'].includes(entity.lado)))return null;
                result.push({status,zone,lane_id:zone==='lane'?entity.id:null,margin_side:zone==='margin'?entity.lado:null,
                    polygon:entity.poligono,bounds:bounds(entity.poligono),edges:polygonEdges(entity.poligono)});
            }
        }
        return result;
    }
    function undetermined(reason,method=null) {
        return {status:'indeterminate',zone:null,lane_id:null,margin_side:null,reason,method,review:'automatic_proposal'};
    }
    function hits(point,regions) {
        return regions.filter(region=>(!region.bounds || overlaps([point[0],point[1],point[0],point[1]],region.bounds)) &&
            contains(point,region.polygon));
    }
    function resolve(samples,method) {
        if(samples.some(sample=>!sample.length))return undetermined('outside_supported_regions',method);
        const regions=[...new Set(samples.flat())], statuses=new Set(regions.map(region=>region.status));
        if(statuses.size!==1)return undetermined('conflicting_carriageways',method);
        const status=regions[0].status;
        const zoneTypes=new Set(regions.map(region=>region.zone));
        const sides=new Set(regions.map(region=>region.margin_side).filter(Boolean));
        const lanes=new Set(regions.map(region=>region.lane_id).filter(id=>id!==null));
        return {status,zone:zoneTypes.size===1?regions[0].zone:null,
            lane_id:zoneTypes.size===1 && lanes.size===1?[...lanes][0]:null,
            margin_side:zoneTypes.size===1 && sides.size===1?[...sides][0]:null,
            reason:status==='own'?'within_supported_own_regions':'within_supported_foreign_region',method,review:'automatic_proposal'};
    }
    // Split each segment at every region boundary: checking only endpoints would
    // incorrectly bridge an unobserved gap or a physically separate carriageway.
    function segmentSamples(a,b,regions) {
        const cuts=[0,1],dx=b[0]-a[0],dy=b[1]-a[1];
        const box=bounds([a,b]);
        for(const region of regions) {
          if(region.bounds && !overlaps(box,region.bounds))continue;
          for(const edge of region.edges??polygonEdges(region.polygon)) {
            if(!overlaps(box,edge.bounds))continue;
            const c=edge.a,d=edge.b;
            const ex=d[0]-c[0],ey=d[1]-c[1],den=dx*ey-dy*ex;
            if(Math.abs(den)>EPS) {
                const t=((c[0]-a[0])*ey-(c[1]-a[1])*ex)/den;
                const u=((c[0]-a[0])*dy-(c[1]-a[1])*dx)/den;
                if(t>0 && t<1 && u>=0 && u<=1)cuts.push(t);
            } else if(Math.abs(cross(a,b,c))<=EPS && (Math.abs(dx)>EPS || Math.abs(dy)>EPS)) {
                for(const p of [c,d]) {const t=Math.abs(dx)>Math.abs(dy)?(p[0]-a[0])/dx:(p[1]-a[1])/dy;if(t>0 && t<1)cuts.push(t);}
            }
          }
        }
        cuts.sort((x,y)=>x-y);
        const positions=[...cuts,...cuts.slice(1).map((t,i)=>(t+cuts[i])/2)];
        return positions.map(t=>hits([a[0]+dx*t,a[1]+dy*t],regions));
    }
    function associate(mark,calzada,{domain=null}={}) {
        const regions=zones(calzada);
        if(!regions)return undetermined('carriageway_geometry_unavailable');
        if(!mark || typeof mark!=='object')return undetermined('invalid_observation');
        // An elevated sign rectangle does not identify its support, even if it
        // overlays asphalt. Producers must explicitly supply a visible ground contact.
        if(Object.prototype.hasOwnProperty.call(mark,'ground_contact')) {
            const contact=mark.ground_contact;
            if(!contact || contact.visible!==true || !validPoint(contact.point) ||
                typeof contact.evidence!=='string' || !contact.evidence.trim())return undetermined('ground_contact_not_supported');
            let samples=[hits(contact.point,regions)];
            if(contact.uncertainty!==undefined) {
                if(!Array.isArray(contact.uncertainty) || contact.uncertainty.length!==2 || !contact.uncertainty.every(validPoint))
                    return undetermined('ground_contact_uncertainty_invalid');
                const [[left,top],[right,bottom]]=contact.uncertainty;
                if(left>right || top>bottom || contact.point[0]<left || contact.point[0]>right || contact.point[1]<top || contact.point[1]>bottom)
                    return undetermined('ground_contact_uncertainty_invalid');
                const corners=[[left,top],[right,top],[right,bottom],[left,bottom]];
                for(let i=0;i<4;i++)samples.push(...segmentSamples(corners[i],corners[(i+1)%4],regions));
            }
            const result=resolve(samples,'explicit_visible_ground_contact');
            // Uncertain contact spanning lane/margin or two margins does not
            // support a margin label, even when both belong to the same road.
            if(contact.uncertainty && result.status!=='indeterminate' &&
                (new Set(samples.flat().map(region=>region.zone+':'+region.lane_id+':'+region.margin_side))).size!==1)
                return undetermined('ground_contact_crosses_regions',result.method);
            return result;
        }
        if(domain!=='marcas_viales' && !(mark.surface===true && mark.kind==='line'))
            return undetermined('visible_ground_contact_required');
        if(mark.kind!=='line' || !Array.isArray(mark.points) || mark.points.length<2 || !mark.points.every(validPoint))
            return undetermined('surface_geometry_required');
        const samples=[];
        for(let i=1;i<mark.points.length;i++)samples.push(...segmentSamples(mark.points[i-1],mark.points[i],regions));
        return resolve(samples,'observed_surface_polyline');
    }
    function paintPolyline(mark,domain) {
        if(domain!=='marcas_viales' || mark?.kind!=='line' || mark.ground_contact ||
            ['mask','masks','bbox','segmentation'].some(key=>mark[key]!=null) ||
            !Array.isArray(mark.points) || mark.points.length<2 || mark.points.length>4096 || !mark.points.every(validPoint))return false;
        const label=mark.class_name??mark.class_label??mark.label;
        return typeof label==='string' && /^(?:marca\b|pintura\b|l[ií]nea\b|M[1-9]\d*(?:[._-]\d+)*$)/i.test(label);
    }
    function bounds(polygon) {
        return [Math.min(...polygon.map(p=>p[0])),Math.min(...polygon.map(p=>p[1])),
            Math.max(...polygon.map(p=>p[0])),Math.max(...polygon.map(p=>p[1]))];
    }
    function polygonEdges(polygon) {
        return polygon.map((a,i)=>{const b=polygon[(i+1)%polygon.length];return {a,b,bounds:bounds([a,b])};});
    }
    const overlaps=(a,b)=>a[0]<=b[2]+EPS && b[0]<=a[2]+EPS && a[1]<=b[3]+EPS && b[1]<=a[3]+EPS;
    function segmentCuts(a,b,regions) {
        const box=bounds([a,b]),cuts=[0,1],dx=b[0]-a[0],dy=b[1]-a[1];
        for(const region of regions) {
            if(!overlaps(box,region.bounds??bounds(region.polygon)))continue;
            for(const edge of region.edges??polygonEdges(region.polygon)) {
                const c=edge.a,d=edge.b;
                if(!overlaps(box,edge.bounds))continue;
                const ex=d[0]-c[0],ey=d[1]-c[1],den=dx*ey-dy*ex;
                if(Math.abs(den)>EPS) {
                    const t=((c[0]-a[0])*ey-(c[1]-a[1])*ex)/den;
                    const u=((c[0]-a[0])*dy-(c[1]-a[1])*dx)/den;
                    if(t>0 && t<1 && u>=-EPS && u<=1+EPS)cuts.push(t);
                } else if(Math.abs(cross(a,b,c))<=EPS) {
                    for(const p of [c,d]) {
                        const t=Math.abs(dx)>Math.abs(dy)?(p[0]-a[0])/dx:(p[1]-a[1])/dy;
                        if(t>0 && t<1)cuts.push(t);
                    }
                }
            }
        }
        return cuts.sort((x,y)=>x-y).filter((t,i,all)=>!i || t-all[i-1]>EPS);
    }
    function rowEdges(polygon,y) {
        const edges=[];
        for(let i=0;i<polygon.length;i++) {
            const a=polygon[i],b=polygon[(i+1)%polygon.length];
            if((a[1]>y)!==(b[1]>y))edges.push({a,b,x:a[0]+(b[0]-a[0])*(y-a[1])/(b[1]-a[1])});
        }
        return edges.sort((a,b)=>a.x-b.x);
    }
    const edgeX=(edge,y)=>edge.a[0]+(edge.b[0]-edge.a[0])*(y-edge.a[1])/(edge.b[1]-edge.a[1]);
    function observedSideConcordance(mark,road) {
        const lane=Array.isArray(road?.carriles)?road.carriles.find(lane=>lane.id===road.carril_vehiculo):null;
        const result={method:'current_vehicle_lane_side',status:'unverified',agree_length:0,opposite_length:0,unknown_length:0};
        if(!lane || !validPolygon(lane.poligono) || !['izquierda','derecha'].includes(mark.side))return result;
        for(let i=1;i<mark.points.length;i++) {
            const a=mark.points[i-1],b=mark.points[i],dx=b[0]-a[0],dy=b[1]-a[1],length=Math.hypot(dx,dy);
            if(length<=EPS)continue;
            const cuts=[0,1];
            if(Math.abs(dy)>EPS)for(const p of lane.poligono) {
                const t=(p[1]-a[1])/dy;if(t>0 && t<1)cuts.push(t);
            }
            cuts.sort((a,b)=>a-b);
            for(let c=1;c<cuts.length;c++) {
                const start=cuts[c-1],end=cuts[c];if(end-start<=EPS)continue;
                let agree=0,opposite=0;
                for(const fraction of [.25,.5,.75]) {
                    const t=start+(end-start)*fraction,x=a[0]+dx*t,y=a[1]+dy*t,edges=rowEdges(lane.poligono,y),centres=[];
                    if(edges.length%2)continue;
                    for(let e=0;e<edges.length;e+=2)centres.push((edges[e].x+edges[e+1].x)/2);
                    if(!centres.length)continue;
                    const left=x<Math.min(...centres)-EPS,right=x>Math.max(...centres)+EPS;
                    if(mark.side==='izquierda'?left:right)agree++;
                    else if(mark.side==='izquierda'?right:left)opposite++;
                }
                const amount=length*(end-start);
                if(opposite)result.opposite_length+=amount;
                else if(agree)result.agree_length+=amount;
                else result.unknown_length+=amount;
            }
        }
        result.status=result.opposite_length>EPS?(result.opposite_length>=result.agree_length?'conflict':'mixed'):
            result.agree_length>EPS?'concordant':'unverified';
        return result;
    }
    // This supplies support for observed separator paint only. It never adds a
    // carriageway polygon, fills the unpainted gap, or bridges separate dashes.
    function separatorSupport(mark,frame,data) {
        const road=frame?.calzada,ego=road?.carril_vehiculo;
        const check={method:'local_current_image_lane_support_v2',status:'not_supported',reason:null,
            cells_examined:0,cells_supported:0,rejections:{},global_support_used_as_gate:false};
        const finish=(regions,reason)=>({regions,check:{...check,status:regions.length?'supported':'not_supported',reason}});
        const rejectCell=reason=>{check.rejections[reason]=(check.rejections[reason]??0)+1;};
        if(!zones(road))return finish([],'carriageway_geometry_unavailable');
        const state=frame?.estado_lados?.[mark.side];
        const signatures=data?.sources;
        if(data?.domain!=='carriles' || !/^[a-f0-9]{64}$/.test(data.video_sha256) ||
            !/^[a-f0-9]{64}$/.test(signatures?.productor_sha256) ||
            !Number.isSafeInteger(frame.frame) || frame.frame<0 || !Number.isFinite(frame.pts_s) ||
            !Number.isFinite(data.source_start_pts_s) || Math.abs(frame.pts_s-data.source_start_pts_s-frame.t)>1e-6)
            return finish([],'observation_identity_or_pts_unverified');
        if(!['izquierda','derecha'].includes(mark.side) || state?.estado!=='observada' ||
            mark.observed===false || mark.extrapolated===true || mark.predicted===true ||
            state.extrapolated===true || state.predicted===true)return finish([],'paint_not_observed');
        const box=bounds(mark.points),band=Array.isArray(state.cobertura_bandas)?state.cobertura_bandas.find(b=>Array.isArray(b) && b.length===2 &&
            Math.abs(b[0]-box[1])<1e-6 && Math.abs(b[1]-box[3])<1e-6):null;
        if(!band || band[1]-band[0]<EPS)return finish([],'observed_band_not_verified');
        const leftId=mark.side==='izquierda'?ego-1:ego;
        const left=road.carriles.find(lane=>lane.id===leftId),right=road.carriles.find(lane=>lane.id===leftId+1);
        const support=Array.isArray(road.evidencia?.apoyo_separadoras)?road.evidencia.apoyo_separadoras.find(row=>Array.isArray(row) && row[0]===leftId-ego):null;
        check.global_separator_support=Array.isArray(support)?support.slice():null;
        check.adjacent_lane_ids=[leftId,leftId+1];
        // A missing lane does not prove paint width or which material lies beyond
        // its remaining neighbour. Direct observed overlap is still handled below.
        if(!left || !right)return finish([],'second_own_lane_or_observed_paint_width_unavailable');
        const ys=[band[0],band[1],...left.poligono.map(p=>p[1]),...right.poligono.map(p=>p[1]),...mark.points.map(p=>p[1])]
            .filter(y=>y>=band[0] && y<=band[1]).sort((a,b)=>a-b).filter((y,i,a)=>!i || y-a[i-1]>EPS);
        const result=[];
        for(let i=1;i<ys.length;i++) {
            const top=ys[i-1],bottom=ys[i],middle=(top+bottom)/2;
            check.cells_examined++;
            const paint=rowEdges(mark.points,middle).filter(edge=>edge.a!==mark.points.at(-1));
            // A polyline is open: discard the artificial last-to-first edge.
            if(paint.length!==1) {rejectCell('observed_line_ambiguous_at_row');continue;}
            const a=rowEdges(left.poligono,middle),b=rowEdges(right.poligono,middle);
            if(a.length%2 || b.length%2) {rejectCell('lane_row_topology_invalid');continue;}
            // An unrelated occlusion can leave several observed intervals in a
            // lane. Use only the unique pair immediately around current paint;
            // no convex hull or bridge across the masked interval is constructed.
            const leftIntervals=[],rightIntervals=[];
            for(let l=0;l<a.length;l+=2)if(a[l+1].x<=paint[0].x+EPS)leftIntervals.push([a[l],a[l+1]]);
            for(let r=0;r<b.length;r+=2)if(b[r].x>=paint[0].x-EPS)rightIntervals.push([b[r],b[r+1]]);
            if(!leftIntervals.length || !rightIntervals.length) {rejectCell('both_lane_sides_not_observed_here');continue;}
            const la=leftIntervals.at(-1),rb=rightIntervals[0];
            const widths=[top,bottom].map(y=>({gap:edgeX(rb[0],y)-edgeX(la[1],y),
                lane:Math.min(edgeX(la[1],y)-edgeX(la[0],y),edgeX(rb[1],y)-edgeX(rb[0],y))}));
            // Image-space bounds, not metres: reject a broad unknown strip or
            // a region comparable to a lane, even when ordinal IDs are adjacent.
            if(widths.some(w=>w.lane<.015)) {rejectCell('insufficient_material_width_on_both_sides');continue;}
            if(widths.some(w=>w.gap<=EPS || w.gap>.05 || w.gap>.20*w.lane)) {rejectCell('gap_not_narrow_relative_to_both_lanes');continue;}
            const polygon=[[edgeX(la[1],top),top],[edgeX(rb[0],top),top],
                [edgeX(rb[0],bottom),bottom],[edgeX(la[1],bottom),bottom]];
            if(!validPolygon(polygon)) {rejectCell('local_support_cell_degenerate');continue;}
            result.push({status:'own',zone:'separator',lane_id:null,margin_side:null,polygon,
                adjacent_lane_ids:[leftId,leftId+1],support:'observed_paint_between_locally_supported_own_lanes'});
            check.cells_supported++;
        }
        return finish(result,result.length?'current_paint_and_both_local_lane_sides_observed':'no_local_two_sided_support');
    }
    function currentPaintBlocks(frame,data,mark,regions,blockers) {
        const proof=mark.apoyo_pintura_actual;
        const side=frame?.estado_lados?.[mark.side];
        if(!proof || proof.version!==1 || proof.metodo!=='banda_firme_conectado_v1' ||
            data?.domain!=='carriles' || !/^[a-f0-9]{64}$/.test(data.sources?.apoyo_pintura_actual_sha256) ||
            !/^[a-f0-9]{64}$/.test(data.sources?.productor_sha256) || data.image_geometry?.coordinate_reference!=='display_normalized' ||
            !Number.isSafeInteger(frame?.frame) || frame.frame<0 || frame.frame!==proof.frame ||
            !Number.isFinite(frame.pts_s) || proof.pts_s!==frame.pts_s || !Number.isFinite(data.source_start_pts_s) ||
            Math.abs(frame.pts_s-data.source_start_pts_s-frame.t)>1e-6 || side?.estado!=='observada' ||
            mark.observed===false || mark.extrapolated===true || mark.predicted===true || side.extrapolated===true || side.predicted===true ||
            !Array.isArray(proof.partes) || !proof.partes.length || proof.partes.length>=mark.points.length)return null;
        const segments=new Map();
        let previous=-1;
        for(const part of proof.partes) {
            if(!part || !Number.isSafeInteger(part.desde) || !Number.isSafeInteger(part.hasta) ||
                part.desde<0 || part.desde<previous || part.hasta<=part.desde || part.hasta>=mark.points.length ||
                !Number.isSafeInteger(part.carril) || !validPoint(part.ancla) ||
                !Array.isArray(part.anchura_pintura_px) || part.anchura_pintura_px.length!==2 ||
                !part.anchura_pintura_px.every(w=>Number.isFinite(w) && w>0) ||
                part.anchura_pintura_px[0]>part.anchura_pintura_px[1] || !Number.isFinite(part.contraste_min) ||
                part.contraste_min<=0 || !/^[a-f0-9]{64}$/.test(part.camino_sha256))return null;
            previous=part.hasta;
            const atAnchor=hits(part.ancla,regions);
            if(atAnchor.length!==1 || atAnchor[0].zone!=='lane' || atAnchor[0].lane_id!==part.carril ||
                hits(part.ancla,blockers).length)continue;
            for(let i=part.desde;i<part.hasta;i++) {
                const endpoints=[mark.points[i],mark.points[i+1]];
                if(endpoints.some(p=>segmentSamples(p,part.ancla,blockers).some(group=>group.length)))continue;
                segments.set(i,{status:'own',zone:'road_paint',lane_id:null,margin_side:null,anchor_lane_id:part.carril,
                    support:proof.metodo,anchor:part.ancla,path_sha256:part.camino_sha256});
            }
        }
        return segments;
    }
    const surfaceMethod='pintura_sobre_superficie_propia_v1';
    const digest=value=>typeof value==='string' && /^[a-f0-9]{64}$/.test(value);
    function surfaceFrameRecord(data,frame) {
        const stage=data?.postprocesado_superficie_propia;
        if(data?.domain!=='carriles' || stage?.schema!==1 || !digest(stage.base?.sha256) ||
            typeof stage.base.path!=='string' || !stage.base.path.trim() ||
            !digest(data.sources?.productor_superficie_propia_sha256) || !digest(data.sources?.superficie_propia_sha256) ||
            !digest(data.sources?.productor_sha256) || !digest(data.video_sha256) ||
            data.image_geometry?.coordinate_reference!=='display_normalized' ||
            !Number.isSafeInteger(frame.frame) || frame.frame<0 || !Number.isFinite(frame.pts_s) ||
            !Number.isFinite(data.source_start_pts_s) || Math.abs(frame.pts_s-data.source_start_pts_s-frame.t)>1e-6)return null;
        const records=data.postprocesado_discontinuas?.registros;
        if(!Array.isArray(records) || stage.fotogramas_atendidos!==records.length ||
            !Number.isSafeInteger(stage.marcas_con_apoyo) || stage.marcas_con_apoyo<1)return null;
        // Full-rate and sampled datasets both retain journal records in source-frame order.
        let entry=records[frame.frame];
        if(entry?.frame!==frame.frame) {
            let low=0,high=records.length;
            while(low<high) {
                const i=(low+high)>>>1;
                if(records[i]?.frame<frame.frame)low=i+1;else high=i;
            }
            entry=records[low];
        }
        return entry?.frame===frame.frame && entry.t===frame.t && entry.pts_s===frame.pts_s &&
            digest(entry.imagen_sha256)?entry:null;
    }
    function surfaceExclusions(road) {
        const excluded=[];
        for(const field of ['calzadas_ajenas','margenes']) {
            if(road?.[field]!=null && !Array.isArray(road[field]))return null;
            for(const item of road?.[field]??[]) {
                if(!validPolygon(item?.poligono))return null;
                excluded.push({polygon:item.poligono});
                if(item.cara_observada) {
                    const face=simpleFace(item.cara_observada);
                    if(!face)return null;
                    excluded.push({polygon:face});
                }
            }
        }
        return excluded.map(z=>({...z,bounds:bounds(z.polygon),edges:polygonEdges(z.polygon)}));
    }
    function surfacePaintBlocks(frame,data,mark) {
        const proof=mark.apoyo_superficie_propia,record=surfaceFrameRecord(data,frame);
        const side=frame.estado_lados?.[mark.side];
        if(!record || proof?.version!==1 || proof.metodo!==surfaceMethod || proof.frame!==frame.frame ||
            proof.pts_s!==frame.pts_s || proof.imagen_bgr_sha256!==record.imagen_sha256 ||
            mark.observed===false || mark.predicted===true || mark.extrapolated===true ||
            side?.predicted===true || side?.extrapolated===true ||
            !(side?.estado==='observada' || (mark.side==null && mark.observed===true)) ||
            !Array.isArray(proof.partes) || !proof.partes.length || proof.partes.length>=mark.points.length)return null;
        const excluded=surfaceExclusions(frame.calzada);
        if(!excluded)return null;
        const hood=frame.calzada?.evidencia?.limite_frontal_de_carroceria;
        const blocked=(a,b)=>Number.isFinite(hood) && Math.max(a[1],b[1])>=hood ||
            segmentSamples(a,b,excluded).some(group=>group.length);
        const segments=new Map();
        let previous=0;
        for(const part of proof.partes) {
            if(!part || !Number.isSafeInteger(part.desde) || !Number.isSafeInteger(part.hasta) ||
                part.desde<previous || part.desde>=part.hasta || part.hasta>=mark.points.length)return null;
            previous=part.hasta;
            if(!validPoint(part.ancla) || !digest(part.camino_sha256) || !digest(part.trazado_sha256) || !digest(part.camino_frente_sha256) ||
                !Array.isArray(part.anchura_pintura_px) || part.anchura_pintura_px.length!==2 ||
                !part.anchura_pintura_px.every(v=>Number.isFinite(v) && v>0) ||
                part.anchura_pintura_px[0]>part.anchura_pintura_px[1] ||
                !Number.isFinite(part.contraste_min) || part.contraste_min<=0 ||
                !Number.isFinite(part.flancos_firme_min) || part.flancos_firme_min<=0 || part.flancos_firme_min>1 ||
                !Array.isArray(part.flancos_requeridos) || !part.flancos_requeridos.length ||
                part.flancos_requeridos.length>2 || new Set(part.flancos_requeridos).size!==part.flancos_requeridos.length ||
                !part.flancos_requeridos.every(f=>f==='izquierdo' || f==='derecho') ||
                !surfaceLimitsValid(part))continue;
            for(let i=part.desde;i<part.hasta;i++) {
                const a=mark.points[i],b=mark.points[i+1];
                if(blocked(a,b) || blocked(a,part.ancla) || blocked(b,part.ancla))continue;
                segments.set(i,{status:'own',zone:'road_paint',lane_id:null,margin_side:null,
                    surface_proof:{method:surfaceMethod,base_sha256:data.postprocesado_superficie_propia.base.sha256,
                        image_sha256:record.imagen_sha256,camino_sha256:part.camino_sha256,trazado_sha256:part.trazado_sha256,
                        camino_frente_sha256:part.camino_frente_sha256,
                        from:part.desde,to:part.hasta}});
            }
        }
        return segments.size?segments:null;
    }
    function surfaceLimitsValid(part) {
        const left=part.limites_fisicos?.izquierda,right=part.limites_fisicos?.derecha;
        const boundaries=[];
        for(const limit of [left,right]) {
            if(limit?.tipo!=='pintura_longitudinal_actual' || limit.rol!=='anclaje_corredor_optico_no_mediana' ||
                !validPoint(limit.filas) || limit.filas[0]>=limit.filas[1] ||
                !Array.isArray(limit.puntos) || limit.puntos.length<2 || limit.puntos.length>4096 ||
                !limit.puntos.every(validPoint))return false;
            const points=limit.puntos[0][1]<=limit.puntos.at(-1)[1]?limit.puntos:limit.puntos.slice().reverse();
            if(Math.abs(points[0][1]-limit.filas[0])>1e-6 || Math.abs(points.at(-1)[1]-limit.filas[1])>1e-6 ||
                points.some((p,i)=>i>0 && p[1]<points[i-1][1]))return false;
            boundaries.push(points);
        }
        // The two measured traces constrain the camera anchor only. Paint outside
        // this corridor may still have a measured path across the same pavement.
        function intervalAt(points,y) {
            let lo=0,hi=points.length;
            while(lo<hi) {
                const i=(lo+hi)>>>1;
                if(points[i][1]<y)lo=i+1;else hi=i;
            }
            if(points[lo]?.[1]===y) {
                let min=points[lo][0],max=min;
                while(++lo<points.length && points[lo][1]===y) {
                    min=Math.min(min,points[lo][0]);max=Math.max(max,points[lo][0]);
                }
                return [min,max];
            }
            const a=points[lo-1],b=points[lo];
            if(!a || !b)return null;
            const x=a[0]+(b[0]-a[0])*(y-a[1])/(b[1]-a[1]);
            return [x,x];
        }
        const top=Math.max(...boundaries.map(p=>p[0][1])),bottom=Math.min(...boundaries.map(p=>p.at(-1)[1]));
        const [x,y]=part.ancla;
        if(bottom-top<=EPS || y<top || y>bottom)return false;
        const heights=new Set([top,bottom,y]);
        for(const boundary of boundaries)for(const p of boundary)if(p[1]>top && p[1]<bottom)heights.add(p[1]);
        for(const row of heights) {
            const a=intervalAt(boundaries[0],row),b=intervalAt(boundaries[1],row);
            if(!a || !b || a[1]>=b[0]-EPS || row===y && (x<=a[1]+EPS || x>=b[0]-EPS))return false;
        }
        return true;
    }
    function clipObservedPolyline(mark,calzada,{domain=null,separatorRegions=[],frame=null,data=null,surfaceBlocks=null}={}) {
        const original=zones(calzada)??(surfaceBlocks?[]:null);
        if(!original || !paintPolyline(mark,domain))return null;
        const regions=[...original,...separatorRegions].map(region=>({...region,bounds:region.bounds??bounds(region.polygon),
            edges:region.edges??polygonEdges(region.polygon)}));
        const blockers=original.filter(region=>region.status==='foreign' || region.zone==='margin');
        // An observed barrier face between lane edges invalidates separator support.
        for(const margin of calzada?.margenes??[])if(validPolygon(margin.cara_observada))
            blockers.push({polygon:margin.cara_observada,status:'blocked',bounds:bounds(margin.cara_observada),edges:polygonEdges(margin.cara_observada)});
        const pixelBlocks=mark.apoyo_pintura_actual ? currentPaintBlocks(frame,data,mark,original,blockers) : null;
        const cutsAgainst=[...regions,...blockers],parts=[],allSamples=[];
        let current=null,total=0,retained=0;
        for(let i=1;i<mark.points.length;i++) {
            const a=mark.points[i-1],b=mark.points[i],dx=b[0]-a[0],dy=b[1]-a[1],length=Math.hypot(dx,dy);
            if(length<=EPS)continue;
            total+=length;
            const cuts=segmentCuts(a,b,cutsAgainst),point=t=>[a[0]+dx*t,a[1]+dy*t];
            for(let c=1;c<cuts.length;c++) {
                const start=cuts[c-1],end=cuts[c],mid=point((start+end)/2),members=hits(mid,regions);
                const own=members.filter(region=>region.status==='own');
                const measured=pixelBlocks?.get(i-1);
                if(!own.length && measured && !hits(mid,blockers).length &&
                    !segmentSamples(mid,measured.anchor,blockers).some(group=>group.length))own.push(measured);
                const surface=surfaceBlocks?.get(i-1);
                if(surface && !own.length && !hits(mid,blockers).length)own.push(surface);
                const separatorOnly=own.length && own.every(region=>region.zone==='separator');
                const blocked=members.some(region=>region.status==='foreign') || separatorOnly && hits(mid,blockers).length;
                if(!own.length || blocked) {current=null;continue;}
                const p=point(start),q=point(end);
                if(!current || Math.hypot(current.points.at(-1)[0]-p[0],current.points.at(-1)[1]-p[1])>EPS) {
                    current={points:[p],source_segments:[],support:[]};parts.push(current);
                }
                current.points.push(q);current.source_segments.push({segment_index:i-1,t0:start,t1:end});
                for(const region of own)if(!current.support.some(s=>s.zone===region.zone && s.lane_id===region.lane_id &&
                    s.surface_proof?.trazado_sha256===region.surface_proof?.trazado_sha256 &&
                    s.margin_side===region.margin_side && String(s.adjacent_lane_ids)===String(region.adjacent_lane_ids)))
                    current.support.push({zone:region.zone,lane_id:region.lane_id,margin_side:region.margin_side,
                        ...(region.surface_proof?{surface_proof:region.surface_proof}:{}),
                        ...(region.adjacent_lane_ids?{adjacent_lane_ids:region.adjacent_lane_ids,evidence:region.support}:{}),
                        ...(region.anchor_lane_id?{anchor_lane_id:region.anchor_lane_id,evidence:region.support,
                            anchor:region.anchor,path_sha256:region.path_sha256}:{})});
                retained+=length*(end-start);allSamples.push(own);
            }
        }
        if(!parts.length || retained<=EPS)return null;
        const fraction=Math.min(1,retained/total);
        return {...resolve(allSamples,'clipped_observed_surface_polyline'),coverage:'partial',
            observed_own_parts:parts,retained_length_fraction:fraction,unassigned_remainder:fraction<1-EPS,
            reason:'only_observed_parts_with_own_support',class_homologation:'road_marking_polyline'};
    }
    function frameAt(frames,time) {
        if(!Array.isArray(frames) || typeof time!=='number' || !Number.isFinite(time))return null;
        let low=0,high=frames.length;
        while(low<high) {const middle=(low+high)>>>1;if(frames[middle].t<time)low=middle+1;else high=middle;}
        const closest=[frames[low-1],frames[low]].filter(Boolean).sort((a,b)=>Math.abs(a.t-time)-Math.abs(b.t-time))[0];
        return closest && Math.abs(closest.t-time)<=TIME_EPS?closest:null;
    }
    function validateDataset(data) {
        if(!data || data.schema!==1 || typeof data.domain!=='string' || !data.domain ||
            !/^[a-f0-9]{64}$/.test(data.video_sha256) || !Array.isArray(data.frames))throw Error('Invalid automatic inventory source');
        let previous=-1;
        for(const frame of data.frames) {
            if(!frame || typeof frame.t!=='number' || !Number.isFinite(frame.t) || frame.t<0 || frame.t<=previous || !Array.isArray(frame.marks))
                throw Error('Invalid automatic inventory frame');
            previous=frame.t;
        }
    }
    function imageCompatibility(data,geometry,{source_rotation_deg=null}={}) {
        const target=geometry?.image_geometry,source=data?.image_geometry;
        const valid=value=>value && value.coordinate_reference==='display_normalized' &&
            [0,90,180,270].includes(value.source_rotation_deg) &&
            ['source_size','display_size'].every(key=>Array.isArray(value[key]) && value[key].length===2 && value[key].every(n=>Number.isSafeInteger(n) && n>0));
        const knownRotation=source_rotation_deg===null?null:((source_rotation_deg%360)+360)%360;
        if(target && !valid(target))return {ok:false,reason:'carriageway_image_geometry_invalid'};
        if(knownRotation!==null && target && knownRotation!==target.source_rotation_deg)return {ok:false,reason:'source_rotation_mismatch'};
        const rotation=knownRotation??target?.source_rotation_deg??source?.source_rotation_deg??0;
        if(!target && rotation!==0)return {ok:false,reason:'carriageway_image_space_unverified'};
        if(rotation!==0 && (!valid(source) || !valid(target)))return {ok:false,reason:'observation_image_space_unverified'};
        if(source && (!valid(source) || !target || source.coordinate_reference!==target.coordinate_reference ||
            source.source_rotation_deg!==target.source_rotation_deg ||
            ['source_size','display_size'].some(key=>source[key].some((n,i)=>n!==target[key][i]))))
            return {ok:false,reason:'observation_image_space_mismatch'};
        return {ok:true,reason:null};
    }
    function distanceToPolygon(point,polygon,aspect) {
        let best=Infinity;
        if(contains(point,polygon))return 0;
        const p=[point[0]*aspect,point[1]];
        for(let i=0;i<polygon.length;i++) {
            const start=polygon[i],end=polygon[(i+1)%polygon.length];
            const a=[start[0]*aspect,start[1]],b=[end[0]*aspect,end[1]],dx=b[0]-a[0],dy=b[1]-a[1];
            const length=dx*dx+dy*dy;
            const t=length?Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dy)/length)):0;
            best=Math.min(best,Math.hypot(p[0]-a[0]-t*dx,p[1]-a[1]-t*dy));
        }
        return best;
    }
    function simpleFace(face) {
        if(!Array.isArray(face) || !face.every(validPoint))return null;
        const points=face.map(p=>p.slice());
        if(points.length>2 && points[0].every((v,i)=>Math.abs(v-points.at(-1)[i])<=EPS))points.pop();
        if(points.length===2)return Math.abs(points[1][0]-points[0][0])>EPS?points:null;
        if(points.length!==4 || !validPolygon(points))return null;
        // A convex observed face must not fold across itself or collapse into a diagonal.
        const turns=points.map((p,i)=>cross(p,points[(i+1)%4],points[(i+2)%4]));
        if(turns.some(turn=>Math.abs(turn)<=EPS) || !(turns.every(turn=>turn>0) || turns.every(turn=>turn<0)))return null;
        return points;
    }
    function faceHeightAt(face,x) {
        const intersections=[];
        const edges=face.length===2?1:face.length;
        for(let i=0;i<edges;i++) {
            const a=face[i],b=face[(i+1)%face.length];
            if(x<Math.min(a[0],b[0])-EPS || x>Math.max(a[0],b[0])+EPS)continue;
            if(Math.abs(b[0]-a[0])<=EPS)intersections.push(a[1],b[1]);
            else intersections.push(a[1]+(b[1]-a[1])*(x-a[0])/(b[0]-a[0]));
        }
        return intersections.length?{top:Math.min(...intersections),bottom:Math.max(...intersections)}:null;
    }
    function observedBarriers(geometry,options={}) {
        const observations=[],checks=[];
        if(!geometry)return {observations,checks};
        const spatial=imageCompatibility(geometry,geometry,options);
        const dimensions=geometry.image_geometry?.display_size;
        const aspect=Array.isArray(dimensions)&&dimensions.every(n=>Number.isFinite(n)&&n>0)?dimensions[0]/dimensions[1]:1;
        for(const frame of geometry.frames) {
            const calzada=frame.calzada,regions=zones(calzada);
            for(const [marginIndex,margin] of (calzada?.margenes??[]).entries()) {
                if(margin.indicio!=='barrera_con_apoyos_visibles')continue;
                const id='contencion:'+frame.t+':barrier:'+marginIndex;
                const check={id,t:frame.t,margin_index:marginIndex,status:'indeterminate',reason:null};checks.push(check);
                if(!spatial.ok || !regions) {check.reason=spatial.ok?'carriageway_geometry_unavailable':spatial.reason;continue;}
                const face=simpleFace(margin.cara_observada),feet=margin.apoyos_observados;
                if(!face || !Array.isArray(feet) || feet.length<3 || !feet.every(validPoint) || new Set(feet.map(p=>p.join(','))).size<3) {
                    check.reason='barrier_face_or_supports_invalid';continue;
                }
                const minX=Math.min(...face.map(p=>p[0])),maxX=Math.max(...face.map(p=>p[0]));
                const faceWidth=(maxX-minX)*aspect,validated=[];
                let conflict=false;
                for(let i=0;i<feet.length;i++) {
                    const point=feet[i],bounds=faceHeightAt(face,point[0]);
                    const insideLane=regions.some(region=>region.zone==='lane' && contains(point,region.polygon) &&
                        !region.polygon.some((p,j)=>onSegment(point,p,region.polygon[(j+1)%region.polygon.length])));
                    if(insideLane || regions.some(region=>(region.status==='foreign' || region.zone==='margin' && region.margin_side!==margin.lado) && contains(point,region.polygon))) {
                        conflict=true;break;
                    }
                    if(!bounds || point[1]<bounds.bottom-EPS)continue;
                    const railHeight=bounds.bottom-bounds.top,postHeight=point[1]-bounds.bottom;
                    // These bounds check coherence of the observed parts; they are
                    // neither a metric post length nor a new geometric extension.
                    if(postHeight>Math.max(3*railHeight,.15*faceWidth)+EPS)continue;
                    if(distanceToPolygon(point,margin.poligono,aspect)>postHeight+railHeight+EPS)continue;
                    validated.push(i);
                }
                if(conflict) {check.reason='barrier_supports_conflict_with_other_region';continue;}
                if(validated.length<3 || Math.max(...validated.map(i=>feet[i][0]))-Math.min(...validated.map(i=>feet[i][0]))<.1*(maxX-minX)) {
                    check.reason='barrier_supports_do_not_back_observed_face';continue;
                }
                const points=face.map(p=>p.slice());if(face.length===4)points.push(face[0].slice());
                const method='observed_barrier_face_and_supports_v1';
                observations.push({id,domain:'contencion',t:frame.t,mark_index:'barrier:'+marginIndex,
                    observation:{kind:'line',label:'Barrera con apoyos visibles',points,
                        cara_observada:margin.cara_observada.map(p=>p.slice()),apoyos_observados:feet.map(p=>p.slice()),
                        method,proposal:true,evidence_origin:'geometry_producer',validated_support_indices:validated,
                        provenance:{geometry_frame_t:frame.t,margin_index:marginIndex,
                            geometry_method:calzada.evidencia?.metodo??geometry.method??null,
                            geometry_adapter_command_hash:geometry.adapter_command_hash??null,
                            geometry_sources:geometry.sources??null}},
                    association:{status:'own',zone:'margin',lane_id:null,margin_side:margin.lado,
                        method,reason:'observed_barrier_of_own_margin',review:'automatic_proposal',geometry_frame_t:frame.t}});
                check.status='own';check.reason='observed_barrier_of_own_margin';check.validated_support_indices=validated;
            }
        }
        return {observations,checks};
    }
    function build(datasets,options={}) {
        if(!Array.isArray(datasets) || !datasets.length)throw Error('Automatic inventory sources required');
        datasets.forEach(validateDataset);
        const digest=datasets[0].video_sha256,domains=new Set();
        for(const data of datasets) {
            if(data.video_sha256!==digest)throw Error('Automatic inventory sources belong to different videos');
            if(domains.has(data.domain))throw Error('Repeated automatic inventory domain');domains.add(data.domain);
        }
        const geometry=datasets.find(data=>data.domain==='carriles'),observations=[],counts={own:0,foreign:0,indeterminate:0,total:0};
        for(const data of datasets) {
            const spatial=imageCompatibility(data,geometry,options);
            for(const frame of data.frames) {
                const geometryFrame=frameAt(geometry?.frames,frame.t);
                frame.marks.forEach((mark,index)=>{
                    if(data.domain==='carriles' && mark.kind!=='line')return;
                    const associationDomain=data.domain==='carriles'?'marcas_viales':data.domain;
                    let association=spatial.ok?associate(mark,geometryFrame?.calzada,{domain:associationDomain}):undetermined(spatial.reason);
                    const sideCheck=data.domain==='carriles' && spatial.ok && data.image_geometry && geometry?.image_geometry &&
                        paintPolyline(mark,associationDomain) && ['izquierda','derecha'].includes(mark.side)?
                        observedSideConcordance(mark,geometryFrame?.calzada):null;
                    // Partial attribution requires an explicit common image declaration;
                    // the older conservative whole-object association stays unchanged.
                    if(association.status==='indeterminate' && spatial.ok && data.image_geometry && geometry?.image_geometry &&
                        paintPolyline(mark,associationDomain)) {
                        const surfaceBlocks=data===geometry && geometryFrame===frame && mark.apoyo_superficie_propia?
                            surfacePaintBlocks(frame,data,mark):null;
                        const support=data.domain==='carriles'?(sideCheck?.status==='conflict'?{regions:[],check:{
                            method:'local_current_image_lane_support_v2',status:'not_supported',
                            reason:'observed_side_conflicts_with_vehicle_lane',global_support_used_as_gate:false}}:
                            separatorSupport(mark,geometryFrame,data)):{regions:[],check:null};
                        association=clipObservedPolyline(mark,geometryFrame?.calzada,{domain:associationDomain,
                            separatorRegions:support.regions,frame:geometryFrame,data:sideCheck?.status==='conflict'?null:data,surfaceBlocks})??association;
                        if(support.check)association={...association,separator_support_check:support.check};
                    }
                    if(sideCheck)association={...association,side_concordance:sideCheck,
                        source_side_validated:sideCheck.status==='concordant',
                        paint_role:association.observed_own_parts?.some(part=>part.support.some(s=>s.zone==='separator'))?
                            'separator_between_own_lanes':'observed_paint'};
                    if(association.observed_own_parts?.some(p=>p.support.some(s=>s.surface_proof))) {
                        const confirmed=sideCheck?.status==='concordant' && zones(geometryFrame.calzada) &&
                            association.observed_own_parts.every(p=>{
                                const side=observedSideConcordance({...mark,points:p.points},geometryFrame.calzada);
                                return side.status==='concordant' && side.unknown_length<=EPS;
                            });
                        association={...association,own_surface_verified:true,source_side_validated:!!confirmed,
                            paint_role:'observed_paint'};
                    }
                    const row={id:data.domain+':'+frame.t+':'+index,domain:data.domain,t:frame.t,mark_index:index,
                        observation:mark,association:{...association,geometry_frame_t:geometryFrame?.t??null}};
                    if(association.coverage==='partial')row.provenance={video_sha256:digest,domain:data.domain,
                        frame:frame.frame??null,t:frame.t,pts_s:frame.pts_s??null,mark_index:index,
                        source_image_geometry:data.image_geometry,geometry_image_geometry:geometry.image_geometry,
                        source_signatures:data.sources??null,geometry_signatures:geometry.sources??null,
                        source_side_state:frame.estado_lados?.[mark.side]??null};
                    observations.push(row);
                    counts[association.status]++;counts.total++;
                });
            }
        }
        const barriers=options.include_observed_barriers===false?{observations:[],checks:[]}:observedBarriers(geometry,options);
        for(const observation of barriers.observations) {observations.push(observation);counts.own++;counts.total++;}
        return {schema:VERSION,scope:'vehicle_carriageway',video_sha256:digest,review:'automatic_proposal',
            position_reference:'image_only_no_object_geolocation',
            image_geometry:geometry?.image_geometry??null,
            sources:datasets.map(data=>({domain:data.domain,method:data.method??null,adapter_command_hash:data.adapter_command_hash??null})),
            frames:geometry?.frames.map(frame=>({t:frame.t,calzada:frame.calzada??null}))??[],observations,counts,
            barrier_checks:barriers.checks};
    }
    function lookup(inventory,domain,time,index) {
        if(!inventory || !Array.isArray(inventory.observations))return null;
        if(!indexes.has(inventory)) {
            const byDomain=new Map();
            for(const item of inventory.observations) {
                if(!byDomain.has(item.domain))byDomain.set(item.domain,new Map());
                const byTime=byDomain.get(item.domain);
                if(!byTime.has(item.t))byTime.set(item.t,{t:item.t,items:new Map()});
                byTime.get(item.t).items.set(item.mark_index,item);
            }
            indexes.set(inventory,new Map([...byDomain].map(([key,byTime])=>[key,[...byTime.values()].sort((a,b)=>a.t-b.t)])));
        }
        return frameAt(indexes.get(inventory).get(domain),time)?.items.get(index)??null;
    }
    function select(inventory,status='own') {
        if(!['own','foreign','indeterminate'].includes(status))throw Error('Invalid inventory selection');
        return {...inventory,selection:status,observations:inventory.observations.filter(item=>item.association.status===status).map(item=>{
            if(status!=='own')return item;
            const partial=item.association.coverage==='partial',neutral=unconfirmedPaintSide(item.association);
            if(!partial && !neutral)return item;
            const {points,...metadata}=item.observation;
            const observation=partial?{...metadata,kind:'line_parts',geometry_type:'observed_polyline_parts',
                parts:item.association.observed_own_parts.map(part=>part.points.map(point=>point.slice())),coverage:'partial'}:
                {...item.observation};
            if(partial && observation.apoyo_superficie_propia)delete observation.apoyo_superficie_propia;
            if(neutral)Object.assign(observation,{label:'Marca vial · lado sin confirmar',side:null,side_status:'unconfirmed'});
            return {...item,observation,
                source_observation:{role:'provenance_only_not_assigned_geometry',observation:item.observation}};
        }),
            total_observations:inventory.counts.total};
    }
    function unconfirmedPaintSide(association) {
        return association?.status==='own' && (association.side_concordance?.status==='conflict' ||
            association.own_surface_verified===true && association.source_side_validated!==true);
    }
    return {VERSION,associate,frameAt,build,lookup,select,imageCompatibility,observedBarriers,clipObservedPolyline,unconfirmedPaintSide};
})();
if(typeof module!=='undefined' && module.exports)module.exports=CarriagewayInventory;
