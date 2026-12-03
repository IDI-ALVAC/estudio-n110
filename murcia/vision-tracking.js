'use strict';
// Consumidor de solo lectura del seguimiento calculado por el nodo VA.
// No altera observaciones, inventario, máscaras, coordenadas ni recuentos.
const VISION_TRACKING = {generation:0, controller:null, context:null, data:null, status:'idle', reason:''};
// Geometría de reproducción separada del seguimiento. Una ausencia de pistas
// no debe impedir máscaras reales en su fotograma de origen.
const VISION_MASK_MEDIA = {playback:null,source:null,videoMasks:null};

function resetVisionPlaybackGeometry() {
    const previous=VISION_MASK_MEDIA.playback;
    if(previous)previous.element.removeEventListener?.('loadedmetadata',previous.onMetadata);
    VISION_MASK_MEDIA.playback=null;
}

function resetVisionMaskSource() {VISION_MASK_MEDIA.source=null;}

function visionVideoMaskStatus(message) {
    const status=document.getElementById('vision-video-mask-status');
    if (status) {
        status.textContent=message;
        status.hidden=!message;
    }
}

function resetVisionVideoMasks() {
    VISION_MASK_MEDIA.videoMasks?.controller.abort();
    VISION_MASK_MEDIA.videoMasks=null;
    visionVideoMaskStatus('');
}

async function loadVisionVideoMasks(video,videoGeneration) {
    resetVisionVideoMasks();
    const media=VISION_MASK_MEDIA.playback;
    const sha256=media?.spatial.source_sha256;
    if (!sha256 || media.video!==video || media.generation!==videoGeneration) {
        visionVideoMaskStatus('Segmentación no disponible con esta copia de reproducción.');
        return;
    }
    const controller=new AbortController();
    const context={video,videoGeneration,sha256,controller,frames:[],observations:new Set()};
    VISION_MASK_MEDIA.videoMasks=context;
    const current=()=>VISION_MASK_MEDIA.videoMasks===context
        && VIDEO.currentName===video && (VIDEO.loadGeneration || 0)===videoGeneration;
    visionVideoMaskStatus('Cargando segmentación del vídeo…');
    try {
        const response=await fetch('/api/vision-video-masks?file='+encodeURIComponent(video),{signal:controller.signal});
        if (!response.ok) throw new Error('Segmentación no disponible.');
        const data=await response.json();
        if (!current()) return;
        if (data.video!==video || data.video_sha256!==sha256 || !Array.isArray(data.observations))
            throw new Error('Segmentación de otro vídeo.');
        const byTime=new Map(),byFrame=new Map(),ids=new Set();
        for (const item of data.observations) {
            if (!item?.id || ids.has(item.id) || item.source_video!==video || item.association!=='verified'
                    || item.geometry_type!=='segmentation' || item.segmentation?.schema_version!==2
                    || item.segmentation.model_task!=='segment' || !Number.isFinite(item.t) || item.t<0
                    || !Number.isInteger(item.frame) || item.frame<0 || !Number.isFinite(item.source_fps) || item.source_fps<=0
                    || !Array.isArray(item.segmentation.transform?.image_size))
                throw new Error('Segmentación sin identidad de origen.');
            ids.add(item.id);
            if (!byTime.has(item.t)) byTime.set(item.t,[]);
            byTime.get(item.t).push(item);
            if (!byFrame.has(item.frame)) byFrame.set(item.frame,[]);
            byFrame.get(item.frame).push(item);
        }
        context.observations=new Set(data.observations);
        context.byFrame=byFrame;
        context.frames=[...byTime].sort(([a],[b])=>a-b);
        visionVideoMaskStatus(data.observations.length
            ? 'Segmentación disponible en los fotogramas analizados del vídeo.'
            : 'Este vídeo no tiene segmentación publicada.');
        if (typeof syncVisionOverlay==='function') syncVisionOverlay();
    } catch (_) {
        if (current()) visionVideoMaskStatus('No se pudo cargar la segmentación del vídeo.');
    }
}

