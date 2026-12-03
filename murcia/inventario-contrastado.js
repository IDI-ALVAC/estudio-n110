'use strict';

// Una entidad por ID físico. Las muestras están en el GPS de la cámara.
const inventarioEstudio={catalogo:null,capa:null,porId:new Map(),porTiempo:new Map(),porVinculo:new Map()};
const inventarioEl=id=>document.getElementById(id);
const puntoInventario=activo=>activo?.posicion_elemento ?? activo?.camara;

function recibirInventarioContrastado(catalogo) {
    if (inventarioEstudio.capa && typeof map!=='undefined') map?.removeLayer(inventarioEstudio.capa);
    if (typeof hideMapLegend==='function') hideMapLegend('inventario-camara');
    Object.assign(inventarioEstudio,{catalogo:null,capa:null,porId:new Map(),porTiempo:new Map(),porVinculo:new Map()});
    inventarioEl('inventario-video-overlay')?.remove();
    const acceso=inventarioEl('study-open-inventory');
    if (acceso) acceso.hidden=true;
    const panel=inventarioEl('inventario-contrastado');
    if (!panel) return;
    panel.hidden=!catalogo;
    if (!catalogo) return;
    inventarioEl('inventario-contrastado-titulo').textContent=catalogo.disponible
        ? 'Elementos contrastados ('+catalogo.elementos.length+') · referencia óptica' : catalogo.aviso;
    const select=inventarioEl('inventario-activo');
    select.replaceChildren();
    if (catalogo.disponible) {
        inventarioEstudio.catalogo=catalogo;
        const features=[];
        for (const activo of catalogo.elementos) {
            inventarioEstudio.porId.set(activo.id,activo);
            for (const v of activo.vinculos) {
                if (v.tipo!=='identidad' || !/^[a-f0-9]{64}$/.test(v.sha256) || v.id==null) continue;
                const key=JSON.stringify([v.sha256,v.id,v.frame ?? null]);
                const owners=inventarioEstudio.porVinculo;
                owners.set(key,owners.has(key) && owners.get(key)!==activo ? null : activo);
            }
            select.add(new Option(activo.descripcion || activo.clase,activo.id));
            for (const m of activo.evidencias) {
                if (!m.linea_normalizada && !m.bbox_xywh_normalizada) continue;
                for (const instante of new Set([m.t,m.pts_s])) {
                    const clave=Math.round(instante*1e4);
                    if (!inventarioEstudio.porTiempo.has(clave)) inventarioEstudio.porTiempo.set(clave,[]);
                    inventarioEstudio.porTiempo.get(clave).push({activo,m});
                }
            }
            const c=puntoInventario(activo);
            if (!c || !Number.isFinite(c.lon) || !Number.isFinite(c.lat)) continue;
            features.push(new ol.Feature({inventario_contrastado_id:activo.id,grupo:activo.grupo,es_elemento:Boolean(activo.posicion_elemento),
                geometry:new ol.geom.Point(ol.proj.fromLonLat([c.lon,c.lat]))}));
        }
        const estiloPunto=color=>new ol.style.Style({image:new ol.style.Circle({radius:7,
            stroke:new ol.style.Stroke({color:'#fff',width:2}),fill:new ol.style.Fill({color})})});
        const estilos={camara:estiloPunto('#336b36'),elemento:estiloPunto('#2458a6')};
        const capa=new ol.layer.Vector({source:new ol.source.Vector({features}),zIndex:113,
            style:feature=>isVisionCategoryVisible(feature.get('grupo')) ? estilos[feature.get('es_elemento')?'elemento':'camara'] : null});
        inventarioEstudio.capa=capa;
        map.addLayer(capa);
    }
    elegirActivoInventario();
    if (acceso && catalogo.mostrar_acceso_fichas===true && catalogo.disponible && catalogo.elementos.length) acceso.hidden=false;
}

function actualizarCapaInventario() {
    const panel=inventarioEl('inventario-contrastado');
    const capa=inventarioEstudio.capa;
    if (capa) {capa.setVisible(Boolean(panel?.open));capa.changed();}
    if (capa && panel?.open && !panel.hidden && typeof showMapLegend==='function') {
        const hayPosiciones=inventarioEstudio.catalogo.elementos.some(a=>a.posicion_elemento);
        const texto=hayPosiciones?'Azul · posición del elemento. Verde · GPS de cámara.':'Cada punto sitúa la cámara en el fotograma principal de un elemento.';
        showMapLegend('inventario-camara',mapLegendPie(texto),45,{titulo:hayPosiciones?'Inventario · posiciones':'Inventario · GPS de cámara'});
    } else if (typeof hideMapLegend==='function') hideMapLegend('inventario-camara');
    mostrarCoincidentesInventario();
    if (typeof videoOverlayTime==='function') dibujarInventarioContrastado(videoOverlayTime());
}

