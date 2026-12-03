'use strict';
const automaticCategories = {senales:'senales', balizamiento:'balizamiento', carriles:'carriles'};
const automaticColors = {senales:'#28e0ff', balizamiento:'#ff9f52', carriles:'#76ef87', contencion:'#e4b2ff'};
const automaticNames = {senales:'señales', balizamiento:'balizamiento', carriles:'carriles'};
let automaticVideo = null;
let videoInventoryChoice;
let videoInventorySuggested=false;
let otherCarriagewayChoice;
let otherCarriagewaysDefault=false;
function automaticCategory(domain,mark) {
    if (domain==='contencion') return domain;
    return domain==='senales' && /panel direccional/i.test(mark.label)
        ? 'balizamiento' : automaticCategories[domain];
}

function mostrarCarriles() {
    return document.getElementById('automatic-visible-regions')?.checked === true;
}

function automaticCategoryVisible(category) {
    return category === 'carriles' ? mostrarCarriles() : isVisionCategoryVisible(category);
}

function setVideoInventoryVisible(visible) {
    const control=document.getElementById('video-inventory');
    if (control) control.checked=visible;
    const button=document.getElementById('vp-inventory');
    if (button) {
        button.setAttribute('aria-pressed',String(visible));
        button.title=visible ? 'Visible: inventario sin filtro de calzada. Pulsar para ocultarlo.'
            : (automaticVideo?.scope ? 'Vista de calzada. ' : '')+'Pulsar para mostrar el inventario sin filtro de calzada.';
    }
    document.getElementById('video-player')?.classList.toggle('sin-inventario-video',!visible);
}

function toggleVideoInventory(visible) {
    videoInventoryChoice=visible;
    if (videoInventorySuggested && otherCarriagewayChoice===undefined) {
        const other=document.getElementById('automatic-other-evidence');
        if (other) other.checked=otherCarriagewaysDefault;
        if (automaticVideo) showAutomaticPassages(automaticVideo);
    }
    setVideoInventoryVisible(visible);
    if (typeof syncSignOverlay==='function') syncSignOverlay();
}

function ensureVideoInventoryForCategory() {
    if (videoInventoryChoice!==undefined) return;
    videoInventorySuggested=true;
    setVideoInventoryVisible(true);
    const other=document.getElementById('automatic-other-evidence');
    if (other && otherCarriagewayChoice===undefined && !other.checked) {
        other.checked=true;
        if (automaticVideo) showAutomaticPassages(automaticVideo);
    }
}

function toggleOtherCarriageways(visible) {
    otherCarriagewayChoice=visible;
    const control=document.getElementById('automatic-other-evidence');
    if (control) control.checked=visible;
    refreshCarriagewayView();
}

function resetVideoVisionChoices() {
    videoInventoryChoice=undefined;
    videoInventorySuggested=false;
    otherCarriagewayChoice=undefined;
    setVideoInventoryVisible(false);
    for (const id of ['automatic-other-evidence','automatic-visible-regions']) {
        const control=document.getElementById(id);
        if (control) control.checked=false;
    }
}

function openAutomaticStudyAt(time,name,generation,selectCategories=true) {
    const video=VIDEO.el;
    if (!video?.src || (Number.isFinite(video.duration) && time>=video.duration)) return;
    if (selectCategories && automaticVideo && (automaticVideo.loading || automaticVideo.scope)) toggleVideoInventory(false);
    const header=document.querySelector('[aria-controls="study-vision-body"]');
    if (header?.getAttribute('aria-expanded')==='false') header.click();
    if (selectCategories) {
        for (const category of ['senales','contencion_balizamiento','marcas_viales']) {
            const layer=document.getElementById('vision-layer-'+category);
            if (layer && (!layer.checked || layer.indeterminate)) layer.click();
        }
    }
    video.pause();
    if (video.readyState<1 || video.currentSrc!==video.src)
        VIDEO.pendingMapSeek={time,name,generation,points:VIDEO.points};
    else seekStudyVideo(time);
    toggleStudyVideo(true);
}

function resetAutomaticVideo() {
    if (typeof VIDEO!=='undefined') releaseAutomaticImage(VIDEO.el);
    automaticVideo?.controller.abort();
    automaticVideo?.surfaceWorker?.terminate();
    automaticVideo = null;
    document.getElementById('automatic-video-overlay')?.remove();
    setVideoInventoryVisible(false);
    const inventory=document.getElementById('video-inventory-option');
    if (inventory) inventory.hidden=true;
    const categories=document.getElementById('vp-detection-categories');
    if (categories) categories.hidden=true;
    const button=document.getElementById('vp-inventory');
    if (button) button.hidden=true;
    const status = document.getElementById('automatic-video-status');
    if (status) {status.textContent=''; status.hidden=true;}
    const info = document.getElementById('automatic-frame-info');
    if (info) {info.textContent=''; info.hidden=true;}
    const passages=document.getElementById('automatic-passages');
    if (passages) passages.hidden=true;
    const select=document.getElementById('automatic-passage-select');
    if (select) {select.onchange=null;select.replaceChildren();}
    const scope=document.getElementById('automatic-carriageway');
    if (scope) scope.hidden=true;
    const details=document.getElementById('automatic-carriageway-details');
    if (details) details.hidden=true;
    const regionsOption=document.getElementById('automatic-visible-regions-option');
    if (regionsOption) regionsOption.hidden=true;
}