function rememberVisionMaskSource(video,data,generation) {
    resetVisionMaskSource();
    if(typeof VIDEO==='undefined' || typeof VISION==='undefined' || VISION.independent
            || data?.video!==video || !/^[a-f0-9]{64}$/.test(data?.video_sha256 || '')
            || !Array.isArray(data.observations) || data.observations!==VISION.observations || generation!==VISION.generation) return false;
    VISION_MASK_MEDIA.source={video,sha256:data.video_sha256,generation,
        videoGeneration:VIDEO.loadGeneration || 0,observations:VISION.observations};
    return true;
}

function rememberVisionPlaybackGeometry(video,generation,playback,proxy,element,url) {
    resetVisionPlaybackGeometry();
    const spatial=playback?.spatial_transform;
    const size=value=>Array.isArray(value)&&value.length===2&&value.every(n=>Number.isInteger(n)&&n>=2&&n<=32768);
    if(!proxy || typeof VIDEO==='undefined' || !element || element!==VIDEO.el
            || VIDEO.currentName!==video || (VIDEO.loadGeneration || 0)!==generation
            || spatial?.schema_version!==1 || spatial.kind!=='resize_only'
            || spatial.recipe!=='h264_cpu_scale_1280_720_rotation_zero_v1'
            || spatial.coordinate_reference!=='decoded_original'
            || !size(spatial.source_size) || !size(spatial.proxy_size)
            || !/^[a-f0-9]{64}$/.test(spatial.source_sha256 || '')
            || !/^[a-f0-9]{64}$/.test(spatial.proxy_sha256 || '')
            || spatial.source_sha256!==playback.source_sha256
            || spatial.proxy_sha256!==playback.proxy_sha256) return false;
    let expected;
    try {expected=new URL(url,window.location.href).href;} catch(_){return false;}
    const clock=playback.temporal_transform;
    const clockVerified=clock?.schema_version===1 && clock.kind==='identity_relative_frame_pts'
        && clock.recipe==='ffmpeg_passthrough_relative_pts_v2' && clock.source_sha256===spatial.source_sha256
        && clock.proxy_sha256===spatial.proxy_sha256 && clock.proxy_first_pts_s===0
        && Number.isFinite(clock.source_first_pts_s) && Number.isSafeInteger(clock.frame_count) && clock.frame_count>0
        && /^[a-f0-9]{64}$/.test(clock.relative_pts_sha256 || '');
    const context={video,generation,element,url:expected,spatial:JSON.parse(JSON.stringify(spatial)),
        frameCount:clockVerified ? clock.frame_count : null,ready:false,onMetadata:null};
    context.onMetadata=()=>{
        context.ready=VISION_MASK_MEDIA.playback===context && VIDEO.el===element
            && VIDEO.currentName===video && (VIDEO.loadGeneration || 0)===generation
            && element.readyState>=1 && element.currentSrc===expected
            && element.videoWidth===context.spatial.proxy_size[0] && element.videoHeight===context.spatial.proxy_size[1];
    };
    VISION_MASK_MEDIA.playback=context;
    element.addEventListener?.('loadedmetadata',context.onMetadata);
    context.onMetadata();
    return true;
}

function visionMaskCurrentSource(entry) {
    const s=entry.videoMaskOnly ? VISION_MASK_MEDIA.videoMasks : VISION_MASK_MEDIA.source;
    if (!s || typeof VIDEO==='undefined' || typeof VISION==='undefined' || VISION.independent
            || s.video!==VIDEO.currentName || s.videoGeneration!==(VIDEO.loadGeneration || 0)) return null;
    const belongs=entry.videoMaskOnly ? s.observations.has(entry.item)
        : s.generation===VISION.generation && s.observations===VISION.observations && s.observations.includes(entry.item);
    return belongs ? s : null;
}

function visionMaskMatchesPlayback(mask,entry,requireVerifiedClock=false) {
    const p=VISION_MASK_MEDIA.playback, s=visionMaskCurrentSource(entry);
    if(!p?.ready || !s || p.element!==VIDEO.el || s.video!==p.video || s.videoGeneration!==p.generation
            || s.sha256!==p.spatial.source_sha256
            || (requireVerifiedClock && (p.frameCount===null || entry.item.frame>=p.frameCount
                || entry.item.source_video!==s.video))
            || VIDEO.el.readyState<1 || VIDEO.el.currentSrc!==p.url
            || VIDEO.el.videoWidth!==p.spatial.proxy_size[0] || VIDEO.el.videoHeight!==p.spatial.proxy_size[1]) return false;
    const size=mask.transform.image_size;
    return size.length===2 && size.every((n,i)=>n===p.spatial.source_size[i]);
}