function mostrarCoincidentesInventario() {
    const campo=inventarioEl('inventario-mismo-gps'), selector=inventarioEl('inventario-coincidentes');
    if (!campo || !selector) return;
    selector.replaceChildren();
    const activo=activoInventarioActual(), c=puntoInventario(activo);
    const vecinos=c ? inventarioEstudio.catalogo.elementos.filter(a=>{
        const p=puntoInventario(a);
        return p && p.lon===c.lon && p.lat===c.lat && isVisionCategoryVisible(a.grupo);
    }) : [];
    campo.hidden=vecinos.length<2 || !vecinos.includes(activo);
    if (campo.hidden) return;
    for (const a of vecinos) selector.add(new Option(a.descripcion || a.clase,a.id));
    selector.value=activo.id;
}

function abrirActivoInventario(id) {
    const activo=inventarioEstudio.porId.get(id);
    if (!activo) return;
    if (typeof openStudyVisionDetails!=='function' || !openStudyVisionDetails()) {
        const section=document.querySelector('[aria-controls="study-vision-body"]');
        if (section?.getAttribute('aria-expanded')==='false') section.click();
    }
    inventarioEl('inventario-contrastado').open=true;
    inventarioEl('inventario-activo').value=id;
    elegirActivoInventario();
    inventarioEl('inventario-ficha').scrollIntoView({block:'nearest'});
}

function abrirPrimerElementoInventario() {
    const catalogo=inventarioEstudio.catalogo;
    if (catalogo?.mostrar_acceso_fichas===true && catalogo.elementos.length) abrirActivoInventario(catalogo.elementos[0].id);
}

function activoInventarioActual() {
    return inventarioEstudio.porId.get(inventarioEl('inventario-activo')?.value);
}

function activoPorVinculoInventario(sha,id,frame) {
    if (!sha || id==null) return null;
    const owners=inventarioEstudio.porVinculo;
    if (Number.isSafeInteger(frame)) {
        const exacto=JSON.stringify([sha,id,frame]);
        if (owners.has(exacto)) return owners.get(exacto);
    }
    // El ID de pista se repite por fotograma. Un ID de señal de caché sí puede ser global.
    if (typeof id==='string' && /^p-\d+$/.test(id)) return null;
    return owners.get(JSON.stringify([sha,id,null])) || null;
}

function activoDeObservacionContrastada(observacion) {
    const data=typeof VISION==='object' && VISION.carriagewaySource;
    if (!data || !inventarioEstudio.catalogo || data.video_sha256!==inventarioEstudio.catalogo.video_sha256) return null;
    const source=data.sources?.find(s=>s.id===observacion.source);
    if (!source?.sha256) return null;
    return activoPorVinculoInventario(source.sha256,observacion.track_id ?? observacion.id,observacion.frame);
}

function elegirActivoInventario() {
    const activo=activoInventarioActual();
    const selector=inventarioEl('inventario-muestra'), ficha=inventarioEl('inventario-ficha');
    selector.replaceChildren();
    ficha.textContent='';
    if (activo) {
        const datos=[activo.id,'Lado '+activo.lado,activo.soporte];
        const p=activo.posicion_elemento;
        if (p) {
            const metodo=p.metodo==='multivista'?'estimación multivista':'levantamiento';
            datos.push('Punto del mapa · '+metodo,'Coordenadas del elemento (WGS84) · '+p.lat+', '+p.lon,
                'Fuente SHA-256 · '+p.fuente_sha256);
        } else {
            if (activo.camara) datos.push('Punto del mapa · GPS de cámara en f'+activo.frame);
            datos.push('Coordenadas del elemento · sin determinar');
            if (activo.aviso_posicion) datos.push(activo.aviso_posicion);
        }
        if (activo.grupo==='contencion') {
            for (const [clave,label] of [['pk_inicio_activo_km','PK inicial de la barrera'],['pk_fin_activo_km','PK final de la barrera'],
                ['material','Material'],['disposicion','Disposición visible'],['configuracion_homologada','Configuración simple, doble o triple'],
                ['proteccion_motoristas','Protección de motoristas'],['tipo_terminal_certificado','Terminal de abatimiento o cola de pez'],
                ['lectura_terminal','Extremo observado']])
                datos.push(label+' · '+(activo[clave] ?? 'Sin determinar'));
        } else {
            datos.push('PK del activo · '+(activo.pk_activo_km ?? 'Sin determinar'));
            if (Number.isFinite(activo.pk_activo_estimado_km)) datos.push('PK estimado del activo · '+activo.pk_activo_estimado_km.toFixed(3));
        }
        if (activo.vinculos.length) datos.push('Referencias históricas · '+activo.vinculos.map(v=>
            String(v.id)+(Number.isSafeInteger(v.frame)?' (f'+v.frame+')':'')).join(', '));
        ficha.textContent=datos.filter(Boolean).join(' | ');
        for (const [i,m] of activo.evidencias.entries()) selector.add(new Option('f'+m.frame+' · '+m.t.toFixed(3)+' s',String(i)));
        const principal=activo.evidencias.findIndex(m=>m.frame===activo.frame);
        selector.selectedIndex=principal>=0?principal:0;
    }
    mostrarMuestraInventario();
    actualizarCapaInventario();
}