async function loadAutomaticVideo(name,generation,playback,proxy,showInventory,showOther=false,hasAutomaticVideo=true) {
    resetAutomaticVideo();
    const inventory=document.getElementById('video-inventory-option');
    if (inventory) inventory.hidden=false;
    const categories=document.getElementById('vp-detection-categories');
    if (categories) categories.hidden=false;
    const button=document.getElementById('vp-inventory');
    if (button) button.hidden=false;
    const other=document.getElementById('automatic-other-evidence');
    otherCarriagewaysDefault=showOther;
    if (other) other.checked=otherCarriagewayChoice ?? ((videoInventorySuggested && videoInventoryChoice===undefined) || showOther);
    setVideoInventoryVisible(videoInventoryChoice ?? (videoInventorySuggested || showInventory===true));
    const schema=document.getElementById('automatic-n110-road-schema');
    const showSchema=Boolean(schema && name==='N-110.mp4');
    if (schema) schema.hidden=!showSchema;
    const diagram=document.getElementById('automatic-road-diagram');
    if (diagram) diagram.hidden=showSchema;
    const coverage=document.getElementById('automatic-road-plan-coverage');
    if (coverage) coverage.hidden=true;
    const scope=document.getElementById('automatic-carriageway');
    const plan=document.getElementById('automatic-road-plan');
    if (showSchema) {
        scope.hidden=false;
        plan.hidden=false;
    }
    if (!hasAutomaticVideo) return;
    const controller = new AbortController();
    const state = {name,generation,playback,proxy,controller,layers:new Map(),loading:true,stamp:null};
    state.mediaUrl=new URL(videoPlaybackUrl(playback,name,proxy),window.location.href).href;
    if(!proxy) {
        state.nativeUrl=state.mediaUrl;
        state.nativeGeometry=APP_STATE.studyVideos?.get(name)?.medios;
    }
    automaticVideo = state;
    const failed = [];
    const pending = [];
    await Promise.all(Object.keys(automaticCategories).map(async domain => {
        try {
            const query = new URLSearchParams({file:name,domain});
            if (domain==='carriles') query.set('regiones','1');
            const response = await fetch('/api/automatic-video?'+query,{signal:controller.signal,cache:'no-store'});
            if (!response.ok) throw Error('No se pudo leer la detección');
            const data = await response.json();
            if (automaticVideo!==state) return;
            if (data.available===false) {pending.push(domain);return;}
            if (data.domain!==domain || !Array.isArray(data.frames) ||
                (playback?.source_sha256 && playback.source_sha256!==data.video_sha256)) throw Error('Vídeo distinto');
            const {regiones_visibles:regions,...base}=data;
            if (domain==='carriles' && regions) receiveVisibleRoadRegions(state,base,regions);
            state.layers.set(domain,base);
        } catch (error) {
            if (!controller.signal.aborted) failed.push(domain);
        }
    }));
    if (automaticVideo!==state) return;
    state.loading=false;
    const lanes=state.layers.get('carriles');
    const hasScope=Boolean(state.regiones) || lanes?.frames.some(frame=>frame.calzada);
    const regionsOption=document.getElementById('automatic-visible-regions-option');
    if (regionsOption) regionsOption.hidden=!lanes;
    const details=document.getElementById('automatic-carriageway-details');
    scope.hidden=!(showSchema || (details ? hasScope : state.layers.size));
    if (details) details.hidden=!state.layers.size;
    plan.hidden=!hasScope && !showSchema;
    for (const id of ['automatic-surface-summary','download-carriageway-inventory'])
        document.getElementById(id).hidden=!hasScope;
    if (hasScope) {
        state.scope=CarriagewayInventory.build([...state.layers.values()],{source_rotation_deg:lanes.image_geometry?.source_rotation_deg});
        state.byMark=new Map(state.scope.observations.map(row=>[row.observation,row.association]));
        state.barrierFrames=new Map();
        state.marginFrames=new Map();
        const sides={izquierda:0,derecha:0};
        for (const row of state.scope.observations) {
            if (row.association.status!=='own') continue;
            const side=row.association.margin_side;
            if (Object.hasOwn(sides,side)) {
                sides[side]++;
                if (!state.marginFrames.has(row.t)) state.marginFrames.set(row.t,{izquierda:0,derecha:0});
                state.marginFrames.get(row.t)[side]++;
            }
            if (row.domain==='contencion') {
                if (!state.barrierFrames.has(row.t)) state.barrierFrames.set(row.t,[]);
                state.barrierFrames.get(row.t).push(row.observation);
            }
        }
        const counts=state.scope.counts;
        document.getElementById('automatic-scope-summary').textContent=
            'En el vídeo completo, '+counts.own+' observaciones en nuestra calzada, incluidas '+
            sides.izquierda+' en el margen izquierdo y '+sides.derecha+' en el derecho. '+
            counts.foreign+' asignadas a otra calzada y '+counts.indeterminate+' sin asignar. '+
            'Un elemento puede aparecer en varios fotogramas.';
        syncCarriagewaySurfaces();
    } else if (state.layers.size) {
        document.getElementById('automatic-scope-summary').textContent=
            'Pendiente de delimitar la calzada del vehículo. Las detecciones disponibles siguen sin asignar.';
    }
    setVideoInventoryVisible(videoInventoryChoice ?? (videoInventorySuggested || showInventory===true));
    const status = document.getElementById('automatic-video-status');
    if (status) {
        const messages=[];
        if(failed.length) messages.push('Error al cargar '+failed.map(d=>automaticNames[d]).join(', ')+'.');
        if(pending.length) messages.push('Pendiente de analizar en vídeo: '+pending.map(d=>automaticNames[d]).join(', ')+'.');
        if(lanes && !hasScope) messages.push('El resultado anterior carece de delimitación de calzada. Pulsa Analizar para calcularla.');
        if (hasScope && lanes.image_geometry &&
            (state.proxy ? !carriagewayPlaybackClock(playback,lanes) : lanes.source_start_pts_s!==0))
            messages.push('Pulsa Analizar para preparar la copia sincronizada y ver la calzada sobre cada fotograma.');
        status.textContent=messages.join(' ');
        status.hidden=!status.textContent;
    }
    showAutomaticPassages(state);
    if (typeof syncSignOverlay==='function') syncSignOverlay();
    else drawAutomaticVideo(videoOverlayTime());
}

