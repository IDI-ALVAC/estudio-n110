'use strict';

// Exportaciones de las capas de Estudio. Las geometrías vienen de las fuentes
// del mapa, nunca de las posiciones de los símbolos (orden-mapa.js). Las
// agrupaciones de contención conservan sus observaciones, según el contrato
// de vaCbExportObservaciones; no se convierten en barreras medidas.
const STUDY_GIS_LAYERS = Object.freeze({firmes:'Firmes', marcas_viales:'Marcas Viales',
    senales:'Señalización', contencion_balizamiento:'Contención y balizamiento', contencion:'Contención', balizamiento:'Balizamiento'});

function studyLayerEntries(category) {
    if (!Object.hasOwn(STUDY_GIS_LAYERS, category)) throw new Error('Capa no admitida.');
    if (typeof isVisionCategoryVisible === 'function' && !isVisionCategoryVisible(category)) return [];
    if (category === 'contencion_balizamiento') {
        return ['contencion','balizamiento'].flatMap(layer=>studyLayerEntries(layer).map(entry=>({...entry,layer})));
    }
    const selected = [];
    const add = (layer, kind) => {
        if (!layer || layer.getVisible?.() === false) return;
        const source = layer._rawSource || layer.getSource?.();
        for (const feature of source?.getFeatures?.() || []) {
            if (feature.get('_hidden') || !feature.getGeometry?.()) continue;
            if (category === 'contencion' && feature.get('va_tramo')) {
                if (typeof vaCbExportObservaciones !== 'function') throw new Error('No se conservan las observaciones de contención.');
                for (const observation of vaCbExportObservaciones(feature)) selected.push({feature:observation, kind});
            } else selected.push({feature, kind});
        }
    };
    // Esta es la geometría visible de Firmes: los tramos originales del GPS de
    // cámara, con sus indicios y criterio. No exportar además las chinchetas.
    const firme = category === 'firmes' && typeof FIRME_TRAMOS !== 'undefined'
        && FIRME_TRAMOS.layer && FIRME_TRAMOS.features?.length
        && (typeof VIDEO === 'undefined' || FIRME_TRAMOS.video === VIDEO.currentName)
        && (typeof VISION === 'undefined' || !VISION.independent);
    if (firme) add(FIRME_TRAMOS.layer, 'firme_tramos');
    else if (typeof VISION !== 'undefined') add(VISION.layers?.[category], 'observacion');
    if (category === 'senales' && typeof SIGNS !== 'undefined') add(SIGNS.layer, 'senal_video');
    return selected;
}

function studyValidateGeometry(geometry) {
    if (!geometry || typeof geometry !== 'object') throw new Error('Falta la geometría de una observación.');
    const position = coordinates => {
        if (!Array.isArray(coordinates) || coordinates.length < 2 || coordinates.length > 3
            || !coordinates.every(Number.isFinite) || Math.abs(coordinates[0]) > 180
            || Math.abs(coordinates[1]) > 90) throw new Error('Una geometría no conserva coordenadas geográficas válidas.');
    };
    const line = (coordinates, minimum) => {
        if (!Array.isArray(coordinates) || coordinates.length < minimum) throw new Error('Una geometría está incompleta.');
        coordinates.forEach(position);
    };
    const polygon = coordinates => {
        if (!Array.isArray(coordinates) || !coordinates.length) throw new Error('Un polígono está incompleto.');
        coordinates.forEach(ring => {
            line(ring, 4);
            if (JSON.stringify(ring[0]) !== JSON.stringify(ring[ring.length - 1])) throw new Error('Un polígono no está cerrado.');
        });
    };
    const nonempty = coordinates => {
        if (!Array.isArray(coordinates) || !coordinates.length) throw new Error('Una geometría está vacía.');
        return coordinates;
    };
    switch (geometry.type) {
        case 'Point': position(geometry.coordinates); break;
        case 'MultiPoint': line(geometry.coordinates, 1); break;
        case 'LineString': line(geometry.coordinates, 2); break;
        case 'MultiLineString': nonempty(geometry.coordinates).forEach(c => line(c, 2)); break;
        case 'Polygon': polygon(geometry.coordinates); break;
        case 'MultiPolygon': nonempty(geometry.coordinates).forEach(polygon); break;
        case 'GeometryCollection': nonempty(geometry.geometries).forEach(studyValidateGeometry); break;
        default: throw new Error('Tipo de geometría no admitido para GIS.');
    }
}