function visionMaskMatchesOriginal(mask,entry) {
    const source=visionMaskCurrentSource(entry);
    if (!source || entry.videoMaskOnly || entry.item.source_video!==source.video) return false;
    const video=VIDEO.el,[width,height]=mask.transform.image_size;
    if (!(video?.readyState>=1) || video.videoWidth!==width || video.videoHeight!==height) return false;
    const original='/media/videos/'+encodeURIComponent(source.video);
    return video.currentSrc===new URL(original,window.location.href).href;
}

function visionMaskMatchesAlignedVideo(entry) {
    const mask=entry.mask;
    return mask?.schema_version===2 && Array.isArray(mask.transform?.image_size)
        && (visionMaskMatchesPlayback(mask,entry,true) || visionMaskMatchesOriginal(mask,entry));
}

// Equivalencia de coma flotante (p. ej. 7.52 / 7.520000000000001), no una
// ventana de anticipación. El margen es del orden de 10^-14 s, no milisegundos.
function visionTrackingTimeCompare(a,b) {
    const difference=a-b, epsilon=8*Number.EPSILON*Math.max(1,Math.abs(a),Math.abs(b));
    return Math.abs(difference)<=epsilon ? 0 : Math.sign(difference);
}

function visionTrackingCanonical(value) {
    if (Array.isArray(value)) return '[' + value.map(visionTrackingCanonical).join(',') + ']';
    if (value && typeof value === 'object') return '{' + Object.keys(value).sort().map(key => JSON.stringify(key)+':'+visionTrackingCanonical(value[key])).join(',') + '}';
    return JSON.stringify(value);
}