function showAutomaticPassages(state) {
    const select=document.getElementById('automatic-passage-select');
    const group=document.getElementById('automatic-passages');
    const data=state.layers.get('balizamiento');
    if (!select || !group) return;
    select.replaceChildren();
    select.onchange=null;
    group.hidden=true;
    let events=data?.passages;
    if (events?.length && !showOtherCarriageways()) {
        events=state.scope ? events.filter(event=>automaticFrame(data.frames,event.t)?.marks.some(mark=>
            mark.passage_id===event.id && state.byMark.get(mark)?.status==='own')) : [];
    }
    state.visiblePassages=events?.length || 0;
    if (!events?.length) return;
    const fmt=value=>value.toLocaleString('es-ES',{minimumFractionDigits:2,maximumFractionDigits:2});
    select.add(new Option('Elegir paso de captafaro',''));
    const bySide=new Map();
    events.forEach((event,index)=>{
        if (!bySide.has(event.side)) bySide.set(event.side,[]);
        const intervals=bySide.get(event.side);
        let interval=intervals[intervals.length-1];
        if(!interval || event.t-interval.end>3) {
            interval={start:event.t,end:event.t,group:document.createElement('optgroup'),count:0};
            intervals.push(interval);
        }
        interval.end=event.t;
        interval.count++;
        interval.group.append(new Option(interval.count+' · '+fmt(event.t)+' s · '+event.side,String(index)));
    });
    for(const [side,intervals] of bySide) {
        for(const interval of intervals) {
            const margin=side==='izquierda'?'Margen izquierdo':'Margen derecho';
            interval.group.label=margin+' · '+fmt(interval.start)+'–'+fmt(interval.end)+' s · '+interval.count+
                (interval.count===1?' paso':' pasos');
            select.append(interval.group);
        }
    }
    group.hidden=!isVisionCategoryVisible('balizamiento');
    select.onchange=()=>{
        if (!select.value || automaticVideo!==state || VIDEO.currentName!==state.name ||
            VIDEO.loadGeneration!==state.generation) return;
        const event=events[Number(select.value)];
        if (!event) return;
        toggleStudyVideo(true);
        VIDEO.el.pause();
        if (!seekStudyVideo(event.t)) VIDEO.pendingMapSeek={time:event.t,name:state.name,
            generation:state.generation,points:VIDEO.points};
        state.selectedPassageTime=event.t;
    };
}

function reloadAutomaticVideo(updatedPlayback) {
    if (automaticVideo) {
        const {name,generation,playback,proxy}=automaticVideo;
        const showInventory=document.getElementById('video-inventory')?.checked;
        if (updatedPlayback?.temporal_transform && updatedPlayback.url!==playback?.url) {
            const url=videoPlaybackUrl(updatedPlayback,name,true);
            const position=videoOverlayTime();
            if (Number.isFinite(position)) VIDEO.pendingMapSeek={time:position,name,generation,points:VIDEO.points};
            VIDEO.el.src=url;
            const study=APP_STATE.studyVideos?.get(name);
            if (study) study.playback={...updatedPlayback,proxy:true};
            rememberVisionPlaybackGeometry(name,generation,updatedPlayback,true,VIDEO.el,url);
            return loadAutomaticVideo(name,generation,updatedPlayback,true,showInventory,showOtherCarriageways());
        }
        return loadAutomaticVideo(name,generation,playback,proxy,showInventory,showOtherCarriageways());
    }
}

function showOtherCarriageways() {
    return document.getElementById('automatic-other-evidence')?.checked===true;
}

function automaticMarkLabel(mark,association) {
    if (CarriagewayInventory.unconfirmedPaintSide(association))
        return 'Marca vial · lado sin confirmar';
    return mark.label;
}

function automaticScopedMarkParts(mark,association,showSourceReference=false) {
    if(association?.status==='own' && association.coverage==='partial') {
        const parts=association.observed_own_parts.map((part,index)=>({points:part.points,part_index:index,source_reference:false}));
        return showSourceReference?[{points:mark.points,source_reference:true},...parts]:parts;
    }
    return [{points:mark.points,source_reference:false}];
}

function refreshCarriagewayView() {
    if (!automaticVideo) return;
    automaticVideo.stamp=null;
    showAutomaticPassages(automaticVideo);
    drawAutomaticVideo(videoOverlayTime());
}

function syncCarriagewaySurfaces() {
    const state=automaticVideo;
    if (!state?.scope) return;
    state.surfaceWorker?.terminate();
    state.surfaceWorker=null;
    state.surfaceFrames=new Map();
    state.surfaces=null;
    state.stamp=null;
    const label=document.getElementById('automatic-surface-summary');
    const geometry=state.layers.get('carriles');
    const source=VISION.carriagewaySource;
    state.surfaceStatus='unavailable';
    if (!source || source.association!=='verified' || source.video_sha256!==geometry.video_sha256 ||
            source.video!==state.name || state.generation!==VIDEO.loadGeneration) {
        label.textContent='Sin resultados de firmes o marcas vinculados a esta grabación.';
        drawAutomaticVideo(videoOverlayTime());
        return;
    }
    const items=source.observations.filter(item=>['firme','firmes','marcas_viales'].includes(item.domain));
    if (state.regiones) {
        const counts={interior:0,borde_compartido:0,exterior_comprobado:0,cobertura_incierta:0};
        for (const observation of items) {
            const frame=automaticFrame(geometry.frames,observation.t);
            const context=roadSurfaceContext(observation,state.regiones.get(frame?.frame),state);
            counts[context.estado]++;
            if (!frame || observation.frame!==frame.frame || !equalSurfaceTime(observation.t,frame.t)) continue;
            const entry={observation,context};
            if (!state.surfaceFrames.has(frame.t)) state.surfaceFrames.set(frame.t,[]);
            state.surfaceFrames.get(frame.t).push(entry);
        }
        state.surfaces={policy:'asociacion_superficie_productor_sin_sentido_asignado',regiones_sha256:state.regionesSha,
            counts,sources:source.sources || [],observations:[]};
        state.surfaceStatus='ready';
        label.textContent='Firmes y marcas · '+counts.interior+' interiores · '+counts.borde_compartido+
            ' en borde compartido · '+counts.exterior_comprobado+' exteriores comprobadas · '+
            counts.cobertura_incierta+' con cobertura incierta. El sentido de los carriles está sin determinar.';
        drawAutomaticVideo(videoOverlayTime());
        return;
    }
    const complete=(rows,counts,policy)=>{
        state.surfaces={policy,counts,sources:source.sources || [],observations:[]};
        rows.forEach((row,i)=>{
            if (row.association.status!=='own') return;
            const observation=items[i];
            const entry={...row,observation};
            state.surfaces.observations.push(entry);
            const time=row.association.geometry_frame_t;
            if (!state.surfaceFrames.has(time)) state.surfaceFrames.set(time,[]);
            state.surfaceFrames.get(time).push(entry);
        });
        state.surfaceStatus='ready';
        label.textContent=counts.total ? 'Firmes y marcas · '+counts.own+' en nuestra calzada · '+
            counts.foreign+' en otra calzada · '+counts.indeterminate+' sin asignar.'
            : 'Sin detecciones de firmes o marcas en el análisis vinculado.';
        state.stamp=null;
        drawAutomaticVideo(videoOverlayTime());
    };
    if (!items.length) {
        complete([],{own:0,foreign:0,indeterminate:0,total:0},null);
        return;
    }
    state.surfaceStatus='processing';
    label.textContent='Asignando firmes y marcas a la calzada…';
    const worker=new Worker('carriageway-surface-worker.js');
    state.surfaceWorker=worker;
    const finish=message=>{
        worker.terminate();
        if (automaticVideo!==state || state.surfaceWorker!==worker) return;
        state.surfaceWorker=null;
        if (message.error) {
            state.surfaceStatus='error';
            label.textContent='No se pudo asignar el resultado de firmes y marcas.';
        } else complete(message.rows,message.counts,message.policy);
    };
    worker.onmessage=event=>finish(event.data);
    worker.onerror=()=>finish({error:true});
    worker.postMessage({geometry:{schema:geometry.schema,domain:geometry.domain,video_sha256:geometry.video_sha256,
        image_geometry:geometry.image_geometry,frames:state.scope.frames},
        detections:{video_sha256:source.video_sha256,image_geometry:source.image_geometry,observations:items}});
}

