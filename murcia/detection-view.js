'use strict';
const DETECTION_VIEW={generation:0,index:{},controller:null,closePhoto:null};
function cancelDetectionPopup() {
    DETECTION_VIEW.generation++;
    DETECTION_VIEW.controller?.abort();DETECTION_VIEW.controller=null;
    DETECTION_VIEW.closePhoto?.();DETECTION_VIEW.closePhoto=null;
    const popup=document.getElementById('popup');
    if(popup?._detectionPresentation) {
        try {popup.hidePopover();} catch (_) {}
        popup.removeAttribute('popover');
        popup.style.cssText=popup._detectionPresentation.popup;
        document.getElementById('popup-body').style.cssText=popup._detectionPresentation.body;
        delete popup._detectionPresentation;
    }
}

// La ficha fotográfica se lee por delante de los visores. La capa superior del
// navegador evita los contextos de apilado del GIS sin cambiar la coordenada
// original de la observación ni la del anclaje del mapa.
function detectionPopupAlFrente() {
    const popup=document.getElementById('popup'),body=document.getElementById('popup-body');
    if(!popup || !body || typeof popup.showPopover!=='function') return false;
    if(!popup._detectionPresentation) popup._detectionPresentation={popup:popup.style.cssText,body:body.style.cssText};
    let style=document.getElementById('detection-popup-style');
    if(!style){style=document.createElement('style');style.id='detection-popup-style';style.textContent='#popup[popover]::after{display:none}#popup[popover] .popup-hdr,#popup[popover] .popup-actions{flex-shrink:0}';document.head.appendChild(style);}
    const mapa=document.getElementById('map-wrap')?.getBoundingClientRect();
    const left=Math.max(12,mapa?.left||0),top=Math.max(12,mapa?.top||0)+10;
    const disponible=Math.min(innerWidth-left-12,mapa?.width||innerWidth-24),width=Math.min(420,disponible-20);
    popup.setAttribute('popover','manual');
    Object.assign(popup.style,{position:'fixed',left:(left+(disponible-width)/2)+'px',top:top+'px',right:'auto',bottom:'auto',
        margin:'0',width:width+'px',maxWidth:width+'px',minWidth:'0',maxHeight:Math.max(180,Math.min(innerHeight-top-12,(mapa?.height||innerHeight)-24))+'px',
        boxSizing:'border-box',display:'flex',flexDirection:'column',overflow:'hidden'});
    Object.assign(body.style,{overflowY:'auto',minHeight:'0'});
    if(!popup.matches(':popover-open'))popup.showPopover();
    return true;
}
if(typeof window!=='undefined')window.addEventListener('resize',()=>{
    if(document.getElementById('popup')?._detectionPresentation)detectionPopupAlFrente();
});
function isStudyDetection(props) {
    return Boolean(props?.id && props.domain && (props.bbox || props.segmentation));
}
function resetDetectionEvidence() {
    cancelDetectionPopup();DETECTION_VIEW.index={};
}
async function loadDetectionEvidenceIndex(video,generation) {
    try {
        const response=await fetch('/api/detection-evidence?file='+encodeURIComponent(video));
        if(!response.ok) return;
        const data=await response.json();
        if(video!==VIDEO.currentName || generation!==VISION.generation) return;
        DETECTION_VIEW.index=data.items || {};
        Object.values(VISION.layers).forEach(layer=>layer.changed());
    } catch (_) { /* La ficha informa de la evidencia ausente al abrirla. */ }
}
function detectionIsRoadMark(props) {
    return props.domain === 'marcas_viales'
        || (typeof visionCategory === 'function' && visionCategory(props.domain,props) === 'marcas_viales');
}
function styleDetectionObservation(feature,resolution,base) {
    // Por debajo de z16 las detecciones puntuales van en insignias (orden-mapa.js).
    if(typeof ordenMapaAgrupa==='function' && ordenMapaAgrupa(resolution)) return null;
    const props=feature.getProperties();
    // Cada máscara se consulta en el punto GPS del fotograma. El lado se lee en su ficha.
    if(props.domain && detectionIsRoadMark(props)) return base;
    const side=DETECTION_VIEW.index[props.id]?.side?.label;
    if(props.position_reference!=='video_camera' || !['izquierda','derecha'].includes(side)
        || VIDEO.points.length<2 || !Number.isFinite(Number(props.t))) return base;
    const at=videoTimeToIndex(Number(props.t)+VIDEO.offset);
    if(!at || at.i === at.j) return base;
    const a=VIDEO.points[at.i].c,b=VIDEO.points[at.j].c;
    const dx=b[0]-a[0],dy=b[1]-a[1],norm=Math.hypot(dx,dy);
    if(!norm) return base;
    const origin=feature.getGeometry().getCoordinates(),sign=side==='derecha'?1:-1;
    // Separación del símbolo (22 px, o el carril de orden-mapa.js), NO coordenadas del objeto.
    const px=typeof ordenMapaDesplazamiento==='function'?ordenMapaDesplazamiento('deteccion',resolution):22;
    const target=[origin[0]+sign*dy/norm*px*resolution,origin[1]-sign*dx/norm*px*resolution];
    return [new ol.style.Style({geometry:new ol.geom.LineString([origin,target]),
        stroke:new ol.style.Stroke({color:'rgba(123,63,160,0.55)',width:1,lineDash:[3,3]})}),
        new ol.style.Style({geometry:new ol.geom.Point(target),image:base.getImage(),
            text:new ol.style.Text({text:side==='derecha'?'D':'I',offsetY:-13,
                fill:new ol.style.Fill({color:'#562a75'}),stroke:new ol.style.Stroke({color:'#fff',width:3})})})];
}
// opciones (21/10/2026, contencion-balizamiento.js): {tramo, observacion}.
// Un tramo de contención abre la observación elegida al pulsar en el mapa
// y añade el resumen de la secuencia, separado de la confianza de esa foto.
// La sesión común se reutiliza, pero el token de esta escritura sólo viaja
// en cabecera. Cerrar la ficha también liquida la espera de autorización.
async function prepareDetectionEvidence(query, signal, current) {
    let abort;
    const stopped=new Promise((_,reject)=>{
        abort=()=>reject(new DOMException('Preparación cancelada.','AbortError'));
        if(signal.aborted)abort();else signal.addEventListener('abort',abort,{once:true});
    });
    try {
        const authorized=await Promise.race([authorizedUrl('/api/detection-evidence-prepare?'+query),stopped]);
        if(signal.aborted || !current())throw new DOMException('Preparación cancelada.','AbortError');
        const target=new URL(authorized,window.location.href);
        if(target.origin!==window.location.origin || target.pathname!=='/api/detection-evidence-prepare')
            throw new Error('No se pudo autorizar la fotografía.');
        const token=target.searchParams.get('token');
        if(!token)throw new Error('No se pudo autorizar la fotografía.');
        target.searchParams.delete('token');
        const response=await fetch(target.pathname+target.search,{method:'POST',cache:'no-store',
            headers:{'X-Geocoex-Token':token},signal});
        const result=await response.json();
        if(!response.ok || result.ok!==true)throw new Error(result.error || 'No se pudo preparar la fotografía.');
    } finally {signal.removeEventListener('abort',abort);}
}