function validateVisionTracking(data, expected) {
    const fail = reason => { throw new Error(reason); };
    const number = value => typeof value === 'number' && Number.isFinite(value);
    const same = (a,b) => number(a) && number(b) && Math.abs(a-b) <= 1e-5;
    const samePts = (a,b) => number(a) && number(b) && visionTrackingTimeCompare(a,b)===0;
    const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
    if (!data || data.ok !== true || data.schema_version !== 1 || data.kind !== 'vision_visual_tracking' || data.completed !== true
            || data.status !== 'ready' || data.available !== true) fail('formato o cálculo incompleto');
    if (!hash(expected?.video_sha256) || data.video_sha256 !== expected.video_sha256) fail('vídeo distinto o sin identidad');
    if (!Array.isArray(data.parameters?.supported_classes) || !data.parameters.supported_classes.length
            || !data.parameters.supported_classes.every(value=>typeof value==='string' && value.length)
            || !hash(data.parameters_sha256)) fail('alcance del seguimiento no declarado');
    const supported=new Set(data.parameters.supported_classes);
    const homogeneousStrategy=data.parameters.strategy==='hitos_lk_firme_planar_homogeneo_v1';
    const planarStrategy=homogeneousStrategy || data.parameters.strategy==='hitos_lk_firme_planar_v1';
    const nativeSize=data.parameters.native_frame_size;
    if (planarStrategy && (supported.size!==3 || data.parameters.supported_classes.length!==3
            || !['HB','HI','F1'].every(value=>supported.has(value))
            || data.parameters.mask_policy!=='model_frame_only'
            || (nativeSize!==null && (!Array.isArray(nativeSize) || nativeSize.length!==2
                || !nativeSize.every(value=>Number.isInteger(value) && value>=2))))) fail('alcance planar o dimensiones nativas inválidos');
    if (!Array.isArray(data.sources) || !data.sources.length || !Array.isArray(data.tracks) || !Array.isArray(data.frame_pts)) fail('faltan fuentes o fotogramas');
    const sourceById = new Map((expected.sources || []).map(source => [source.id,source]));
    const sourceIds = new Set();
    for (const source of data.sources) {
        const original = sourceById.get(source.id);
        const procedencia = original?.model_provenance;
        const sellado = procedencia?.provenance === 'sealed_n110_snapshot';
        if (sellado && (procedencia.historical !== true || procedencia.inference_allowed !== false
                || procedencia.video_sha256 !== expected.video_sha256 || !hash(procedencia.gps_sha256)
                || !hash(original.sha256) || !hash(procedencia.resultado_original?.sha256))) fail('fuente histórica no acreditada');
        const huellaObservaciones = sellado ? procedencia.resultado_original.sha256 : original?.sha256;
        if (!original || sourceIds.has(source.id) || !hash(source.sha256) || !hash(source.model_sha256)
                || source.sha256 !== huellaObservaciones || source.model_sha256 !== original.model_sha256
                || visionTrackingCanonical(source.parameters) !== visionTrackingCanonical(original.parameters)) fail('fuente o modelo distinto');
        sourceIds.add(source.id);
    }
    const coverage = data.coverage;
    if (!coverage || coverage.first_frame !== 0
            || !Number.isInteger(coverage.last_frame) || coverage.last_frame < coverage.first_frame
            || coverage.total_frames !== coverage.last_frame-coverage.first_frame+1
            || data.frame_pts.length !== coverage.total_frames || !data.frame_pts.length) fail('cobertura inválida');
    for (let i=0; i<data.frame_pts.length; i++) {
        if (!number(data.frame_pts[i]) || data.frame_pts[i]<0 || (i && data.frame_pts[i]<=data.frame_pts[i-1])) fail('tiempos de fotograma inválidos');
    }
    if (!samePts(coverage.first_pts,data.frame_pts[0]) || !samePts(coverage.last_pts,data.frame_pts.at(-1))) fail('cobertura temporal distinta');
    const observations = new Map((expected.observations || []).map(item => [item.id,item]));
    const trackIds = new Set(), assignedIds = new Set();
    const tracks = [];
    for (const track of data.tracks) {
        if (typeof track.id !== 'string' || !track.id || trackIds.has(track.id) || !sourceIds.has(track.source_id)
                || !Array.isArray(track.observation_ids) || !track.observation_ids.length
                || new Set(track.observation_ids).size !== track.observation_ids.length
                || !Array.isArray(track.samples) || !track.samples.length) fail('pista inválida o duplicada');
        trackIds.add(track.id);
        const seeds = new Map();
        for (const id of track.observation_ids) {
            const item = observations.get(id);
            if (!item || assignedIds.has(id) || item.source!==track.source_id || item.domain!==track.domain || item.class_name!==track.class_name) fail('observación ajena a la fuente o clase');
            if (planarStrategy && item.domain==='firme' && item.class_name==='F1' && !nativeSize) fail('firme planar sin dimensiones nativas');
            assignedIds.add(id);
            seeds.set(id,item);
        }
        let previous = null, lastModelObservationId = null;
        for (const sample of track.samples) {
            const seed = seeds.get(sample.observation_id);
            const index = sample.frame-coverage.first_frame;
            if (!seed || !Number.isInteger(sample.frame) || index<0 || index>=data.frame_pts.length
                    || !samePts(sample.pts,data.frame_pts[index])
                    || !samePts(sample.until_pts,data.frame_pts[index+1] ?? data.frame_pts[index])
                    || sample.until_pts<sample.pts || !same(sample.seed_pts,seed.t) || visionTrackingTimeCompare(sample.pts,sample.seed_pts)<0
                    || (previous && (sample.frame!==previous.frame+1 || !samePts(sample.pts,previous.until_pts)))) fail('intervalo o semilla no acreditados');
            const box=sample.bbox;
            if (!Array.isArray(box) || box.length!==4 || !box.every(number) || box[0]<0 || box[1]<0 || box[2]<=0 || box[3]<=0
                    || box[0]+box[2]>1+1e-8 || box[1]+box[3]>1+1e-8) fail('recuadro inválido');
            if (!['model','optical_flow','template_matching','planar_projection'].includes(sample.origin)) fail('procedencia desconocida');
            if (sample.origin!=='model' && (!supported.has(track.class_name)
                    || (data.parameters.strategy==='hitos_lk_no_template' && sample.origin!=='optical_flow')
                    || (planarStrategy && sample.origin!=='planar_projection'
                        && (sample.origin!=='optical_flow' || !['HB','HI'].includes(track.class_name))))) fail('clase o método fuera del alcance declarado');
            if (sample.origin!=='model' && sample.observation_id!==lastModelObservationId) fail('muestra visual sin última semilla acreditada');
            if (sample.origin==='planar_projection') {
                const quality=sample.quality, span=quality?.span_fraction, grid=quality?.anchor_grid_shape;
                if (!planarStrategy || track.domain!=='firme' || track.class_name!=='F1'
                        || !nativeSize
                        || Object.hasOwn(sample,'segmentation') || Object.hasOwn(sample,'mask')
                        || quality?.method!=='sift_planar_homography'
                        || quality.geometry!=='visible_projection_of_original_model_box'
                        || !Number.isInteger(quality.processing_width) || quality.processing_width!==nativeSize[0]) fail('proyección planar sin semilla o imagen nativa acreditadas');
                const numeric=['support','inlier_ratio','residual','reverse_residual','support_hull_fraction',
                    'anchor_correlation','common_visible_samples','step_visible_area_ratio','mutual_ratio_matches'];
                const fullArea=quality.step_full_area_ratio, bounded=quality.full_projection_bounded;
                if (homogeneousStrategy) {
                    if (typeof bounded!=='boolean' || !Object.hasOwn(quality,'step_full_area_ratio')
                            || (bounded && (!number(fullArea) || fullArea<=0))
                            || (!bounded && fullArea!==null)) fail('área completa incompatible con el dominio proyectivo declarado');
                } else if (Object.hasOwn(quality,'full_projection_bounded') || !number(fullArea) || fullArea<=0) {
                    fail('área completa inválida para la estrategia planar anterior');
                }
                if (!numeric.every(key=>number(quality[key])) || !Array.isArray(span) || span.length!==2 || !span.every(number)
                        || !Number.isInteger(quality.support) || quality.support<12
                        || !Number.isInteger(quality.mutual_ratio_matches) || quality.mutual_ratio_matches<quality.support
                        || quality.inlier_ratio<.6 || quality.inlier_ratio>1
                        || quality.residual<0 || quality.residual>1.5 || quality.reverse_residual<0 || quality.reverse_residual>1.5
                        || Math.min(...span)<.3 || Math.max(...span)>1.00001
                        || quality.support_hull_fraction<.1 || quality.support_hull_fraction>1.00001
                        || quality.anchor_correlation<.4 || quality.anchor_correlation>1
                        || !Number.isInteger(quality.common_visible_samples) || quality.common_visible_samples<128 || quality.common_visible_samples>4096
                        || !Array.isArray(grid) || grid.length!==2 || !grid.every(value=>Number.isInteger(value) && value>=1 && value<=64)
                        || grid[0]*grid[1]<quality.common_visible_samples
                        || grid[0]>Math.floor(seed.bbox[2]*nativeSize[0]) || grid[1]>Math.floor(seed.bbox[3]*nativeSize[1])
                        || quality.step_visible_area_ratio<.4 || quality.step_visible_area_ratio>3) fail('proyección planar sin soporte visual suficiente');
            }
            if (sample.origin==='model' && (!same(sample.pts,seed.t) || sample.frame!==seed.frame
                    || !Array.isArray(seed.bbox) || box.some((value,i)=>!same(value,seed.bbox[i])))) fail('recuadro de modelo no coincide con el original');
            if (!previous && sample.origin!=='model') fail('pista sin primera observación del modelo');
            if (sample.origin==='model') lastModelObservationId=sample.observation_id;
            previous=sample;
        }
        if (!samePts(track.start_pts,track.samples[0].pts) || !samePts(track.last_pts,track.samples.at(-1).pts)) fail('límites de pista distintos');
        tracks.push({track,seeds});
    }
    return {payload:data,tracks};
}