function downloadCarriagewayInventory() {
    const state=automaticVideo;
    if (!state?.scope || VIDEO.currentName!==state.name || VIDEO.loadGeneration!==state.generation) return;
    const result=CarriagewayInventory.select(state.scope,'own');
    result.superficies={estado:state.surfaceStatus,...state.surfaces};
    const url=URL.createObjectURL(new Blob([JSON.stringify(result)],{type:'application/json'}));
    const link=document.createElement('a');
    link.href=url;
    link.download=state.name.replace(/\.[^.]*$/,'')+'-mi-calzada.json';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(()=>URL.revokeObjectURL(url),60000);
}

function carriagewayCaption(road) {
    if (!road?.carriles.length) return 'Carril del vehículo sin identificar';
    const count=road.carriles.length;
    const ego=road.carril_vehiculo;
    const visible=count+(count===1?' carril reconocido':' carriles reconocidos');
    return visible+' · '+(ego==null?'carril del vehículo sin identificar':
        'vehículo estimado en el '+ego+'.º desde la izquierda entre los reconocidos')+
        (road.estado==='parcial'?' · cobertura parcial':'');
}

const roadRegionStyles=new Map([
    ['alineado_con_camara',['Carril alineado con la cámara','#38dbfc']],
    ['vecino_izquierdo',['Carril vecino izquierdo','#8bd997']],
    ['arcen_izquierdo',['Arcén izquierdo','#ffd264']],
    ['arcen_derecho',['Arcén derecho','#ffd264']]
]);

function receiveVisibleRoadRegions(state,base,detail) {
    const sha=value=>typeof value==='string' && /^[a-f0-9]{64}$/.test(value);
    if (detail.schema!==1 || !sha(detail.sha256) || !sha(detail.superficie_sha256) ||
        !sha(detail.video_sha256) || detail.video_sha256!==base.video_sha256 ||
        detail.superficie_sha256!==base.receta_v3b?.superficie_sha256 || !Array.isArray(detail.frames)) return;
    const frames=new Map(base.frames.map(frame=>[frame.frame,frame]));
    const rows=new Map();
    for (const row of detail.frames) {
        const original=frames.get(row?.frame);
        if (!original || rows.has(row.frame) || !Number.isFinite(row.pts_s) ||
            row.pts_s!==original.pts_s || row.t!==original.t || !Array.isArray(row.limites) ||
            !Array.isArray(row.regiones)) return;
        rows.set(row.frame,row);
    }
    state.regiones=rows;
    state.regionesSha=detail.sha256;
}

const partialRoadCoverage='interior_parcial_sin_junta_observada';
const partialRoadCaption='Interior conservador · divisoria sin observar';

function conservativeRoadRegion(row,region) {
    return region.cobertura===partialRoadCoverage || row.limites.some(limit=>
        region.limites.includes(limit.id) && limit.clase==='alcance_interior_propio');
}

function visibleRegionCaption(row) {
    const roles=new Set(row?.regiones.map(region=>region.rol));
    if (!roles.size) return 'Cobertura de carriles y arcenes incierta';
    const shoulders=[...roles].filter(role=>role.startsWith('arcen_')).length;
    const lanes=roles.size-shoulders;
    return lanes+(lanes===1?' carril':' carriles')+' · '+shoulders+(shoulders===1?' arcén':' arcenes')+
        (row.estado==='completa'?' · cobertura completa':' · cobertura parcial')+
        (row.regiones.some(region=>conservativeRoadRegion(row,region))?' · '+partialRoadCaption:'');
}

function equalSurfaceTime(a,b) {
    return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a-b)<=5e-7+Number.EPSILON*Math.max(1,Math.abs(b));
}

function roadSurfaceContext(item,row,state=automaticVideo) {
    const context=item?.asociacion_superficie;
    const unknown={estado:'cobertura_incierta',regiones:[],limites:[]};
    if (!row || !context || context.regiones_sha256!==state?.regionesSha ||
        (item.frame!==undefined && item.frame!==row.frame) || (item.t!==undefined && !equalSurfaceTime(item.t,row.t)) ||
        !Array.isArray(context.regiones) || !Array.isArray(context.limites) ||
        !context.regiones.every(role=>row.regiones.some(region=>region.rol===role)) ||
        !context.limites.every(id=>row.limites.some(limit=>limit.id===id))) return unknown;
    if (context.estado==='interior' && context.regiones.length===1 && !context.limites.length) return context;
    if (context.estado==='borde_compartido' && context.regiones.length>=2 && context.limites.length) {
        const observedJoint=id=>{
            const edge=row.limites.find(limit=>limit.id===id);
            if (edge.clase==='alcance_interior_propio') return false;
            const outer=edge.clase==='exterior_izquierdo' || edge.clase==='exterior_derecho';
            const neighbors=row.regiones.filter(region=>region.limites.includes(id) && context.regiones.includes(region.rol) &&
                (outer || !conservativeRoadRegion(row,region)));
            return new Set(neighbors.map(region=>region.rol)).size>=2;
        };
        if (context.limites.every(observedJoint)) return context;
    }
    if (context.estado==='exterior_comprobado' && row.exterior_comprobable===true &&
        !context.regiones.length && !context.limites.length) return context;
    if (context.estado==='cobertura_incierta') return context;
    return unknown;
}

function roadSurfaceCaption(context) {
    const roles=context.regiones.map(role=>roadRegionStyles.get(role)?.[0] || role.replaceAll('_',' '));
    return [context.estado.replaceAll('_',' '),...roles].join(' · ');
}