function studyLayerCollection(category, entries=studyLayerEntries(category)) {
    const writer = new ol.format.GeoJSON();
    const metadata = {capa:category, nombre:STUDY_GIS_LAYERS[category],
        coordinate_reference_system:'EPSG:4326', filtros:'Selección visible de esta capa',
        position_note:'Se conservan las posiciones de las fuentes; los desplazamientos gráficos de los símbolos no se exportan.'};
    if (entries.some(item => item.kind === 'firme_tramos')) {
        // Clonar: la exportación no debe alterar el estado ni los datos del mapa.
        metadata.firme = JSON.parse(JSON.stringify(FIRME_TRAMOS.data?.metadata || {}));
    }
    const features = entries.map(({feature, kind, layer}) => {
        const record = writer.writeFeatureObject(feature, {featureProjection:'EPSG:3857', dataProjection:'EPSG:4326'});
        studyValidateGeometry(record.geometry);
        record.properties = {...record.properties, capa:layer || category};
        if (layer) record.properties.categoria = category;
        delete record.properties._hidden;
        const camera = kind === 'firme_tramos' || kind === 'senal_video'
            || record.properties.position_reference === 'video_camera';
        if (camera) {
            record.properties.position_reference = 'video_camera';
            record.properties.position_note = kind === 'firme_tramos'
                ? 'Recorrido GPS de la cámara; los indicios se asignan por tramo, sin contorno medido del deterioro.'
                : 'GPS de la cámara; no es una posición medida del elemento.';
        }
        if (kind === 'firme_tramos') {
            record.properties.source_video = FIRME_TRAMOS.data?.metadata?.video || FIRME_TRAMOS.video;
            record.properties.video_sha256 = FIRME_TRAMOS.data?.metadata?.video_sha256 || null;
        }
        // El escritor puede compartir objetos anidados de properties.
        return JSON.parse(JSON.stringify(record));
    });
    return {type:'FeatureCollection', metadata, features};
}