function visionTrackingContextCurrent(context) {
    return Boolean(context && typeof VIDEO!=='undefined' && typeof VISION!=='undefined'
        && context.video===VIDEO.currentName && context.videoGeneration===(VIDEO.loadGeneration || 0)
        && context.visionGeneration===VISION.generation && context.observations===VISION.observations && !VISION.independent);
}

function visionTrackingStatus(text, detail) {
    if (typeof document==='undefined') return;
    let element=document.getElementById('vision-tracking-status');
    if (!element) {
        const anchor=document.getElementById('vision-status');
        if (!anchor?.parentNode) return;
        element=document.createElement('div'); element.id='vision-tracking-status';
        element.style.cssText='font-size:11px;color:var(--text2);margin-top:4px;';
        element.setAttribute('role','status'); anchor.after(element);
    }
    element.textContent=text || ''; element.title=detail || ''; element.hidden=!text;
}

function resetVisionTracking() {
    VISION_TRACKING.generation++;
    VISION_TRACKING.controller?.abort();
    Object.assign(VISION_TRACKING,{controller:null,context:null,data:null,status:'idle',reason:''});
    visionTrackingStatus('');
}

async function loadVisionTracking(video, detectionData, visionGeneration) {
    resetVisionTracking();
    if (!video || typeof VISION==='undefined' || VISION.independent) return;
    const generation=VISION_TRACKING.generation;
    const context={video,videoGeneration:VIDEO.loadGeneration || 0,visionGeneration,observations:VISION.observations};
    VISION_TRACKING.context=context; VISION_TRACKING.status='loading';
    visionTrackingStatus('Comprobando seguimiento visual…');
    const controller=new AbortController(); VISION_TRACKING.controller=controller;
    let timedOut=false;
    const timeout=setTimeout(()=>{timedOut=true;controller.abort();},15000);
    try {
        if (detectionData.video!==video) throw new Error('El vídeo no tiene una identidad comprobada.');
        const response=await fetch('/api/vision-tracking?file='+encodeURIComponent(video),{signal:controller.signal,cache:'no-store'});
        if (!response.ok) throw new Error(response.status===404 ? 'No hay seguimiento calculado para este vídeo.'
            : response.status===409 ? 'El seguimiento no corresponde a los resultados actuales.' : 'No se pudo consultar el nodo de Visión Artificial.');
        const data=await response.json();
        if (generation!==VISION_TRACKING.generation || !visionTrackingContextCurrent(context)) return;
        VISION_TRACKING.data=validateVisionTracking(data,{...detectionData,observations:context.observations});
        VISION_TRACKING.status='ready';
        const labels=new Set();
        for (const {track,seeds} of VISION_TRACKING.data.tracks) for (const item of seeds.values()) {
            if (!track.samples.some(sample=>sample.origin!=='model')) continue;
            if (item.class_label || item.class_name) labels.add(String(item.class_label || item.class_name));
        }
        visionTrackingStatus(labels.size ? 'Seguimiento parcial: '+[...labels].join(', ')+'. Resto: detecciones puntuales.'
            : 'Sin pistas visuales; detecciones en los fotogramas analizados.');
        if (typeof syncVisionOverlay==='function') syncVisionOverlay();
    } catch (error) {
        if (generation!==VISION_TRACKING.generation || !visionTrackingContextCurrent(context) || (error.name==='AbortError' && !timedOut)) return;
        const reason=timedOut ? 'La consulta del seguimiento ha superado el tiempo de espera.' : error.message;
        VISION_TRACKING.data=null; VISION_TRACKING.status='unavailable'; VISION_TRACKING.reason=reason;
        visionTrackingStatus('Seguimiento visual no disponible; detecciones en los fotogramas analizados.',reason);
    } finally {
        clearTimeout(timeout);
        if (generation===VISION_TRACKING.generation) VISION_TRACKING.controller=null;
    }
}