function observationRoadCaption(item,time) {
    const state=automaticVideo;
    if (!state?.regiones || !['firme','firmes','marcas_viales'].includes(item?.domain) ||
        item.source_video!==state.name || VISION.independent || VIDEO.currentName!==state.name ||
        VIDEO.loadGeneration!==state.generation) return '';
    const row=state.regiones.get(item.frame);
    if (time!==undefined && !equalSurfaceTime(time,item.t)) return '';
    return roadSurfaceCaption(roadSurfaceContext(item,row,state));
}

function drawVisibleRoadRegions(svg,row,width,height) {
    if (!row) return;
    const ns='http://www.w3.org/2000/svg';
    const limits=new Map(row.limites.map(limit=>[limit.id,limit.puntos]));
    for (const region of row.regiones) {
        const interval=region.tramo_y;
        const [left,right]=region.limites.map(id=>{
            const points=limits.get(id);
            return interval?points?.filter(([,y])=>y>=interval[0] && y<=interval[1]):points;
        });
        if (!left || !right || left.length<2 || left.length!==right.length) continue;
        const [name,color]=roadRegionStyles.get(region.rol) || [region.rol.replaceAll('_',' '),'#8bd997'];
        const conservative=conservativeRoadRegion(row,region);
        const label=conservative?name+' · '+partialRoadCaption:name;
        const polygon=document.createElementNS(ns,'polygon');
        polygon.setAttribute('points',left.concat([...right].reverse()).map(([x,y])=>[x*width,y*height].join(',')).join(' '));
        polygon.setAttribute('fill',color);
        polygon.setAttribute('fill-opacity',conservative?'.16':'.24');
        if (conservative) polygon.setAttribute('data-cobertura',partialRoadCoverage);
        polygon.setAttribute('data-rol-carril',region.rol);
        polygon.setAttribute('data-limites',region.limites.join(' '));
        automaticDrawnFrame(polygon,row);
        polygon.setAttribute('aria-label',label);
        const title=document.createElementNS(ns,'title');
        title.textContent=label;
        polygon.append(title);
        svg.append(polygon);
    }
}

function drawCarriageway(svg,road,width,height,showOther) {
    const ns='http://www.w3.org/2000/svg';
    function paint(region,label,color,opacity) {
        const shape=document.createElementNS(ns,'polygon');
        shape.setAttribute('points',region.poligono.map(([x,y])=>[x*width,y*height].join(',')).join(' '));
        shape.setAttribute('fill',color);
        shape.setAttribute('fill-opacity',opacity);
        shape.setAttribute('stroke',color);
        shape.setAttribute('stroke-width','1');
        shape.setAttribute('aria-label',label);
        const title=document.createElementNS(ns,'title');
        title.textContent=label;
        shape.append(title);
        svg.append(shape);
    }
    for (const lane of road.carriles) {
        const ego=lane.id===road.carril_vehiculo;
        paint(lane,ego?'Carril del vehículo':'Carril '+lane.id,ego?'#38dbfc':'#8bd997',ego?'.24':'.13');
    }
    for (const margin of road.margenes) paint(margin,'Margen '+(margin.lado==='izquierda'?'izquierdo':'derecho'),'#ffd264','.18');
    if(showOther) for (const other of road.calzadas_ajenas) paint(other,'Otra calzada','#aab2c4','.16');
}

function drawCarriagewaySurfaces(svg,rows,width,height,labels) {
    const ns='http://www.w3.org/2000/svg';
    for (const {observation,surface,context,videoMaskOnly} of rows) {
        const category=observation.domain==='marcas_viales'?'marcas_viales':'firmes';
        if (!isVisionCategoryVisible(category)) continue;
        if (observation.segmentation?.schema_version===2) {
            const size=observation.segmentation.transform.image_size;
            const video=VIDEO.el;
            if ((video.videoWidth!==size[0] || video.videoHeight!==size[1]) &&
                !visionMaskMatchesPlayback(observation.segmentation,{item:observation,origin:'model',videoMaskOnly})) continue;
        }
        const name=observation.class_label || observation.class_name || category;
        const label=context?name+' · '+roadSurfaceCaption(context):name;
        const paths=surface?.paths || visionMaskRings(observation.segmentation)?.paths;
        for (const rings of paths || []) {
            const node=document.createElementNS(ns,'path');
            node.setAttribute('d',rings.map(ring=>'M'+ring.map(([x,y])=>(x*width)+','+(y*height)).join('L')+'Z').join(' '));
            node.setAttribute('fill-rule','evenodd');
            const color=category==='firmes'?'#fc8c67':'#fbdf6d';
            node.setAttribute('fill',color);
            node.setAttribute('fill-opacity','.25');
            node.setAttribute('stroke',color);
            node.setAttribute('aria-label',label);
            if (context) {
                node.setAttribute('data-contexto-superficie',context.estado);
                node.setAttribute('data-observacion',String(observation.id));
                automaticDrawnFrame(node,observation);
                const title=document.createElementNS(ns,'title');
                title.textContent=label;
                node.append(title);
            }
            svg.append(node);
        }
        if (paths?.length) labels.push(label);
    }
}

function automaticFrame(frames,time) {
    let low=0, high=frames.length;
    while(low<high) {
        const mid=Math.floor((low+high)/2);
        if(frames[mid].t<time) low=mid+1;
        else high=mid;
    }
    // Only timestamp quantization, never hold a sampled box into a neighbouring frame.
    const nearest=[frames[low-1],frames[low]].filter(Boolean).sort((a,b)=>Math.abs(a.t-time)-Math.abs(b.t-time))[0];
    return nearest && Math.abs(nearest.t-time)<=0.001 ? nearest : null;
}

function carriagewayPlaybackClock(playback,dataset) {
    const clock=playback?.temporal_transform;
    if (!dataset || !/^[a-f0-9]{64}$/.test(dataset.video_sha256) || !/^[a-f0-9]{64}$/.test(playback?.proxy_sha256)) return false;
    return clock?.schema_version===1 && clock.kind==='identity_relative_frame_pts' &&
        clock.recipe==='ffmpeg_passthrough_relative_pts_v2' &&
        clock.source_sha256===dataset?.video_sha256 && clock.proxy_sha256===playback.proxy_sha256 &&
        clock.proxy_first_pts_s===0 && Number.isSafeInteger(clock.frame_count) && clock.frame_count>0 &&
        clock.frame_count===dataset.frames_decoded && Number.isFinite(clock.source_first_pts_s) &&
        Math.abs(clock.source_first_pts_s-dataset.source_start_pts_s)<=.000001 &&
        /^[a-f0-9]{64}$/.test(clock.relative_pts_sha256);
}