function muestraInventarioActual() {
    return activoInventarioActual()?.evidencias[inventarioEl('inventario-muestra')?.selectedIndex];
}

function mostrarMuestraInventario() {
    const m=muestraInventarioActual(), foto=inventarioEl('inventario-foto');
    inventarioEl('inventario-ir').disabled=!m;
    const pk=m?.camara?.pk_km;
    inventarioEl('inventario-posicion').textContent=m?[m.origen,Number.isFinite(pk) && 'PK cámara '+pk.toFixed(3),
        'PTS '+m.pts_s.toFixed(3)+' s'].filter(Boolean).join(' · '):'';
    foto.hidden=!m?.imagen_sha256;
    if (!foto.hidden) foto.href='/api/inventario-va-imagen?'+new URLSearchParams({file:VIDEO.currentName,id:m.imagen_sha256});
    else foto.removeAttribute('href');
}

function irAMuestraInventario() {
    const m=muestraInventarioActual();
    if (!m) return;
    toggleStudyVideo(true);
    VIDEO.el.pause();
    seekStudyVideo(m.t);
}

function dibujarInventarioContrastado(t) {
    const panel=inventarioEl('inventario-contrastado'), v=typeof VIDEO==='object' && VIDEO.el;
    let svg=inventarioEl('inventario-video-overlay');
    // Dibuja todos los activos diferentes con geometría en el fotograma presentado.
    const muestras=panel?.open && !panel.hidden && v && !v.seeking && Number.isFinite(t) &&
        inventarioEstudio.catalogo?.video===VIDEO.currentName
        ? (inventarioEstudio.porTiempo.get(Math.round(t*1e4)) || []).filter(({activo})=>isVisionCategoryVisible(activo.grupo)) : [];
    if (!muestras.length || !v.clientWidth || !v.videoWidth || !v.videoHeight || !v.clientHeight) {
        if (svg) svg.style.display='none';
        return;
    }
    const ns='http://www.w3.org/2000/svg';
    if (!svg) {
        svg=document.createElementNS(ns,'svg');svg.id='inventario-video-overlay';
        svg.setAttribute('viewBox','0 0 1000 1000');svg.setAttribute('preserveAspectRatio','none');
        svg.style.cssText='position:absolute;pointer-events:none;z-index:7';
        inventarioEl('video-player').append(svg);
    }
    const rect=vaCbRectVideo(v);
    Object.assign(svg.style,{display:'block',left:rect.ox+'px',top:rect.oy+'px',width:rect.vw+'px',height:rect.vh+'px'});
    const firma=muestras.map(({activo,m})=>activo.id+'@'+m.frame).join('|');
    if (svg._firma===firma) return;
    svg._firma=firma;svg.replaceChildren();
    for (const {activo,m} of muestras) {
        const line=m.linea_normalizada,shape=document.createElementNS(ns,line?'polyline':'rect');
        if (line) shape.setAttribute('points',line.map(p=>p.map(n=>n*1000).join(',')).join(' '));
        else ['x','y','width','height'].forEach((k,i)=>shape.setAttribute(k,m.bbox_xywh_normalizada[i]*1000));
        shape.setAttribute('fill','none');shape.setAttribute('stroke','#80ff99');shape.setAttribute('stroke-width','3');
        shape.setAttribute('vector-effect','non-scaling-stroke');shape.setAttribute('data-activo',activo.id);
        shape.setAttribute('aria-label',activo.descripcion);svg.append(shape);
    }
}