function visionTrackingFrameAt(time) {
    if (!Number.isFinite(time) || !visionTrackingContextCurrent(VISION_TRACKING.context) || !VISION_TRACKING.data) return [];
    const result=[];
    for (const {track,seeds} of VISION_TRACKING.data.tracks) {
        let low=0, high=track.samples.length-1, index=-1;
        while (low<=high) { const middle=(low+high)>>1; if (visionTrackingTimeCompare(track.samples[middle].pts,time)<=0) {index=middle;low=middle+1;} else high=middle-1; }
        const sample=track.samples[index];
        // El último PTS no tiene sucesor: sólo representa su instante acreditado.
        const terminal=sample && sample.frame===VISION_TRACKING.data.payload.coverage.last_frame
            && visionTrackingTimeCompare(time,sample.pts)===0;
        if (!sample || visionTrackingTimeCompare(time,sample.seed_pts)<0
                || (visionTrackingTimeCompare(time,sample.until_pts)>=0 && !terminal)) continue;
        result.push({key:'tracking:'+track.id,item:seeds.get(sample.observation_id),bbox:sample.origin==='model' ? seeds.get(sample.observation_id).bbox : sample.bbox,origin:sample.origin,
            sample,trackId:track.id,mask:sample.origin==='model' ? seeds.get(sample.observation_id).segmentation : null});
    }
    return result;
}