function automaticDrawnFrame(node,frame) {
    for(const [name,value,valid] of [
        ['data-frame',frame?.frame,Number.isSafeInteger(frame?.frame) && frame.frame>=0],
        ['data-pts-s',frame?.pts_s,Number.isFinite(frame?.pts_s)],
        ['data-sample-time',frame?.t,Number.isFinite(frame?.t)]
    ]) {
        if(valid)node.setAttribute(name,String(value));
        else node.removeAttribute(name);
    }
}

function hideAutomaticDrawing(svg,info,state) {
    if(svg) {
        automaticDrawnFrame(svg,null);
        svg.style.display='none';
        svg.replaceChildren();
    }
    if(state)state.stamp=null;
    if(info)info.hidden=true;
}

function releaseAutomaticImage(video) {
    const canvas=video?._automaticImage;
    if (!canvas) return;
    canvas.hidden=true;
    video.classList.remove('vp-imagen-compuesta-activa');
}

function automaticImageLayersVisible(state) {
    if (state.loading || !state.layers.size) return false;
    if (mostrarCarriles() && state.layers.has('carriles')) return true;
    // Los dominios se cargan juntos y las superficies vinculadas pueden llegar después.
    if (!state.imageCategories || state.imageSurfaces!==state.surfaces) {
        const categories=new Set();
        for (const [domain,data] of state.layers) {
            for (const frame of data.frames) {
                for (const mark of frame.marks || []) categories.add(automaticCategory(domain,mark));
            }
        }
        if (state.barrierFrames?.size) categories.add('contencion');
        for (const row of state.surfaces?.observations || [])
            categories.add(row.observation.domain==='marcas_viales'?'marcas_viales':'firmes');
        state.imageCategories=categories;
        state.imageSurfaces=state.surfaces;
    }
    for (const category of state.imageCategories) if (automaticCategoryVisible(category)) return true;
    return false;
}

// Las geometrías y los píxeles de carretera se presentan en la misma capa DOM.
// El elemento de vídeo sigue decodificando y conserva audio, controles y foco.
function presentAutomaticImage(video,time,enabled) {
    if (!enabled || !video || !Number.isFinite(time) || video.seeking || video.readyState<2 ||
            typeof VideoFrame!=='function' || document.fullscreenElement===video ||
            document.pictureInPictureElement===video || video.webkitDisplayingFullscreen) {
        releaseAutomaticImage(video); return time;
    }
    let frame;
    try {
        frame=new VideoFrame(video);
        const pts=frame.timestamp/1e6;
        if (!Number.isFinite(pts) || !frame.displayWidth || !frame.displayHeight ||
                frame.rotation || frame.flip || !video.clientWidth || !video.clientHeight ||
                Math.abs(frame.displayWidth*video.videoHeight-frame.displayHeight*video.videoWidth)>
                    Math.max(video.videoWidth,video.videoHeight) ||
                ((video.paused || video.ended) && Math.abs(time-pts)>0.000001)) {
            releaseAutomaticImage(video); return time;
        }
        let canvas=video._automaticImage;
        if (!canvas) {
            canvas=document.createElement('canvas');
            canvas.id='vp-imagen-compuesta'; canvas.hidden=true; canvas.setAttribute('aria-hidden','true');
            video.before(canvas); video._automaticImage=canvas;
            for (const event of ['emptied','loadstart','seeking','error','enterpictureinpicture','webkitbeginfullscreen'])
                video.addEventListener(event,()=>releaseAutomaticImage(video));
        }
        const ratio=Math.min(1,Math.min(video.clientWidth/frame.displayWidth,video.clientHeight/frame.displayHeight)*
            (window.devicePixelRatio || 1));
        const w=Math.max(1,Math.round(frame.displayWidth*ratio)), h=Math.max(1,Math.round(frame.displayHeight*ratio));
        if (canvas.width!==w) canvas.width=w;
        if (canvas.height!==h) canvas.height=h;
        Object.assign(canvas.style,{width:video.clientWidth+'px',height:video.clientHeight+'px',
            left:video.offsetLeft+'px',top:video.offsetTop+'px'});
        canvas.getContext('2d',{alpha:false}).drawImage(frame,0,0,w,h);
        // La pausa y los redibujos reutilizan el PTS de la imagen compuesta.
        if (!video.paused && !video.ended && pts!==time && !rememberVideoPresentedFrame(video,pts,true)) {
            releaseAutomaticImage(video); return time;
        }
        canvas.dataset.pts=String(pts);
        canvas.hidden=false;
        video.classList.add('vp-imagen-compuesta-activa');
        return pts;
    } catch (_) {
        releaseAutomaticImage(video); return time;
    } finally { frame?.close(); }
}