function barrierInventoryRows(props,tramo) {
    if (props.domain!=='contencion_balizamiento' || !['BA','BH','CP','PR'].includes(props.class_name)) return [];
    const seconds=value=>Number.isFinite(value)?value.toFixed(2).replace('.',',')+' s':null;
    const start=seconds(tramo?.t0 ?? props.t), end=seconds(tramo?.t1 ?? props.t);
    const pending='Sin determinar';
    const activo=typeof activoDeObservacionContrastada==='function' && activoDeObservacionContrastada(props);
    if (activo) return [
        ['Activo contrastado',activo.id],['Primera / última observación histórica',start+' / '+end],
        ['Inicio físico de barrera',activo.pk_inicio_activo_km ?? pending],['Fin físico de barrera',activo.pk_fin_activo_km ?? pending],
        ['Material',activo.material ?? pending],['Disposición visible',activo.disposicion ?? pending],
        ['Configuración simple, doble o triple',activo.configuracion_homologada ?? pending],
        ['Protección de motoristas',activo.proteccion_motoristas ?? pending],
        ['Tipo de terminal',activo.tipo_terminal_certificado ?? pending],['Lectura del extremo',activo.lectura_terminal ?? pending]
    ];
    return [
        ['Primera / última observación',start && end ? start+' / '+end : pending],
        ['Inicio físico de barrera',pending], ['Fin físico de barrera',pending],
        ['Material',props.class_name==='BH'?'Propuesta de hormigón':props.class_name==='BA'?'Propuesta metálica pendiente de confirmar':pending],
        ['Perfil New Jersey',pending],['Protección de motoristas',pending],['Configuración simple, doble o triple',pending],
        ['Terminal',props.class_name==='CP'?'Propuesta de cola de pez. Extremo sin identificar.':'Abatimiento o cola de pez sin determinar']
    ];
}