function visionOriginalFrameContains(item,time,fps) {
    if (typeof item?.t!=='number' || !Number.isFinite(item.t) || !Number.isFinite(time) || visionTrackingTimeCompare(time,item.t)<0) return false;
    const data=visionTrackingContextCurrent(VISION_TRACKING.context) ? VISION_TRACKING.data?.payload : null;
    if (data && Number.isInteger(item.frame)) {
        const index=item.frame-data.coverage.first_frame;
        const pts=data.frame_pts[index], next=data.frame_pts[index+1];
        if (Number.isFinite(pts) && Math.abs(pts-item.t)<=1e-5) {
            if (Number.isFinite(next)) return visionTrackingTimeCompare(time,pts)>=0 && visionTrackingTimeCompare(time,next)<0;
            return index===data.frame_pts.length-1 && visionTrackingTimeCompare(time,pts)===0;
        }
    }
    // Sin tabla PTS, el FPS de origen delimita un solo fotograma y nunca anticipa la observación.
    return Number.isFinite(fps) && fps>0 && visionTrackingTimeCompare(time,item.t+1/fps)<0;
}

function visionOverlayEntries(observations,time) {
    const entries=visionTrackingFrameAt(time), covered=new Set(entries.map(entry=>entry.item.id));
    for (const item of observations) if (!covered.has(item.id) && vaCbEnFotograma(item,time)) {
        entries.push({key:String(item.id),item,bbox:item.bbox,origin:'model',mask:item.segmentation,trackId:'',
            sample:{frame:item.frame,pts:item.t,seed_pts:item.t,observation_id:item.id}});
    }
    const frames=VISION_MASK_MEDIA.videoMasks?.frames;
    if (frames?.length && Number.isFinite(time)) {
        let low=0,high=frames.length;
        while (low<high) {
            const middle=(low+high)>>1;
            if (visionTrackingTimeCompare(frames[middle][0],time)<=0) low=middle+1;
            else high=middle;
        }
        const inInventory=new Set(entries.map(entry=>entry.item.id));
        for (const item of frames[low-1]?.[1] || []) {
            if (inInventory.has(item.id) || !vaCbEnFotograma(item,time)) continue;
            const entry={key:'video-mask:'+item.id,item,bbox:item.bbox,origin:'model',mask:item.segmentation,videoMaskOnly:true};
            if (visionMaskMatchesPlayback(entry.mask,entry)) entries.push(entry);
        }
    }
    return entries;
}

