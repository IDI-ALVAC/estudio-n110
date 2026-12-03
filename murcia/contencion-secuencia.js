'use strict';
// Capa de reproducción. Las observaciones de inventario conservan su identidad y sus recuentos.
(() => {
    if (window.instalarContencionSecuencia) return;
    const original = '3bf129639fe71ba527f6e5084ba803d36980adff72df269d19bb1f7393b64cdc';
    const proxy = '9be97d1c6bdc066491f02b89c1ad6a8adf6e621431dcd1e2b9a82379f27a5586';
    const ns = 'http://www.w3.org/2000/svg';
    let secuencia, svg, ultimaFila, ultimoFiltro, cargando;
    const esBarrera = item => /contencion/i.test(item?.domain || '') &&
        ['BA','BH','PR'].includes(String(item.class_name || '').split(' - ')[0]);
    function medioVerificado() {
        const video = VIDEO.el;
        if (VIDEO.currentName !== 'N-110.mp4' || VISION.independent || !video?.currentSrc ||
                video.videoWidth !== 1280 || video.videoHeight !== 720) return false;
        const media = typeof VISION_MASK_MEDIA === 'undefined' ? null : VISION_MASK_MEDIA.playback;
        if (media?.ready && media.video===VIDEO.currentName && media.generation===(VIDEO.loadGeneration || 0) &&
                media.element===video && media.url===video.currentSrc && media.frameCount===1500 &&
                media.spatial.source_sha256===original && media.spatial.proxy_sha256===proxy) return true;
        const state = typeof automaticVideo === 'undefined' ? null : automaticVideo;
        const playback = state?.playback;
        const clock = playback?.temporal_transform;
        const display = playback?.display_transform;
        return state?.name===VIDEO.currentName && state.proxy && state.generation===VIDEO.loadGeneration &&
            playback?.source_sha256===original && playback.proxy_sha256===proxy &&
            new URL(playback.url,window.location.href).href===video.currentSrc &&
            display?.source_rotation_deg===0 && display.source_sha256===original && display.proxy_sha256===proxy &&
            display.source_size?.[0]===5312 && display.source_size[1]===2988 &&
            clock?.kind==='identity_relative_frame_pts' && clock.recipe==='ffmpeg_passthrough_relative_pts_v2' &&
            clock.source_sha256===original && clock.proxy_sha256===proxy && clock.proxy_first_pts_s===0 &&
            clock.source_first_pts_s===.005 && clock.frame_count===1500;
    }
    function enVista() {
        return document.getElementById('video-inventory')?.checked ||
            document.getElementById('automatic-other-evidence')?.checked;
    }
    function ocultar() {
        if (svg) {svg.style.display='none'; svg.removeAttribute('data-frame');}
        ultimaFila = undefined;
    }
    function dibujar(t) {
        if (!secuencia || !medioVerificado() || !enVista() || !isVisionCategoryVisible('contencion') ||
                VIDEO.el.seeking || !Number.isFinite(t)) {ocultar(); return;}
        const n=Math.round(t*secuencia.fps);
        const fila=secuencia.frames[n];
        if (Math.abs(n/secuencia.fps-t)>.00001 || !fila?.length) {ocultar(); return;}
        const rect=vaCbRectVideo(VIDEO.el);
        if (!rect.vw || !rect.vh) {ocultar(); return;}
        if (!svg?.isConnected) {
            svg=document.createElementNS(ns,'svg'); svg.id='contencion-secuencia';
            svg.setAttribute('viewBox','0 0 1 1'); svg.setAttribute('preserveAspectRatio','none');
            svg.setAttribute('aria-label','Segmentación de barreras y pretiles');
            svg.style.cssText='position:absolute;pointer-events:none;overflow:hidden;z-index:8';
            document.getElementById('video-player').append(svg);
            ultimaFila=undefined;
        }
        Object.assign(svg.style,{display:'block',left:rect.ox+'px',top:rect.oy+'px',width:rect.vw+'px',height:rect.vh+'px'});
        const filtro=(document.getElementById('vision-domain')?.value || '')+'|'+
            (document.getElementById('vision-class')?.value || '');
        if (ultimaFila===fila && ultimoFiltro===filtro) return;
        svg.replaceChildren();
        svg.dataset.frame=String(n); svg.dataset.pts=String(Number((t+secuencia.pts_inicial).toFixed(6)));
        for (const mark of fila) {
            const candidate={domain:'contencion_balizamiento',group:'contencion',class_name:mark.clase,
                source:'local-analysis:demo-n110-barreras-r2'};
            if (typeof vaCbObservacionVisible==='function' && !vaCbObservacionVisible(candidate)) continue;
            const path=document.createElementNS(ns,'path');
            path.dataset.id=mark.id; path.dataset.origen=mark.origen; path.dataset.clase=mark.clase;
            path.setAttribute('d',mark.d); path.setAttribute('transform','scale('+1/mark.grid[0]+' '+1/mark.grid[1]+')');
            path.setAttribute('fill-rule','evenodd'); path.setAttribute('fill','var(--va-barrera-metalica, #edac41)');
            path.setAttribute('fill-opacity','.32'); path.setAttribute('stroke','var(--va-barrera-metalica, #edac41)');
            path.setAttribute('stroke-width','1'); path.setAttribute('vector-effect','non-scaling-stroke');
            const title=document.createElementNS(ns,'title');
            title.textContent=(mark.clase==='PR'?'Pretil':'Barrera')+' · '+
                (mark.origen==='modelo'?'segmentación del modelo':'seguimiento óptico entre f'+mark.fotogramas_ancla.join(' y f'))+
                (mark.alcance==='franja_visible_de_bionda_contrastada'?' · franja visible del borde izquierdo':
                    mark.alcance?' · componente izquierdo contrastado':'');
            path.setAttribute('aria-label',title.textContent); path.append(title); svg.append(path);
        }
        ultimaFila=fila; ultimoFiltro=filtro;
    }
    function instalar(datos) {
        if (datos?.schema!==1 || datos.video_sha256!==original || datos.proxy_sha256!==proxy ||
                datos.fps!==25 || datos.pts_inicial!==.005 || datos.frames?.length!==1500)
            throw Error('Secuencia de contención incompatible con el vídeo.');
        secuencia=datos; ultimaFila=undefined;
        if (typeof syncSignOverlay==='function') syncSignOverlay();
    }
    window.instalarContencionSecuencia=instalar;
    const originalEntries=visionOverlayEntries;
    visionOverlayEntries=function(observations,time) {
        return originalEntries(observations,time).filter(entry=>!esBarrera(entry.item) ||
            (entry.origin==='model' && !(secuencia && medioVerificado() && enVista()) && visionMaskRings(entry.mask)));
    };
    const estilo=document.createElement('style');
    estilo.textContent='#vision-overlay .va-cb-caja[data-mascara-contencion]{border-color:transparent!important;box-shadow:none!important}';
    document.head.append(estilo);
    const originalMask=visionOverlayMask;
    visionOverlayMask=function(node,entry,...rest) {
        const dibujada=originalMask(node,entry,...rest);
        if (esBarrera(entry.item)) {
            node.toggleAttribute('data-mascara-contencion',dibujada);
            // Un polígono histórico mal alineado también debe desaparecer por completo.
            if (!dibujada) node.style.setProperty('visibility','hidden');
            else node.style.removeProperty('visibility');
        }
        return dibujada;
    };
    const originalParts=automaticScopedMarkParts;
    automaticScopedMarkParts=function(mark,association,showSourceReference) {
        if ((mark.method==='observed_barrier_face_and_supports_v1' && secuencia && medioVerificado() && enVista()) ||
            (mark.kind==='box' && /barrera|pretil/i.test(mark.label))) return [];
        return originalParts(mark,association,showSourceReference);
    };
    const originalOverlay=syncVisionOverlay;
    syncVisionOverlay=function(t) {
        const result=originalOverlay(t);
        dibujar(videoOverlayTime(t));
        return result;
    };
    const originalReset=resetVisionOverlay;
    resetVisionOverlay=function() {ocultar(); return originalReset();};
    // Las consultas guardadas reciben los datos mediante instalarContencionSecuencia.
    const script=document.currentScript;
    if (script && new URL(script.src,location.href).pathname.endsWith('/contencion-secuencia.js')) {
        const url=new URL('contencion-n110.json',script.src);
        const cargar=()=>{
            if (VIDEO.currentName!=='N-110.mp4' || secuencia || cargando) return;
            cargando=fetch(url).then(res=>{if (!res.ok) throw Error('Secuencia no disponible'); return res.json();})
                .then(instalar).catch(()=>{cargando=null;});
        };
        document.addEventListener('loadedmetadata',cargar,true);
        if (typeof VIDEO!=='undefined') cargar();
    }
})();