async function showDetectionEvidence(feature,coord,opciones) {
    const tramo=opciones?.tramo || null;
    const props=opciones?.observacion || feature.getProperties(),video=VIDEO.currentName;
    const referenceCoord=typeof featureReferenceCoordinate==='function'
        ? featureReferenceCoordinate(tramo?{getProperties:()=>props}:feature) : null;
    if(typeof setMapCoordinateReference==='function') setMapCoordinateReference(referenceCoord);
    cancelDetectionPopup();
    const serial=DETECTION_VIEW.generation,controller=new AbortController();
    DETECTION_VIEW.controller=controller;
    const generation=VIDEO.loadGeneration;
    const current=()=>serial===DETECTION_VIEW.generation && video===VIDEO.currentName
        && generation===VIDEO.loadGeneration && APP_STATE.selectedFeature===feature;
    const timer=setTimeout(()=>controller.abort(),75000);
    APP_STATE.selectedFeature=feature;
    const tipo=typeof vaCbRotulo==='function'?vaCbRotulo(props):(props.class_label || props.class_name || 'Detección');
    const title=tramo?.titulo || tipo;
    showPopup(coord,title,'<div class="popup-row">Cargando fotografía…</div>');
    detectionPopupAlFrente();
    const query='file='+encodeURIComponent(video)+'&id='+encodeURIComponent(props.id);
    try {
        if(!video || VISION.independent) throw new Error('Esta detección no está asociada al vídeo abierto.');
        let response=await fetch('/api/detection-evidence?'+query,{signal:controller.signal,cache:'no-store'});
        let data=await response.json();
        if(!current())return;
        if(response.status===404 && !isStudyReadOnly()) {
            await prepareDetectionEvidence(query,controller.signal,current);
            if(!current() || controller.signal.aborted)return;
            response=await fetch('/api/detection-evidence?'+query,{signal:controller.signal,cache:'no-store'});
            data=await response.json();
            if(!current())return;
        }
        if(!response.ok)throw new Error(data.error || 'Fotografía pendiente de preparar');
        const row=(key,value)=>'<div class="popup-row"><span class="popup-k">'+escapeHtml(key)+'</span><span class="popup-v">'+escapeHtml(value)+'</span></div>';
        const side=data.side?.label;
        const hasPosition=typeof featureReferenceCoordinate==='function'?Boolean(referenceCoord):Boolean(feature.getGeometry?.());
        const secuencia=Boolean(tramo && Number(tramo.n_fotogramas)>1);
        let pkVehiculo=tramo?.pk || props.pk || '';
        if(!pkVehiculo && referenceCoord && typeof pkLabel==='function') {
            try {pkVehiculo=pkLabel(referenceCoord)||'';} catch (_) {}
        }
        // Tres cosas distintas, en tres filas: lado observado en la imagen,
        // posición del punto en el mapa (GPS de la cámara, nunca del objeto) y
        // la separación gráfica del símbolo, que es sólo legibilidad.
        const code=String(props.class_name ?? '').split(' - ',1)[0].trim();
        // Código del catálogo de deterioros de la NT 1/2026 (solo firme: F1 → F.1).
        // Los códigos internos de contención y balizamiento no se enseñan.
        const nt=/firme/i.test(String(props.domain||'')) && /^[DFOT]\d$/.test(code)?code[0]+'.'+code.slice(1):'';
        const grupo=typeof vaCbGrupoEtiqueta==='function'?vaCbGrupoEtiqueta(props):'';
        const confianza=typeof vaCbConfianzaTexto==='function'?vaCbConfianzaTexto(props)
            :(Number.isFinite(Number(props.confidence))?Number(props.confidence).toFixed(2).replace('.',','):'');
        const evaluado=props.state && !/no\s*evaluado/i.test(String(props.state));
        const criterioInforme=typeof vaCbCriterioObservacion==='function'?vaCbCriterioObservacion(props):'';
        const area=typeof observationRoadCaption==='function'?observationRoadCaption(props):'';
        const body='<img id="detection-photo" alt="Fotografía real de la detección" style="display:block;width:100%;max-height:230px;object-fit:contain;background:var(--bg3)">'
            +row('Tipo',nt && nt!==tipo?`${tipo} · NT ${nt}`:tipo)
            +(grupo?row('Grupo',grupo):'')
            +(confianza?row('Confianza',confianza):'')
            +(tramo?row('Detecciones',tramo.detecciones):'')
            +barrierInventoryRows(props,tramo).map(([label,value])=>row(label,value)).join('')
            +row('Instante',Number(data.t).toFixed(2).replace('.',',')+' s')
            +row('Lado en imagen',side || 'No determinado')
            +row('Posición',secuencia?'Recorrido del vehículo entre esos instantes; no es una longitud medida de la barrera'
                :hasPosition?'Posición del vehículo en ese instante, no del elemento':'Sin posición GPS; solo fotografía e instante')
            +row('Estado',evaluado?props.state:'Sin evaluar: detección automática pendiente de comprobación en campo')
            +(criterioInforme?row('Criterio del informe',criterioInforme):'')
            +(pkVehiculo?row('p.k. del vehículo',pkVehiculo):'')
            +row('Delimitación',data.segmentation?'Contorno de la zona detectada':'Recuadro de la zona detectada')
            +(area?row('Posición en la superficie',area):'')
            +(hasPosition && !detectionIsRoadMark(props) && ['izquierda','derecha'].includes(side)?'<small style="display:block;margin-top:8px;color:var(--text2)">'
                +(secuencia?'La línea se aparta del recorrido solo para indicar el lado.':'El símbolo se aparta del punto del vehículo solo para indicar el lado.')+'</small>':'');
        showPopup(coord,title,body,'<button class="popup-action-btn" id="detection-photo-toggle">Fotograma completo</button><button class="popup-action-btn" id="detection-video">Ver en vídeo</button>');
        detectionPopupAlFrente();
        let image=document.getElementById('detection-photo');
        const toggle=document.getElementById('detection-photo-toggle');
        const videoButton=document.getElementById('detection-video');
        let whole=false;
        const imageActive=()=>current() && image.isConnected && document.getElementById('detection-photo')===image;
        const fitPhoto=()=>{
            // La fotografía añade altura después de abrir la ficha. Sólo la
            // observación todavía abierta puede desplazar el mapa para encajarla.
            if(!imageActive()) return;
            if(!document.getElementById('popup')?._detectionPresentation && typeof popupOverlay!=='undefined' && popupOverlay.getPosition?.())
                popupOverlay.panIntoView?.({margin:12,animation:{duration:180}});
        };
        const imageUrl=view=>'/api/detection-evidence-image?'+query+'&view='+view;
        const views=new Map();
        let cancelPending=null;
        DETECTION_VIEW.closePhoto=()=>{
            cancelPending?.();
            image.onload=null;image.onerror=null;
            image.removeAttribute('src');
            toggle.onclick=null;
            videoButton.onclick=null;
            views.clear();
        };
        image.onload=()=>{if(imageActive()){views.set('crop',image);fitPhoto();}};
        image.onerror=()=>{if(imageActive())image.alt='Recorte no disponible';};
        image.src=imageUrl('crop');
        toggle.onclick=()=>{
            if(!imageActive() || toggle.disabled) return;
            const view=whole?'crop':'frame';
            const display=next=>{
                if(!imageActive())return;
                next.id=image.id;
                next.style.cssText=image.style.cssText;
                next.alt=view==='frame'?'Fotograma completo de la detección':'Recorte de la detección';
                next.onload=null;
                next.onerror=null;
                image.onload=null;
                image.onerror=null;
                image.replaceWith(next);
                image=next;
                views.set(view,next);
                whole=view==='frame';
                toggle.disabled=false;
                toggle.textContent=whole?'Ver recorte':'Fotograma completo';
                fitPhoto();
            };
            if(views.has(view)){display(views.get(view));return;}
            const next=new Image();
            toggle.disabled=true;
            toggle.textContent=view==='frame'?'Cargando fotograma…':'Cargando recorte…';
            const settle=loaded=>{
                if(cancelPending!==cancel)return;
                cancelPending=null;
                clearTimeout(deadline);
                next.onload=null;next.onerror=null;
                if(!loaded)next.removeAttribute('src');
                if(!imageActive())return;
                if(loaded){display(next);return;}
                toggle.disabled=false;
                toggle.textContent=view==='frame'?'Reintentar fotograma':'Reintentar recorte';
            };
            const cancel=()=>settle(false);
            cancelPending=cancel;
            const deadline=setTimeout(cancel,20000);
            next.onload=()=>settle(true);
            next.onerror=cancel;
            next.src=imageUrl(view);
        };
        // Abrir el fotograma muestreado en el inventario del que proviene la observación.
        videoButton.onclick=()=>{
            if (video!==VIDEO.currentName) return;
            if (typeof toggleVideoInventory==='function') toggleVideoInventory(true);
            toggleStudyVideo(true);
            VIDEO.el?.pause?.();
            seekStudyVideo(Number(data.t));
            if (typeof closePopup==='function') closePopup();
        };
    } catch(error) {
        if(current()) {
            const message=error.name==='AbortError'?'La fotografía no pudo prepararse a tiempo. Vuelva a intentarlo.':error.message;
            showPopup(coord,title,'<div class="popup-row">'+escapeHtml(message)+'</div><button id="detection-retry">Volver a intentar</button>');
            document.getElementById('detection-retry').onclick=()=>{if(current())showDetectionEvidence(feature,coord,opciones);};
        }
    } finally {
        clearTimeout(timer);
        if(DETECTION_VIEW.controller===controller)DETECTION_VIEW.controller=null;
    }
}