function visionMaskRings(mask) {
    if (!mask || mask.model_task!=='segment') return null;
    const validPoint=point=>Array.isArray(point) && point.length===2 && point.every(value=>
        typeof value==='number' && Number.isFinite(value) && value>=0 && value<=1);
    if (mask.schema_version===2) {
        if (mask.coordinate_system!=='mask_grid_cells' || mask.source!=='ultralytics.Results.masks.data'
            || mask.connectivity!==4 || mask.fill_rule!=='evenodd' || mask.raster?.encoding!=='row_runs_v1'
            || !Array.isArray(mask.components) || !mask.components.length) return null;
        const size=mask.raster.size,transform=mask.transform,box=transform?.content_box;
        if (!Array.isArray(size) || size.length!==2 || !size.every(n=>Number.isInteger(n) && n>0 && n<=32768)
            || !Array.isArray(transform?.image_size) || transform.image_size.length!==2
            || !transform.image_size.every(n=>Number.isInteger(n) && n>0 && n<=32768)
            || !Array.isArray(box) || box.length!==4 || !box.every(Number.isInteger)
            || box[0]<0 || box[1]<0 || box[2]<=box[0] || box[3]<=box[1] || box[2]>size[0] || box[3]>size[1]) return null;
        if (!((transform.kind==='identity' && transform.provenance==='native_original'
                && transform.image_size.every((n,i)=>n===size[i]) && box[0]===0 && box[1]===0 && box[2]===size[0] && box[3]===size[1])
            || (transform.kind==='resize_pad' && transform.provenance==='recorded_preprocess'))) return null;
        const paths=[];
        let vertices=0;
        for (const component of mask.components) {
            if (!component || !Array.isArray(component.rings) || !component.rings.length || !component.rings.some(r=>r?.role==='shell')) return null;
            const rings=[];
            for (const ring of component.rings) {
                if (!ring) return null;
                const points=ring.points;
                if (!['shell','hole'].includes(ring.role) || !Array.isArray(points) || points.length<4
                    || (vertices+=points.length)>1000000 || !points.every(p=>Array.isArray(p) && p.length===2
                        && p.every((n,i)=>Number.isInteger(n) && n>=0 && n<=size[i]))
                    || points[0][0]!==points.at(-1)[0] || points[0][1]!==points.at(-1)[1]) return null;
                // Bordes de celdas, no centros ni posiciones GPS. El clip del
                // SVG retira padding; nunca se deforma un vértice al límite.
                rings.push(points.map(([x,y])=>[(x-box[0])/(box[2]-box[0]),(y-box[1])/(box[3]-box[1])]));
            }
            paths.push(rings);
        }
        return {paths,version:2};
    }
    if ((mask.schema_version!==undefined && mask.schema_version!==1)
        || mask.coordinate_system!=='image_normalized' || mask.source!=='ultralytics.Results.masks.xyn'
        || !Array.isArray(mask.polygons) || !mask.polygons.length
        || !mask.polygons.every(p=>Array.isArray(p) && p.length>=3 && p.every(validPoint))) return null;
    return {paths:mask.polygons.map(p=>[p]),version:1};
}

function visionOverlayMask(node,entry,rect,caja,color,requireAlignedPlayback=false) {
    if (node._mask) node._mask.style.display='none';
    const mask=entry.origin==='model' ? entry.mask : null;
    const geometry=visionMaskRings(mask);
    if (!geometry) return false;
    if (requireAlignedPlayback) {
        if (!visionMaskMatchesAlignedVideo(entry)) return false;
    } else if (geometry.version===2 && typeof VIDEO!=='undefined' && VIDEO.el?.videoWidth>0
        && (mask.transform.image_size[0]!==VIDEO.el.videoWidth || mask.transform.image_size[1]!==VIDEO.el.videoHeight)
        && !visionMaskMatchesPlayback(mask,entry)) return false;
    if (!node._mask) {
        node._mask=document.createElementNS('http://www.w3.org/2000/svg','svg');
        node._mask.setAttribute('aria-hidden','true');
        node._mask.style.cssText='position:absolute;pointer-events:none;overflow:visible;';
        node.appendChild(node._mask);
    }
    const svg=node._mask; svg.replaceChildren(); svg.style.display='block';
    svg.style.overflow=geometry.version===2?'hidden':'visible';
    svg.style.left=(-caja[0]*rect.vw-2)+'px'; svg.style.top=(-caja[1]*rect.vh-2)+'px';
    svg.setAttribute('width',rect.vw); svg.setAttribute('height',rect.vh); svg.setAttribute('viewBox','0 0 1 1'); svg.setAttribute('preserveAspectRatio','none');
    for (const rings of geometry.paths) {
        const polygon=document.createElementNS('http://www.w3.org/2000/svg',geometry.version===2?'path':'polygon');
        if (geometry.version===2) {
            polygon.setAttribute('d',rings.map(points=>'M'+points.map(p=>p.join(',')).join('L')+'Z').join(' '));
            polygon.setAttribute('fill-rule','evenodd');
            polygon.setAttribute('clip-rule','evenodd');
        } else polygon.setAttribute('points',rings[0].map(point=>point.join(',')).join(' '));
        polygon.setAttribute('fill',color); polygon.setAttribute('fill-opacity','0.2'); polygon.setAttribute('stroke',color);
        polygon.setAttribute('stroke-width','1'); polygon.setAttribute('vector-effect','non-scaling-stroke'); svg.appendChild(polygon);
    }
    return true;
}