function drawAutomaticVideo(time) {
    const state=automaticVideo,video=VIDEO.el;
    let svg=document.getElementById('automatic-video-overlay');
    const inventoryVisible=document.getElementById('video-inventory')?.checked===true;
    const automaticObjects=!inventoryVisible || (videoInventorySuggested && videoInventoryChoice===undefined);
    const media=state?.proxy && VISION_MASK_MEDIA.playback;
    const group=document.getElementById('automatic-passages');
    if(group && state?.visiblePassages)
        group.hidden=VISION.independent || !isVisionCategoryVisible('balizamiento');
    const native=state?.nativeGeometry;
    const dataset=state?.layers.get('carriles');
    const layout=dataset?.image_geometry;
    const display=state?.playback?.display_transform;
    const sameSize=(a,b)=>Array.isArray(a) && Array.isArray(b) && a.length===2 && b.length===2 && a.every((v,i)=>v===b[i]);
    const screen=video && [video.videoWidth,video.videoHeight];
    const oriented=layout?.coordinate_reference==='display_normalized' && state.mediaUrl===video?.currentSrc &&
        (state.proxy ? display?.coordinate_reference==='display_normalized' &&
            display.recipe==='ffmpeg_autorotate_scale_h264_v2' && carriagewayPlaybackClock(state.playback,dataset) &&
            display.source_sha256===state.layers.get('carriles').video_sha256 &&
            display.proxy_sha256===state.playback.proxy_sha256 && display.source_rotation_deg===layout.source_rotation_deg &&
            sameSize(display.source_size,layout.source_size) && sameSize(display.display_size,layout.display_size) && sameSize(screen,display.proxy_size)
            : dataset.source_start_pts_s===0 && sameSize(screen,layout.display_size));
    const aligned=oriented || (!layout && (state?.proxy ? media?.ready && media.element===video && video.currentSrc===media.url
        : video && video.currentSrc===state?.nativeUrl && !Number(native?.rotation || 0) &&
          (!native?.width || video.videoWidth===native.width) && (!native?.height || video.videoHeight===native.height)));
    const valid=state && video && Number.isFinite(time) && !video.seeking && video.readyState>=2 &&
        VIDEO.currentName===state.name && VIDEO.loadGeneration===state.generation && !VISION.independent &&
        aligned;
    const lanesEnabled=mostrarCarriles();
    const commonEnabled=Boolean(state?.regiones && lanesEnabled);
    const showLaneGeometry=lanesEnabled && state?.layers.has('carriles');
    time=presentAutomaticImage(video,time,valid && (commonEnabled || showLaneGeometry || automaticObjects && automaticImageLayersVisible(state)));
    if(valid && Number.isFinite(state.selectedPassageTime) && Math.abs(time-state.selectedPassageTime)>.04) {
        document.getElementById('automatic-passage-select').value='';
        state.selectedPassageTime=null;
    }
    const active=[];
    const showOther=showOtherCarriageways();
    const geometryFrame=valid && state.scope ? automaticFrame(state.layers.get('carriles').frames,time) : null;
    const regionFrame=state?.regiones?.get(geometryFrame?.frame);
    const commonVisible=Boolean(commonEnabled && geometryFrame);
    const road=!state?.regiones && lanesEnabled ? geometryFrame?.calzada : null;
    const rows=[...(state?.surfaceFrames?.get(geometryFrame?.t) || [])];
    if (state?.regiones && geometryFrame && typeof VISION_MASK_MEDIA!=='undefined') {
        const masks=VISION_MASK_MEDIA.videoMasks;
        if (masks?.video===state.name && masks.videoGeneration===state.generation &&
            masks.sha256===dataset.video_sha256) {
            const ids=new Set(rows.map(row=>row.observation.id));
            for (const observation of masks.byFrame?.get(geometryFrame.frame) || []) {
                if (!ids.has(observation.id) && equalSurfaceTime(observation.t,geometryFrame.t)) {
                    rows.push({observation,videoMaskOnly:true,context:roadSurfaceContext(observation,regionFrame,state)});
                }
            }
        }
    }
    const surfaces=rows.filter(({observation,context,videoMaskOnly})=>{
        if (context) {
            if (!observation.segmentation || !equalSurfaceTime(observation.t,time) ||
                !showOther || !vaCbObservacionVisible(observation)) return false;
            if (observation.segmentation.schema_version===2)
                return visionMaskMatchesAlignedVideo({item:observation,mask:observation.segmentation,videoMaskOnly});
        }
        if (observation.domain==='firme' && vaCbRequiereMascara(observation)) {
            return vaCbObservacionVisible(observation) && vaCbEnFotograma(observation,time)
                && visionMaskMatchesAlignedVideo({item:observation,mask:observation.segmentation});
        }
        return isVisionCategoryVisible(observation.domain==='marcas_viales'?'marcas_viales':'firmes');
    });
    const diagram=document.getElementById('automatic-road-diagram');
    const plan=document.getElementById('automatic-road-plan');
    if (plan?.open && diagram && !diagram.hidden) {
        const note=document.getElementById('automatic-road-plan-coverage');
        if (note) {
            const partial=regionFrame?.regiones.some(region=>conservativeRoadRegion(regionFrame,region));
            note.hidden=!partial;
            note.textContent=partial ? partialRoadCaption : '';
        }
        if (state?.regiones) {
            diagram.replaceChildren();
            diagram.setAttribute('viewBox','0 0 320 180');
            diagram.setAttribute('aria-label',visibleRegionCaption(regionFrame));
            drawVisibleRoadRegions(diagram,regionFrame,320,180);
        } else if (geometryFrame) CarriagewaySurfaces.drawPlan(diagram,{geometry_frames:[geometryFrame],
            margin_observations:state.marginFrames?.get(geometryFrame.t),
            observations:surfaces.map(row=>({...row,t:row.observation.t})),coverage_known:state.surfaceStatus==='ready'},geometryFrame.t);
        else diagram.replaceChildren();
    }
    const info=document.getElementById('automatic-frame-info');
    if(valid) {
        const barriers=state.barrierFrames?.get(geometryFrame?.t);
        if (automaticObjects && barriers?.length && isVisionCategoryVisible('contencion'))
            active.push({domain:'contencion',frame:geometryFrame,marks:barriers,derived:true});
        for(const [domain,data] of state.layers) {
            if (!automaticObjects && domain!=='carriles') continue;
            const rotation=layout?.source_rotation_deg ?? display?.source_rotation_deg ?? native?.rotation;
            if (rotation && domain!=='carriles' && !CarriagewayInventory.imageCompatibility(
                data,state.layers.get('carriles'),{source_rotation_deg:rotation}).ok) continue;
            const frame=automaticFrame(data.frames,time);
            const marks=frame?.marks.filter(mark=>automaticCategoryVisible(automaticCategory(domain,mark)) &&
                (showOther || state.byMark?.get(mark)?.status==='own'));
            if(marks?.length)active.push({domain,frame,marks});
        }
    }
    if (!active.length && !road && !commonVisible && !surfaces.length) {
        hideAutomaticDrawing(svg,info,state);
        return time;
    }
    const {ox,oy,vw,vh}=vaCbRectVideo(video);
    if (!vw || !vh) {
        hideAutomaticDrawing(svg,info,state);
        return time;
    }
    const ns='http://www.w3.org/2000/svg';
    if (!svg) {
        svg=document.createElementNS(ns,'svg');
        svg.id='automatic-video-overlay';svg.setAttribute('role','img');
        svg.style.cssText='position:absolute;pointer-events:none;overflow:hidden;z-index:7';
        document.getElementById('video-player').append(svg);
    }
    Object.assign(svg.style,{display:'block',left:ox+'px',top:oy+'px',width:vw+'px',height:vh+'px',
        zIndex:inventoryVisible?'4':'7'});
    const stamp=active.map(({domain,frame,marks})=>domain+frame.t+':'+marks.length).join('|')+'|'+vw+'|'+vh+
        '|'+isVisionCategoryVisible('senales')+'|'+isVisionCategoryVisible('balizamiento')+'|'+(geometryFrame?.t ?? '')+
        '|'+showOther+'|'+inventoryVisible+'|'+surfaces.map(row=>row.observation.id).join(',')+'|'+Boolean(road)+'|'+commonVisible;
    if (info) info.hidden=!video.paused && !road && !commonVisible && !surfaces.length;
    if (stamp===state.stamp) return time;
    state.stamp=stamp;
    svg.replaceChildren();
    const drawnLanes=active.find(row=>row.domain==='carriles');
    const drawnRoad=road && ['parcial','completa'].includes(road.estado);
    automaticDrawnFrame(svg,drawnLanes?.frame??(drawnRoad || commonVisible || surfaces.length?geometryFrame:null));
    svg.setAttribute('viewBox','0 0 '+vw+' '+vh);
    const labels=[];
    if (commonVisible) {
        drawVisibleRoadRegions(svg,regionFrame,vw,vh);
        labels.push(visibleRegionCaption(regionFrame));
    } else if (road) {
        drawCarriageway(svg,road,vw,vh,showOther);
        labels.push(carriagewayCaption(road));
    }
    const surfaceLabels=[];
    if (!inventoryVisible) drawCarriagewaySurfaces(svg,surfaces,vw,vh,surfaceLabels);
    labels.push(...surfaceLabels);
    for (const {domain,marks,frame,derived} of active) {
        const sourceFrame=derived?(state.layers.get(domain)?automaticFrame(state.layers.get(domain).frames,time):null):frame;
        const sourceData=state.layers.get(domain);
        const frameIndex=Number.isSafeInteger(sourceFrame?.frame)?sourceFrame.frame:-1;
        for(const mark of marks) {
            const index=sourceFrame?.marks.indexOf(mark)??-1;
            const context=domain==='carriles' && state.regiones?roadSurfaceContext(mark,regionFrame,state):null;
            const association=state.byMark?.get(mark);
            const label=context?mark.label+' · '+roadSurfaceCaption(context):automaticMarkLabel(mark,association);
            const parts=automaticScopedMarkParts(mark,association,showOther);
            for(const part of parts) {
            const shape=document.createElementNS(ns,mark.kind==='line'?'polyline':'rect');
            if(index>=0) {
                automaticDrawnFrame(shape,sourceFrame);
                shape.setAttribute('data-mark-index',String(index));
            }
            const points=part.points.map(([x,y])=>[x*vw,y*vh]);
            if (mark.kind==='line') shape.setAttribute('points',points.map(p=>p.join(',')).join(' '));
            else {
                const [[x,y],[right,bottom]]=points;
                for(const [key,value] of Object.entries({x,y,width:right-x,height:bottom-y}))shape.setAttribute(key,String(value));
            }
            const category=automaticCategory(domain,mark);
            const unassigned=part.source_reference || association?.status!=='own';
            shape.setAttribute('stroke',unassigned?'#aab2c4':(automaticColors[category] || automaticColors[domain]));
            shape.setAttribute('stroke-width','2');
            if (unassigned) shape.setAttribute('stroke-dasharray','4 3');
            shape.setAttribute('fill','none');shape.setAttribute('data-domain',domain);shape.setAttribute('aria-label',part.source_reference?mark.label:label);
            shape.setAttribute('data-category',category);
            if (context) shape.setAttribute('data-contexto-superficie',context.estado);
            if(association?.coverage==='partial') {
                shape.setAttribute('data-coverage',part.source_reference?'source_reference_unassigned':'partial');
                if(part.source_reference)shape.setAttribute('data-source-reference','true');
                else shape.setAttribute('data-part-index',String(part.part_index));
            }
            if(mark.passage_id)shape.setAttribute('data-passage',mark.passage_id);
            if(mark.track_id)shape.setAttribute('data-track',mark.track_id);
            const alias=mark.track_id ?? (frameIndex>=0 && index>=0 ? 'frame-'+frameIndex+'-marca-'+index : null);
            const activo=sourceData?.resultado_sha256 && frameIndex>=0 && typeof activoPorVinculoInventario==='function'
                ? activoPorVinculoInventario(sourceData.resultado_sha256,alias,frameIndex) : null;
            if (activo) shape.setAttribute('data-activo-contrastado',activo.id);
            const title=document.createElementNS(ns,'title');
            title.textContent=part.source_reference?mark.label+' · trazo fuente completo; sólo procedencia, no geometría asignada':
                label+(association?.margin_side?' · margen '+(association.margin_side==='izquierda'?'izquierdo':'derecho'):'')+
                (association?.coverage==='partial'?' · porción observada propia'+
                    (association.unassigned_remainder?' · resto sin asignar':' · componente observado íntegro'):'')+
                (unassigned?(association?.status==='foreign'?' · otra calzada':' · sin asignar'):'');
            shape.append(title);svg.append(shape);
            labels.push(label);
            }
        }
    }
    svg.setAttribute('aria-label','Detección automática: '+[...new Set(labels)].join(', '));
    if (info) {
        const objects=new Map(), sides=new Set();
        for (const {domain,marks} of active) {
            for (const mark of marks) {
                if (domain==='carriles') sides.add(state.regiones?mark.label+' · '+
                    roadSurfaceCaption(roadSurfaceContext(mark,regionFrame,state)):automaticMarkLabel(mark,state.byMark?.get(mark)));
                else {
                    const side=state.byMark?.get(mark)?.margin_side;
                    const label=mark.label+(side?' · margen '+(side==='izquierda'?'izquierdo':'derecho'):'');
                    objects.set(label,(objects.get(label)||0)+1);
                }
            }
        }
        const entries=[...objects].map(([label,count])=>count===1?label:label+' × '+count);
        if (commonVisible) entries.unshift(visibleRegionCaption(regionFrame));
        else if (road) entries.unshift(carriagewayCaption(road));
        for (const label of sides) entries.push(label);
        if (state.regiones) entries.push(...new Set(surfaceLabels));
        info.textContent='Fotograma · '+entries.join(' · ');
    }
    return time;
}