function studyXml(value) {
    return String(value ?? '').replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '\uFFFD')
        .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
        .replace(/[&<>"']/g, character => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&apos;'})[character]);
}

function studyKmlGeometry(geometry) {
    studyValidateGeometry(geometry);
    const coordinates = values => values.map(position => position.join(',')).join(' ');
    const simple = (tag, values) => `<${tag}><coordinates>${coordinates(values)}</coordinates></${tag}>`;
    const multi = (type, values) => '<MultiGeometry>' + values.map(value => studyKmlGeometry({type, coordinates:value})).join('') + '</MultiGeometry>';
    switch (geometry.type) {
        case 'Point': return simple('Point', [geometry.coordinates]);
        case 'LineString': return simple('LineString', geometry.coordinates);
        case 'Polygon': return '<Polygon>' + geometry.coordinates.map((ring, index) => {
            const tag = index ? 'innerBoundaryIs' : 'outerBoundaryIs';
            return `<${tag}>${simple('LinearRing', ring)}</${tag}>`;
        }).join('') + '</Polygon>';
        case 'MultiPoint': return multi('Point', geometry.coordinates);
        case 'MultiLineString': return multi('LineString', geometry.coordinates);
        case 'MultiPolygon': return multi('Polygon', geometry.coordinates);
        case 'GeometryCollection': return '<MultiGeometry>' + geometry.geometries.map(studyKmlGeometry).join('') + '</MultiGeometry>';
        default: throw new Error('Tipo de geometría no admitido para KML.');
    }
}

function studyKmlData(properties) {
    return '<ExtendedData>' + Object.entries(properties).map(([key, value]) => {
        const text = value && typeof value === 'object' ? JSON.stringify(value) : value;
        return `<Data name="${studyXml(key)}"><value>${studyXml(text)}</value></Data>`;
    }).join('') + '</ExtendedData>';
}

function studyCollectionKml(collection) {
    const placemarks = collection.features.map(feature => {
        const properties = feature.properties || {};
        const name = properties.nombre || properties.class_label || properties.class_name || properties.firme_tramo || feature.id || properties.id || collection.metadata.nombre;
        // Los atributos anidados quedan como JSON en ExtendedData; así no se
        // pierden las revisiones humanas, los tiempos ni el criterio del firme.
        return `<Placemark><name>${studyXml(name)}</name>`
            + studyKmlData({...properties, ...(feature.id !== undefined ? {feature_id:feature.id} : {})})
            + studyKmlGeometry(feature.geometry) + '</Placemark>';
    });
    return '<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document>'
        + `<name>${studyXml(collection.metadata.nombre)}</name>` + studyKmlData(collection.metadata)
        + placemarks.join('') + '</Document></kml>';
}

// Un único archivo preparado; el clic nativo puede descargarlo sin recalcular.
const STUDY_GIS_DOWNLOAD = {url:null, link:null, context:null, worker:null};

function studyGisDownloadContext() {
    return [typeof VIDEO === 'undefined' ? null : VIDEO.currentName,
        typeof VIDEO === 'undefined' ? null : VIDEO.loadGeneration,
        typeof VISION === 'undefined' ? null : VISION.generation];
}

function studyGisDownloadMatches() {
    const current = studyGisDownloadContext();
    return STUDY_GIS_DOWNLOAD.context?.every((value,index) => value === current[index]);
}

function resetStudyGisDownload() {
    STUDY_GIS_DOWNLOAD.worker?.terminate();
    if (STUDY_GIS_DOWNLOAD.url) URL.revokeObjectURL(STUDY_GIS_DOWNLOAD.url);
    STUDY_GIS_DOWNLOAD.link?.remove?.();
    Object.assign(STUDY_GIS_DOWNLOAD, {url:null,link:null,context:null,worker:null});
}

function prepareStudyGisDownload(blob, filename, format, video) {
    const url = URL.createObjectURL(blob), link = document.createElement('a');
    const labels = {geojson:'GeoJSON',kml:'KML',xlsx:'Excel',csv:'CSV',shp:'Shapefile'};
    Object.assign(link, {id:'study-gis-download',className:'f-btn secondary',href:url,
        download:filename,textContent:`Descargar ${labels[format]} · ${video}`,title:filename});
    if (link.style) link.style.cssText = 'display:block;margin-top:8px;text-align:center;overflow-wrap:anywhere';
    link.onclick = event => {
        if (!studyGisDownloadMatches()) {
            event?.preventDefault?.();resetStudyGisDownload();
            showToast('Vuelva a preparar el archivo del estudio actual.',3000);
        }
    };
    Object.assign(STUDY_GIS_DOWNLOAD, {url,link,context:studyGisDownloadContext()});
    document.getElementById('study-download-ready')?.appendChild(link);
    return link;
}

function refreshStudyExportControls() {
    if (document.getElementById('study-mark-register')?.open) renderStudyMarkRegister();
    if (STUDY_GIS_DOWNLOAD.context && !studyGisDownloadMatches()) resetStudyGisDownload();
    for (const [category, label] of Object.entries(STUDY_GIS_LAYERS)) {
        const button = document.getElementById('vision-export-' + category);
        if (!button) continue;
        try {
            const count = studyLayerEntries(category).length;
            button.disabled = !count;
            button.title = count ? `Exportar ${label}: ${count} registros` : `Active ${label} con resultados para exportar`;
        } catch (_) {
            button.disabled = true;
            button.title = 'Vuelva a cargar los resultados para exportar esta capa.';
        }
    }
}

function currentStudyMarks() {
    if (typeof VISION==='undefined' || typeof VIDEO==='undefined' || !VIDEO.currentName || VISION.independent) return [];
    const datos=typeof inventarioEstudio==='undefined'?null:inventarioEstudio.catalogo;
    if (datos?.video===VIDEO.currentName && datos.marcas.length && document.getElementById('study-mark-origin')?.value==='contraste') {
        return datos.marcas.map(m=>({contraste:m,domain:'marcas_viales',source_video:datos.video,source:datos.sha256,
            id:m.id_evidencia || m.id,class_label:m.tipo_visual,class_name:m.tipo_visual,t:m.t,frame:m.frame,
            road:m.carretera || datos.carretera || '',sentido_grabacion:datos.sentido,lon:m.camara?.lon,lat:m.camara?.lat}));
    }
    return (VISION.observations || []).filter(item=>item.domain==='marcas_viales' && item.source_video===VIDEO.currentName);
}

function studyMarkInfo(item) {
    if (item.contraste) {
        const m=item.contraste;
        return {type:m.tipo_visual,lane:m.carril ?? '',position:m.funcion_visual ?? '',cells:null,
            length:m.longitud_m ?? null,area:m.superficie_pintura_m2 ?? null,condition:m.estado_tecnico ?? '',note:m.nota ?? ''};
    }
    const raster=item.segmentation?.raster;
    const cells=item.segmentation?.schema_version===2 && raster?.encoding==='row_runs_v1' && Array.isArray(item.segmentation.components)
        ? item.segmentation.components.reduce((sum,component)=>sum+component.pixels,0) : null;
    const info={type:item.class_label || item.class_name,lane:'',position:'',cells,
        length:Number.isFinite(item.length_m) && item.length_m>0 ? item.length_m : null,
        area:Number.isFinite(item.area_m2) && item.area_m2>0 ? item.area_m2 : null,
        condition:item.evaluation_complete===true && /^(bueno|malo)$/i.test(item.state) ? item.state : ''};
    const context=item.asociacion_superficie;
    if (!context || typeof automaticVideo==='undefined' || automaticVideo?.name!==item.source_video ||
        automaticVideo.generation!==VIDEO.loadGeneration) return info;
    const row=automaticVideo.regiones?.get(item.frame);
    const checked=roadSurfaceContext(item,row,automaticVideo);
    if (!['interior','borde_compartido'].includes(checked.estado)) return info;
    info.lane=checked.regiones.map(role=>roadRegionStyles.get(role)?.[0] || role).join(' / ');
    if (checked.estado==='borde_compartido') {
        const neighbors=checked.regiones;
        if (neighbors.includes('alineado_con_camara') && neighbors.some(role=>role.startsWith('arcen_'))
            || neighbors.includes('vecino_izquierdo') && neighbors.includes('arcen_izquierdo')) info.position='Borde de calzada';
        else if (neighbors.includes('alineado_con_camara') && neighbors.includes('vecino_izquierdo')) {
            // Una separación de carriles del mismo sentido no es el eje de doble sentido.
            const directions=new Set(row.regiones.filter(r=>neighbors.includes(r.rol)).map(r=>r.sentido));
            info.position=directions.has('contrario') && directions.has('propio') ? 'Eje' : 'Separación entre carriles';
        }
    }
    return info;
}

function studyMarkSheets(items, cameraAt=()=>null) {
    const register={name:'Marcas',headers:['Carretera','Sentido','Carril','PK Inicial','PK Final','Tipo de Marca','% Desgaste','Estado Bueno/Malo'],rows:[]};
    const evidence={name:'Evidencia',headers:['Fila de Marcas','Vídeo','ID de observación','Fuente','Fotograma','Instante (s)',
        'PK cámara (km)','Identificación del PK','Posición de la marca','Celdas de pintura en máscara','SHA-256 del ráster',
        'Longitud de la fuente (m)','Área de la fuente (m²)','Referencias del modelo','Nota de contraste','PTS (s)',
        'Sentido de la grabación','SHA-256 de la foto'],rows:[]};
    const byFrame=new Map();
    for (const item of items) {
        const info=studyMarkInfo(item);
        const key=JSON.stringify([item.source_video,item.lon,item.lat,item.road]);
        const m=item.contraste;
        if (!byFrame.has(key)) byFrame.set(key,cameraAt(item));
        const camera=byFrame.get(key);
        register.rows.push([item.road || camera?.road || '',m?.sentido || '',info.lane,m?.pk_inicio_pintura_km ?? '',
            m?.pk_fin_pintura_km ?? '',info.type,m?.desgaste_pct ?? '',info.condition]);
        evidence.rows.push([register.rows.length+1,item.source_video,item.id,item.source,item.frame,item.t,
            m?.camara?.pk_km ?? m?.pk_camara_km ?? camera?.pk,m?.camara?.origen || camera?.source,info.position,
            info.cells,item.segmentation?.raster?.sha256,info.length,info.area,
            (m?.vinculos || m?.observaciones || []).map(v=>v.id).join(', '),info.note,m?.pts_s,item.sentido_grabacion,m?.imagen_sha256]);
    }
    return [register,evidence];
}

function studyMarkCamera(item) {
    if (item.contraste?.camara && Number.isFinite(item.contraste.camara.pk_km)) {
        const eje=!item.road && typeof pkAtCoord==='function' && visionHasPosition(item)
            ? pkAtCoord(ol.proj.fromLonLat([item.lon,item.lat])):null;
        return {pk:item.contraste.camara.pk_km,source:item.contraste.camara.origen,road:item.road ||
            (eje && Math.abs(eje.pk-item.contraste.camara.pk_km)<0.05 ? eje.road : '')};
    }
    if (typeof pkAtCoord!=='function' || !visionHasPosition(item)) return null;
    return pkAtCoord(ol.proj.fromLonLat([item.lon,item.lat]));
}

function renderStudyMarkRegister() {
    const panel=document.getElementById('study-mark-register');
    if (!panel?.open) return;
    const datos=typeof inventarioEstudio==='undefined'?null:inventarioEstudio.catalogo;
    const origin=document.getElementById('study-mark-origin');
    if (origin) {
        origin.options[0].disabled=!datos?.marcas?.length;
        if (origin.options[0].disabled) origin.value='modelo';
        else if (origin._catalogo!==datos) origin.value='contraste';
        origin._catalogo=datos;
    }
    const cruce=document.getElementById('study-mark-crossing');
    if (cruce) {
        const relation=datos?.cruce_adelantamiento;
        cruce.textContent=typeof relation==='string' ? relation : relation?.descripcion || relation?.conclusion || relation?.nota || '';
    }
    const items=currentStudyMarks(), types=document.getElementById('study-mark-class');
    const observations=document.getElementById('study-mark-observation');
    if (!types || !observations) return;
    const previous=types.value, selected=observations.value;
    const classes=new Map();
    for (const item of items) {
        const label=item.class_label || item.class_name;
        classes.set(label,(classes.get(label)||0)+1);
    }
    types.replaceChildren(new Option('Todos los tipos',''),...Array.from(classes,([label,count])=>new Option(label+' ('+count+')',label)));
    types.value=classes.has(previous)?previous:'';
    const chosen=items.filter(item=>!types.value || (item.class_label || item.class_name)===types.value);
    const fragment=document.createDocumentFragment();
    for (const item of chosen) fragment.append(new Option((Number.isFinite(item.t)?item.t.toFixed(2)+' s · ':'')+
        (item.class_label || item.class_name)+' · '+item.id,item.id));
    observations.replaceChildren(fragment);
    if (chosen.some(item=>item.id===selected)) observations.value=selected;
    document.getElementById('study-mark-counts').textContent=items.length
        ? items.length+' observaciones por fotograma. Una marca puede aparecer en varios fotogramas. Los campos pendientes quedan vacíos en el Excel.'
        : 'Este vídeo carece de observaciones de marcas cargadas.';
    document.getElementById('study-mark-excel').disabled=!chosen.length;
    renderStudyMarkDetail();
}

function selectedStudyMark() {
    const id=document.getElementById('study-mark-observation')?.value;
    return currentStudyMarks().find(item=>item.id===id);
}

function renderStudyMarkDetail() {
    const item=selectedStudyMark(), detail=document.getElementById('study-mark-detail');
    document.getElementById('study-mark-seek').disabled=!Number.isFinite(item?.t);
    const photo=document.getElementById('study-mark-photo');
    if (photo) {
        photo.hidden=!item?.contraste?.imagen_sha256;
        if (photo.hidden) photo.removeAttribute('href');
        else photo.href='/api/inventario-va-imagen?'+new URLSearchParams({file:item.source_video,id:item.contraste.imagen_sha256});
    }
    if (!item) { detail.textContent='';return; }
    const info=studyMarkInfo(item), camera=studyMarkCamera(item);
    detail.textContent=[camera && (camera.road || '')+' · PK de cámara '+camera.pk.toFixed(3),
        info.position || 'Eje o borde sin determinar',info.lane,info.cells!==null && info.cells+' celdas de pintura en la máscara',
        info.length!==null && info.length+' m según la fuente', info.area!==null && info.area+' m² según la fuente',
        !info.length && !info.area && 'Sin medición métrica de la marca', info.condition || 'Estado sin evaluar',info.note].filter(Boolean).join(' · ');
}

function seekStudyMark() {
    const item=selectedStudyMark();
    if (!Number.isFinite(item?.t)) return;
    toggleStudyVideo(true);
    seekStudyVideo(item.t);
}

function downloadStudyMarkRegister() {
    const type=document.getElementById('study-mark-class').value;
    const items=currentStudyMarks().filter(item=>!type || (item.class_label || item.class_name)===type);
    if (!items.length) return;
    try {
        const blob=new Blob([studySheetsXlsx(studyMarkSheets(items,studyMarkCamera))],
            {type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
        resetStudyGisDownload();
        const name=VIDEO.currentName.split(/[\\/]/).pop().replace(/\.[^.]*$/,'');
        const link=prepareStudyGisDownload(blob,'Inventario de marcas - '+name+'.xlsx','xlsx',name);
        link.click();
    } catch (error) {showToast(error.message,5000);}
}

function chooseStudyExport(category) {
    const picker = document.getElementById('study-export-picker');
    const button = document.getElementById('vision-export-' + category);
    if (!picker || picker.open || !button || button.disabled) return;
    picker.dataset.category = category;
    picker._studyContext = studyGisDownloadContext();
    document.getElementById('study-export-title').textContent = 'Descargar ' + STUDY_GIS_LAYERS[category];
    picker.showModal();
    document.getElementById('study-gis-format').focus();
}

function confirmStudyExport(event) {
    event.preventDefault();
    const picker = document.getElementById('study-export-picker');
    if (!picker?.open) return;
    picker.close();
    const category = picker.dataset.category;
    const current = studyGisDownloadContext();
    if (!picker._studyContext.every((value, i) => value === current[i]) ||
            document.getElementById('vision-export-' + category)?.disabled) {
        showToast('La selección ha cambiado. Vuelve a pulsar la descarga de la categoría.', 3500);
        return;
    }
    exportStudyLayer(category);
}

function exportStudyLayer(category) {
    resetStudyGisDownload();
    try {
        const format = document.getElementById('study-gis-format')?.value || 'geojson';
        if (!['geojson', 'kml', 'csv', 'xlsx', 'shp'].includes(format)) throw new Error('Formato GIS no admitido.');
        const entries = studyLayerEntries(category);
        if (!entries.length) throw new Error('Active la capa con resultados que desea exportar.');
        const sourceVideos = entries.map(({feature,kind}) => kind === 'firme_tramos'
            ? FIRME_TRAMOS.data?.metadata?.video || FIRME_TRAMOS.video : feature.get('source_video'));
        const videoNames = new Set(sourceVideos.filter(Boolean));
        const video = videoNames.size === 1 && sourceVideos.every(value => typeof value === 'string' && value.length)
            ? String([...videoNames][0]).split(/[\\/]/).pop().replace(/\.[^.]*$/, '') : 'estudio';
        const suffix = video.replace(/[^\p{L}\p{N}_.-]/gu, '_').slice(0, 100) || 'estudio';
        // El módulo local de formatos se comparte con la entrega portátil.
        // Mantener GeoJSON/KML disponibles también para consumidores antiguos.
        const offerFile = payload => {
            const blob = new Blob([payload.data], {type:payload.mime});
            if (blob.size > 128 * 1024 * 1024) throw new Error('La exportación supera 128 MB. Reduzca la selección.');
            const link = prepareStudyGisDownload(blob,`capa-${category}-${suffix}.${payload.extension}`,format,video);
            if (typeof navigator === 'undefined' || !navigator.userActivation || navigator.userActivation.isActive) {
                try { link.click(); } catch (_) { /* El enlace preparado conserva el archivo. */ }
            }
            showToast('Archivo listo. Puede descargarlo desde el enlace.', 3500);
        };
        if (format === 'xlsx' && entries.length >= 100 && typeof Worker === 'function') {
            const worker = new Worker('study-export-formats.js');
            Object.assign(STUDY_GIS_DOWNLOAD,{worker,context:studyGisDownloadContext()});
            const finish = (payload, error) => {
                if (STUDY_GIS_DOWNLOAD.worker !== worker) return;
                if (!studyGisDownloadMatches()) { resetStudyGisDownload(); return; }
                resetStudyGisDownload();
                try {
                    if (error) throw new Error(error);
                    offerFile(payload);
                } catch (failure) { showToast(failure.message,5000); }
                refreshStudyExportControls();
            };
            let cursor = 0;
            const sendNext = () => {
                if (STUDY_GIS_DOWNLOAD.worker !== worker) return;
                if (!studyGisDownloadMatches()) { resetStudyGisDownload(); return; }
                try {
                    const slice = entries.slice(cursor,cursor+32);
                    cursor += slice.length;
                    const collection = studyLayerCollection(category,slice);
                    worker.postMessage({collection,last:cursor === entries.length});
                } catch (error) { finish(null,error.message); }
            };
            worker.onmessage = ({data}) => data.next ? sendNext() : finish(data,data.error);
            worker.onerror = () => finish(null,'No se pudo preparar el Excel.');
            setTimeout(sendNext,0);
            showToast('Preparando el Excel…',3500);
            return true;
        }
        const collection = studyLayerCollection(category,entries);
        const payload = typeof studyLayerExportPayload === 'function' ? studyLayerExportPayload(collection, format)
            : format === 'geojson' ? {data:JSON.stringify(collection),mime:'application/geo+json;charset=utf-8',extension:'geojson'}
            : format === 'kml' ? {data:studyCollectionKml(collection),mime:'application/vnd.google-earth.kml+xml;charset=utf-8',extension:'kml'}
            : null;
        if (!payload) throw new Error('No se han cargado los formatos de exportación. Vuelva a abrir la plataforma.');
        offerFile(payload);
        return true;
    } catch (error) {
        resetStudyGisDownload();
        showToast(error.message || 'No se pudo exportar esta capa.', 5000);
        return false;
    } finally { refreshStudyExportControls(); }
}

if (typeof document !== 'undefined') document.addEventListener('DOMContentLoaded', refreshStudyExportControls);

if (typeof window !== 'undefined') window.addEventListener('pagehide', resetStudyGisDownload);
