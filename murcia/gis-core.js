/**
 * GeoCoex GIS — gis-core.js v2.0
 * Motor cartográfico · OpenLayers 9
 * Inspirado en: SIGCAR, SmartRoads/ITERNOVA, SIGMAVIAL, Visor DGT
 */
'use strict';

// ═══════════════════════════════════════════
// CONFIGURACIÓN
// ═══════════════════════════════════════════
const CFG = {
    center:    [-3.7, 40.4],
    zoom:      6,
    geoserver: 'http://f615c9f.online-server.cloud:8080/geoserver',
    workspace: 'coex',
    wms: {
        pnoa:     'https://www.ign.es/wms-inspire/pnoa-ma',
        ign:      'https://www.ign.es/wms-inspire/ign-base',
        mtn:      'https://www.ign.es/wms-inspire/mapa-raster',
        transportes: 'https://servicios.idee.es/wms-inspire/transportes',
        catastro: 'https://ovc.catastro.meh.es/Cartografia/WMS/ServidorWMS.aspx',
        dgt:      'https://nap.dgt.es/wms',
    }
};

// ═══════════════════════════════════════════
// DATOS DE EJEMPLO PARA CAPAS AUXILIARES
// La red de carreteras y los hitos kilometricos se cargan desde APIs locales
// alimentadas con las MDB del proyecto y servicios oficiales del IGN.
// ═══════════════════════════════════════════
const DATA = {
    senales: { type:'FeatureCollection', features:[
        { type:'Feature', geometry:{ type:'Point', coordinates:[-2.3,42.41] },  properties:{ tipo:'R-301', descripcion:'Velocidad máxima 100', pk:35,  carretera:'A-12', margen:'CD', estado:'Bueno',   instalacion:'2019-03-10' } },
        { type:'Feature', geometry:{ type:'Point', coordinates:[-2.0,42.37] },  properties:{ tipo:'P-1a', descripcion:'Curva peligrosa',      pk:62,  carretera:'A-12', margen:'CI', estado:'Regular', instalacion:'2017-06-20' } },
        { type:'Feature', geometry:{ type:'Point', coordinates:[-1.85,42.35] }, properties:{ tipo:'S-13', descripcion:'Área de servicio',      pk:74,  carretera:'A-12', margen:'CD', estado:'Bueno',   instalacion:'2020-11-05' } },
        { type:'Feature', geometry:{ type:'Point', coordinates:[-1.6,42.31] },  properties:{ tipo:'R-101', descripcion:'Ceda el paso',         pk:98,  carretera:'A-12', margen:'CI', estado:'Malo',    instalacion:'2015-04-18' } },
        { type:'Feature', geometry:{ type:'Point', coordinates:[-2.7,42.44] },  properties:{ tipo:'R-401', descripcion:'Dirección prohibida',   pk:8,   carretera:'A-12', margen:'CD', estado:'Bueno',   instalacion:'2021-09-30' } },
    ]},
    guardavias: { type:'FeatureCollection', features:[
        { type:'Feature', geometry:{ type:'LineString', coordinates:[[-2.45,42.425],[-2.38,42.42]] }, properties:{ tipo:'Bionda simple', longitud_m:600, pk_inicio:23.5, pk_fin:24.1, carretera:'A-12', margen:'CI', estado:'Bueno'   } },
        { type:'Feature', geometry:{ type:'LineString', coordinates:[[-1.95,42.375],[-1.87,42.37]] }, properties:{ tipo:'Bionda doble',  longitud_m:800, pk_inicio:63.0, pk_fin:63.8, carretera:'A-12', margen:'CD', estado:'Regular' } },
        { type:'Feature', geometry:{ type:'LineString', coordinates:[[-1.5,42.295],[-1.42,42.29]] },  properties:{ tipo:'New Jersey',    longitud_m:400, pk_inicio:105,  pk_fin:105.4,carretera:'A-12', margen:'CI', estado:'Bueno'   } },
    ]},
};

// ═══════════════════════════════════════════
// ESTADO
// ═══════════════════════════════════════════
let map, popupOverlay, ctxCoord;
let activeTool = 'identify';
let layers = {};
let measureDraw = null, measureLayer = null, measureTooltips = [];
let notesDraw = null;
let selectionBox = null;
let resultsOpen = false;
let lastClickCoord = null;
let activeFilters = {};
const APP_STATE = {
    catalog: null,
    markerpostsLoaded: false,
};

const PROP_LABELS = {
    nombre:'Nombre', carretera:'Carretera', pk:'PK', pk_inicio:'PK inicio', pk_fin:'PK fin',
    margen:'Margen', longitud_km:'Longitud (km)', longitud_m:'Longitud (m)',
    tipo:'Tipo', estado:'Estado', descripcion:'Descripción', instalacion:'Fecha instalación',
    fecha:'Fecha', hora:'Hora', muertos:'Muertos', heridos_graves:'Heridos graves',
    heridos_leves:'Heridos leves', condiciones:'Condiciones', altitud_m:'Altitud (m)',
    num:'Nº', motivo:'Motivo', concesion:'Concesión', id:'ID',
    // Ficha de señal del vídeo (21/10/2026): el estado es APARENTE y el p.k. es
    // el de la posición del vehículo, no el de la señal.
    estado_aparente:'Estado aparente', pk_vehiculo:'p.k. del vehículo', tipo_y_cifra:'Tipo y cifra'
};

// ═══════════════════════════════════════════
// INIT
// ═══════════════════════════════════════════
document.addEventListener('DOMContentLoaded', () => {
    initMap();
    initSidebar();
    initMeasure();
    initContextMenu();
    initKeyboardShortcuts();
    initSearchInput();
    restoreFromURL();
    updateLayerCounts();
    loadOfficialRoadData();
    showToast('GeoCoex GIS listo', 2500);
});

function isolateMapPopupPointers(popup) {
    if (popup._mapPointersIsolated) return;
    popup._mapPointersIsolated = true;
    const starts = new Set();
    // OpenLayers escucha pointerup en document y conserva el último pointerdown
    // del mapa. Soltar un botón de la ficha no debe reutilizar ese gesto y
    // convertir el siguiente clic en un doble clic de zoom.
    document.addEventListener('pointerdown', event => starts.delete(event.pointerId), true);
    popup.addEventListener('pointerdown', event => {
        starts.add(event.pointerId);
        event.stopPropagation();
    });
    for (const type of ['pointerup', 'pointercancel']) {
        popup.addEventListener(type, event => {
            if (starts.delete(event.pointerId)) event.stopPropagation();
        });
        document.addEventListener(type, event => {
            // También si el usuario pulsa en la ficha y suelta fuera de ella.
            if (!popup.contains(event.target) && starts.delete(event.pointerId)) event.stopPropagation();
        }, true);
    }
    // Un arrastre iniciado en el mapa sí entrega su pointerup a OpenLayers,
    // aunque termine sobre la ficha. No se cancela el clic nativo del botón.
}

function initMap() {
    // ── Popup ──
    const popupEl = document.getElementById('popup');
    isolateMapPopupPointers(popupEl);
    popupOverlay = new ol.Overlay({
        element: popupEl,
        autoPan: { animation: { duration: 200 } },
        positioning: 'bottom-center',
        offset: [0, -6]
    });

    // ── Capas base ──
    layers.osm = baseTile(new ol.source.OSM(), true);
    layers.pnoa = baseTile(new ol.source.TileWMS({
        url: CFG.wms.pnoa,
        params: { LAYERS:'OI.OrthoimageCoverage', FORMAT:'image/jpeg', VERSION:'1.3.0' },
        attributions: '© IGN España'
    }), false);
    layers.ign = baseTile(new ol.source.TileWMS({
        url: CFG.wms.ign,
        params: { LAYERS:'IGNBaseOrto', FORMAT:'image/png', VERSION:'1.3.0' },
        attributions: '© IGN España'
    }), false);
    layers.topo = baseTile(new ol.source.TileWMS({
        url: CFG.wms.mtn,
        params: { LAYERS:'mtn_rasterizado', FORMAT:'image/png', VERSION:'1.3.0' },
        attributions: '© IGN España'
    }), false);

    // ── Overlay capas WMS ──
    layers.catastro = wmsOverlay(CFG.wms.catastro, 'Catastro', 2, 0.7, 14);
    layers.trafico = wmsOverlay(CFG.wms.dgt, 'IMD_2022', 3, 0.8);

    // ── Capas vectoriales ──
    layers.trazado    = wmsOverlay(CFG.wms.transportes, 'TN.RoadTransportNetwork.RoadLink', 5, 0.9, 5);
    layers.hitos      = emptyVectorLayer(styleHito, 6);
    layers.senales    = emptyVectorLayer(styleSenal, 6);
    layers.inventario = emptyVectorLayer(styleInventario, 6);
    layers.guardavias = vectorLayer(DATA.guardavias, styleLinea('#9b59b6', 4), 5);
    for (const [name, cfg] of Object.entries(COEX_CFG)) {
        layers[name] = emptyVectorLayer(coexClusterStyle(cfg.color), cfg.z);
    }
    layers.waze       = emptyVectorLayer(styleWaze, 8);   // Waze for Cities (carga bajo demanda)

    // Capa de notas (dibujo del usuario)
    layers.notas = new ol.layer.Vector({
        source: new ol.source.Vector(),
        style: styleNota,
        zIndex: 99
    });

    // Todas ocultas excepto trazado y notas
    Object.keys(layers).forEach(k => {
        if (!['osm','pnoa','ign','topo','notas','trazado'].includes(k)) layers[k].setVisible(false);
    });

    // ── Mapa ──
    map = new ol.Map({
        target: 'map',
        overlays: [popupOverlay],
        controls: ol.control.defaults.defaults({ zoom:false, attribution:true, rotate:false }).extend([
            new ol.control.Zoom(),
            new ol.control.ScaleLine({ units:'metric' }),
            new ol.control.OverviewMap({
                collapsed: true,
                layers: [new ol.layer.Tile({ source: new ol.source.OSM() })]
            })
        ]),
        layers: Object.values(layers),
        view: new ol.View({
            center: ol.proj.fromLonLat(CFG.center),
            zoom: CFG.zoom, minZoom: 5, maxZoom: 21
        })
    });

    // ── Eventos ──
    map.on('pointermove', onPointerMove);
    map.on('singleclick',  onMapClick);
    map.getViewport().addEventListener('contextmenu', onRightClick);
    map.getView().on('change:resolution', updateStatusBar);
    map.getView().on('change:center', saveToURL);
    map.getView().on('change:resolution', saveToURL);
    map.on('loadstart', () => showLoading(true));
    map.on('loadend',   () => showLoading(false));

    loadCoexLayers();
    updateStatusBar();
    updateActiveLayerCount();
}

// ═══════════════════════════════════════════
// CONSTRUCTORES DE CAPAS
// ═══════════════════════════════════════════
function baseTile(source, visible) {
    const layer = new ol.layer.Tile({ source, visible, zIndex:0 });
    source.on('tileloaderror', () => layer.set('baseTileError', true, true));
    return layer;
}
function wmsOverlay(url, layers, zIdx, opacity=1, minZoom=0) {
    return new ol.layer.Tile({
        source: new ol.source.TileWMS({
            url, params:{ LAYERS:layers, FORMAT:'image/png', TRANSPARENT:'true', VERSION:'1.1.1' },
            crossOrigin:'anonymous'
        }),
        visible: false, opacity, zIndex: zIdx, minZoom
    });
}
function vectorLayer(geojson, style, zIdx) {
    const feats = new ol.format.GeoJSON().readFeatures(geojson, {
        featureProjection:'EPSG:3857', dataProjection:'EPSG:4326'
    });
    return new ol.layer.Vector({
        source: new ol.source.Vector({ features: feats }),
        style, zIndex: zIdx, visible: false
    });
}

function emptyVectorLayer(style, zIdx) {
    return new ol.layer.Vector({
        source: new ol.source.Vector(),
        style, zIndex: zIdx, visible: false
    });
}

let apiSessionPromise = null;
async function authorizedUrl(url) {
    if (!apiSessionPromise) {
        apiSessionPromise = fetch('/api/session', { cache:'no-store' })
            .then(async r => {
                if (!r.ok) throw new Error('No se pudo autorizar la sesión local.');
                const data = await r.json();
                if (!data.token) throw new Error('La sesión no contiene autorización.');
                return data.token;
            }).catch(error => { apiSessionPromise = null; throw error; });
    }
    const target = new URL(url, window.location.href);
    if (target.origin !== window.location.origin) throw new Error('Operación fuera de la Plataforma.');
    target.searchParams.set('token', await apiSessionPromise);
    return target.pathname + target.search;
}

async function apiFetch(url, options = {}) {
    if (options.signal?.aborted) throw new DOMException('Operación cancelada.', 'AbortError');
    const protectedPaths = new Set(['/api/launch-plugin',
        '/api/detect-video-stream', '/api/transcribe-stream', '/api/gemelo-stream', '/api/gemelo-metrics', '/api/report', '/api/vision-analysis-stream', '/api/audio-export','/api/automatic-video-stream']);
    const path = new URL(url, window.location.href).pathname;
    const target = protectedPaths.has(path) || (options.method || 'GET').toUpperCase() !== 'GET'
        ? await authorizedUrl(url) : url;
    if (options.signal?.aborted) throw new DOMException('Operación cancelada.', 'AbortError');
    return fetch(target, { cache:'no-store', ...options });
}

async function fetchJson(url) {
    const resp = await apiFetch(url);
    if (!resp.ok) throw new Error(`HTTP ${resp.status} en ${url}`);
    return resp.json();
}

async function loadOfficialRoadData() {
    showLoading(true, 'Cargando datos oficiales...');
    try {
        const [catalog, markerposts] = await Promise.all([
            fetchJson('/api/catalog'),
            fetchJson('/api/markerposts')
        ]);

        APP_STATE.catalog = catalog;
        hydrateRoadCatalog(catalog);
        hydrateMarkerposts(markerposts);
        populateKnownRoads();
        updateLayerCounts();
        updateActiveLayerCount();
        loadRealInventory();   // señalización + inventario reales (por PK)

        if (catalog.unresolved_roads?.length) {
            showToast(`Datos oficiales cargados con ${catalog.unresolved_roads.length} carretera(s) pendiente(s) de resolver`, 4500);
        } else if (catalog.road_count || markerposts.features?.length) {
            showToast(`Carreteras en el catálogo: ${catalog.road_count || 0} · Hitos disponibles: ${markerposts.features?.length || 0}`, 2500);
        } else {
            showToast('Sin catálogo o hitos locales; el Estudio usa sus ejes y GPS disponibles.', 4000);
        }
    } catch (err) {
        console.error(err);
        showToast('No se pudieron cargar los datos oficiales', 4500);
    } finally {
        showLoading(false);
    }
}

function populateRoadSelect(selectId, roads, emptyLabel) {
    const select = document.getElementById(selectId);
    if (!select) return;

    select.innerHTML = '';
    const baseOption = document.createElement('option');
    baseOption.value = '';
    baseOption.textContent = emptyLabel;
    select.appendChild(baseOption);

    roads.forEach(road => {
        const opt = document.createElement('option');
        opt.value = road;
        opt.textContent = road;
        select.appendChild(opt);
    });
}

function hydrateRoadCatalog(catalog) {
    const roads = (catalog?.roads || [])
        .map(r => r.name)
        .filter(Boolean)
        .sort((a, b) => a.localeCompare(b, 'es'));

    populateRoadSelect('f-acc-carretera', roads, 'Todas');
}

function hydrateMarkerposts(collection) {
    const source = layers.hitos.getSource();
    const features = new ol.format.GeoJSON().readFeatures(collection, {
        featureProjection:'EPSG:3857', dataProjection:'EPSG:4326'
    });
    source.clear(true);
    source.addFeatures(features);
    APP_STATE.markerpostsLoaded = true;

    const roads = [...new Set(
        features
            .map(feature => feature.get('carretera'))
            .filter(Boolean)
    )].sort((a, b) => a.localeCompare(b, 'es'));
    populateRoadSelect('pk-carretera', roads, '— Selecciona —');

    if (!window.location.hash && features.length) {
        map.getView().fit(source.getExtent(), { padding:[60,60,60,60], maxZoom:7, duration:400 });
    }
}

// ═══════════════════════════════════════════
// ESTILOS
// ═══════════════════════════════════════════
function styleLinea(color, width) {
    return new ol.style.Style({ stroke: new ol.style.Stroke({ color, width }) });
}

function stylePunto(color, radius) {
    return new ol.style.Style({
        image: new ol.style.Circle({
            radius,
            fill: new ol.style.Fill({ color: color + 'cc' }),
            stroke: new ol.style.Stroke({ color, width: 2 })
        })
    });
}

function styleHito(feature) {
    const p = feature.getProperties();
    return new ol.style.Style({
        image: new ol.style.RegularShape({
            points: 3, radius: 8,
            fill: new ol.style.Fill({ color: '#1abc9c' }),
            stroke: new ol.style.Stroke({ color: '#0e8c6e', width: 1.5 }),
            angle: 0
        }),
        text: new ol.style.Text({
            text: `${p.pk}`,
            font: 'bold 9px sans-serif',
            offsetY: 14,
            fill: new ol.style.Fill({ color: '#1abc9c' }),
            stroke: new ol.style.Stroke({ color: '#000', width: 3 })
        })
    });
}

function styleSenal(feature) {
    const estado = feature.get('estado');
    const colors = { Bueno:'#2ecc71', Regular:'#f39c12', Malo:'#e74c3c' };
    const c = colors[estado] || '#3498db';
    return new ol.style.Style({
        image: new ol.style.RegularShape({
            points: 8, radius: 8,
            fill: new ol.style.Fill({ color: c + 'cc' }),
            stroke: new ol.style.Stroke({ color: c, width: 2 })
        }),
        text: new ol.style.Text({
            text: '▲',
            font: 'bold 10px sans-serif',
            fill: new ol.style.Fill({ color: '#fff' })
        })
    });
}

function styleAccidente(feature) {
    const p = feature.getProperties();
    let color = '#2ecc71', radius = 9, label = '';
    if (p.muertos >= 1) { color = '#1a1a1a'; radius = 13; label = '☠'; }
    else if (p.heridos_graves >= 1) { color = '#e74c3c'; radius = 11; label = '!'; }
    else if (p.heridos_leves >= 1)  { color = '#f39c12'; radius = 10; label = '·'; }
    return new ol.style.Style({
        image: new ol.style.Circle({
            radius,
            fill: new ol.style.Fill({ color: color + 'bb' }),
            stroke: new ol.style.Stroke({ color, width: 2.5 })
        }),
        text: new ol.style.Text({
            text: label,
            font: 'bold 11px sans-serif',
            fill: new ol.style.Fill({ color: '#fff' }),
            stroke: new ol.style.Stroke({ color: '#000', width: 2 })
        })
    });
}

function styleNota(feature) {
    const geomType = feature.getGeometry().getType();
    const label = feature.get('label') || '';
    if (geomType === 'Point') {
        return new ol.style.Style({
            image: new ol.style.Circle({
                radius: 10,
                fill: new ol.style.Fill({ color: '#00e5b0bb' }),
                stroke: new ol.style.Stroke({ color: '#00e5b0', width: 2 })
            }),
            text: label ? new ol.style.Text({
                text: label, font: 'bold 10px sans-serif', offsetY: -16,
                fill: new ol.style.Fill({ color: '#00e5b0' }),
                stroke: new ol.style.Stroke({ color: '#000', width: 3 })
            }) : null
        });
    }
    return new ol.style.Style({
        stroke: new ol.style.Stroke({ color: '#00e5b0', width: 2, lineDash: [5,3] }),
        fill: new ol.style.Fill({ color: 'rgba(0,229,176,0.08)' })
    });
}

// ═══════════════════════════════════════════
// EVENTOS DEL MAPA
// ═══════════════════════════════════════════
function onPointerMove(evt) {
    const ll = ol.proj.toLonLat(evt.coordinate);
    document.getElementById('coords-bar').textContent =
        `Lon ${ll[0].toFixed(5)}  Lat ${ll[1].toFixed(5)}`;
    map.getTargetElement().style.cursor =
        (activeTool === 'identify' && map.hasFeatureAtPixel(evt.pixel, { hitTolerance:6 })) ? 'pointer' : '';
}

function onMapClick(evt) {
    lastClickCoord = evt.coordinate;

    // actualizar campos GPS→PK
    const ll = ol.proj.toLonLat(evt.coordinate);
    document.getElementById('gps-lon').value = ll[0].toFixed(6);
    document.getElementById('gps-lat').value = ll[1].toFixed(6);

    if (activeTool !== 'identify' && activeTool !== 'selectBox') return;
    closePopup();

    if (activeTool === 'identify' && document.getElementById('gem-map-legend')?._owner?.id === 'study-station-map'
            && gemMapSelectAt(evt.pixel)) return;

    const hits = [];
    map.forEachFeatureAtPixel(evt.pixel, (f, l) => {
        if ([layers.notas, measureLayer, VIDEO.layers.full, VIDEO.layers.done, VIDEO.layers.car, GEM_MAP_LAYER, GEM_SELECTION_LAYER].includes(l)) return;
        const members = f.get('features') || [f];
        members.filter(member => !member.get('_hidden')).forEach(member => hits.push({ feature: member, layer: l, clusterCount: members.length }));
    }, { hitTolerance: 8 });

    if (hits.length === 0) {
        if (activeTool === 'identify' && gemMapSelectAt(evt.pixel)) return;
        clearResults();
        seekVideoAtMapCoordinate(evt.coordinate, evt.pixel);
        return;
    }

    // Una frase sigue siendo seleccionable sobre la banda de firme.
    // Si el mosaico tapa la banda, se abre la ficha que incluye su tira cenital.
    const primero = hits.find(hit => hit.feature.get('_seg') !== undefined)
        || (hits[0].feature.get('cenital_frame') !== undefined
            ? hits.find(hit => hit.feature.get('firme_tramo')) || hits[0] : hits[0]);
    if (primero !== hits[0]) hits.splice(0, 0, hits.splice(hits.indexOf(primero), 1)[0]);
    const { feature } = hits[0];
    // El clic puede caer sobre un símbolo separado decenas de píxeles. Solo
    // sirve de anclaje de la ficha; las acciones usan la posición del dato.
    const referenceCoord = featureReferenceCoordinate(feature);
    setMapCoordinateReference(referenceCoord);
    // Insignia de elementos agrupados (por debajo de z16, orden-mapa.js): acercar.
    if (feature.get('orden_grupo') && typeof ordenMapaAbrirGrupo === 'function') {
        ordenMapaAbrirGrupo(feature);
        return;
    }
    if (feature.get('cenital_frame') !== undefined && typeof showCenitalFrame === 'function') {
        selectCenitalFrame(feature.get('cenital_frame'), {coordinate:evt.coordinate, pixel:evt.pixel});
        return;
    }
    // Tramo de firme de 100 m (firme-tramos.js): ficha con tira cenital y vídeo.
    if (feature.get('firme_tramo') && typeof showFirmeTramo === 'function') {
        showFirmeTramo(feature.get('firme_tramo'));
        seekVideoAtMapCoordinate(evt.coordinate, evt.pixel);
        return;
    }
    // Tramo de contención (contencion-balizamiento.js): ficha con la foto de su detección de más confianza.
    if (feature.get('inventario_contrastado_id') && typeof abrirActivoInventario==='function') {
        abrirActivoInventario(feature.get('inventario_contrastado_id'));
        return;
    }
    if (feature.get('va_tramo') && typeof showContencionTramo === 'function' && showContencionTramo(feature, evt.coordinate)) return;
    APP_STATE.selectedFeature = feature;
    const props = { ...feature.getProperties() };
    delete props.geometry;
    if (typeof isStudyDetection === 'function' && isStudyDetection(props)) {
        if (!props.pk && referenceCoord) { try { feature.set('pk',pkLabel(referenceCoord)); } catch (_) {} }
        showDetectionEvidence(feature,evt.coordinate);
        populateResults(hits);
        return;
    }
    if (hits[0].layer === SIGNS.layer && Number.isFinite(Number(props.t))) {
        seekStudyVideo(Number(props.t));
    } else if (props._seg !== undefined) {
        gotoSegment(Number(props._seg));
    }
    if (hits[0].layer === SIGNS.layer) {
        // Ficha de señal: tipo legible y sin el id interno. El pictograma puede
        // ir separado del punto para que no se pisen: el p.k. es el del GPS de
        // la cámara (geometría), no el del sitio donde se ha pulsado.
        signPopupProps(props, referenceCoord);
    }
    // Correlación con el PK: se calcula contra los hitos de la carretera y se
    // añade a la ficha si el elemento no traía ya el suyo. Es el dato que
    // convierte «una señal en un mapa» en «una señal en un punto kilométrico».
    if (!props.pk && hits[0].layer !== SIGNS.layer && referenceCoord) {
        try {
            const et = pkLabel(referenceCoord);
            if (et) props.pk = et;
        } catch (e) {}
    }
    const isAccident = hits[0].layer === layers.accidentes;
    const title = isAccident ? 'Accidente ' + (props.id ?? props.Id ?? '') : props.nombre || props.num || props.tipo || props.id || 'Elemento';

    // Acciones según tipo
    const actions = buildPopupActions(props, referenceCoord, feature);
    const signPhoto = hits[0].layer === SIGNS.layer && typeof signPopupBody === 'function';
    const body = signPhoto ? signPopupBody(feature, props)
        : isAccident && typeof studyAccidentBody === 'function' ? studyAccidentBody(feature, props) : renderProps(props);
    showPopup(evt.coordinate, title, body, actions);
    if (signPhoto) bindSignPopupPhoto(feature);
    if (typeof syncPnoaAccidentSelection === 'function') void syncPnoaAccidentSelection(feature);
    if (activeTool === 'identify' && layers.accidentes && hits[0].layer === layers.accidentes) gemMapSelectAccident(hits);

    // Rellenar panel resultados
    populateResults(hits);
}

function onRightClick(e) {
    e.preventDefault();
    const pixel = map.getEventPixel(e);
    ctxCoord = map.getCoordinateFromPixel(pixel);
    const menu = document.getElementById('ctx-menu');
    menu.style.display = 'block';
    menu.style.left = e.clientX + 'px';
    menu.style.top  = e.clientY + 'px';
}

document.addEventListener('click', () => {
    document.getElementById('ctx-menu').style.display = 'none';
});

function ctxAction(action) {
    const ll = ol.proj.toLonLat(ctxCoord);
    if (action === 'zoom-in')   map.getView().animate({ zoom: map.getView().getZoom()+1, center: ctxCoord, duration:400 });
    if (action === 'zoom-out')  map.getView().animate({ zoom: map.getView().getZoom()-1, center: ctxCoord, duration:400 });
    if (action === 'street-view') openStreetViewAt(ll[1], ll[0]);
    if (action === 'copy-coords') {
        navigator.clipboard.writeText(`${ll[1].toFixed(6)}, ${ll[0].toFixed(6)}`);
        showToast('Coordenadas copiadas', 2000);
    }
    if (action === 'add-note')  addNoteAt(ctxCoord);
    if (action === 'clear-notes') clearNotes();
    if (action === 'measure-here') { activateTool('measureDist'); }
}

// ═══════════════════════════════════════════
// POPUP
// ═══════════════════════════════════════════
// Atributos internos que NO se enseñan en la ficha. Siguen viajando en el
// GeoJSON porque hacen falta (el umbral filtra por `score`, el recuadro del
// vídeo necesita `t`), pero son datos de depuración: en una ficha que se lee
// como inventario de carretera sobran y ensucian lo que importa.
const PROPS_OCULTAS = new Set([
    'score', 'source', 'class', 'track_id', 't', 'n_detecciones',
    'track_ids', 'score_max', 't_inicio', 't_fin', 'velocidad_kmh',
    // `revisado` NO se pinta (decisión de Innovador, 14/09/2026: ensucia la
    // ficha). Sigue viajando en el dato y guardado en
    // `<video>.signs.revision.json`, que es donde queda constancia de qué
    // etiquetas puso una persona y cuáles salieron del modelo.
    'revisado', 'velocidad_fuente', 'revision_version', 'campos_revisados',
    'campos_heredados', 'sentido_revisado',
    // 21/10/2026: `sentido_modelo` es la conjetura del modelo sobre izquierda/
    // derecha, que NO se afirma (CLAUDE.md, «El SENTIDO no se afirma»);
    // lon/lat repiten la geometría (GPS de la cámara) y bbox, overlay_disabled
    // y _hidden son internos de la capa y del recuadro del vídeo.
    'sentido_modelo', 'overlay_disabled', 'lon', 'lat', 'bbox', '_hidden',
]);

function renderProps(props) {
    let html = '';
    for (const [k, v] of Object.entries(props)) {
        if (v === null || v === undefined || v === '') continue;
        if (typeof v === 'object') continue;
        if (PROPS_OCULTAS.has(k)) continue;
        html += `<div class="popup-row"><span class="popup-k">${escapeHtml(PROP_LABELS[k]||k)}</span><span class="popup-v">${escapeHtml(v)}</span></div>`;
    }
    return html || '<div class="popup-row"><span class="popup-k">Sin atributos</span></div>';
}

// Nunca se consulta el estilo ni el punto del clic: ambos pueden estar
// desplazados para hacer legible el mapa. Un grupo no tiene una posición
// puntual propia. En vídeos, la geometría es el GPS de la cámara.
function featureReferenceCoordinate(feature) {
    if (!feature || feature.get?.('orden_grupo')) return null;
    const geometry = feature.getGeometry?.();
    const coord = geometry?.getType?.() === 'Point' ? geometry.getCoordinates() : null;
    if (Array.isArray(coord) && coord.length >= 2 && coord.slice(0, 2).every(Number.isFinite)) {
        const ll = ol.proj.toLonLat(coord);
        if (ll.every(Number.isFinite) && Math.abs(ll[0]) <= 180 && Math.abs(ll[1]) <= 90) return coord.slice(0, 2);
    }
    // Algunas observaciones con fotografía solo llevan lon/lat. null, vacío
    // o cadenas no son coordenadas; no convertirlos silenciosamente en cero.
    const props = feature.getProperties?.() || {};
    if (Number.isFinite(props.lon) && Number.isFinite(props.lat)
        && Math.abs(props.lon) <= 180 && Math.abs(props.lat) <= 90) {
        return ol.proj.fromLonLat([props.lon, props.lat]);
    }
    return null;
}

function setMapCoordinateReference(coord) {
    lastClickCoord = coord ? coord.slice() : null;
    const ll = coord ? ol.proj.toLonLat(coord) : null;
    document.getElementById('gps-lon').value = ll ? ll[0].toFixed(6) : '';
    document.getElementById('gps-lat').value = ll ? ll[1].toFixed(6) : '';
}

function featureUsesCameraPosition(feature) {
    const declared = feature?.get?.('position_reference');
    if (declared) return declared === 'video_camera';
    return Boolean(typeof SIGNS !== 'undefined' && SIGNS.feats?.includes(feature));
}

// El terreno confirma el ID y la posición del accidente, nunca el clic ni el
// GPS de una detección. Se consulta sólo al identificar una ficha y una vez
// por generación del vídeo; una respuesta atrasada no cambia otra selección.
let pnoaAccidentIndex = null;
let pnoaAccidentSelectionRevision = 0;
const pnoaAccidentFeatureTokens = new WeakMap();
let pnoaAccidentNextFeatureToken = 0;

function pnoaAccidentSelection(feature) {
    if (!feature || featureUsesCameraPosition(feature) || feature.getGeometry?.()?.getType?.() !== 'Point') return null;
    if (typeof layers.accidentes?._rawSource?.hasFeature !== 'function'
        || !layers.accidentes._rawSource.hasFeature(feature)) return null;
    const props = feature.getProperties?.() || {};
    // La exportación GeoCoex conserva Id; el mapa puede normalizarlo a id.
    const id = props.Id ?? props.id;
    const coord = featureReferenceCoordinate(feature);
    if ((typeof id !== 'string' && typeof id !== 'number') || !String(id).trim() || !coord) return null;
    const [lon, lat] = ol.proj.toLonLat(coord);
    return {id: String(id), lon, lat};
}

function pnoaAccidentStudyKey() {
    return VIDEO.currentName ? JSON.stringify([VIDEO.currentName, VIDEO.loadGeneration]) : null;
}

function pnoaAccidentAction(feature) {
    const selection = pnoaAccidentSelection(feature);
    if (!selection || typeof pnoaFindMarker !== 'function' || typeof openPnoaReference !== 'function'
        || pnoaAccidentIndex?.key !== pnoaAccidentStudyKey()
        || !pnoaFindMarker(pnoaAccidentIndex.markers, selection)) return '';
    if (!pnoaAccidentFeatureTokens.has(feature)) pnoaAccidentFeatureTokens.set(feature, ++pnoaAccidentNextFeatureToken);
    // Además del ID, el clic exige la misma instancia y generación: un botón
    // de una ficha anterior no puede abrir el terreno de otro registro/vídeo.
    const expected = {key: pnoaAccidentStudyKey(), token: pnoaAccidentFeatureTokens.get(feature), selection};
    const action = escapeHtml('openSelectedPnoaAccident(' + JSON.stringify(expected) + ')');
    return `<button class="popup-action-btn accident-terrain-action" onclick="${action}">Ver accidente en terreno PNOA</button>`;
}

function openSelectedPnoaAccident(expected) {
    const feature = APP_STATE.selectedFeature;
    const selection = pnoaAccidentSelection(feature);
    if (!selection || !expected || expected.key !== pnoaAccidentStudyKey()
        || expected.token !== pnoaAccidentFeatureTokens.get(feature)
        || selection.id !== expected.selection?.id || selection.lon !== expected.selection?.lon || selection.lat !== expected.selection?.lat
        || pnoaAccidentIndex?.key !== expected.key || typeof pnoaFindMarker !== 'function'
        || !pnoaFindMarker(pnoaAccidentIndex.markers, selection) || typeof openPnoaReference !== 'function') return;
    openPnoaReference(selection);
}

async function syncPnoaAccidentSelection(feature) {
    const revision = ++pnoaAccidentSelectionRevision;
    const selection = pnoaAccidentSelection(feature);
    const key = pnoaAccidentStudyKey();
    const existing = document.getElementById('pnoa-reference-window');
    if (existing?._pnoaVideo === VIDEO.currentName && existing._pnoaGeneration === VIDEO.loadGeneration) {
        existing._setPnoaSelection?.(selection);
    }
    if (!selection || !key || typeof pnoaFindMarker !== 'function') return;
    if (pnoaAccidentIndex?.key !== key) pnoaAccidentIndex = {key, markers: null, pending: null};
    const index = pnoaAccidentIndex;
    if (!index.markers && !index.pending) {
        const name = VIDEO.currentName;
        index.pending = fetch('/api/pnoa-reference?file=' + encodeURIComponent(name))
            .then(async response => {
                if (!response.ok) return null;
                const data = await response.json();
                return data.ok === true ? data.markers || null : null;
            }).catch(() => null).then(markers => { index.markers = markers; index.pending = null; return markers; });
    }
    if (index.pending) await index.pending;
    if (revision !== pnoaAccidentSelectionRevision || key !== pnoaAccidentStudyKey()
        || APP_STATE.selectedFeature !== feature) return;
    const popup = document.getElementById('popup');
    const actions = document.getElementById('popup-actions');
    if (actions && popup?.style.display === 'block') {
        actions.innerHTML = buildPopupActions(feature.getProperties(), featureReferenceCoordinate(feature), feature);
    }
}

function buildPopupActions(props, coord, feature) {
    const ll = Array.isArray(coord) && coord.length >= 2 && coord.slice(0, 2).every(Number.isFinite)
        ? ol.proj.toLonLat(coord) : null;
    const available = ll && ll.every(Number.isFinite) && Math.abs(ll[0]) <= 180 && Math.abs(ll[1]) <= 90;
    const camera = featureUsesCameraPosition(feature);
    const origin = camera ? 'Posición GPS de la cámara, no del elemento.' : 'Posición registrada en los datos.';
    let btns = available
        ? `<button class="popup-action-btn" title="${origin}" onclick="openStreetViewAt(${ll[1]},${ll[0]})"><i class="fa-solid fa-street-view"></i> Street View</button>`
        : '<span class="popup-k" role="status">Sin posición puntual disponible.</span>';
    if (props.id || props.num || feature) {
        btns += `<button class="popup-action-btn" onclick="downloadSelectedFeature()"><i class="fa-solid fa-download"></i> Descargar ficha</button>`;
    }
    if (available) btns += `<button class="popup-action-btn" title="${origin}" onclick="copyCoords(${ll[0]},${ll[1]})"><i class="fa-solid fa-copy"></i> ${camera ? 'Coords. cámara' : 'Coords'}</button>`;
    if (typeof pnoaAccidentAction === 'function') btns += pnoaAccidentAction(feature);
    if (typeof studyAccidentVideoAction === 'function') btns += studyAccidentVideoAction(feature);
    return btns;
}

function showPopup(coord, title, body, actions='') {
    document.getElementById('popup-title').textContent = title;
    document.getElementById('popup-body').innerHTML = body;
    document.getElementById('popup-actions').innerHTML = actions;
    document.getElementById('popup').style.display = 'block';
    popupOverlay.setPosition(coord);
}

function downloadSelectedFeature() {
    if (!APP_STATE.selectedFeature) return;
    let selected=[APP_STATE.selectedFeature];
    if (APP_STATE.selectedFeature.get('va_tramo')) {
        try { selected=vaCbExportObservaciones(APP_STATE.selectedFeature); }
        catch (_) { showToast('No se puede exportar esta selección. Vuelva a cargar sus observaciones.', 5000); return; }
    }
    const collection = JSON.parse(new ol.format.GeoJSON().writeFeatures(selected,
        { dataProjection:'EPSG:4326', featureProjection:'EPSG:3857' }));
    if (featureUsesCameraPosition(APP_STATE.selectedFeature) && collection.features?.[0]) {
        collection.features[0].properties = {...collection.features[0].properties,
            position_reference:'video_camera',
            position_note:'GPS de la cámara; no es una posición medida del elemento.'};
    }
    const text = JSON.stringify(collection);
    const link = document.createElement('a');
    const url = URL.createObjectURL(new Blob([text], {type:'application/geo+json'}));
    link.href = url; link.download = 'ficha-elemento.geojson'; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function closePopup() {
    if (typeof cancelDetectionPopup === 'function') cancelDetectionPopup();
    document.getElementById('popup').style.display = 'none';
    popupOverlay.setPosition(undefined);
}

// ═══════════════════════════════════════════
// PANEL RESULTADOS
// ═══════════════════════════════════════════
function populateResults(hits) {
    const list = document.getElementById('results-list');
    const empty = document.getElementById('rp-empty');
    const stats = document.getElementById('rp-stats');
    const countBadge = document.getElementById('results-count');

    list.innerHTML = '';

    if (hits.length === 0) {
        empty.style.display = '';
        stats.style.display = 'none';
        countBadge.style.display = 'none';
        return;
    }

    empty.style.display = 'none';
    countBadge.style.display = 'inline';
    countBadge.textContent = hits.length;

    let totalMuertos = 0, totalHeridos = 0;
    const marcasPorInstante = new Map();

    hits.forEach(({ feature, layer }, i) => {
        const props = { ...feature.getProperties() };
        delete props.geometry;
        if (typeof SIGNS !== 'undefined' && layer && layer === SIGNS.layer) signPopupProps(props, featureReferenceCoordinate(feature));
        const isAccident = layer === layers.accidentes;
        const title = isAccident ? 'Accidente ' + (props.id ?? props.Id ?? '') : props.class_label || props.nombre || props.num || props.tipo || `Elemento ${i+1}`;
        const icon  = getFeatureIcon(props);
        const sevClass = getSeverityClass(props);

        // Stats de accidentes
        if (props.muertos !== undefined) {
            totalMuertos  += (props.muertos || 0);
            totalHeridos  += (props.heridos_graves || 0) + (props.heridos_leves || 0);
        }

        const card = document.createElement('div');
        card.className = 'result-card';
        let detalleMarca = '';
        if (props.domain && visionCategory(props.domain, props) === 'marcas_viales'
                && Number.isFinite(props.t) && props.t >= 0) {
            const instante = props.t.toFixed(2).replace('.', ',') + ' s';
            const clave = JSON.stringify([title, instante]);
            let grupo = marcasPorInstante.get(clave);
            if (!grupo) { grupo = []; marcasPorInstante.set(clave, grupo); }
            grupo.push(card);
            detalleMarca = `<div class="rc-row"><span>Vídeo</span><span class="rc-video-time">${instante}</span></div>`;
            card.tabIndex = 0;
            card.setAttribute('role', 'button');
            card.addEventListener('keydown', event => {
                if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    card.click();
                }
            });
        }
        card.innerHTML = `
            <div class="rc-hdr">
                <i class="${icon}"></i> ${escapeHtml(title)}
                ${sevClass ? `<span class="rc-severity ${sevClass}">${getSeverityLabel(props)}</span>` : ''}
            </div>
            <div class="rc-body">
                ${detalleMarca}
                ${props.carretera ? `<div class="rc-row"><span>Carretera</span><span>${escapeHtml(props.carretera)}</span></div>` : ''}
                ${props.pk != null ? `<div class="rc-row"><span>PK</span><span>${escapeHtml(props.pk)}</span></div>` : ''}
                ${props.pk_vehiculo ? `<div class="rc-row"><span>p.k. del vehículo</span><span>${escapeHtml(props.pk_vehiculo)}</span></div>` : ''}
                ${props.fecha ? `<div class="rc-row"><span>Fecha</span><span>${escapeHtml(props.fecha)}</span></div>` : ''}
                ${props.estado ? `<div class="rc-row"><span>Estado</span><span>${escapeHtml(props.estado)}</span></div>` : ''}
                ${props.estado_aparente ? `<div class="rc-row"><span>Estado aparente</span><span>${escapeHtml(props.estado_aparente)}</span></div>` : ''}
            </div>`;

        card.addEventListener('click', () => {
            APP_STATE.selectedFeature = feature;
            if (typeof syncPnoaAccidentSelection === 'function') void syncPnoaAccidentSelection(feature);
            const referenceCoord = featureReferenceCoordinate(feature);
            setMapCoordinateReference(referenceCoord);
            document.querySelectorAll('.result-card').forEach(c => c.classList.remove('selected'));
            card.classList.add('selected');
            const geom = feature.getGeometry();
            if (!geom) {
                const anchor = referenceCoord || map.getView().getCenter();
                if (typeof isStudyDetection === 'function' && isStudyDetection(props)) showDetectionEvidence(feature, anchor);
                else showPopup(anchor, title, isAccident && typeof studyAccidentBody === 'function' ? studyAccidentBody(feature, props) : renderProps(props), buildPopupActions(props, referenceCoord, feature));
                return;
            }
            const ext = geom.getType() === 'Point'
                ? geom.getCoordinates()
                : geom.getExtent();
            if (geom.getType() === 'Point') {
                map.getView().animate({ center: ext, zoom: Math.max(map.getView().getZoom(), 14), duration: 500 });
                const ll = ol.proj.toLonLat(ext);
                if (typeof isStudyDetection === 'function' && isStudyDetection(props)) showDetectionEvidence(feature,ext);
                else showPopup(ext, title, isAccident && typeof studyAccidentBody === 'function' ? studyAccidentBody(feature, props) : renderProps(props), buildPopupActions(props, referenceCoord, feature));
            } else {
                map.getView().fit(ext, { padding:[80,80,80,80], maxZoom:16, duration:500 });
            }
        });

        list.appendChild(card);
    });

    for (const grupo of marcasPorInstante.values()) {
        if (grupo.length > 1) grupo.forEach((card, indice) => {
            card.querySelector('.rc-video-time').append(` · Observación ${indice + 1} de ${grupo.length}`);
        });
    }

    // Stats panel
    if (totalMuertos > 0 || totalHeridos > 0) {
        stats.style.display = 'flex';
        document.getElementById('rp-total').textContent = hits.length;
        document.getElementById('rp-muertos').textContent = totalMuertos;
        document.getElementById('rp-heridos').textContent = totalHeridos;
    } else {
        stats.style.display = 'none';
    }

    // Abrir panel automáticamente
    const singleAccidentOnSmallScreen = hits.length === 1 && hits[0].layer === layers.accidentes
        && typeof innerWidth === 'number' && innerWidth <= 900;
    if (!resultsOpen && !singleAccidentOnSmallScreen) toggleResults();
}

function clearResults() {
    document.getElementById('results-list').innerHTML = '';
    document.getElementById('results-list').appendChild(
        Object.assign(document.createElement('div'), { id:'rp-empty' })
    );
    const rpe = document.getElementById('rp-empty');
    if (rpe) { rpe.innerHTML = '<i class="fa-solid fa-magnifying-glass-location"></i>Haz clic en el mapa o activa capas para ver resultados'; }
    document.getElementById('rp-stats').style.display = 'none';
    document.getElementById('results-count').style.display = 'none';
}

function getFeatureIcon(props) {
    if (props.muertos !== undefined) return 'fa-solid fa-triangle-exclamation';
    if (props.num?.startsWith('EXP')) return 'fa-solid fa-folder-open';
    if (props.num?.startsWith('DEN')) return 'fa-solid fa-gavel';
    if (props.tipo?.startsWith('R-') || props.tipo?.startsWith('P-') || props.tipo?.startsWith('S-')) return 'fa-solid fa-signs-post';
    if (props.pk_inicio !== undefined) return 'fa-solid fa-road';
    if (props.pk !== undefined) return 'fa-solid fa-map-pin';
    return 'fa-solid fa-circle-info';
}

function getSeverityClass(props) {
    if (props.muertos > 0)       return 'sev-muertos';
    if (props.heridos_graves > 0) return 'sev-heridos-graves';
    if (props.heridos_leves > 0)  return 'sev-heridos-leves';
    if (props.muertos === 0 && props.heridos_graves === 0 && props.heridos_leves === 0 && props.muertos !== undefined) return 'sev-sin-victimas';
    return '';
}

function getSeverityLabel(props) {
    if (props.muertos > 0)       return `${props.muertos} muerto${props.muertos>1?'s':''}`;
    if (props.heridos_graves > 0) return `${props.heridos_graves} h. grave${props.heridos_graves>1?'s':''}`;
    if (props.heridos_leves > 0)  return `${props.heridos_leves} h. leve${props.heridos_leves>1?'s':''}`;
    return 'Sin víctimas';
}

function toggleResults() {
    resultsOpen = !resultsOpen;
    document.getElementById('results-panel').classList.toggle('open', resultsOpen);
    document.getElementById('tb-results')?.setAttribute('aria-expanded', String(resultsOpen));
    setTimeout(() => map.updateSize(), 280);
}

// ═══════════════════════════════════════════
// CAPAS
// ═══════════════════════════════════════════
function changeBase(key, el) {
    ['osm','pnoa','ign','topo'].forEach(k => layers[k]?.setVisible(k === key));
    const base = layers[key];
    if (base?.get('baseTileError')) {
        // OpenLayers conserva las teselas fallidas incluso al volver a la misma vista.
        base.unset('baseTileError', true);
        base.getSource().refresh();
    }
    document.querySelectorAll('.bm-thumb').forEach(t => t.classList.remove('active'));
    if (el) el.classList.add('active');
    const studyBase = document.getElementById('study-basemap');
    if (studyBase) studyBase.value = key;
}

function toggleLayer(key, visible) {
    layers[key]?.setVisible(visible);
    updateActiveLayerCount();
}

// ── Capa Waze for Cities ──
function styleWaze(feature) {
    const p = feature.getProperties();
    const st = p.style || {};
    const color = st.color || '#757575';
    const geom = feature.getGeometry().getType();
    if (geom === 'Point') {
        return new ol.style.Style({
            image: new ol.style.Circle({
                radius: 6,
                fill: new ol.style.Fill({ color }),
                stroke: new ol.style.Stroke({ color: '#fff', width: 1.5 })
            })
        });
    }
    return new ol.style.Style({
        stroke: new ol.style.Stroke({
            color, width: st.weight || 5,
            lineDash: st.dashArray ? [6, 4] : undefined
        })
    });
}

let WAZE_LOADED = false;
let WAZE_REQUEST = 0;
let WAZE_CONTROLLER = null;
let WAZE_ENABLED = false;
function wazeUrl() {
    // Filtro a nivel España + rango de fechas (las fechas aplican al historico).
    const params = new URLSearchParams({ pais: 'SP' });
    const d = document.getElementById('waze-desde')?.value;
    const h = document.getElementById('waze-hasta')?.value;
    if (d) params.set('desde', d);
    if (h) params.set('hasta', h);
    return '/api/waze?' + params.toString();
}

function resetWaze(message = '', enabled = false) {
    WAZE_REQUEST++;
    WAZE_CONTROLLER?.abort();
    WAZE_CONTROLLER = null;
    WAZE_ENABLED = enabled;
    WAZE_LOADED = false;
    layers.waze?.getSource().clear(true);
    layers.waze?.setVisible(false);
    const chk = document.getElementById('chk-waze');
    if (chk) chk.checked = enabled;
    const st = document.getElementById('waze-status');
    if (st) st.textContent = message;
    updateActiveLayerCount();
}

async function loadWaze() {
    resetWaze('Cargando Waze…', true);
    const request = WAZE_REQUEST;
    const controller = new AbortController();
    WAZE_CONTROLLER = controller;
    const url = wazeUrl();
    const current = () => request === WAZE_REQUEST && WAZE_ENABLED && !controller.signal.aborted;
    const sameRange = () => {
        if (!current()) return false;
        if (url === wazeUrl()) return true;
        resetWaze('Fechas cambiadas; pulsa Aplicar');
        return false;
    };
    try {
        const resp = await fetch(url, { cache: 'no-store', signal: controller.signal });
        if (!sameRange()) return false;
        const gj = await resp.json().catch(() => ({ error: 'Respuesta Waze no válida' }));
        if (!sameRange()) return false;
        if (!resp.ok) throw new Error(gj?.error || 'HTTP ' + resp.status);
        if (gj?.error) throw new Error(gj.error);
        if (gj?.type !== 'FeatureCollection' || !Array.isArray(gj.features)) {
            throw new Error('Respuesta Waze no válida');
        }
        const feats = new ol.format.GeoJSON().readFeatures(gj, {
            featureProjection: 'EPSG:3857', dataProjection: 'EPSG:4326'
        });
        if (!sameRange()) return false;
        const src = layers.waze.getSource();
        src.clear(true);
        src.addFeatures(feats);
        layers.waze.setVisible(true);
        WAZE_LOADED = true;
        const metadata = gj.metadata || {};
        const source = metadata.sample ? 'datos de ejemplo' : (metadata.source || 'fuente no identificada');
        const partial = metadata.partial === true;
        const warnings = Array.isArray(metadata.warnings) ? metadata.warnings.filter(w => typeof w === 'string') : [];
        const detail = partial ? ' · ' + (warnings.join(' ') || 'No se han recibido todos los datos.') : '';
        const st = document.getElementById('waze-status');
        if (st) st.textContent = `${partial ? 'Resultado parcial · ' : ''}${feats.length} eventos Waze (España) · ${source}${detail}`;
        updateActiveLayerCount();
        return true;
    } catch (e) {
        if (!current()) return false;
        resetWaze('Error Waze: ' + e.message);
        return false;
    } finally {
        if (request === WAZE_REQUEST) WAZE_CONTROLLER = null;
    }
}

// La capa es "por consulta": arranca vacia; solo pinta tras elegir un rango.
async function toggleWazeLayer(checked) {
    if (!checked) {
        resetWaze();
        return;
    }
    const d = document.getElementById('waze-desde')?.value;
    const h = document.getElementById('waze-hasta')?.value;
    if (!d && !h) {
        resetWaze('Elige un rango de fechas y pulsa Aplicar');
        return;
    }
    return loadWaze();
}

// Aplicar el rango de fechas: recarga y muestra la capa.
async function reloadWaze() {
    const d = document.getElementById('waze-desde')?.value;
    const h = document.getElementById('waze-hasta')?.value;
    if (!d && !h) {
        resetWaze('Indica al menos una fecha (Desde o Hasta)');
        return;
    }
    return loadWaze();
}

function setOpacity(key, val) {
    layers[key]?.setOpacity(val / 100);
}

function updateActiveLayerCount() {
    const count = Object.entries(layers)
        .filter(([k,l]) => !['osm','pnoa','ign','topo'].includes(k) && l.getVisible())
        .length;
    document.getElementById('sb-layers').textContent = count;
}

function updateLayerCounts() {
    const counts = {
        trazado: APP_STATE.catalog?.road_count || 0,
        hitos: layers.hitos?.getSource()?.getFeatures()?.length || 0,
        senales: layerRecordCount('senales'),
        inventario: layers.inventario?.getSource()?.getFeatures()?.length || 0,
        guardavias: DATA.guardavias.features.length,
        accidentes: layerRecordCount('accidentes'),
        expedientes: layerRecordCount('expedientes'),
        denuncias: layerRecordCount('denuncias'),
        incidencias: layerRecordCount('incidencias', 0),
    };
    Object.entries(counts).forEach(([k,v]) => {
        const el = document.getElementById(`cnt-${k}`);
        if (el) el.textContent = v;
    });
    const badge = document.getElementById('badge-accidentes');
    if (badge) badge.textContent = counts.accidentes;
}

function layerRecordCount(name, fallback = 0) {
    const layer = layers[name];
    if (layer?._allFeatures) return layer._allFeatures.length;
    const source = layer?._rawSource || layer?.getSource?.();
    return source?.getFeatures?.().length ?? fallback;
}

// ═══════════════════════════════════════════
// FILTROS
// ═══════════════════════════════════════════
function toggleChip(el) { el.classList.toggle('active'); }

function applyFilters() {
    activeFilters = {applied:true};
    const sevChips = [...document.querySelectorAll('[data-sev]')];
    const activeSev = sevChips.filter(c => c.classList.contains('active')).map(c => c.dataset.sev);
    const desde = document.getElementById('f-acc-desde').value;
    const hasta = document.getElementById('f-acc-hasta').value;
    const carr  = document.getElementById('f-acc-carretera').value;
    const pkIni = parseFloat(document.getElementById('f-acc-pk-ini').value);
    const pkFin = parseFloat(document.getElementById('f-acc-pk-fin').value);
    const estChips = [...document.querySelectorAll('[data-est]')];
    const activeEst = estChips.filter(c => c.classList.contains('active')).map(c => c.dataset.est);
    const tipoInv = document.getElementById('f-inv-tipo').value.trim().toUpperCase();

    // Filtrar accidentes. `_hidden` se escribe en SILENCIO (tercer argumento):
    // con la capa agrupada visible, cada `set` normal dispara un `change` en la
    // fuente y ol.source.Cluster se recalcula entero — 40.329 recálculos
    // congelaban el navegador minutos (medido el 20/10/2026). La capa se
    // refresca una sola vez al final: clear/addFeatures o setStyle.
    const accidentLayer = layers.accidentes;
    const accSource = accidentLayer._rawSource || accidentLayer.getSource();
    const allAccidents = accidentLayer._allFeatures || accSource.getFeatures();
    accidentLayer._allFeatures = allAccidents;
    allAccidents.forEach(f => {
        const p = f.getProperties();
        let show = true;
        // Gravedad
        const sev = p.muertos>0 ? 'muertos' : p.heridos_graves>0 ? 'heridos_graves' : p.heridos_leves>0 ? 'heridos_leves' : 'sinvictimas';
        if (!activeSev.includes(sev)) show = false;
        // Fechas
        if (desde && p.fecha < desde) show = false;
        if (hasta && p.fecha > hasta) show = false;
        // Carretera
        if (carr && p.carretera !== carr) show = false;
        // PK
        if (!isNaN(pkIni) && p.pk < pkIni) show = false;
        if (!isNaN(pkFin) && p.pk > pkFin) show = false;
        f.set('_hidden', !show, true);
    });
    if (accidentLayer._rawSource) {
        accSource.clear();
        accSource.addFeatures(allAccidents.filter(f => !f.get('_hidden')));
    } else {
        accidentLayer.setStyle(f => f.get('_hidden') ? null : styleAccidente(f));
    }

    // Filtrar señales (mismo criterio: silencioso y un único setStyle)
    const senSource = layers.senales.getSource();
    senSource.getFeatures().forEach(f => {
        const p = f.getProperties();
        let show = true;
        if (activeEst.length !== estChips.length && !activeEst.some(state => state.toLowerCase() === String(p.estado || '').toLowerCase())) show = false;
        if (tipoInv && !p.tipo?.toUpperCase().includes(tipoInv)) show = false;
        f.set('_hidden', !show, true);
    });

    // Re-estilizar con hidden filter
    layers.senales.setStyle(f => f.get('_hidden') ? null : styleSenal(f));

    // Chips de filtro activo en el mapa
    updateFilterChips(carr, desde, hasta, activeSev.length < 4);
    showToast('Filtros aplicados', 2000);
}

function clearFilters() {
    ['f-acc-desde','f-acc-hasta','f-acc-carretera','f-acc-pk-ini','f-acc-pk-fin','f-inv-tipo'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = '';
    });
    document.querySelectorAll('.f-chip').forEach(c => c.classList.add('active'));
    const accidentLayer = layers.accidentes;
    const source = accidentLayer._rawSource || accidentLayer.getSource();
    const features = accidentLayer._allFeatures || source.getFeatures();
    // Silencioso, como en applyFilters(): sin filtro previo la fuente agrupada
    // contiene los 40.329 y un `set` normal recalcularía el clúster por cada uno.
    features.forEach(f => f.set('_hidden', false, true));
    if (accidentLayer._rawSource) { source.clear(); source.addFeatures(features); }
    layers.senales.getSource().getFeatures().forEach(f => f.set('_hidden', false, true));
    if (!accidentLayer._rawSource) accidentLayer.setStyle(styleAccidente);
    layers.senales.setStyle(styleSenal);
    document.getElementById('active-filters').innerHTML = '';
    activeFilters = {};
    showToast('Filtros eliminados', 1500);
}

function updateFilterChips(carr, desde, hasta, sevFiltered) {
    const container = document.getElementById('active-filters');
    container.innerHTML = '';
    if (carr) container.innerHTML += `<div class="filter-chip" onclick="clearFilters()"><i class="fa-solid fa-road"></i> ${escapeHtml(carr)} &times;</div>`;
    if (desde && hasta) container.innerHTML += `<div class="filter-chip" onclick="clearFilters()"><i class="fa-solid fa-calendar"></i> ${desde}→${hasta} &times;</div>`;
    if (sevFiltered) container.innerHTML += `<div class="filter-chip" onclick="clearFilters()"><i class="fa-solid fa-filter"></i> Gravedad filtrada &times;</div>`;
}

// ═══════════════════════════════════════════
// HERRAMIENTAS
// ═══════════════════════════════════════════
function activateTool(tool) {
    // Limpiar interacciones anteriores
    if (measureDraw) { map.removeInteraction(measureDraw); measureDraw = null; }
    if (notesDraw)   { map.removeInteraction(notesDraw); notesDraw = null; }
    if (selectionBox) { map.removeInteraction(selectionBox); selectionBox = null; }

    // Desactivar botones
    document.querySelectorAll('.tool-btn, .tb-btn').forEach(b => b.classList.remove('active'));

    // Si mismo tool → desactivar (toggle)
    if (activeTool === tool && tool !== 'identify') {
        activeTool = 'identify';
        document.getElementById('btn-identify')?.classList.add('active');
        document.getElementById('tb-identify')?.classList.add('active');
        map.getTargetElement().style.cursor = '';
        return;
    }

    activeTool = tool;

    const btnMap = {
        identify:    ['btn-identify','tb-identify'],
        selectBox:   ['btn-select-box'],
        measureDist: ['btn-dist','tb-dist'],
        measureArea: ['btn-area','tb-area'],
        drawPoint:   ['btn-draw-point','tb-draw'],
        drawLine:    ['btn-draw-line'],
        drawPoly:    ['btn-draw-poly'],
    };
    (btnMap[tool] || []).forEach(id => document.getElementById(id)?.classList.add('active'));

    if (tool === 'measureDist') startMeasure('LineString');
    if (tool === 'measureArea') startMeasure('Polygon');
    if (tool === 'drawPoint')  startDraw('Point');
    if (tool === 'drawLine')   startDraw('LineString');
    if (tool === 'drawPoly')   startDraw('Polygon');
    if (tool === 'selectBox') {
        selectionBox = new ol.interaction.DragBox({ condition: () => true });
        selectionBox.on('boxend', () => {
            const extent = selectionBox.getGeometry().getExtent();
            const hits = [];
            const seen = new Set();
            map.getLayers().forEach(layer => {
                if (!layer.getVisible() || [layers.notas, measureLayer,
                    VIDEO.layers.full, VIDEO.layers.done, VIDEO.layers.car].includes(layer)) return;
                const source = layer._rawSource || layer.getSource();
                if (!source || typeof source.forEachFeatureIntersectingExtent !== 'function') return;
                source.forEachFeatureIntersectingExtent(extent, feature => {
                    if (!feature.get('_hidden') && !seen.has(feature)) {
                        seen.add(feature); hits.push({feature, layer});
                    }
                });
            });
            populateResults(hits);
            showToast(`${hits.length} elementos seleccionados`, 1800);
        });
        map.addInteraction(selectionBox);
        showToast('Arrastra un rectángulo sobre el mapa para seleccionar', 2500);
    }
}

// ═══════════════════════════════════════════
// MEDICIÓN
// ═══════════════════════════════════════════
function initMeasure() {
    measureLayer = new ol.layer.Vector({
        source: new ol.source.Vector(),
        style: new ol.style.Style({
            fill:   new ol.style.Fill({ color: 'rgba(79,195,247,.1)' }),
            stroke: new ol.style.Stroke({ color:'#4fc3f7', width:2, lineDash:[6,4] }),
            image:  new ol.style.Circle({ radius:5, fill: new ol.style.Fill({ color:'#4fc3f7' }) })
        }),
        zIndex: 90
    });
    map.addLayer(measureLayer);
}

let sketch, tooltipEl, tooltipOv;

function startMeasure(type) {
    measureDraw = new ol.interaction.Draw({
        source: measureLayer.getSource(), type,
        style: new ol.style.Style({
            stroke: new ol.style.Stroke({ color:'#4fc3f7', width:2, lineDash:[6,4] }),
            fill:   new ol.style.Fill({ color:'rgba(79,195,247,.05)' }),
            image:  new ol.style.Circle({ radius:5, fill: new ol.style.Fill({ color:'#4fc3f7' }) })
        })
    });
    map.addInteraction(measureDraw);
    createTooltip();

    measureDraw.on('drawstart', e => { sketch = e.feature; });
    measureDraw.on('drawend', () => {
        tooltipEl.className = 'measure-tooltip';
        tooltipOv.setOffset([0,-7]);
        sketch = null;
        measureTooltips.push(tooltipOv);
        createTooltip();
        showToast('Medición completada. Doble clic para terminar.', 2000);
    });
    map.on('pointermove', onMeasureMove);
}

function onMeasureMove(evt) {
    if (!sketch || !tooltipEl) return;
    const geom = sketch.getGeometry();
    let out = '', coord;
    if (geom instanceof ol.geom.Polygon) {
        const area = ol.sphere.getArea(geom);
        out = area > 1e6 ? `${(area/1e6).toFixed(3)} km²` : `${Math.round(area)} m²`;
        coord = geom.getInteriorPoint().getCoordinates();
    } else if (geom instanceof ol.geom.LineString) {
        const len = ol.sphere.getLength(geom);
        out = len > 1000 ? `${(len/1000).toFixed(3)} km` : `${Math.round(len)} m`;
        coord = geom.getLastCoordinate();
    }
    tooltipEl.innerHTML = out;
    tooltipOv.setPosition(coord);
}

function createTooltip() {
    tooltipEl = document.createElement('div');
    tooltipEl.className = 'measure-tooltip';
    tooltipOv = new ol.Overlay({ element:tooltipEl, offset:[0,-15], positioning:'bottom-center', stopEvent:false });
    map.addOverlay(tooltipOv);
}

function clearMeasure() {
    if (measureDraw) { map.removeInteraction(measureDraw); measureDraw = null; }
    measureTooltips.forEach(t => map.removeOverlay(t));
    measureTooltips = [];
    measureLayer?.getSource().clear();
    if (tooltipOv) { map.removeOverlay(tooltipOv); tooltipEl = tooltipOv = null; }
    activeTool = 'identify';
    document.querySelectorAll('.tool-btn, .tb-btn').forEach(b => b.classList.remove('active'));
    document.getElementById('btn-identify')?.classList.add('active');
    document.getElementById('tb-identify')?.classList.add('active');
}

// ═══════════════════════════════════════════
// DIBUJO / NOTAS
// ═══════════════════════════════════════════
// El contador de anotaciones vive en el árbol de capas, que NO siempre tiene
// una entrada para "notas" (se quitó del árbol; el alta sigue estando en el
// menú contextual). Sin esta guarda, escribir en un elemento inexistente
// lanzaba TypeError JUSTO DESPUÉS de añadir la nota: la nota entraba en el
// mapa, pero el aviso nunca aparecía y el resto del manejador no se ejecutaba.
function setNotesCount(n) {
    const el = document.getElementById('cnt-notas');
    if (el) el.textContent = n;
}

function startDraw(type) {
    notesDraw = new ol.interaction.Draw({
        source: layers.notas.getSource(), type
    });
    map.addInteraction(notesDraw);
    notesDraw.on('drawend', e => {
        if (type === 'Point') {
            const label = prompt('Etiqueta de la nota (opcional):') || '';
            e.feature.set('label', label);
        }
        setNotesCount(layers.notas.getSource().getFeatures().length);
        showToast('Nota añadida al mapa', 1500);
    });
}

function addNoteAt(coord) {
    const feature = new ol.Feature({ geometry: new ol.geom.Point(coord) });
    const label = prompt('Nota:') || '';
    feature.set('label', label);
    layers.notas.getSource().addFeature(feature);
    setNotesCount(layers.notas.getSource().getFeatures().length);
    showToast('Nota añadida', 1500);
}

function clearNotes() {
    const n = layers.notas ? layers.notas.getSource().getFeatures().length : 0;
    if (!n) { showToast('No hay anotaciones que borrar', 1800); return; }
    if (!confirm(`¿Borrar ${n} anotación(es) del mapa?`)) return;
    layers.notas.getSource().clear();
    setNotesCount(0);
    showToast('Anotaciones borradas', 1500);
}

// ═══════════════════════════════════════════
// STREET VIEW
// ═══════════════════════════════════════════
function openStreetView() {
    if (!lastClickCoord) { showToast('Haz clic primero en un punto del mapa', 2500); return; }
    const ll = ol.proj.toLonLat(lastClickCoord);
    openStreetViewAt(ll[1], ll[0]);
}

function openStreetViewAt(lat, lon) {
    const url = `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${lat},${lon}&heading=0&pitch=0&fov=90`;
    window.open(url, '_blank');
}

// ═══════════════════════════════════════════
// GEOCODIFICADOR (Nominatim)
// ═══════════════════════════════════════════
function initSearchInput() {
    const input = document.getElementById('search-input');
    input.addEventListener('keydown', e => { if (e.key === 'Enter') geocode(); });
    input.addEventListener('input', () => {
        if (!input.value.trim()) {
            document.getElementById('search-results').style.display = 'none';
        }
    });
    document.addEventListener('click', e => {
        if (!e.target.closest('#search-box')) {
            document.getElementById('search-results').style.display = 'none';
        }
    });
}

async function geocode() {
    const q = document.getElementById('search-input').value.trim();
    if (!q) return;
    showLoading(true, 'Buscando...');
    try {
        const resp = await fetch(
            `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(q)}&format=json&limit=6&countrycodes=es`,
            { headers: { 'Accept-Language': 'es' } }
        );
        const results = await resp.json();
        showLoading(false);
        if (!results.length) { showToast('Sin resultados para: ' + q, 2500); return; }

        const box = document.getElementById('search-results');
        box.innerHTML = '';
        results.forEach(r => {
            const item = document.createElement('div');
            item.className = 'search-result-item';
            item.textContent = r.display_name;
            item.onclick = () => {
                map.getView().animate({
                    center: ol.proj.fromLonLat([parseFloat(r.lon), parseFloat(r.lat)]),
                    zoom: 14, duration: 700
                });
                box.style.display = 'none';
                document.getElementById('search-input').value = r.display_name.split(',')[0];
            };
            box.appendChild(item);
        });
        box.style.display = 'block';
    } catch {
        showLoading(false);
        showToast('Error al buscar. Comprueba la conexión.', 3000);
    }
}

// ═══════════════════════════════════════════
// BUSCAR PK
// ═══════════════════════════════════════════
function referenciaPkValida(feature, road, axisRoad) {
    const pk = feature.get('pk');
    const carretera = feature.get('carretera') || axisRoad;
    if (!carretera || (road && road !== carretera)) return false;
    if ((typeof pk !== 'number' && !(typeof pk === 'string' && pk.trim())) || !Number.isFinite(Number(pk))) return false;
    const c = feature.getGeometry()?.getCoordinates?.();
    return Number.isFinite(c?.[0]) && Number.isFinite(c?.[1]);
}

function getMarkerpostsForRoad(roadName) {
    const porPk = (a, b) => Number(a.get('pk')) - Number(b.get('pk'));
    if (EJE.road === roadName) {
        const eje = EJE.feats.filter(f => referenciaPkValida(f, roadName, EJE.road));
        if (eje.length) return eje.sort(porPk);
    }
    return (layers.hitos?.getSource().getFeatures() || [])
        .filter(f => referenciaPkValida(f, roadName)).sort(porPk);
}

function interpolateCoords(coordA, coordB, ratio) {
    return [
        coordA[0] + (coordB[0] - coordA[0]) * ratio,
        coordA[1] + (coordB[1] - coordA[1]) * ratio
    ];
}

// Eje de la carretera con p.k. cada ~10 m (hojas del CEDEX). Se guarda APARTE de
// la capa de hitos y NO se dibuja: son cientos de puntos que taparían el mapa, y
// lo único que se quiere de ellos es calcular el p.k. con precisión.
const EJE = { road: null, feats: [] };

async function cargarEjeCarretera(road) {
    if (!road) return 0;
    const generation = VIDEO.loadGeneration;
    const points = VIDEO.points, name = VIDEO.currentName;
    const current = () => generation === VIDEO.loadGeneration && points === VIDEO.points && name === VIDEO.currentName;
    if (EJE.road === road && EJE.feats.length) return EJE.feats.length;
    try {
        const feats = await consultarEjeCarretera(road);
        if (!current()) return 0;
        EJE.feats = feats;
        EJE.road = road;
        populateKnownRoads();
        return EJE.feats.length;
    } catch (e) {
        if (!current()) return 0;
        EJE.road = road; EJE.feats = [];
        return 0;
    }
}

async function consultarEjeCarretera(road) {
    const r = await fetch('/api/eje?road=' + encodeURIComponent(road), {cache:'no-store'});
    if (!r.ok) return [];
    return new ol.format.GeoJSON().readFeatures(await r.json(), {
        featureProjection:'EPSG:3857', dataProjection:'EPSG:4326',
    }).filter(f => referenciaPkValida(f, road, road));
}

function distanciaPk(a, b) {
    return ol.sphere.getDistance(ol.proj.toLonLat(a), ol.proj.toLonLat(b));
}

function referenciasPkContinuas(a, b, esEje) {
    const salto = Math.abs(Number(b.get('pk')) - Number(a.get('pk')));
    if (!(salto > 0) || salto > (esEje ? 0.060 : 1) + 1e-9) return false;
    if (esEje && a.get('origen') !== b.get('origen')) return false;
    const metros = distanciaPk(a.getGeometry().getCoordinates(), b.getGeometry().getCoordinates());
    // Corte de 60 m del eje (tramos.py). Para los hitos kilométricos, descartar
    // cuerdas incompatibles con la progresiva por más de la tolerancia de 150 m.
    return metros > 0 && (esEje ? metros <= 60 : Math.abs(metros - salto * 1000) <= 150);
}

// Posición (coord de mapa) -> PK. Primero el EJE si lo hay (puntos cada 10 m:
// el p.k. sale directo y con error de metros); si no, los hitos oficiales del
// IGN, que están cada kilómetro, a veces faltan, y obligan a interpolar.
function pkAtCoord(coord, road = inferRoadFromVideoName(VIDEO.currentName)) {
    if (!Number.isFinite(coord?.[0]) || !Number.isFinite(coord?.[1])) return null;
    const consultaLibre = road === null || !VIDEO.currentName;
    if (!consultaLibre && !road) return null;
    if (EJE.road && (consultaLibre || EJE.road === road) && EJE.feats.length) {
        let mejor = null, mejorD = Infinity;
        for (const f of EJE.feats) {
            if (!referenciaPkValida(f, EJE.road, EJE.road)) continue;
            const c = f.getGeometry().getCoordinates();
            const dx = c[0] - coord[0], dy = c[1] - coord[1];
            const d = dx * dx + dy * dy;
            if (d < mejorD) { mejorD = d; mejor = f; }
        }
        // 150 m del eje: más lejos no se está en esa carretera, y devolver un
        // p.k. de todas formas seria inventarse la posición.
        if (mejor) {
            const a = mejor.getGeometry().getCoordinates();
            if (distanciaPk(coord, a) <= 1)
                return { road: EJE.road, pk: Number(mejor.get('pk')), source: 'eje' };
            for (const vecino of EJE.feats) {
                if (vecino === mejor || !referenciaPkValida(vecino, EJE.road, EJE.road) ||
                    !referenciasPkContinuas(mejor, vecino, true)) continue;
                const b = vecino.getGeometry().getCoordinates();
                const dx = b[0] - a[0], dy = b[1] - a[1];
                const t = ((coord[0] - a[0]) * dx + (coord[1] - a[1]) * dy) / (dx * dx + dy * dy);
                if (t >= 0 && t <= 1 && distanciaPk(coord, [a[0] + t * dx, a[1] + t * dy]) <= 150)
                    return { road: EJE.road, pk: Number(mejor.get('pk')) +
                        t * (Number(vecino.get('pk')) - Number(mejor.get('pk'))), source: 'eje' };
            }
        }
    }
    if (!layers.hitos) return null;
    const feats = layers.hitos.getSource().getFeatures();
    if (!feats.length) return null;
    let best = null, bestD = Infinity;
    for (const f of feats) {
        if (!referenciaPkValida(f, road)) continue;
        const c = f.getGeometry().getCoordinates();
        const dx = c[0] - coord[0], dy = c[1] - coord[1];
        const d = dx * dx + dy * dy;
        if (d < bestD) { bestD = d; best = f; }
    }
    if (!best) return null;
    const carretera = best.get('carretera');
    const pk = Number(best.get('pk'));
    const A = best.getGeometry().getCoordinates();
    // refinar interpolando con el hito vecino de la misma vía
    let second = null, secondD = Infinity;
    for (const f of feats) {
        if (f === best || !referenciaPkValida(f, carretera)) continue;
        const c = f.getGeometry().getCoordinates();
        const dx = c[0] - coord[0], dy = c[1] - coord[1];
        const d = dx * dx + dy * dy;
        if (d < secondD && referenciasPkContinuas(best, f, false)) { secondD = d; second = f; }
    }
    if (second) {
        const B = second.getGeometry().getCoordinates();
        const ABx = B[0] - A[0], ABy = B[1] - A[1];
        const len2 = ABx * ABx + ABy * ABy;
        if (len2 > 0) {
            const tproj = ((coord[0] - A[0]) * ABx + (coord[1] - A[1]) * ABy) / len2;
            const projected = [A[0] + ABx * tproj, A[1] + ABy * tproj];
            if (tproj >= 0 && tproj <= 1 && distanciaPk(coord, projected) <= 150)
                return { road: carretera, pk: pk + (Number(second.get('pk')) - pk) * tproj, source: 'hitos' };
        }
    }
    return distanciaPk(coord, A) <= 150 ? { road: carretera, pk, source: 'hitos' } : null;
}

function pkLabel(coord) {
    const info = pkAtCoord(coord);
    return info ? `${info.road} PK ${info.pk.toFixed(3)}` : null;
}

// Capas de consulta de las exportaciones locales de GeoCOEX.
const COEX_CFG = {
    accidentes:  { color: '#e74c3c', z: 62 },
    expedientes: { color: '#f39c12', z: 61 },
    denuncias:   { color: '#e67e22', z: 61 },
    incidencias: { color: '#9b59b6', z: 60 },
};

// Estilo de clúster: punto suelto si n=1; círculo con nº si agrupa varios
function coexClusterStyle(color) {
    const cache = {};
    return function (feature) {
        const n = (feature.get('features') || []).length || 1;
        if (n <= 1) {
            return new ol.style.Style({
                image: new ol.style.Circle({ radius: 5,
                    fill: new ol.style.Fill({ color }),
                    stroke: new ol.style.Stroke({ color: '#fff', width: 1.4 }) })
            });
        }
        const r = Math.min(24, 9 + Math.round(Math.log10(n) * 7));
        const key = n + ':' + r;
        if (!cache[key]) {
            cache[key] = new ol.style.Style({
                image: new ol.style.Circle({ radius: r,
                    fill: new ol.style.Fill({ color }),
                    stroke: new ol.style.Stroke({ color: '#fff', width: 2 }) }),
                text: new ol.style.Text({ text: String(n),
                    fill: new ol.style.Fill({ color: '#fff' }), font: 'bold 11px sans-serif' })
            });
        }
        return cache[key];
    };
}

let _coexClickWired = false;
function wireCoexClusterClick() {
    if (_coexClickWired || !map) return;
    _coexClickWired = true;
    map.on('click', e => {
        map.forEachFeatureAtPixel(e.pixel, f => {
            const fs = f.get('features');
            if (fs && fs.length > 1) {
                const ext = ol.extent.createEmpty();
                fs.forEach(ff => ol.extent.extend(ext, ff.getGeometry().getExtent()));
                map.getView().fit(ext, { duration: 400, padding: [60, 60, 60, 60], maxZoom: 18 });
                return true;
            }
            return false;
        });
    });
}

const coexLayerRequests = new Map();
const coexLayersToRetry = new Set();
async function loadCoexLayers(names = Object.keys(COEX_CFG)) {
    if (typeof ol === 'undefined' || !ol.format || !ol.format.GeoJSON) return;
    const request = Symbol('lectura COEX');
    for (const name of names) coexLayerRequests.set(name, request);
    wireCoexClusterClick();
    const fmt = new ol.format.GeoJSON();
    const opt = { dataProjection: 'EPSG:4326', featureProjection: 'EPSG:3857' };
    for (const name of names) {
        if (coexLayerRequests.get(name) !== request) continue;
        try {
            const resp = await fetch(`data/cache/coex_${name}.geojson`, { cache: 'no-store' });
            if (coexLayerRequests.get(name) !== request) continue;
            if (!resp.ok) throw new Error('No se pudo leer la capa');
            const gj = await resp.json();
            if (coexLayerRequests.get(name) !== request) continue;
            if (gj?.type !== 'FeatureCollection' || !Array.isArray(gj.features)) throw new Error('Capa GeoJSON no válida');
            gj.features.forEach(feature => { feature.properties = normalizeLayerProperties(feature.properties || {}); });
            const feats = fmt.readFeatures(gj, opt);
            const cfg = COEX_CFG[name];
            const wasVisible = layers[name] ? layers[name].getVisible() : false;
            const vsrc = new ol.source.Vector({ features: feats });
            const csrc = new ol.source.Cluster({ distance: 44, minDistance: 18, source: vsrc });
            const next = new ol.layer.Vector({ source: csrc, style: coexClusterStyle(cfg.color),
                zIndex: cfg.z, visible: wasVisible });
            next._rawSource = vsrc;
            next._allFeatures = feats;
            map.addLayer(next);
            if (layers[name]) map.removeLayer(layers[name]);
            layers[name] = next;
            coexLayersToRetry.delete(name);
            const cnt = document.getElementById('cnt-' + name); if (cnt) cnt.textContent = feats.length;
            const badge = document.getElementById('badge-' + name); if (badge) badge.textContent = feats.length;
        } catch (e) {
            if (coexLayerRequests.get(name) !== request) continue;
            coexLayersToRetry.add(name);
            console.error('coex', name, e);
        }
    }
    populateKnownRoads();
    if (activeFilters.applied) applyFilters();
}

function normalizeLayerProperties(properties) {
    const aliases = {id:'id', carretera:'carretera', pk:'pk', pkinicial:'pk', pkfinal:'pk2',
        fecha:'fecha', muertos:'muertos', heridosgraves:'heridos_graves', heridosleves:'heridos_leves',
        estado:'estado', descripcion:'descripcion', tipo:'tipo', margen:'margen',
        expediente:'num', denuncia:'num', nombre:'nombre', latitud:'lat', longitud:'lon'};
    const result = {};
    Object.entries(properties).forEach(([key, value]) => {
        const normalized = key.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
        result[aliases[normalized] || key] = value;
    });
    return result;
}

let COEX_IMPORT_STAMP = null;
let COEX_IMPORT_TIMER = null;
let COEX_STATUS_SEQUENCE = 0;
async function loadCoexStatus(reload = false) {
    const sequence = ++COEX_STATUS_SEQUENCE;
    const status = document.getElementById('coex-status');
    const button = document.getElementById('coex-refresh');
    try {
        const data = await fetchJson('/api/coex-status');
        if (sequence !== COEX_STATUS_SEQUENCE) return;
        const running = ['running','refreshing','importing','actualizando'].includes(data.state);
        button.disabled = running;
        const counts = (data.layers || []).map(layer => `${layer.id}: ${layer.rows ?? 'sin recuento'}`).join(' · ');
        const states = {unconfigured:'Actualización automática sin configurar', no_layers:'Sin capas locales disponibles',
            refreshing:'Importación en curso', ready:'Capas locales disponibles', stale:'Capas locales con más de 24 horas',
            error:data.last_attempt_connection_failed ? 'No se pudo conectar con GeoCOEX en el último intento' : 'Última actualización no completada'};
        const local = counts ? ` · ${counts}` : (data.state === 'no_layers' ? '' : ' · Sin capas locales disponibles');
        status.textContent = (states[data.state] || 'Estado de importación pendiente') + local
            + (data.updated_at ? ` · Fecha de la copia local más antigua: ${data.updated_at}` : '')
            + ((data.warnings || []).length ? ' · Hay avisos de importación.' : '')
            + (data.last_error && data.state !== 'error' ? ' · La última actualización tuvo incidencias.' : '');
        const stamp = JSON.stringify((data.layers || []).map(layer => [layer.id,layer.updated_at,layer.rows]));
        if (!running) {
            if (reload || COEX_IMPORT_STAMP !== null && stamp !== COEX_IMPORT_STAMP) await loadCoexLayers();
            else if (coexLayersToRetry.size) await loadCoexLayers([...coexLayersToRetry]);
        }
        if (sequence !== COEX_STATUS_SEQUENCE) return;
        if (coexLayersToRetry.size) status.textContent += ' · Lectura pendiente en el mapa: ' + [...coexLayersToRetry].join(', ');
        COEX_IMPORT_STAMP = stamp;
        clearTimeout(COEX_IMPORT_TIMER);
        COEX_IMPORT_TIMER = setTimeout(() => loadCoexStatus(running), running ? 2000 : 60000);
    } catch (err) {
        if (sequence !== COEX_STATUS_SEQUENCE) return;
        status.textContent = 'No se pudo comprobar la importación. Se conservan los datos disponibles.'; button.disabled = false;
        clearTimeout(COEX_IMPORT_TIMER); COEX_IMPORT_TIMER = setTimeout(() => loadCoexStatus(), 60000);
    }
}

async function refreshCoexData() {
    const button = document.getElementById('coex-refresh'); button.disabled = true;
    try {
        const response = await apiFetch('/api/coex-refresh', {method:'POST'});
        const data = await response.json();
        if (!response.ok || data.ok === false) throw new Error(data.error || 'No se pudo iniciar la importación.');
        await loadCoexStatus(true);
    } catch (err) { document.getElementById('coex-status').textContent = err.message; button.disabled = false; }
}

setTimeout(loadCoexStatus, 1100);

function populateKnownRoads() {
    const roads = new Set(EJE.road ? [EJE.road] : []);
    const catalog = APP_STATE.catalog?.roads || [];
    catalog.forEach(road => { const name = typeof road === 'string' ? road : road.name || road.carretera; if (name) roads.add(name); });
    Object.values(layers).forEach(layer => {
        const source = layer._rawSource || layer.getSource?.();
        if (!source?.getFeatures) return;
        (layer._allFeatures || source.getFeatures()).forEach(feature => {
            if (feature.get('carretera')) roads.add(String(feature.get('carretera')));
        });
    });
    const sorted = [...roads].sort((a,b) => a.localeCompare(b, 'es'));
    ['f-acc-carretera', 'pk-carretera'].forEach(id => {
        const select = document.getElementById(id);
        if (!select) return;
        const previous = select.value;
        populateRoadSelect(id, sorted, '— Selecciona carretera —');
        if (sorted.includes(previous)) select.value = previous;
    });
}

function inferRoadFromVideoName(name) {
    const base = String(name || '').replace(/\.[^.]+$/, '');
    const match = base.match(/(?:^|[^A-Z0-9])([A-Z]{1,3}-\d{1,4})(?=$|[^A-Z0-9])/i)
        || base.match(/(?:^|[^A-Z0-9])((?:A|AP|N|M|RM|MU|CV|CM|CL|EX|SE|CA|MA|GR|AL|B|C)\d{1,4})(?=$|[^A-Z0-9])/i);
    return match ? match[1].toUpperCase().replace(/^([A-Z]+)(\d)/, '$1-$2') : '';
}

async function loadTrackMarkerposts() {
    if (!VIDEO.points || VIDEO.points.length < 2 || !layers.hitos) return 0;
    const points = VIDEO.points, name = VIDEO.currentName, generation = VIDEO.loadGeneration;
    const current = () => points === VIDEO.points && name === VIDEO.currentName && generation === VIDEO.loadGeneration;
    let minLon = Infinity, minLat = Infinity, maxLon = -Infinity, maxLat = -Infinity;
    for (const p of VIDEO.points) {
        minLon = Math.min(minLon, p.lon); minLat = Math.min(minLat, p.lat);
        maxLon = Math.max(maxLon, p.lon); maxLat = Math.max(maxLat, p.lat);
    }
    if (![minLon, minLat, maxLon, maxLat].every(Number.isFinite)) return 0;
    const padLon = Math.max(0.002, (maxLon - minLon) * 0.35);
    const padLat = Math.max(0.002, (maxLat - minLat) * 0.35);
    const bbox = [
        minLon - padLon, minLat - padLat,
        maxLon + padLon, maxLat + padLat,
    ].map(v => v.toFixed(7)).join(',');
    const road = inferRoadFromVideoName(VIDEO.currentName);
    try {
        const gj = await fetchJson(`/api/markerposts-bbox?bbox=${bbox}&road=${encodeURIComponent(road)}`);
        if (!current()) return 0;
        const features = new ol.format.GeoJSON().readFeatures(gj, {
            featureProjection: 'EPSG:3857',
            dataProjection: 'EPSG:4326',
        });
        if (!features.length) return 0;
        const src = layers.hitos.getSource();
        const seen = new Set(src.getFeatures().map(f => {
            const c = f.getGeometry().getCoordinates();
            return `${f.get('carretera') || ''}:${f.get('pk') || ''}:${c[0].toFixed(1)}:${c[1].toFixed(1)}`;
        }));
        const add = [];
        for (const f of features) {
            if (!Number.isFinite(Number(f.get('pk')))) continue;
            const c = f.getGeometry().getCoordinates();
            const key = `${f.get('carretera') || ''}:${f.get('pk') || ''}:${c[0].toFixed(1)}:${c[1].toFixed(1)}`;
            if (seen.has(key)) continue;
            seen.add(key);
            add.push(f);
        }
        if (!add.length) return 0;
        src.addFeatures(add);
        APP_STATE.markerpostsLoaded = true;
        updateLayerCounts();
        syncVideoFrame();
        relocateTranscript();
        renderTranscript();
        return add.length;
    } catch (err) {
        if (!current()) return 0;
        console.warn('No se pudieron cargar hitos por bbox del video:', err);
        return 0;
    }
}

function leerBusquedaPk(value) {
    const text = String(value ?? '').trim();
    const desdeHito = /^(\d+)\s*\+\s*(\d+)$/.exec(text);
    if (desdeHito) {
        const hito = Number(desdeHito[1]), metros = Number(desdeHito[2]);
        if (!Number.isSafeInteger(hito) || !Number.isSafeInteger(metros)) return null;
        return {hito, metros, label:`${hito}+${String(metros).padStart(3, '0')}`};
    }
    if (!/^\d+(?:[.,]\d+)?$/.test(text)) return null;
    const pk = Number(text.replace(',', '.'));
    return Number.isFinite(pk) ? {pk, label:text} : null;
}

function coordenadasBusquedaPk(query, refs, esEje) {
    if (!refs.length) return [];
    const porOrigen = new Map();
    for (const ref of refs) {
        const origen = esEje ? ref.get('origen') : null;
        if (!porOrigen.has(origen)) porOrigen.set(origen, []);
        porOrigen.get(origen).push(ref);
    }
    const targets = [];
    for (const grupo of porOrigen.values()) {
        const orden = grupo.slice().sort((a, b) => Number(a.get('pk')) - Number(b.get('pk')));
        if (query.hito !== undefined) {
            if (esEje) ordenarEmpatesPk(orden);
            const index = orden.findIndex(f => Number(f.get('pk')) === query.hito);
            if (index < 0) continue;
            if (query.metros === 0) targets.push(orden[index].getGeometry().getCoordinates());
            else if (esEje) {
                const coord = coordenadaDesdeHito(query, orden, index);
                if (coord) targets.push(coord);
            }
            continue;
        }
        const upperIndex = orden.findIndex(f => Number(f.get('pk')) >= query.pk);
        if (upperIndex < 0) continue;
        const upper = orden[upperIndex];
        const upperPk = Number(upper.get('pk'));
        const end = upper.getGeometry().getCoordinates();
        if (upperPk === query.pk) {
            targets.push(end);
            continue;
        }
        if (!upperIndex) continue;
        const lowerPk = Number(orden[upperIndex - 1].get('pk'));
        // Los hitos pueden estar repetidos en distintos márgenes de la vía.
        for (const lower of orden.filter(f => Number(f.get('pk')) === lowerPk)) {
            const vecino = orden.find(f => Number(f.get('pk')) === upperPk && referenciasPkContinuas(lower, f, esEje));
            if (!vecino) continue;
            targets.push(interpolateCoords(lower.getGeometry().getCoordinates(), vecino.getGeometry().getCoordinates(),
                (query.pk - lowerPk) / (upperPk - lowerPk)));
            break;
        }
    }
    return targets;
}

function ordenarEmpatesPk(orden) {
    // CEDEX conserva ocasionalmente varios puntos físicos con el mismo PK.
    // Ordenarlos según el eje entre sus vecinos evita retrocesos al acumular metros.
    for (let start = 0; start < orden.length;) {
        let end = start + 1;
        while (end < orden.length && Number(orden[end].get('pk')) === Number(orden[start].get('pk'))) end++;
        if (end - start > 1 && start > 0 && end < orden.length) {
            const a = orden[start - 1].getGeometry().getCoordinates();
            const b = orden[end].getGeometry().getCoordinates();
            const projection = (f) => {
                const [x, y] = f.getGeometry().getCoordinates();
                return (x - a[0]) * (b[0] - a[0]) + (y - a[1]) * (b[1] - a[1]);
            };
            orden.splice(start, end - start, ...orden.slice(start, end).sort((f, g) => projection(f) - projection(g)));
        }
        start = end;
    }
}

function coordenadaDesdeHito({hito, metros}, orden, index) {
    let restante = metros;
    for (let i = index + 1; i < orden.length; i++) {
        const a = orden[i - 1], b = orden[i];
        const pkA = Number(a.get('pk')), pkB = Number(b.get('pk'));
        if (pkA >= hito + 1 || pkB - pkA > 0.060 + 1e-9) break;
        const inicio = a.getGeometry().getCoordinates(), fin = b.getGeometry().getCoordinates();
        if (distanciaPk(inicio, fin) > 60) break;
        const limite = pkB > hito + 1 ? (hito + 1 - pkA) / (pkB - pkA) : 1;
        const extremo = interpolateCoords(inicio, fin, limite);
        const longitud = distanciaPk(inicio, extremo);
        if (restante <= longitud && longitud > 0) return interpolateCoords(inicio, extremo, restante / longitud);
        restante -= longitud;
    }
    return null;
}

function buscarPK(axis = null) {
    const carretera = document.getElementById('pk-carretera').value;
    const query = leerBusquedaPk(document.getElementById('pk-valor').value);
    const feedback = document.getElementById('pk-lookup-feedback');
    const informar = (msg) => { if (feedback) feedback.textContent = msg; showToast(msg, 3500); };
    if (!carretera) return informar('Selecciona una carretera.');
    if (!query) return informar('Introduce un PK como 120+600 o 120,600.');

    const refs = axis?.length ? axis : getMarkerpostsForRoad(carretera);
    const esEje = Boolean(axis?.length || (EJE.road === carretera && EJE.feats.length));
    if (!refs.length) return informar(`No hay referencias disponibles para ${carretera}.`);
    if (query.pk !== undefined && (query.pk < Number(refs[0].get('pk')) || query.pk > Number(refs.at(-1).get('pk')))) {
        return informar('El p.k. está fuera del tramo con referencia disponible.');
    }
    const targets = coordenadasBusquedaPk(query, refs, esEje);
    if (!targets.length) return informar('No hay un eje continuo que sitúe ese PK desde su hito.');
    const pasaje = inferRoadFromVideoName(VIDEO.currentName) === carretera ? tiempoVideoEnPk(targets) : null;
    const coord = pasaje?.coord || targets[0];
    const label = `${carretera} PK ${query.label}`;
    if (pasaje && VIDEO.el && irAlInstantePk(pasaje.time, query)) {
        informar(`${label} · vídeo ${pasaje.time.toFixed(2).replace('.', ',')} s`);
    } else informar(label);
    map.getView().animate({center:coord, zoom:15, duration:700});
    const tmpFeat = new ol.Feature({geometry:new ol.geom.Point(coord), label:`PK ${query.label}`});
    layers.notas.getSource().addFeature(tmpFeat);
    setTimeout(() => layers.notas.getSource().removeFeature(tmpFeat), 8000);
}

async function buscarPkDesdeMapa(event) {
    event.preventDefault();
    const road = document.getElementById('pk-carretera').value;
    const texto = document.getElementById('pk-valor').value;
    if (!road || !leerBusquedaPk(texto) || (EJE.road === road && EJE.feats.length)) return buscarPK();
    const button = document.getElementById('pk-lookup-button');
    if (button.disabled) return;
    button.disabled = true;
    try {
        const axis = await consultarEjeCarretera(road).catch(() => []);
        if (road === document.getElementById('pk-carretera').value && texto === document.getElementById('pk-valor').value) {
            buscarPK(axis);
        }
    } finally {
        button.disabled = false;
    }
}

function coordsToPK() {
    const lon = parseFloat(document.getElementById('gps-lon').value);
    const lat = parseFloat(document.getElementById('gps-lat').value);
    if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lon) > 180 || Math.abs(lat) > 90) { showToast('Introduce coordenadas válidas', 2000); return; }
    const coord = ol.proj.fromLonLat([lon, lat]);

    const result = document.getElementById('pk-result');
    result.style.display = 'block';
    const info = pkAtCoord(coord, null);
    if (!info) result.textContent = 'Sin referencia de p.k. suficientemente próxima para estas coordenadas.';
    else result.innerHTML = `<b>${escapeHtml(info.road)}</b> · PK ${info.pk.toFixed(3)}<br><small style="color:var(--text2)">${info.source === 'eje' ? 'Referencia del eje de carretera' : 'Estimación desde hitos cercanos'}</small>`;
    map.getView().animate({ center: coord, zoom: 15, duration: 600 });
}

// ═══════════════════════════════════════════
// NAVEGACIÓN
// ═══════════════════════════════════════════
function geolocate() {
    if (!navigator.geolocation) { showToast('Geolocalización no disponible', 2500); return; }
    showLoading(true, 'Obteniendo ubicación...');
    navigator.geolocation.getCurrentPosition(
        pos => {
            showLoading(false);
            map.getView().animate({ center: ol.proj.fromLonLat([pos.coords.longitude, pos.coords.latitude]), zoom:16, duration:700 });
        },
        () => { showLoading(false); showToast('No se pudo obtener la ubicación', 2500); }
    );
}

function zoomToSpain() {
    map.getView().animate({ center: ol.proj.fromLonLat([-3.5, 40.4]), zoom:6, duration:700 });
}

function zoomToExtent() {
    let ext = ol.extent.createEmpty();
    Object.entries(layers).forEach(([k,l]) => {
        if (['osm','pnoa','ign','topo','catastro','trafico'].includes(k)) return;
        if (!l.getVisible()) return;
        const src = l.getSource();
        if (src?.getFeatures?.()?.length) ol.extent.extend(ext, src.getExtent());
    });
    if (ol.extent.isEmpty(ext) && layers.trazado?.getVisible() && layers.hitos.getSource().getFeatures().length) {
        ext = layers.hitos.getSource().getExtent();
    }
    if (ol.extent.isEmpty(ext)) { showToast('No hay capas activas con datos', 2000); return; }
    map.getView().fit(ext, { padding:[60,60,60,60], maxZoom:16, duration:700 });
}

// ═══════════════════════════════════════════
// EXPORTAR
// ═══════════════════════════════════════════
function exportPNG() {
    showToast('Generando imagen...', 1500);
    map.once('rendercomplete', () => {
        const canvas = document.createElement('canvas');
        const size = map.getSize();
        canvas.width = size[0]; canvas.height = size[1];
        const ctx = canvas.getContext('2d');
        document.querySelectorAll('.ol-layer canvas').forEach(c => {
            if (!c.width) return;
            const op = parseFloat(c.parentNode.style.opacity || '1');
            ctx.globalAlpha = op;
            const t = c.style.transform, m = t.match(/^matrix\(([^)]*)\)$/);
            if (m) { const v = m[1].split(',').map(Number); ctx.transform(...v); }
            ctx.drawImage(c, 0, 0);
            ctx.setTransform(1,0,0,1,0,0);
        });
        ctx.globalAlpha = 1;
        const a = document.createElement('a');
        a.href = canvas.toDataURL();
        a.download = `geocoex-gis-${Date.now()}.png`;
        a.click();
        showToast('PNG exportado', 2000);
    });
    map.renderSync();
}

function exportGeoJSON() {
    const writer = new ol.format.GeoJSON();
    let selected;
    try { selected=visibleExportFeatures(); }
    catch (_) { showToast('No se puede exportar esta selección. Vuelva a cargar sus observaciones.', 5000); return; }
    const features = selected.map(({feature, layer}) => {
        const item = writer.writeFeatureObject(feature, { featureProjection:'EPSG:3857', dataProjection:'EPSG:4326' });
        item.properties = {...item.properties, capa:layer};
        delete item.properties._hidden;
        return item;
    });
    const collection = {type:'FeatureCollection', features};
    const blob = new Blob([JSON.stringify(collection, null, 2)], { type:'application/geo+json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
    a.download = `geocoex-${Date.now()}.geojson`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    showToast('GeoJSON exportado', 2000);
}

function exportCSV() {
    let selected;
    try { selected=visibleExportFeatures(); }
    catch (_) { showToast('No se puede exportar esta selección. Vuelva a cargar sus observaciones.', 5000); return; }
    const rows = [['Tipo','ID','Carretera','PK','Fecha','Estado','Lat','Lon',
        'Instante (s)','Agrupación visual','Referencia de posición','Fuente','Vídeo','Clase','Confianza']];
    selected.forEach(({feature:f, layer:k}) => {
            const p = f.getProperties();
            let lat='', lon='';
            const geom = f.getGeometry();
            if (geom?.getType() === 'Point') {
                const ll = ol.proj.toLonLat(geom.getCoordinates());
                lon = ll[0].toFixed(6); lat = ll[1].toFixed(6);
            }
            rows.push([k, p.id ?? p.num ?? '', p.carretera ?? '', p.pk ?? p.PK ?? '', p.fecha ?? '', p.estado ?? p.state ?? '', lat, lon,
                p.t ?? '', p.visual_group ?? '', p.position_note ?? p.position_reference ?? '', p.source ?? '',
                p.source_video ?? '', p.class_name ?? '', p.confidence ?? p.score ?? '']);
    });
    const csv = '\uFEFF' + rows.map(r => r.map(csvExportCell).join(',')).join('\r\n');
    const blob = new Blob([csv], { type:'text/csv' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
    a.download = `geocoex-${Date.now()}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    showToast('CSV exportado', 2000);
}

function csvExportCell(value) {
    let text=String(value ?? '');
    // Las comillas CSV no impiden que una hoja de cálculo ejecute fórmulas.
    // Conservar coordenadas y otros números literales; proteger texto activo.
    if (typeof value==='string' && (/^[\u0000-\u0020]*[=+@-]/.test(text) || /^[\t\r\n]/.test(text))
            && !/^[+-]?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(text)) text="'"+text;
    return '"'+text.replace(/"/g, '""')+'"';
}

function visibleExportFeatures() {
    const result = [];
    const exportLayers = {...layers};
    if (typeof VISION !== 'undefined') Object.entries(VISION.layers).forEach(([domain, layer]) => { exportLayers['vision_' + domain] = layer; });
    if (typeof SIGNS !== 'undefined' && SIGNS.layer) exportLayers.estudio_senales = SIGNS.layer;
    if (typeof VIDEO !== 'undefined' && VIDEO.layers.full) exportLayers.estudio_trayecto = VIDEO.layers.full;
    if (typeof VIDEO !== 'undefined' && VIDEO.layers.done) exportLayers.estudio_recorrido = VIDEO.layers.done;
    if (typeof TRANSCRIPT !== 'undefined' && TRANSCRIPT.layer) exportLayers.transcripcion = TRANSCRIPT.layer;
    Object.entries(exportLayers).forEach(([name, layer]) => {
        if (!layer?.getVisible?.()) return;
        const source = layer._rawSource || layer.getSource?.();
        if (!source || typeof source.getFeatures !== 'function') return;
        source.getFeatures().filter(f => !f.get('_hidden') && f.getGeometry()).forEach(feature => {
            if (name === 'estudio_trayecto' || name === 'estudio_recorrido') {
                const geometry = feature.getGeometry(), coordinates = geometry.getCoordinates();
                const lines = geometry.getType() === 'LineString' ? [coordinates] : coordinates;
                if (!lines.some(line => line.length >= 2 && line.some(c => c[0] !== line[0][0] || c[1] !== line[0][1]))) return;
            }
            const observations=name==='vision_contencion' && feature.get('va_tramo') ? vaCbExportObservaciones(feature) : [feature];
            observations.forEach(item=>result.push({feature:item, layer:name}));
        });
    });
    return result;
}

function copyLink() {
    navigator.clipboard.writeText(window.location.href)
        .then(()  => showToast('Enlace copiado', 2000))
        .catch(() => showToast('Copia la URL del navegador', 2500));
}

function copyCoords(lon, lat) {
    navigator.clipboard.writeText(`${lat.toFixed(6)}, ${lon.toFixed(6)}`);
    showToast('Coordenadas copiadas', 1500);
}

// ═══════════════════════════════════════════
// SIDEBAR / UI
// ═══════════════════════════════════════════
function initSidebar() {
    const sidebar = document.getElementById('sidebar');
    const tabs = document.querySelectorAll('.stab');
    tabs.forEach(tab => {
        tab.addEventListener('click', () => {
            tabs.forEach(button => {
                const active = button === tab;
                button.classList.toggle('active', active);
                button.setAttribute('aria-pressed', String(active));
            });
            document.querySelectorAll('.tab-pane').forEach(p => p.classList.remove('active'));
            document.getElementById('tab-' + tab.dataset.tab).classList.add('active');
            if (sidebar?.classList.contains('collapsed')) toggleSidebar();
        });
    });
    if (sidebar && window.matchMedia?.('(max-width: 720px)').matches && !sidebar.classList.contains('collapsed')) toggleSidebar();
    // Herramienta identify activa al inicio
    document.getElementById('btn-identify')?.classList.add('active');
    document.getElementById('tb-identify')?.classList.add('active');
}

function toggleSidebar() {
    const collapsed = document.getElementById('sidebar').classList.toggle('collapsed');
    document.getElementById('tb-sidebar')?.setAttribute('aria-expanded', String(!collapsed));
    setTimeout(() => map.updateSize(), 280);
}

function toggleGroup(hdr, expand = hdr.classList.contains('collapsed')) {
    hdr.classList.toggle('collapsed', !expand);
    hdr.nextElementSibling.classList.toggle('collapsed', !expand);
    if (hdr.hasAttribute('aria-expanded')) hdr.setAttribute('aria-expanded', String(expand));
}

function expandAllGroups() {
    document.querySelectorAll('#layer-tree .lgroup-hdr').forEach(h => h.classList.remove('collapsed'));
    document.querySelectorAll('#layer-tree .lgroup-body').forEach(b => b.classList.remove('collapsed'));
}
function collapseAllGroups() {
    document.querySelectorAll('#layer-tree .lgroup-hdr').forEach(h => h.classList.add('collapsed'));
    document.querySelectorAll('#layer-tree .lgroup-body').forEach(b => b.classList.add('collapsed'));
}

function toggleFullscreen() {
    const el = document.getElementById('app');
    if (!document.fullscreenElement) {
        el.requestFullscreen?.();
        document.getElementById('tb-fullscreen').innerHTML = '<i class="fa-solid fa-compress"></i>';
    } else {
        document.exitFullscreen?.();
        document.getElementById('tb-fullscreen').innerHTML = '<i class="fa-solid fa-expand"></i>';
    }
}

// ═══════════════════════════════════════════
// ATAJOS DE TECLADO
// ═══════════════════════════════════════════
function initKeyboardShortcuts() {
    document.addEventListener('keydown', e => {
        if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.target.tagName === 'TEXTAREA') return;
        switch(e.key.toLowerCase()) {
            case 'i': activateTool('identify'); break;
            case 'd': activateTool('measureDist'); break;
            case 'a': activateTool('measureArea'); break;
            case 'g': geolocate(); break;
            case 'f': toggleFullscreen(); break;
            case 'escape': { closePopup(); clearMeasure(); activateTool('identify'); break; }
            case 'p': toggleSidebar(); break;
        }
    });
}

// ═══════════════════════════════════════════
// CONTEXT MENU
// ═══════════════════════════════════════════
function initContextMenu() {
    document.getElementById('map').addEventListener('contextmenu', e => e.preventDefault());
}

// ═══════════════════════════════════════════
// STATUS BAR
// ═══════════════════════════════════════════
function updateStatusBar() {
    const view = map.getView();
    const zoom = view.getZoom();
    const res  = view.getResolution();
    document.getElementById('sb-zoom').textContent  = zoom?.toFixed(1) ?? '—';
    document.getElementById('sb-scale').textContent = res ? Math.round(res * 3779).toLocaleString('es') : '—';
    updateActiveLayerCount();
}

// ═══════════════════════════════════════════
// PERMALINK
// ═══════════════════════════════════════════
function saveToURL() {
    const v = map.getView();
    const c = ol.proj.toLonLat(v.getCenter());
    history.replaceState(null, '', `#map=${v.getZoom().toFixed(2)}/${c[1].toFixed(5)}/${c[0].toFixed(5)}`);
}

function restoreFromURL() {
    const h = window.location.hash;
    if (!h?.startsWith('#map=')) return;
    const [z, lat, lon] = h.slice(5).split('/').map(Number);
    if (!isNaN(z) && !isNaN(lat) && !isNaN(lon)) {
        map.getView().setCenter(ol.proj.fromLonLat([lon, lat]));
        map.getView().setZoom(z);
    }
}

// ═══════════════════════════════════════════
// LOADING / TOAST
// ═══════════════════════════════════════════
function showLoading(show, msg='Cargando...') {
    const el = document.getElementById('loading-indicator');
    document.getElementById('loading-text').textContent = msg;
    el.classList.toggle('show', show);
}

let toastTimer;
function showToast(msg, ms=3000) {
    const t = document.getElementById('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

// ═══════════════════════════════════════════
// VÍDEO GEORREFERENCIADO  ·  correlación vídeo ↔ trayecto en el mapa
// ═══════════════════════════════════════════
const VIDEO = {
    el: null,            // <video>
    points: [],          // [{t, lon, lat, speed, c:[x,y]}]
    framePosition: false,
    duration: 0,
    offset: 0,           // desfase manual vídeo↔GPS (s)
    raf: null,
    layers: {},
    objectUrl: null,
    originalPageTitle: document.title,
};

// Huella del original que utiliza el etiquetador N-110 para sus fotogramas.
const N110_LABELER_SHA = '3bf129639fe71ba527f6e5084ba803d36980adff72df269d19bb1f7393b64cdc';

function actualizarAccesoEtiquetadorN110() {
    const boton = document.getElementById('study-open-n110-labeler');
    if (!boton) return;
    boton.hidden = VIDEO.currentName !== 'N-110.mp4' || VIDEO.sourceSha !== N110_LABELER_SHA ||
        isStudyReadOnly() || typeof window.pywebview?.api?.abrir_etiquetador_n110 !== 'function';
}

async function abrirEtiquetadorN110(boton) {
    actualizarAccesoEtiquetadorN110();
    if (boton.hidden || boton.disabled) return;
    const generation = VIDEO.loadGeneration;
    boton.disabled = true;
    try {
        await window.pywebview.api.abrir_etiquetador_n110();
        if (VIDEO.loadGeneration === generation) VIDEO.el?.pause();
    } catch (error) {
        console.error(error);
        showToast('No se pudo abrir el etiquetador de la N-110.');
    } finally {
        boton.disabled = false;
    }
}

window.addEventListener?.('pywebviewready', actualizarAccesoEtiquetadorN110, {once:true});

function setStudyVideoName(name) {
    if (name !== VIDEO.currentName && typeof resetStudyReconstruction === 'function') resetStudyReconstruction();
    VIDEO.currentName = name;
    document.title = name + ' · ' + VIDEO.originalPageTitle;
    const playerTitle = document.getElementById('vp-title');
    if (playerTitle) playerTitle.textContent = name;
}

function initVideoModule() {
    if (!map) return;

    // Azul ALVAC para el recorrido pendiente; verde para el reproducido.
    VIDEO.layers.full = new ol.layer.Vector({
        source: new ol.source.Vector(),
        style: new ol.style.Style({
            stroke: new ol.style.Stroke({ color:'#1995DC', width:5 })
        }),
        zIndex: 95
    });
    // Capa: trayecto recorrido (brillante, crece con el vídeo)
    VIDEO.layers.done = new ol.layer.Vector({
        source: new ol.source.Vector(),
        style: new ol.style.Style({
            stroke: new ol.style.Stroke({ color:'#2E7D32', width:5 })
        }),
        zIndex: 96
    });
    // Capa: coche (marcador con rumbo)
    VIDEO.layers.car = new ol.layer.Vector({
        source: new ol.source.Vector(),
        style: styleCar,
        zIndex: 98
    });

    map.addLayer(VIDEO.layers.full);
    map.addLayer(VIDEO.layers.done);
    map.addLayer(VIDEO.layers.car);

    VIDEO.el = document.getElementById('vp-video');
    document.getElementById('vp-seek-form')?.addEventListener('submit', seekStudyVideoFromInput);
    document.getElementById('vp-pk-form')?.addEventListener('submit', seekStudyVideoFromPk);
    document.getElementById('vp-seek-time')?.addEventListener('input', () => setStudyVideoTimeFeedback(''));
    VIDEO.el.addEventListener('timeupdate', syncVideoFrame);
    VIDEO.el.addEventListener('timeupdate', () => { if (VIDEO.el.paused) syncSignOverlay(); });
    VIDEO.el.addEventListener('seeking', () => { invalidateVideoPresentedFrame(); resetSignOverlay(); if (typeof drawAutomaticVideo==='function') drawAutomaticVideo(null); observeVideoPresentedFrames(); });
    VIDEO.el.addEventListener('seeked', () => onStudyVideoSeeked());
    VIDEO.el.addEventListener('loadeddata', observeVideoPresentedFrames);
    VIDEO.el.addEventListener('play',  startVideoLoop);
    VIDEO.el.addEventListener('seeked', syncVideoFrame);
    VIDEO.el.addEventListener('pause', stopVideoLoop);
    VIDEO.el.addEventListener('ended', stopVideoLoop);
    VIDEO.el.addEventListener('loadedmetadata', onStudyVideoMetadata);
    VIDEO.el.addEventListener('error', () => {
        if (VIDEO.el.error && VIDEO.pendingMapSeek) {
            VIDEO.pendingMapSeek = null;
            syncVideoFrame();
        }
    });

    const _vp = document.getElementById('video-player');
    if (_vp) _vp.dataset.persist = '1';
    makeDraggable(_vp, document.getElementById('vp-bar'), { onClose: () => toggleStudyVideo(false) });
    loadMediaVideos();

    // Registrar interacción del usuario con el mapa para no pelear con "seguir"
    map.on('pointerdrag', () => { VIDEO._lastUserMove = Date.now(); });
    try {
        map.getViewport().addEventListener('wheel', () => { VIDEO._lastUserMove = Date.now(); }, { passive: true });
    } catch (e) {}

    // Recalcular el etiquetado al redimensionar/maximizar (overlay responsive)
    window.addEventListener('resize', syncSignOverlay);
    VIDEO.el.addEventListener('loadedmetadata', syncSignOverlay);
    if (window.ResizeObserver) {
        try {
            const ro = new ResizeObserver(() => syncSignOverlay());
            ro.observe(document.getElementById('video-player'));
            ro.observe(VIDEO.el);
        } catch (e) {}
    }

    // El botón de pantalla completa del <video> nativo solo agranda el vídeo y
    // deja fuera el overlay de señales; y "redirigir" el fullscreen al contenedor
    // falla (pierde el gesto del usuario y el navegador lo bloquea). Solución
    // fiable: salir del fullscreen nativo y MAXIMIZAR la ventana por CSS, que
    // rellena el viewport y mantiene el overlay encima.
    document.addEventListener('fullscreenchange', () => {
        const fsEl = document.fullscreenElement;
        const player = document.getElementById('video-player');
        if (fsEl === VIDEO.el && player) {
            document.exitFullscreen?.();
            toggleMaximize(player);   // alterna maximizar/restaurar de forma fiable
        }
        // Recalcular posiciones de los recuadros tras el cambio de tamaño
        setTimeout(syncSignOverlay, 80);
    });
}
document.addEventListener('DOMContentLoaded', initVideoModule);

// ── Vídeos guardados en la carpeta media/ del proyecto ──
async function loadMediaVideos() {
    const sel = document.getElementById('media-video-select');
    if (!sel) return;
    try {
        const request = new URLSearchParams(window.location.search);
        const name = request.get('video') || request.get('estudio') || 'N-110.mp4';
        const query = new URLSearchParams({summary: '1'});
        APP_STATE.providerStudyName = request.get('read_only') === '1' && request.get('consulta_proveedor') === '1'
            ? request.get('video') : null;
        if (request.get('read_only') !== '1' || request.get('video') || request.get('estudio')) query.set('file', name);
        if (APP_STATE.providerStudyName) query.set('consulta_proveedor', '1');
        const data = await fetchJson('/api/study-videos?' + query);
        const study = data?.videos?.find(video => video.name === name);
        APP_STATE.studyVideos = new Map(study ? [[name, study]] : []);
        sel.replaceChildren();
        if (study) sel.add(new Option(name === 'N-110.mp4' ? 'N-110' : name, encodeURIComponent(name)));
        const readiness = document.getElementById('study-readiness');
        if (readiness && !study) readiness.textContent = 'Vídeo de estudio no disponible: ' + name;
        await loadRequestedStudyVideo();
    } catch (err) {
        console.error('media-videos:', err);
        const readiness = document.getElementById('study-readiness');
        if (readiness) readiness.textContent = 'No se pudo comprobar el material de estudio: ' + err.message;
    }
}

function isStudyReadOnly() {
    return new URLSearchParams(window.location.search).get('read_only') === '1';
}

function applyStudyReadOnlyMode() {
    if (!isStudyReadOnly()) return;
    const banner = document.getElementById('study-read-only'); if (banner) banner.hidden = false;
    for (const button of document.querySelectorAll('button[onclick]')) {
        if (/^(analyzeFullVideo|detectSignsVideo|rehacerDeteccionSenales|transcribeNow|generateGemelo)\(/.test(button.getAttribute('onclick') || '') || (button.getAttribute('onclick') || '').includes("launchPlugin('deteccion'")) {
            button.disabled = true; button.title = 'Consulta de resultados: los cálculos nuevos están desactivados; se muestran los resultados ya preparados.';
        }
    }
    const redetect = document.getElementById('ia-siempre'); if (redetect) redetect.disabled = true;
    for (const id of ['study-import-media','video-file']) { const control = document.getElementById(id); if (control) { control.disabled = true; control.title = 'Consulta de resultados: no se importan archivos nuevos; elija un vídeo de la lista.'; } }
}
document.addEventListener('DOMContentLoaded', applyStudyReadOnlyMode);

async function loadRequestedStudyVideo() {
    if (APP_STATE.requestedStudyVideoHandled) return;
    const name = new URLSearchParams(window.location.search).get('video');
    if (!name) return;
    APP_STATE.requestedStudyVideoHandled = true;
    document.querySelector('.stab[data-tab="video"]')?.click();
    const study = APP_STATE.studyVideos?.get(name);
    const readiness = document.getElementById('study-readiness');
    const provider = APP_STATE.providerStudyName === name;
    if (!(provider ? study?.apto_consulta_proveedor : study?.apto_estudio)) {
        const reasons = provider ? study?.motivos_consulta_proveedor : study?.motivos;
        if (readiness) readiness.textContent = `No se puede abrir «${name}» para estudio: ` + (reasons?.join('; ') || 'no figura como vídeo con posicionamiento verificable en el catálogo.');
        return;
    }
    const selector = document.getElementById('media-video-select');
    selector.value = encodeURIComponent(name);
    // Un enlace ordinario sólo preselecciona el archivo. El enlace a una
    // evidencia identificada abre únicamente esa revisión del vídeo comprobado.
    const requested=new URLSearchParams(window.location.search);
    const key=requested.get('revision');
    if (!key && requested.get('abrir_estudio') === '1') {
        await loadSelectedStudyVideo();
        return;
    }
    if (requested.get('vista') === '3d' && !key) {
        const tiempo = Number(requested.get('t') || 0);
        if (!Number.isFinite(tiempo) || tiempo < 0) return;
        const carga = loadSelectedStudyVideo(), generacion = VIDEO.loadGeneration;
        await carga;
        if (VIDEO.loadGeneration !== generacion || VIDEO.currentName !== name) return;
        if (!seekStudyVideo(tiempo)) {
            VIDEO.pendingMapSeek = {time:tiempo, name, generation:generacion, points:VIDEO.points};
        }
        const boton = document.querySelector('[aria-controls="study-3d-body"]');
        if (boton) toggleGroup(boton, true);
        return;
    }
    if (!key && requested.get('auto')==='1' && typeof openAutomaticStudyAt==='function') {
        const target=Number(requested.get('t') || 0);
        if (!Number.isFinite(target) || target<0) return;
        const loading=loadSelectedStudyVideo(),generation=VIDEO.loadGeneration;
        await loading;
        if (VIDEO.loadGeneration===generation && VIDEO.currentName===name && selector.value===encodeURIComponent(name)) {
            openAutomaticStudyAt(target,name,generation);
        }
        return;
    }
    if (key && (!Array.isArray(study.review_points) || study.review_points.some(p=>p.id===key))) {
        const task=loadSelectedStudyVideo(), generation=VIDEO.loadGeneration;
        await task;
        if (VIDEO.loadGeneration===generation && VIDEO.currentName===name &&
            selector.value===encodeURIComponent(name) && typeof openStudyReviewPoint==='function' &&
            APP_STATE.studyVideos.get(name)?.review_points?.some(p=>p.id===key)) {
            openStudyReviewPoint(key);
        }
    }
}

function loadSelectedStudyVideo() {
    const selected = document.getElementById('media-video-select');
    if (!selected?.value) { showToast('Selecciona un vídeo antes de cargar el estudio.',3000); selected?.focus(); return; }
    return onMediaVideoChosen(selected.value);
}

function cancelVideoPlayback() {
    if (typeof resetVisionPlaybackGeometry === 'function') resetVisionPlaybackGeometry();
    if (typeof resetVisionVideoMasks === 'function') resetVisionVideoMasks();
    VIDEO.playbackJob?.finish({ cancelled:true });
}

function videoPlaybackUrl(playback, name, proxy) {
    const prefix = proxy ? '/media/playback/' : '/media/videos/';
    const expected = proxy && /^[a-f0-9]{64}$/.test(playback?.source_sha256 || '')
        ? playback.source_sha256 + '.h264.mp4' : name + (proxy ? '.h264.mp4' : '');
    const url = playback?.url || (!proxy ? prefix + encodeURIComponent(name) : '');
    const accepted=[expected, proxy ? name+'.h264.mp4' : name];
    if (proxy && playback.display_transform?.source_sha256===playback.source_sha256 &&
        playback.display_transform?.proxy_sha256===playback.proxy_sha256 && /^[a-f0-9]{64}$/.test(playback.source_sha256)) {
        accepted.push(playback.source_sha256+'.display-v1.h264.mp4');
        if (playback.display_transform.recipe==='ffmpeg_autorotate_scale_h264_v2' &&
            playback.temporal_transform?.source_sha256===playback.source_sha256 &&
            playback.temporal_transform?.proxy_sha256===playback.proxy_sha256)
            accepted.push(playback.source_sha256+'.display-v2.h264.mp4');
    }
    if (typeof url !== 'string' || !url.startsWith(prefix) || /[?#]/.test(url) ||
            !accepted.includes(decodeURIComponent(url.slice(prefix.length)))) {
        throw new Error('La copia de reproducción no corresponde al vídeo.');
    }
    return url;
}

function prepareVideoPlayback(name, generation, study, options = {}) {
    const current = () => VIDEO.currentName === name && VIDEO.loadGeneration === generation;
    if (!current()) return Promise.resolve({ cancelled:true });
    if (VIDEO.playbackJob?.name === name && VIDEO.playbackJob.generation === generation) {
        const job = VIDEO.playbackJob;
        options.onPlaybackStart?.(job);
        return job.promise;
    }
    cancelVideoPlayback();
    const status = document.getElementById('video-status');
    const message = text => { if (current() && status) status.textContent = text; };
    const apply = (playback, proxy) => {
        if (!current()) return false;
        const url = videoPlaybackUrl(playback, name, proxy);
        if (VIDEO.el.getAttribute('src') !== url) VIDEO.el.src = url;
        VIDEO.sourceSha = playback?.source_sha256;
        actualizarAccesoEtiquetadorN110();
        if (typeof bindStudyReconstructionPlayback === 'function') {
            bindStudyReconstructionPlayback(name, generation, playback, proxy, VIDEO.el, url);
        }
        if (typeof setStudyReview === 'function') setStudyReview(study?.review_points, name, generation);
        if (typeof setMurciaResults === 'function') setMurciaResults(study?.salidas_murcia === true);
        if (typeof cargarGrabadoraCampo === 'function') cargarGrabadoraCampo(study?.grabadora_campo);
        if (typeof rememberVisionPlaybackGeometry === 'function') rememberVisionPlaybackGeometry(name,generation,playback,proxy,VIDEO.el,url);
        if (typeof loadAutomaticVideo === 'function') loadAutomaticVideo(name,generation,playback,proxy,undefined,false,study?.automatic_video!==false);
        if (study?.vision_video_masks===true && typeof loadVisionVideoMasks==='function') loadVisionVideoMasks(name,generation);
        if (VIDEO.objectUrl) { URL.revokeObjectURL(VIDEO.objectUrl); VIDEO.objectUrl = null; }
        return true;
    };
    const playback = study?.playback;
    const codec = playback?.source_codec || study?.medios?.codec;
    if (playback?.proxy || (codec === 'h264' && /\.(mp4|m4v)$/i.test(name))) {
        try {
            apply(playback, !!playback?.proxy);
            return Promise.resolve({ ok:true, playback });
        } catch (error) {
            message(error.message);
            return Promise.resolve({ ok:false, error:error.message });
        }
    }
    if (isStudyReadOnly()) {
        message('No hay una copia compatible preparada para este vídeo.');
        return Promise.resolve({ ok:false, unavailable:true });
    }
    let resolve;
    const job = { name, generation, es:null, settled:false, promise:new Promise(done => { resolve = done; }) };
    job.finish = result => {
        if (job.settled) return;
        job.settled = true;
        job.es?.close();
        if (VIDEO.playbackJob === job) VIDEO.playbackJob = null;
        resolve(result);
    };
    VIDEO.playbackJob = job;
    options.onPlaybackStart?.(job);
    if (job.settled) return job.promise;
    const active = () => !job.settled && VIDEO.playbackJob === job && current();
    const fail = error => {
        if (active()) {
            if (VIDEO.pendingMapSeek) {
                VIDEO.pendingMapSeek = null;
                syncVideoFrame();
            }
            message('No se pudo preparar el vídeo: ' + (error.message || String(error)));
        }
        job.finish(active() ? { ok:false, error:error.message || String(error) } : { cancelled:true });
    };
    message('Preparando reproducción del vídeo…');
    (async () => {
        try {
            const url = await authorizedUrl('/api/playback-stream?file=' + encodeURIComponent(name));
            if (!active()) { job.finish({ cancelled:true }); return; }
            if (isStudyReadOnly()) { message('No hay una copia compatible preparada para este vídeo.'); job.finish({ ok:false, unavailable:true }); return; }
            const es = new EventSource(url);
            job.es = es;
            es.onmessage = event => {
                if (!active()) { job.finish({ cancelled:true }); return; }
                try {
                    const data = JSON.parse(event.data);
                    if (data.error) { fail(new Error(data.error)); return; }
                    if (data.done) {
                        if (data.completed !== true || data.playback?.available !== true || data.playback?.proxy !== true ||
                                data.playback?.codec !== 'h264' || !/^[a-f0-9]{64}$/.test(data.playback?.source_sha256 || '') ||
                                !/^[a-f0-9]{64}$/.test(data.playback?.proxy_sha256 || '')) {
                            throw new Error('La copia de reproducción no está validada.');
                        }
                        apply(data.playback, true);
                        const row = APP_STATE.studyVideos?.get(name);
                        if (row) row.playback = { ...data.playback, proxy:true };
                        message('Vídeo preparado.');
                        job.finish({ ok:true, playback:data.playback });
                    } else if (data.status) {
                        message(String(data.status));
                    }
                } catch (error) { fail(error); }
            };
            es.onerror = () => fail(new Error('Se interrumpió la preparación.'));
        } catch (error) { fail(error); }
    })();
    return job.promise;
}


async function onMediaVideoChosen(encName) {
    if (typeof resetStudyAnalysis === 'function') resetStudyAnalysis();
    if (!encName) { closeVideoPlayer(); resetTranscript(); replaceVideoSigns([]); return; }
    const name = decodeURIComponent(encName);
    closeVideoPlayer(true);
    const generation = (VIDEO.loadGeneration || 0) + 1;
    VIDEO.loadGeneration = generation;
    resetTranscript();
    clearSignLayer(true);
    replaceVideoSigns([]);
    EJE.road = null; EJE.feats = [];
    setStudyVideoName(name);
    if (typeof refreshStudyAudioControl === 'function') refreshStudyAudioControl();
    const provider = APP_STATE.providerStudyName === name;
    if (!provider) loadNubeOptions();
    for (const id of ['vision-dataset','vision-domain','vision-class']) {
        const selector = document.getElementById(id); if (selector) selector.value = '';
    }
    VISION.independent = false;
    resetStudyVisionLayers();
    loadVisionResults(); // Sólo lee resultados existentes del vídeo; nunca inicia inferencia.
    const study = APP_STATE.studyVideos?.get(name);
    // La reproducción se selecciona tras validar el catálogo actual.
    document.getElementById('video-player').style.display = 'none';
    document.getElementById('study-show-video').hidden = false;
    const status = document.getElementById('video-status');
    status.style.display = 'block';
    status.innerHTML = '<div class="mini-spin" style="display:inline-block"></div> Analizando GPS del vídeo...';
    document.getElementById('video-demo-box').style.display = 'none';
    document.getElementById('video-track-info').style.display = 'none';
    document.getElementById('transcript-box').style.display = 'block';

    const readiness = document.getElementById('study-readiness');
    if (readiness && study) {
        readiness.textContent = (provider ? study.apto_consulta_proveedor : study.apto_estudio)
            ? ''
            : 'No apto para estudio: ' + ((provider ? study.motivos_consulta_proveedor : study.motivos) || []).join('; ');
    }
    try {
            const query = 'file=' + encName + (provider ? '&consulta_proveedor=1' : '');
            const data = await fetchJson('/api/video-track?' + query);
            if (generation !== VIDEO.loadGeneration) return;
            const catalog = await fetchJson('/api/study-videos?' + query);
            if (generation !== VIDEO.loadGeneration || VIDEO.currentName !== name) return;
            if (!Array.isArray(catalog?.videos)) throw new Error('No se pudo validar el catálogo de estudio.');
            const currentStudy = catalog.videos.find(video => video.name === name);
            if (currentStudy) (APP_STATE.studyVideos ??= new Map()).set(name, currentStudy);
            else APP_STATE.studyVideos?.delete(name);
            if (provider && !currentStudy?.apto_consulta_proveedor) {
                throw new Error(currentStudy?.motivos_consulta_proveedor?.join('; ') || 'No se pudo verificar la posición por fotograma del proveedor.');
            }
            if (readiness) readiness.textContent = provider || currentStudy?.apto_estudio ? '' :
                (currentStudy?.motivos?.join('; ') || 'No hay posicionamiento validado para este vídeo.');
            if (data.found) {
                setVideoTrack(data);
                status.innerHTML = `<i class="fa-solid fa-circle-check" style="color:var(--success)"></i> ${VIDEO.framePosition ? 'Posición por fotograma de Alauda · tiempo de montaje' : 'Recorrido GPS del vídeo cargado'}`;
            } else {
                status.innerHTML = `<i class="fa-solid fa-circle-info" style="color:var(--warning)"></i> ${escapeHtml(data.message || 'Sin GPS verificable; no apto para estudio.')}`;
            }
            const prepared = await prepareVideoPlayback(name, generation, currentStudy);
            if (provider && prepared?.ok && generation === VIDEO.loadGeneration && VIDEO.currentName === name) {
                if (typeof setAlaudaResults === 'function') setAlaudaResults(name);
                toggleStudyVideo(true);
            }
    } catch (err) {
            if (generation !== VIDEO.loadGeneration) return;
            console.error(err);
            status.innerHTML = `<i class="fa-solid fa-circle-xmark" style="color:var(--danger)"></i> ${escapeHtml(err.message)}`;
    }
}

async function loadProjectVideoForAnalysis(options = {}) {
    const checkCancelled = () => { if (options.isCancelled?.()) throw new Error('Análisis cancelado.'); };
    checkCancelled();
    const sel = document.getElementById('media-video-select');
    const selected = sel ? sel.value : '';
    const selectedName = selected ? decodeURIComponent(selected) : '';
    const name = selectedName || VIDEO.currentName;
    if (!name) throw new Error('Elige primero un video de media/videos.');
    const encName = encodeURIComponent(name);
    if (VIDEO.currentName !== name || !VIDEO.el.getAttribute('src')) {
        closeVideoPlayer(true);
        EJE.road = null; EJE.feats = [];
        for (const id of ['vision-dataset','vision-domain','vision-class']) {
            const selector = document.getElementById(id); if (selector) selector.value = '';
        }
        VISION.independent = false;
        resetStudyVisionLayers();
        setStudyVideoName(name);
        if (typeof refreshStudyAudioControl === 'function') refreshStudyAudioControl();
        loadNubeOptions();
        // El backend obtiene duración y GPS sin depender del códec del navegador.
        document.getElementById('video-player').style.display = 'none';
        document.getElementById('study-show-video').hidden = false;
        document.getElementById('transcript-box').style.display = 'block';
    }
    const generation = VIDEO.loadGeneration;
    const data = await fetchJson(`/api/video-track?file=${encName}`);
    checkCancelled();
    if (VIDEO.currentName !== name || VIDEO.loadGeneration !== generation) throw new Error('El vídeo cambió durante la carga del posicionamiento.');
    const status = document.getElementById('video-status');
    if (!data.found) {
        document.getElementById('video-demo-box').style.display = 'none';
        if (status) status.innerHTML = mediaBadges(data) +
            `<i class="fa-solid fa-circle-info" style="color:var(--warning)"></i> ${escapeHtml(data.message || 'Sin GPS en el video.')}`;
        throw new Error(data.message || 'El video no tiene GPS utilizable.');
    }
    const catalog = await fetchJson(`/api/study-videos?file=${encName}`);
    checkCancelled();
    if (VIDEO.currentName !== name || VIDEO.loadGeneration !== generation) throw new Error('El vídeo cambió durante la validación del posicionamiento.');
    if (!Array.isArray(catalog?.videos)) throw new Error('No se pudo validar el catálogo de estudio.');
    const currentStudy = catalog.videos.find(video => video.name === name);
    if (currentStudy) (APP_STATE.studyVideos ??= new Map()).set(name, currentStudy);
    else APP_STATE.studyVideos?.delete(name);
    if (!currentStudy?.apto_estudio) throw new Error(currentStudy?.motivos?.join('; ') || 'El vídeo necesita posicionamiento propio verificado para entrar en Estudio.');
    const readiness = document.getElementById('study-readiness');
    if (readiness) readiness.textContent = '';
    setVideoTrack(data);
    document.getElementById('video-demo-box').style.display = 'none';
    if (status) status.innerHTML = mediaBadges(data) +
        `<i class="fa-solid fa-route" style="color:var(--success)"></i> ${VIDEO.framePosition ? 'Posición por fotograma de Alauda · tiempo de montaje' : 'Recorrido GPS del vídeo cargado'}`;
    checkCancelled();
    const playback = await prepareVideoPlayback(name, generation, currentStudy, { onPlaybackStart:options.onPlaybackStart });
    checkCancelled();
    if (playback.cancelled || VIDEO.currentName !== name || VIDEO.loadGeneration !== generation) throw new Error('El vídeo cambió durante la preparación.');
    options.onPlaybackResult?.(playback);
    return name;
}

// Qué trae el vídeo, de un vistazo: vídeo / audio / geoposición.
// La nota de "GPS extraído" dice si se consiguió la ruta, pero no si el fichero
// tiene audio (necesario para transcribir) ni por qué falta la posición. Estos
// tres indicadores lo resuelven sin abrir nada.
function mediaBadges(data) {
    const m = (data && data.medios) || null;
    if (!m) return '';
    const chip = (ok, icono, texto, detalle) => {
        const col = ok ? 'var(--success)' : 'var(--warning)';
        const marca = ok ? 'fa-check' : 'fa-xmark';
        return `<span title="${escapeHtml(detalle || '')}" style="display:inline-flex;align-items:center;gap:4px;`
             + `margin-right:10px;padding:2px 7px;border-radius:10px;background:var(--bg2);font-size:11px;color:${col}">`
             + `<i class="fa-solid ${icono}"></i>${escapeHtml(texto)}`
             + `<i class="fa-solid ${marca}"></i></span>`;
    };
    const det = [m.resolucion, m.fps ? m.fps + ' imágenes por segundo' : null,
                 m.duracion ? m.duracion + ' s' : null].filter(Boolean).join(' · ');
    return '<div style="margin-bottom:6px">'
         + chip(!!m.video, 'fa-film', 'Vídeo', det)
         + chip(!!m.audio, 'fa-volume-high', 'Audio',
                m.audio ? 'Tiene pista de audio: se puede transcribir'
                        : 'Sin audio: la transcripción no es posible')
         + chip(!!m.geo, 'fa-location-dot', 'Geoposición',
                m.geo ? (VIDEO.framePosition ? 'Posición por fotograma de Alauda' : 'Lleva posición GPS (de la propia cámara o de un fichero adjunto)')
                      : 'Sin posición: no se puede situar en el mapa ni dar métricas en metros')
         + '</div>';
}

// Rehacer SOLO la detección de señales IGNORANDO la caché. Útil tras cambiar de
// modelo (.pt): la caché vieja se descarta y se vuelve a detectar desde cero.
async function rehacerDeteccionSenales() {
    const status = document.getElementById('video-status');
    if (status) {
        status.style.display = 'block';
        status.innerHTML = '<span class="tw-dot"></span> Volviendo a detectar las señales en todo el vídeo…';
    }
    try {
        if (!VIDEO.currentName) await loadProjectVideoForAnalysis();
        const det = await detectSignsVideo({ updateVideoStatus:true, force:true });
        if (det && det.error) throw new Error(det.error);
        const total = det && det.total !== undefined ? det.total : SIGNS_VID.items.length;
        if (status) {
            status.innerHTML = `<i class="fa-solid fa-circle-check" style="color:var(--success)"></i> Detección repetida en todo el vídeo: ${total} señales.`;
        }
    } catch (err) {
        if (status) {
            status.innerHTML = `<i class="fa-solid fa-circle-xmark" style="color:var(--danger)"></i> ${escapeHtml(err.message || String(err))}`;
        }
    }
}

function styleCar(feature) {
    const heading = feature.get('heading');
    const paint = {fill:new ol.style.Fill({color:'#ffeb3b'}),
                   stroke:new ol.style.Stroke({color:'#1a1a1a', width:2})};
    return new ol.style.Style({image:Number.isFinite(heading)
        ? new ol.style.RegularShape({...paint, points:3, radius:11, rotation:heading, rotateWithView:true})
        : new ol.style.Circle({...paint, radius:6})});
}

// ── Carga de vídeo ──
// Botón único "Cargar vídeo o fotos": detecta el tipo y enruta
function onMediaSelected(files) {
    if (isStudyReadOnly()) { showToast('Consulta de resultados: no se importan archivos nuevos.',3000); return; }
    if (!files || !files.length) return;
    const arr = Array.from(files);
    const isVid = f => /^video\//.test(f.type) || /\.(mp4|mov|avi|mkv|m4v|webm|mts|m2ts)$/i.test(f.name);
    const isImg = f => /^image\//.test(f.type) || /\.(jpe?g|png|gif|bmp|tiff?|webp)$/i.test(f.name);
    const vids = arr.filter(isVid);
    const imgs = arr.filter(isImg);
    if (vids.length) onVideoSelected(vids[0]);
    if (imgs.length && typeof onPhotosSelected === 'function') onPhotosSelected(imgs);
    if (!vids.length && !imgs.length) {
        const st = document.getElementById('video-status');
        if (st) { st.style.display = 'block'; st.innerHTML = '<i class="fa-solid fa-circle-info" style="color:var(--warning)"></i> Selecciona un vídeo o imágenes.'; }
    }
}

function onVideoSelected(file) {
    if (isStudyReadOnly()) { showToast('Consulta de resultados: elija un vídeo de la lista.',3000); return; }
    if (!file) return;
    if (typeof resetStudyAnalysis === 'function') resetStudyAnalysis();
    closeVideoPlayer(true);

    setStudyVideoName(file.name);
    clearSignLayer(true);
    replaceVideoSigns([]);
    resetStudyVisionLayers();
    for (const id of ['vision-dataset','vision-domain','vision-class']) {
        const selector = document.getElementById(id); if (selector) selector.value = '';
    }
    VISION.independent = false;
    // Se importa primero; el servidor obtiene duración, GPS y reproducción.
    document.getElementById('video-player').style.display = 'none';
    document.getElementById('study-show-video').hidden = false;

    const status = document.getElementById('video-status');
    status.style.display = 'block';
    status.innerHTML = '<div class="mini-spin" style="display:inline-block"></div> Analizando GPS del vídeo...';
    document.getElementById('video-demo-box').style.display = 'none';
    document.getElementById('video-track-info').style.display = 'none';
    document.getElementById('transcript-box').style.display = 'block';

    return uploadVideoForTrack(file, 0);
}

async function uploadVideoForTrack(file, duration) {
    if (isStudyReadOnly()) return;
    VIDEO.uploadController?.abort();
    const controller = new AbortController();
    VIDEO.uploadController = controller;
    const generation = VIDEO.loadGeneration;
    let name = VIDEO.currentName;
    const vigente = () => VIDEO.uploadController === controller && !controller.signal.aborted &&
        generation === VIDEO.loadGeneration && name === VIDEO.currentName;
    const status = document.getElementById('video-status');
    try {
        const resp = await apiFetch(`/api/video-track?duration=${duration||0}`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/octet-stream',
                'X-Video-Filename': encodeURIComponent(file.name)
            },
            body: file,
            signal: controller.signal
        });
        const data = await resp.json();
        if (!vigente()) return;
        if (!resp.ok) throw new Error(data.error || 'No se pudo importar el vídeo.');
        setStudyVideoName(data.filename || file.name);
        if (typeof refreshStudyAudioControl === 'function') refreshStudyAudioControl();
        loadNubeOptions();
        name = VIDEO.currentName;
        await loadVisionResults();
        if (!vigente()) return;
        await loadMediaVideos();
        if (!vigente()) return;
        const videoSelector = document.getElementById('media-video-select');
        if (videoSelector) videoSelector.value = encodeURIComponent(name);
        if (data.found) {
            setVideoTrack(data);
            status.innerHTML = `<i class="fa-solid fa-circle-check" style="color:var(--success)"></i> ${escapeHtml(data.message)}`;
        } else {
            status.innerHTML = `<i class="fa-solid fa-circle-info" style="color:var(--warning)"></i> ${escapeHtml(data.message)}`;
        }
        const catalog = await fetchJson(`/api/study-videos?file=${encodeURIComponent(name)}`);
        if (!vigente()) return;
        if (!Array.isArray(catalog?.videos)) throw new Error('No se pudo validar el catálogo de estudio.');
        const study = catalog.videos.find(video => video.name === name);
        if (study) (APP_STATE.studyVideos ??= new Map()).set(name, study);
        await prepareVideoPlayback(name, generation, study);
    } catch (err) {
        if (!vigente() || err.name === 'AbortError') return;
        console.error(err);
        status.innerHTML = `<i class="fa-solid fa-circle-xmark" style="color:var(--danger)"></i> ${escapeHtml(err.message)}`;
    } finally {
        if (VIDEO.uploadController === controller) VIDEO.uploadController = null;
    }
}

async function loadDemoTrack() {
    const status = document.getElementById('video-status');
    const duration = VIDEO.el?.duration || VIDEO.duration || 40;
    status.style.display = 'block';
    status.innerHTML = '<div class="mini-spin" style="display:inline-block"></div> Generando un trayecto de ejemplo…';
    try {
        const data = await fetchJson(`/api/demo-track?duration=${duration}`);
        setVideoTrack(data);
        document.getElementById('video-demo-box').style.display = 'none';
        status.innerHTML = `<i class="fa-solid fa-route" style="color:var(--accent)"></i> ${data.message}. Dale al play para ver la correlación.`;
    } catch (err) {
        console.error(err);
        status.innerHTML = `<i class="fa-solid fa-circle-xmark" style="color:var(--danger)"></i> No se pudo generar el trayecto de ejemplo.`;
    }
}

// Etiqueta amable de la fuente del GPS (sin exponer marca/formato técnico).
function setVideoTrack(data) {
    // Una entrada inválida no se filtra ni se reordena: hacerlo uniría los
    // dos lados de una pérdida de GPS y cambiaría los tiempos del productor.
    const raw = data?.points;
    const valid = Array.isArray(raw) && raw.every((p, i) => p &&
        [p.t, p.lon, p.lat].every(Number.isFinite) && p.t >= 0 &&
        Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180 &&
        (p.lon !== 0 || p.lat !== 0) && (!i || p.t > raw[i - 1].t) &&
        (p.segment === undefined || (Number.isInteger(p.segment) && p.segment >= 0)));
    const points = valid ? raw.map(p => ({...p, c:ol.proj.fromLonLat([p.lon, p.lat])})) : [];
    VIDEO.points = points.every(p => p.c.every(Number.isFinite)) ? points : [];
    const position = data?.posicion_proveedor;
    VIDEO.framePosition = VIDEO.points.length > 1 && position?.proveedor === 'Alauda'
        && position.muestreo === 'fotograma' && position.tiempo === 'montaje';
    const timeLabel = document.getElementById('vp-seek-time-label');
    if (timeLabel) timeLabel.textContent = VIDEO.framePosition ? 'Tiempo de montaje (s)' : 'Tiempo (s)';
    if (!VIDEO.points.length) {
        VIDEO.carFeat = null;
        Object.values(VIDEO.layers).forEach(layer => layer?.getSource().clear());
        const info = document.getElementById('video-track-info'); if (info) info.style.display = 'none';
        const readout = document.getElementById('vp-readout'); if (readout) readout.textContent = '';
        if (typeof actualizarCamposVideo === 'function') actualizarCamposVideo(VIDEO.el?.currentTime);
        relocateTranscript();
        if (typeof refrescarPKLocucion === 'function') refrescarPKLocucion();
        showToast(valid ? 'Trayecto sin puntos GPS' : 'Trayecto GPS no válido', 2500); return;
    }

    // Cada tramo conserva sus límites; las muestras aisladas no forman líneas.
    const full = new ol.Feature({ geometry: new ol.geom.MultiLineString(videoTrackLines(VIDEO.points)) });
    VIDEO.layers.full.getSource().clear();
    VIDEO.layers.full.getSource().addFeature(full);
    VIDEO.layers.done.getSource().clear();
    VIDEO.layers.car.getSource().clear();

    // Marcador coche
    VIDEO.carFeat = new ol.Feature({ geometry: null, heading:null });
    VIDEO.layers.car.getSource().addFeature(VIDEO.carFeat);

    // Info panel
    document.getElementById('video-track-info').style.display = 'block';
    { const eh = document.getElementById('trayecto-empty'); if (eh) eh.style.display = 'none'; }

    // Referencia de p.k. y señales ya calculadas, EN ESE ORDEN: primero el eje
    // del CEDEX (puntos cada 10 m) y, si no lo hay, los hitos del IGN (cada km,
    // y a veces faltan). Solo después se pintan las señales, para que salgan con
    // su p.k. a la primera en vez de con un "sin asignar" que hay que repintar.
    (async () => {
        const name = VIDEO.currentName;
        const generation = VIDEO.loadGeneration;
        const points = VIDEO.points;
        const current = () => name === VIDEO.currentName && generation === VIDEO.loadGeneration && points === VIDEO.points;
        const n = await cargarEjeCarretera(inferRoadFromVideoName(name));
        if (!current()) return;
        if (n) showToast(`Eje con p.k. cargado: ${n} puntos`, 1800);
        else {
            const m = await loadTrackMarkerposts();
            if (!current()) return;
            if (m) showToast(`Hitos oficiales cargados: ${m}`, 1800);
        }
        syncVideoFrame(); relocateTranscript(); renderTranscript();
        if (typeof refrescarPKLocucion === 'function') refrescarPKLocucion();
        const s = await cargarSenalesGuardadas(name);
        if (!current()) return;
        await cargarTranscripcionGuardada(name);
        if (!current()) return;
        if (s) showToast(`${s} señales ya detectadas`, 1800);
        refrescarPKSenales();
    })();
    fitTrack();
    syncVideoFrame();
    relocateTranscript();
    showToast(`Trayecto cargado: ${data.point_count} puntos`, 2500);
}

function relocateTranscript() {
    TRANSCRIPT.segments.forEach(s => { s.c = videoTrackPosition(s.t + VIDEO.offset); });
    renderTranscript();
}

function videoTrackPair(a, b) {
    if (!a || !b || !Number.isFinite(a.t) || !Number.isFinite(b.t)
        || b.t <= a.t || b.t - a.t > 2) return false;
    if (a.segment !== undefined || b.segment !== undefined) {
        if (!Number.isInteger(a.segment) || a.segment < 0 || !Number.isInteger(b.segment)
            || b.segment < 0 || a.segment !== b.segment) return false;
    }
    return true;
}

function videoTimeToIndex(tc) {
    const pts = VIDEO.points;
    if (VIDEO.framePosition && Number.isFinite(tc) && pts.length) {
        let lo = 0, hi = pts.length;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (pts[mid].t <= tc) lo = mid + 1; else hi = mid;
        }
        const i = lo - 1;
        return i >= 0 && tc < pts[i].timing?.cue_end_s ? {i, j:i, r:0} : null;
    }
    if (!Number.isFinite(tc) || !Array.isArray(pts) || !pts.length
        || tc < pts[0].t || tc > pts[pts.length - 1].t) return null;
    let lo = 0, hi = pts.length;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (pts[mid].t < tc) lo = mid + 1; else hi = mid;
    }
    // Mismo redondeo que gps_at_time de VA: muestra derecha de lower_bound,
    // tras comprobar los límites; nunca extiende la cobertura del recorrido.
    if (lo < pts.length && Math.abs(pts[lo].t - tc) < 1e-6) {
        if (videoTrackPair(pts[lo], pts[lo + 1])) return {i:lo, j:lo + 1, r:0};
        if (videoTrackPair(pts[lo - 1], pts[lo])) return {i:lo - 1, j:lo, r:1};
        return {i:lo, j:lo, r:0};
    }
    const a = pts[lo - 1], b = pts[lo];
    return videoTrackPair(a, b) ? {i:lo - 1, j:lo, r:(tc - a.t) / (b.t - a.t)} : null;
}

function videoTrackPosition(tc) {
    const at = videoTimeToIndex(tc);
    if (!at) return null;
    const a = VIDEO.points[at.i]?.c, b = VIDEO.points[at.j]?.c;
    if (!a || !b || ![...a, ...b].every(Number.isFinite)) return null;
    return [a[0] + (b[0] - a[0]) * at.r, a[1] + (b[1] - a[1]) * at.r];
}

function videoTrackLines(points, until = Infinity) {
    if (typeof until !== 'number' || Number.isNaN(until)) return [];
    const lines = [];
    let current = null;
    for (let i = 1; i < points.length; i++) {
        const a = points[i - 1], b = points[i];
        if (!videoTrackPair(a, b) || until < a.t) { current = null; continue; }
        const ratio = Math.min(1, (until - a.t) / (b.t - a.t));
        if (ratio <= 0) continue;
        // Conservar las muestras/tiempos de una parada sin crear una línea
        // de longitud cero. La siguiente arista móvil conserva su inicio.
        if (a.c[0] === b.c[0] && a.c[1] === b.c[1]) continue;
        if (!current) { current = [a.c.slice()]; lines.push(current); }
        current.push(ratio === 1 ? b.c.slice() : [a.c[0] + (b.c[0] - a.c[0]) * ratio,
                                                 a.c[1] + (b.c[1] - a.c[1]) * ratio]);
        if (ratio < 1) current = null;
    }
    return lines;
}

function parseStudyVideoTime(value) {
    if (typeof value !== 'string') return null;
    const text = value.trim();
    if (!/^\d+(?:[.,]\d+)?$/.test(text)) return null;
    const time = Number(text.replace(',', '.'));
    return Number.isFinite(time) ? time : null;
}

function setStudyVideoTimeFeedback(message, invalid = false) {
    const input = document.getElementById('vp-seek-time');
    const feedback = document.getElementById('vp-seek-feedback');
    input?.setAttribute('aria-invalid', String(invalid));
    if (feedback) feedback.textContent = message;
}

function resetStudyVideoTimeInput() {
    const input = document.getElementById('vp-seek-time');
    if (input) input.value = '';
    setStudyVideoTimeFeedback('');
    const pk = document.getElementById('vp-pk-input');
    if (pk) { pk.value = ''; pk.removeAttribute?.('aria-invalid'); }
    const feedback = document.getElementById('vp-pk-feedback');
    if (feedback) feedback.textContent = '';
}

function seekStudyVideoFromInput(event) {
    event?.preventDefault();
    const input = document.getElementById('vp-seek-time');
    const time = parseStudyVideoTime(input?.value);
    if (time === null) {
        setStudyVideoTimeFeedback('Escribe los segundos, por ejemplo 49,50 o 49.50.', true);
        return false;
    }
    const video = VIDEO.el;
    // No usar la duración anterior ni trasladar el salto a otra grabación en carga.
    if (!video || !video.src || video.currentSrc !== video.src || video.readyState < 1
            || video.error || !Number.isFinite(video.duration) || video.duration <= 0) {
        setStudyVideoTimeFeedback('Espera a que el vídeo termine de cargar.');
        return false;
    }
    if (time > video.duration) {
        setStudyVideoTimeFeedback(`El instante supera la duración del vídeo (${String(video.duration).replace('.', ',')} s).`, true);
        return false;
    }
    try {
        video.pause();
        if (!seekStudyVideo(time)) throw new Error('No se pudo buscar el instante.');
    } catch (error) {
        setStudyVideoTimeFeedback('No se pudo cambiar de instante. Vuelve a intentarlo cuando el vídeo esté disponible.');
        return false;
    }
    setStudyVideoTimeFeedback('');
    if (input?.dataset) delete input.dataset.editando;
    return true;
}

function tiempoVideoEnPk(targets) {
    const points = VIDEO.points || [];
    let best = null;
    for (const coord of targets) {
        for (let i = 1; i < points.length; i++) {
            const a = points[i - 1], b = points[i];
            if (!videoTrackPair(a, b)) continue;
            const dx = b.c[0] - a.c[0], dy = b.c[1] - a.c[1];
            const squareLength = dx * dx + dy * dy;
            if (!squareLength) continue;
            const ratio = ((coord[0] - a.c[0]) * dx + (coord[1] - a.c[1]) * dy) / squareLength;
            // El PK tiene que cortar el tramo grabado. Un extremo próximo o
            // un hueco del GPS no acredita el paso del vehículo por ese PK.
            if (ratio < 0 || ratio > 1) continue;
            const gps = interpolateCoords(a.c, b.c, ratio);
            const distance = distanciaPk(coord, gps);
            if (distance <= 15 && (!best || distance < best.distance)) {
                best = {coord, distance, time:a.t + (b.t - a.t) * ratio - (VIDEO.offset || 0)};
            }
        }
    }
    return best && best.time >= 0 ? best : null;
}

function irAlInstantePk(time, query) {
    const video = VIDEO.el;
    if (!video?.src || video.currentSrc !== video.src || video.readyState < 1 || video.error ||
        !Number.isFinite(video.duration) || time < 0 || time > video.duration) return false;
    try {
        video.pause();
        return seekStudyVideo(time, query.hito === undefined ? null : query.label);
    } catch (error) {
        return false;
    }
}

function seekStudyVideoFromPk(event) {
    event.preventDefault();
    const input = document.getElementById('vp-pk-input');
    const feedback = document.getElementById('vp-pk-feedback');
    const informar = (message, invalid = false) => {
        input.setAttribute('aria-invalid', String(invalid));
        feedback.textContent = message;
        return false;
    };
    const query = leerBusquedaPk(input.value);
    if (!query) return informar('Escribe un PK como 202+340 o 202,340.', true);
    const road = inferRoadFromVideoName(VIDEO.currentName);
    if (!road || !VIDEO.points.length) return informar('El vídeo no tiene carretera y GPS vinculados.');
    const refs = getMarkerpostsForRoad(road);
    if (!refs.length) return informar('Aún no hay referencias de PK para este vídeo.');
    const targets = coordenadasBusquedaPk(query, refs, EJE.road === road && EJE.feats.length > 0);
    if (!targets.length) return informar(`Sin referencia continua para situar el PK ${query.label}.`);
    const match = tiempoVideoEnPk(targets);
    if (!match || (Number.isFinite(VIDEO.el?.duration) && match.time > VIDEO.el.duration)) {
        return informar(`El GPS del vídeo no cubre el PK ${query.label}.`);
    }
    if (!irAlInstantePk(match.time, query)) return informar('Espera a que el vídeo termine de cargar.');
    informar(`PK ${query.label} · ${match.time.toFixed(2).replace('.', ',')} s`);
    if (input?.dataset) delete input.dataset.editando;
    return true;
}

function seekStudyVideo(time, pkPorDistancia = null) {
    if (!VIDEO.el || !Number.isFinite(time) || !Number.isFinite(VIDEO.el.duration) || VIDEO.el.duration <= 0) return false;
    VIDEO.pendingMapSeek = null;
    const target=Math.max(0,Math.min(VIDEO.el.duration,time));
    VIDEO.pkSeek = pkPorDistancia ? {label:pkPorDistancia,time:target,generation:VIDEO.loadGeneration} : null;
    // Volver a la imagen ya mostrada no necesita otro seek. Chrome puede emitir
    // seeking/seeked sin un nuevo rVFC y perdería el PTS acreditado de esa imagen.
    // El destino solicitado puede caer entre PTS. Conservar el PTS acreditado
    // de ese mismo seek confirmado, vinculado al recurso y a su época.
    // La tolerancia cubre únicamente redondeo numérico, nunca otro fotograma.
    const shown=typeof VIDEO.el.requestVideoFrameCallback==='function' && typeof videoOverlayTime==='function'
        ? videoOverlayTime() : null;
    const same=(a,b)=>Number.isFinite(a) && Math.abs(a-b)<=Number.EPSILON*Math.max(1,Math.abs(a),Math.abs(b))*8;
    const confirmedTarget=VIDEO.presentedFrame?.seekTarget;
    const alreadyPresented=VIDEO.el.paused && !VIDEO.el.seeking && same(VIDEO.el.currentTime,target) &&
        Number.isFinite(shown) && (same(shown,target) || same(confirmedTarget,target));
    if (!alreadyPresented) {
        // Dos destinos aún pendientes pueden compartir eventos del navegador.
        // En ese caso no acreditar un destino repetible a partir del callback.
        const unambiguous=!VIDEO.el.seeking && !VIDEO.seekPresentationRequest?.pending;
        VIDEO.seekPresentationRequest={video:VIDEO.el,source:VIDEO.el.currentSrc,name:VIDEO.currentName,
            generation:VIDEO.loadGeneration || 0,epoch:(VIDEO.presentationEpoch || 0)+1,target,
            unambiguous,pending:true};
        VIDEO.el.currentTime=target;
    }
    syncVideoFrame(); syncSignOverlay(); syncSubtitle();
    return true;
}

function onStudyVideoMetadata(event) {
    const video = event.currentTarget;
    if (video !== VIDEO.el || !video.src || video.currentSrc !== video.src || video.readyState < 1) return;
    VIDEO.duration = video.duration;
    const pending = VIDEO.pendingMapSeek;
    VIDEO.pendingMapSeek = null;
    if (pending && pending.name === VIDEO.currentName && pending.generation === VIDEO.loadGeneration
            && pending.points === VIDEO.points && pending.time <= video.duration) {
        seekStudyVideo(pending.time);
    } else {
        syncVideoFrame();
    }
}

function seekVideoAtMapCoordinate(coord, pixel) {
    if (!VIDEO.el || !VIDEO.points.length || !Array.isArray(coord) || !coord.every(Number.isFinite)) return false;
    const resolution = map.getView().getResolution();
    if (!Number.isFinite(resolution) || resolution <= 0) return false;
    let best = null;
    // La muestra exacta puede seleccionarse aunque no exista un par continuo.
    for (const p of VIDEO.points) {
        const distance = Math.hypot(coord[0] - p.c[0], coord[1] - p.c[1]);
        if (!best || distance < best.distance) best = {distance, time:p.t};
    }
    for (let i = 0; i < VIDEO.points.length - 1; i++) {
        const a = VIDEO.points[i], b = VIDEO.points[i + 1];
        if (!videoTrackPair(a, b)) continue;
        const dx = b.c[0] - a.c[0], dy = b.c[1] - a.c[1];
        const squareLength = dx * dx + dy * dy;
        const ratio = squareLength ? Math.max(0, Math.min(1,
            ((coord[0] - a.c[0]) * dx + (coord[1] - a.c[1]) * dy) / squareLength)) : 0;
        const distance = Math.hypot(coord[0] - a.c[0] - ratio * dx, coord[1] - a.c[1] - ratio * dy);
        if (!best || distance < best.distance) best = {distance, time:a.t + ratio * (b.t - a.t)};
    }
    const target = best?.time - VIDEO.offset;
    if (!best || best.distance > 12 * resolution || !Number.isFinite(target) || target < 0) return false;
    const loading = VIDEO.el.readyState === 0 || (VIDEO.el.src && VIDEO.el.currentSrc !== VIDEO.el.src);
    if (loading) {
        if (!VIDEO.currentName || VIDEO.el.error || (!VIDEO.el.src && !VIDEO.playbackJob)) return false;
        VIDEO.pendingMapSeek = {time:target, name:VIDEO.currentName, generation:VIDEO.loadGeneration, points:VIDEO.points};
        syncVideoFrame();
        return true;
    }
    if (!Number.isFinite(VIDEO.el.duration) || target > VIDEO.el.duration) return false;
    return seekStudyVideo(target);
}

function syncVideoFrame() {
    const pts = VIDEO.points;
    if (!VIDEO.carFeat || !VIDEO.el) {
        if (typeof actualizarCamposVideo === 'function') actualizarCamposVideo(VIDEO.el?.currentTime);
        return;
    }
    const pending = VIDEO.pendingMapSeek;
    const time = pending && pending.points === pts && pending.name === VIDEO.currentName
        && pending.generation === VIDEO.loadGeneration ? pending.time : VIDEO.el.currentTime;
    // Alauda entrega una posición por foto. El PTS del fotograma visible
    // evita adelantar el marcador si el reproductor aún muestra el anterior.
    let tc = VIDEO.framePosition ? videoOverlayTime() : time + VIDEO.offset;
    if (VIDEO.framePosition && VIDEO.el.ended && (!Number.isFinite(tc) || tc >= pts.at(-1).timing?.cue_end_s)) {
        tc = pts.at(-1).t;
    }
    const tourTime = typeof nubeMapTourTime === 'function' ? nubeMapTourTime() : null;
    const mapTime = tourTime === null ? tc : tourTime;
    const at = videoTimeToIndex(mapTime);
    const cur = videoTrackPosition(mapTime);

    const src = VIDEO.layers.done.getSource();
    let f = src.getFeatures()[0];
    if (!f) { f = new ol.Feature(); src.addFeature(f); }
    const videoAt = tourTime === null ? at : videoTimeToIndex(tc);
    const routeTime = VIDEO.framePosition ? (videoAt ? pts[videoAt.i].t : -Infinity) : tc;
    f.setGeometry(new ol.geom.MultiLineString(videoTrackLines(pts, routeTime)));
    VIDEO.carFeat.setGeometry(cur ? new ol.geom.Point(cur) : null);
    let heading = null;
    if (at) {
        const i = VIDEO.framePosition ? Math.min(at.i, pts.length - 2) : at.i;
        const j = VIDEO.framePosition ? i + 1 : at.j;
        const a = pts[i].c, b = pts[j].c;
        if (a[0] !== b[0] || a[1] !== b[1]) heading = Math.atan2(b[0] - a[0], b[1] - a[1]);
    }
    VIDEO.carFeat.set('heading', heading);

    // El vídeo continúa pausado en su instante: sólo la flecha acompaña el
    // recorrido 3D. El tiempo y el p.k. del reproductor siguen siendo los suyos.
    const videoCur = tourTime === null ? cur : videoTrackPosition(tc);
    const spd = videoAt ? pts[videoAt.r === 1 ? videoAt.j : videoAt.i].speed : null;
    const pk = videoCur ? pkLabel(videoCur) : null;
    const readout = document.getElementById('vp-readout');
    const salto = VIDEO.pkSeek;
    const pkPorDistancia = salto && salto.generation === VIDEO.loadGeneration && Math.abs(salto.time - time) < 0.001
        ? salto.label : null;
    if (typeof actualizarCamposVideo === 'function') actualizarCamposVideo(time, spd, pk, pkPorDistancia);
    if (readout) {
        readout.textContent = (Number.isFinite(time) ? time.toFixed(1).replace('.', ',') + ' s' : '')
            + (cur && Number.isFinite(spd) ? ` · ${spd.toFixed(0)} km/h` : '')
            + (pkPorDistancia ? ` · PK por distancia ≈${pkPorDistancia}` : '')
            + (pk ? ` · ${pkPorDistancia ? pk.replace(' PK ', ' PK nominal ') : pk}` : '');
    }
    if (!cur) return;

    // Seguir con la cámara SIN bloquear: solo recentra si el usuario lleva unos
    // segundos sin mover el mapa y el coche se ha salido de la vista.
    if (document.getElementById('vt-follow')?.checked) {
        const view = map.getView();
        const idle = Date.now() - (VIDEO._lastUserMove || 0) > 3000;
        const ext = view.calculateExtent(map.getSize());
        if (idle) {
            const cenitalSigue = typeof cenitalSeguirVehiculo === 'function' && cenitalSeguirVehiculo(cur);
            if (!cenitalSigue && !ol.extent.containsCoordinate(ext, cur)) view.setCenter(cur);
        }
    }
}

// Reloj del fotograma mostrado. currentTime puede ir por delante o por detrás
// del PTS presentado; las cargas, filtros y resize reutilizan este reloj.
function videoOverlayTime(mediaTime) {
    const video=VIDEO.el;
    if (!video || video.seeking) return null;
    if (Number.isFinite(mediaTime)) return mediaTime;
    if (typeof video.requestVideoFrameCallback!=='function') {
        // Compatibilidad limitada: el navegador no ofrece PTS de presentación.
        return Number.isFinite(video.currentTime) ? video.currentTime : null;
    }
    const frame=VIDEO.presentedFrame;
    return frame && frame.video===video && frame.source===video.currentSrc && frame.name===VIDEO.currentName
        && frame.generation===(VIDEO.loadGeneration || 0)
        && frame.epoch===(VIDEO.presentationEpoch || 0) ? frame.time : null;
}

function rememberVideoPresentedFrame(video,time,ordered=false) {
    if (video!==VIDEO.el || !Number.isFinite(time)) return false;
    const frame={video,time,source:video.currentSrc,name:VIDEO.currentName,generation:VIDEO.loadGeneration || 0,
        epoch:VIDEO.presentationEpoch || 0};
    // Un rVFC pendiente al pausar puede describir una imagen anterior a la
    // última leída del elemento. Un seek o una carga inaugura otra secuencia.
    const previous=VIDEO.presentedFrame;
    if (ordered && !video.seeking && previous?.video===video && previous.source===frame.source &&
            previous.name===frame.name && previous.generation===frame.generation && previous.epoch===frame.epoch &&
            (video.playbackRate<0 ? time>previous.time : time<previous.time)) return false;
    const request=VIDEO.seekPresentationRequest;
    if (request && request.video===video && request.source===frame.source && request.name===frame.name &&
            request.generation===frame.generation && request.epoch===frame.epoch && request.target===video.currentTime) {
        if (request.unambiguous) frame.seekTarget=request.target;
        if (!video.seeking) request.pending=false;
    }
    // Chrome puede presentar la imagen de destino antes de emitir seeked.
    // Conservar su PTS real sin mostrar cajas durante la búsqueda.
    if (video.seeking) { VIDEO.pendingPresentedFrame=frame; return false; }
    VIDEO.presentedFrame=frame;VIDEO.pendingPresentedFrame=null;
    return true;
}

function confirmVideoPresentedFrame() {
    const frame=VIDEO.pendingPresentedFrame,video=VIDEO.el;
    VIDEO.pendingPresentedFrame=null;
    if (!frame || !video || video.seeking || frame.video!==video || frame.source!==video.currentSrc || frame.name!==VIDEO.currentName
            || frame.generation!==(VIDEO.loadGeneration || 0) || frame.epoch!==(VIDEO.presentationEpoch || 0)) return false;
    VIDEO.presentedFrame=frame;
    if (VIDEO.seekPresentationRequest?.epoch===frame.epoch) VIDEO.seekPresentationRequest.pending=false;
    return true;
}

function onStudyVideoSeeked() {
    confirmVideoPresentedFrame();
    observeVideoPresentedFrames();
    syncSignOverlay();
    if (VIDEO.el.paused) retryPausedVideoPresentation();
    else startVideoLoop();
}

function retryPausedVideoPresentation() {
    const video = VIDEO.el;
    const request = VIDEO.seekPresentationRequest;
    if (typeof VideoFrame !== 'function' || typeof video?.requestVideoFrameCallback !== 'function'
            || !request?.unambiguous || request.pauseRetryScheduled) return;
    const isCurrent = () => VIDEO.seekPresentationRequest === request && VIDEO.el === video
        && request.video === video && request.source === video.currentSrc && request.name === VIDEO.currentName
        && request.generation === (VIDEO.loadGeneration || 0) && request.epoch === (VIDEO.presentationEpoch || 0)
        && video.paused && !video.seeking && video.currentTime === request.target;
    if (!isCurrent() || Number.isFinite(videoOverlayTime())) return;

    request.pauseRetryScheduled = true;
    let remaining = 3;
    const attempt = () => {
        if (!isCurrent() || Number.isFinite(videoOverlayTime())) return;
        let frame, timestamp;
        if (video.readyState >= 2) {
            try {
                // Sin timestamp explícito, VideoFrame conserva el PTS de la imagen que entrega el vídeo.
                frame = new VideoFrame(video);
                timestamp = frame.timestamp;
            } catch (_) {
                // El reproductor puede tardar en entregar la imagen tras seeked.
            } finally {
                frame?.close();
            }
        }
        // Si el compositor aún devuelve el cuadro anterior, esperar su siguiente entrega.
        if (isCurrent() && Number.isFinite(timestamp) && Math.abs(timestamp - request.target * 1e6) <= .5) {
            const time = timestamp / 1e6;
            if (rememberVideoPresentedFrame(video, time, true)) {
                if (VIDEO.framePosition) syncVideoFrame();
                syncSignOverlay(time);
            }
            return;
        }
        if (--remaining) setTimeout(attempt, 32);
    };
    // Dar prioridad al callback de presentación nativo ya registrado.
    setTimeout(attempt, 32);
}

function invalidateVideoPresentedFrame() {
    VIDEO.presentationEpoch=(VIDEO.presentationEpoch || 0)+1;
    const pending=VIDEO.presentationRequest;
    pending?.video?.cancelVideoFrameCallback?.(pending.id);
    VIDEO.presentationRequest=null;VIDEO.presentedFrame=null;VIDEO.pendingPresentedFrame=null;
}

function observeVideoPresentedFrames() {
    const video=VIDEO.el;
    if (!video || typeof video.requestVideoFrameCallback!=='function') return;
    const context={video,source:video.currentSrc,name:VIDEO.currentName,generation:VIDEO.loadGeneration || 0,epoch:VIDEO.presentationEpoch || 0};
    const current=()=>video===VIDEO.el && context.source===video.currentSrc && context.name===VIDEO.currentName
        && context.generation===(VIDEO.loadGeneration || 0) && context.epoch===(VIDEO.presentationEpoch || 0);
    const pending=VIDEO.presentationRequest;
    if (pending && pending.video===video && pending.source===context.source && pending.name===context.name
            && pending.generation===context.generation && pending.epoch===context.epoch) return;
    pending?.video?.cancelVideoFrameCallback?.(pending.id);
    const schedule=()=>{
        const request={...context,id:null};
        request.id=video.requestVideoFrameCallback((_now,metadata)=>{
            if (VIDEO.presentationRequest!==request || !current()) return;
            VIDEO.presentationRequest=null;
            if (video.seeking || video.paused || video.ended || VIDEO.videoFrameRequest == null) {
                if (rememberVideoPresentedFrame(video,metadata?.mediaTime,true) && (video.paused || video.ended)) {
                    if (VIDEO.framePosition) syncVideoFrame();
                    syncSignOverlay(metadata.mediaTime);
                }
            }
            // Permanece a la espera también en pausa: no consume callbacks sin
            // una imagen nueva y acredita el último frame al pausar o buscar.
            if (current()) schedule();
        });
        VIDEO.presentationRequest=request;
    };
    schedule();
}

function startVideoLoop() {
    stopVideoLoop();
    const video = VIDEO.el;
    if (!video || video.paused || video.ended) return;
    const generation = VIDEO.loopGeneration;
    const source=video.currentSrc,epoch=VIDEO.presentationEpoch || 0,name=VIDEO.currentName,load=VIDEO.loadGeneration;
    const active=()=>generation===VIDEO.loopGeneration && video===VIDEO.el && source===video.currentSrc &&
        name===VIDEO.currentName && load===VIDEO.loadGeneration && epoch===(VIDEO.presentationEpoch || 0) &&
        !video.paused && !video.ended && !video.seeking;
    const nativeFrames=typeof video.requestVideoFrameCallback==='function';
    let lastMapAnimation=-Infinity,lastAnimation=0,lastNative=0,lastDrawn=null;
    let slowNative=false,canSample=typeof VideoFrame==='function',lastMapTime=null;
    const drawPresented=time=>{
        if (!Number.isFinite(time) || time===lastDrawn) return false;
        if (!rememberVideoPresentedFrame(video,time,true)) return false;
        lastDrawn=time;
        if (VIDEO.framePosition) syncVideoFrame();
        syncSignOverlay(time);
        return true;
    };
    const animate=now=>{
        if (!active()) return;
        lastAnimation=now;
        if (now-lastMapAnimation>=32) {
            syncVideoFrame(); lastMapAnimation=now; lastMapTime=video.currentTime;
        }
        VIDEO.raf=requestAnimationFrame(animate);
    };
    // Chromium puede espaciar rAF y rVFC a la vez mientras el medio avanza.
    // VideoFrame permite leer el PTS de la imagen actual sin copiar sus píxeles.
    const checkPlayback=()=>{
        if (!active() || video.readyState<2) return;
        const now=performance.now();
        if (now-lastAnimation>=80 && now-lastMapAnimation>=32 && video.currentTime!==lastMapTime) {
            syncVideoFrame(); lastMapAnimation=now; lastMapTime=video.currentTime;
            map.renderSync();
        }
        if (!canSample || (!slowNative && now-lastNative<80)) return;
        let frame;
        try { frame=new VideoFrame(video); }
        catch (error) {
            if (error.name==='SecurityError' || error.name==='NotSupportedError') canSample=false;
            return;
        }
        let time;
        try { time=frame.timestamp/1e6; } finally { frame.close(); }
        if (drawPresented(time) && video.dataset)
            video.dataset.sampledVideoFrames=String(Number(video.dataset.sampledVideoFrames || 0)+1);
    };
    const loop = (_now, metadata) => {
        if (!active()) return;
        if (video.dataset && Number.isFinite(metadata?.mediaTime)) {
            video.dataset.nativeVideoCallbacks=String(Number(video.dataset.nativeVideoCallbacks || 0)+1);
            if (Number.isFinite(metadata.presentedFrames)) video.dataset.nativePresentedFrames=String(metadata.presentedFrames);
        }
        if (nativeFrames) {
            slowNative=_now-lastNative>=80;
            lastNative=_now;
            drawPresented(metadata?.mediaTime);
            VIDEO.videoFrameRequest=video.requestVideoFrameCallback(loop);
        } else {
            syncVideoFrame(); syncSignOverlay(video.currentTime);
            VIDEO.raf=requestAnimationFrame(loop);
        }
    };
    if (nativeFrames) {
        lastAnimation=lastNative=performance.now();
        VIDEO.videoFrameRequest = video.requestVideoFrameCallback(loop);
        VIDEO.raf=requestAnimationFrame(animate);
        VIDEO.playbackTimer=setInterval(checkPlayback,20);
    }
    else VIDEO.raf = requestAnimationFrame(loop);
}
function stopVideoLoop() {
    VIDEO.loopGeneration = (VIDEO.loopGeneration || 0) + 1;
    if (VIDEO.videoFrameRequest != null) { VIDEO.el?.cancelVideoFrameCallback?.(VIDEO.videoFrameRequest); VIDEO.videoFrameRequest = null; }
    if (VIDEO.raf != null) { cancelAnimationFrame(VIDEO.raf); VIDEO.raf = null; }
    if (VIDEO.playbackTimer != null) { clearInterval(VIDEO.playbackTimer); VIDEO.playbackTimer=null; }
    syncVideoFrame();
    syncSignOverlay();
}

// Desfase manual vídeo↔track. El control deslizante que la invocaba ya no está
// en el panel Trayecto, pero la función sigue sirviendo desde la consola para
// corregir un track adelantado/atrasado, así que se deja con la guarda puesta.
function setVideoOffset(v) {
    VIDEO.offset = parseFloat(v) || 0;
    const el = document.getElementById('vt-offset-val');
    if (el) el.textContent = VIDEO.offset.toFixed(1);
    syncVideoFrame();
    relocateTranscript();
}

function fitTrack() {
    let ext = VIDEO.layers.full?.getSource().getExtent();
    if ((!ext || !Number.isFinite(ext[0])) && VIDEO.points?.length) {
        // Una muestra aislada tiene posición y se puede encuadrar sin trazar
        // una línea ficticia hasta otro segmento.
        ext = [Infinity, Infinity, -Infinity, -Infinity];
        for (const p of VIDEO.points) {
            ext[0] = Math.min(ext[0], p.c[0]); ext[1] = Math.min(ext[1], p.c[1]);
            ext[2] = Math.max(ext[2], p.c[0]); ext[3] = Math.max(ext[3], p.c[1]);
        }
    }
    if (ext && isFinite(ext[0])) {
        const [width, height] = map.getSize?.() || [1000, 500];
        const vertical = Math.min(80, Math.floor(height / 5));
        const horizontal = Math.min(80, Math.floor(width / 6));
        const left = width >= 700 ? 420 : horizontal;
        map.getView().fit(ext, { padding:[vertical,horizontal,vertical,left], maxZoom:16, duration:600 });
    } else showToast('Carga un trayecto con GPS verificable para encuadrarlo.',3000);
}

function toggleStudyVideo(show) {
    if (!VIDEO.currentName) return;
    const player = document.getElementById('video-player');
    const visible = typeof show === 'boolean' ? show : player.style.display === 'none';
    if (visible) restoreMinimizedWindow(player);
    player.style.display = visible ? 'flex' : 'none';
    const button = document.getElementById('study-show-video');
    if (button) {
        button.textContent = visible ? 'Ocultar vídeo' : 'Mostrar vídeo';
        button.setAttribute('aria-expanded', String(visible));
    }
    if (visible) syncSignOverlay();
    else VIDEO.el?.pause();
}

function closeVideoPlayer(keepPanel) {
    if (typeof setMurciaResults === 'function') setMurciaResults(false);
    if (typeof setAlaudaResults === 'function') setAlaudaResults(null);
    if (typeof resetStudyReconstruction === 'function') resetStudyReconstruction();
    resetStudyVideoTimeInput();
    if (typeof resetAutomaticVideo==='function') resetAutomaticVideo();
    if (typeof setStudyReview === 'function') setStudyReview();
    if (typeof cargarGrabadoraCampo === 'function') cargarGrabadoraCampo();
    VIDEO.pendingMapSeek = null;
    VIDEO.duration = 0;
    if (typeof resetStudyAudioExport === 'function') resetStudyAudioExport();
    cancelVideoSignDetection();
    cancelVideoPlayback();
    if (typeof cancelGemeloGeneration === 'function') cancelGemeloGeneration();
    VIDEO.uploadController?.abort();
    VIDEO.uploadController = null;
    invalidateVideoPresentedFrame();
    if (typeof resetVisionTracking === 'function') resetVisionTracking();
    if (typeof resetDetectionEvidence === 'function') resetDetectionEvidence();
    if (typeof resetCenital === 'function') resetCenital();
    if (typeof resetLocucion === 'function') resetLocucion();
    if (typeof cerrarMedicionFotograma === 'function') cerrarMedicionFotograma();
    invalidateStudyReport();
    VIDEO.loadGeneration = (VIDEO.loadGeneration || 0) + 1;
    stopVideoLoop();
    resetSignOverlay();
    if (VIDEO.el) { VIDEO.el.pause(); VIDEO.el.removeAttribute('src'); VIDEO.el.load?.(); }
    if (VIDEO.objectUrl) { URL.revokeObjectURL(VIDEO.objectUrl); VIDEO.objectUrl = null; }
    document.getElementById('video-player').style.display = 'none';
    const showButton = document.getElementById('study-show-video');
    if (showButton) {
        showButton.hidden = true;
        showButton.textContent = 'Mostrar vídeo';
        showButton.setAttribute?.('aria-expanded', 'false');
    }
    VIDEO.layers.full?.getSource().clear();
    VIDEO.layers.done?.getSource().clear();
    VIDEO.layers.car?.getSource().clear();
    VIDEO.points = []; VIDEO.carFeat = null;
    VIDEO.framePosition = false;
    const timeLabel = document.getElementById('vp-seek-time-label');
    if (timeLabel) timeLabel.textContent = 'Tiempo (s)';
    const readout = document.getElementById('vp-readout'); if (readout) readout.textContent = '';
    VIDEO.currentName = null;
    VIDEO.sourceSha = null;
    const labeler = document.getElementById('study-open-n110-labeler'); if (labeler) labeler.hidden = true;
    document.title = VIDEO.originalPageTitle;
    if (typeof resetStudyCloud === 'function') resetStudyCloud();
    if (typeof refreshStudyAudioControl === 'function') refreshStudyAudioControl();
    // keepPanel conserva la interfaz, nunca los datos ni trabajos del vídeo anterior.
    replaceVideoSigns([]);
    clearSignLayer(true);
    resetTranscript();
    if (!keepPanel) {
        const signsWindow = document.getElementById('signs-window'); if (signsWindow) signsWindow.style.display = 'none';
        const provenance = document.getElementById('signs-provenance');
        if (provenance) provenance.textContent = 'Señales del vídeo: sin resultados cargados. La detección automática requiere comprobación en campo.';
        document.getElementById('video-track-info').style.display = 'none';
        document.getElementById('video-demo-box').style.display = 'none';
        const s = document.getElementById('video-status'); if (s) s.style.display = 'none';
    }
}

// ═══════════════════════════════════════════
// DATOS REALES: señalización e inventario por PK (desde Excel del proyecto)
// ═══════════════════════════════════════════
function styleInventario(feature) {
    const cap = feature.get('CAPITULO') || '';
    // color por capítulo (hash simple)
    let h = 0; for (const ch of cap) h = (h*31 + ch.charCodeAt(0)) % 360;
    const color = `hsl(${h},65%,55%)`;
    return new ol.style.Style({
        image: new ol.style.RegularShape({
            points: 4, radius: 4, angle: Math.PI/4,
            fill: new ol.style.Fill({ color }),
            stroke: new ol.style.Stroke({ color: '#0008', width: 0.5 })
        })
    });
}

// Índice carretera → [{pk, coord}] ordenado, construido una sola vez
function buildRoadMarkerIndex() {
    const idx = {};
    layers.hitos.getSource().getFeatures().forEach(f => {
        const road = f.get('carretera');
        if (!referenciaPkValida(f, road)) return;
        const pk = Number(f.get('pk'));
        (idx[road] ||= []).push({ pk, coord: f.getGeometry().getCoordinates(), feature: f });
    });
    Object.values(idx).forEach(arr => arr.sort((a,b) => a.pk - b.pk));
    return idx;
}

function pkToCoordIndexed(idx, road, pk) {
    const arr = idx[road];
    if ((typeof pk !== 'number' && !(typeof pk === 'string' && pk.trim())) || !Number.isFinite(Number(pk))) return null;
    pk = Number(pk);
    if (!arr || arr.length < 1) return null;
    if (pk < arr[0].pk || pk > arr[arr.length-1].pk) return null;
    const exacto = arr.find(item => item.pk === pk);
    if (exacto) return exacto.coord;
    let lo = 0, hi = arr.length - 1;
    while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (arr[mid].pk <= pk) lo = mid; else hi = mid;
    }
    const a = arr[lo], b = arr[hi];
    if (!referenciasPkContinuas(a.feature, b.feature, false)) return null;
    const span = b.pk - a.pk;
    const r = (pk - a.pk) / span;
    return [ a.coord[0] + (b.coord[0]-a.coord[0])*r, a.coord[1] + (b.coord[1]-a.coord[1])*r ];
}

async function loadRealInventory() {
    for (const id of ['cnt-senales','cnt-inventario']) {
        const el = document.getElementById(id); if (el) el.textContent = 'Cargando…';
    }
    try {
        const data = await fetchJson('/api/inventory');
        if (!data || data.ok === false || !Array.isArray(data.senalizacion) || !Array.isArray(data.inventario)) {
            throw new Error(data?.error || 'No se recibió un catálogo válido.');
        }
        const idx = buildRoadMarkerIndex();

        // Señalización vertical real
        const senSrc = layers.senales.getSource();
        senSrc.clear();
        let sLoc = 0, sSkip = 0;
        (data.senalizacion || []).forEach(s => {
            const c = pkToCoordIndexed(idx, s.carretera, s.pk);
            if (!c) { sSkip++; return; }
            const f = new ol.Feature({ geometry: new ol.geom.Point(c) });
            const props = { ...s, tipo: s['Clave'] || s['Tipo placa'] || 'Señal', _real: true };
            f.setProperties(props);
            senSrc.addFeature(f);
            sLoc++;
        });

        // Inventario real
        const invSrc = layers.inventario.getSource();
        invSrc.clear();
        let iLoc = 0, iSkip = 0;
        (data.inventario || []).forEach(s => {
            const c = pkToCoordIndexed(idx, s.carretera, s.pk);
            if (!c) { iSkip++; return; }
            const f = new ol.Feature({ geometry: new ol.geom.Point(c) });
            f.setProperties({ ...s, tipo: s['TIPO'] || s['CAPITULO'] || 'Elemento', _real: true });
            invSrc.addFeature(f);
            iLoc++;
        });

        APP_STATE.realInventory = { sLoc, sSkip, iLoc, iSkip };
        const cEl = document.getElementById('cnt-senales'); if (cEl) cEl.textContent = sLoc;
        const iEl = document.getElementById('cnt-inventario'); if (iEl) iEl.textContent = iLoc;
        showToast(`Catálogo GIS: ${sLoc} señales · ${iLoc} elementos situados por p.k. (independiente del vídeo)`, 4000);
        if (sSkip || iSkip) {
            console.info(`Inventario sin referencia de p.k. suficiente (omitidos): ${sSkip} señales, ${iSkip} elementos.`);
        }
    } catch (err) {
        for (const id of ['cnt-senales','cnt-inventario']) {
            const el = document.getElementById(id); if (el) el.textContent = 'Error de carga';
        }
        console.warn('No se pudo cargar el inventario real:', err);
    }
}

// Arrastrar el reproductor flotante por su barra
function restoreMinimizedWindow(panel) {
    if (!panel || panel.dataset?.min !== '1') return false;
    Array.from(panel.children || []).forEach(child => {
        if (child === panel._handle || child.dataset._pd === undefined) return;
        child.style.display = child.dataset._pd;
        delete child.dataset._pd;
    });
    panel.style.height = panel.dataset._ph || '';
    panel.style.minHeight = panel.dataset._pmh || '';
    panel.style.resize = panel.dataset._pr || 'both';
    delete panel.dataset._ph;
    delete panel.dataset._pmh;
    delete panel.dataset._pr;
    panel.dataset.min = '0';
    return true;
}

function resetWindow(panel) {
    // Restaura posición y tamaño originales (sale de minimizado/maximizado)
    restoreMinimizedWindow(panel);
    const disp = panel.style.display || getComputedStyle(panel).display;
    panel.setAttribute('style', panel.dataset.originStyle || '');
    panel.style.display = (disp && disp !== 'none') ? disp : 'flex';
    panel.style.resize = 'both';
    panel.dataset.min = '0';
    panel.dataset.max = '0';
    delete panel.dataset._preMax;
}

function toggleMinimize(panel) {
    const handle = panel._handle;
    if (restoreMinimizedWindow(panel)) return;
    Array.from(panel.children).forEach(ch => {
        if (ch === handle) return;
        ch.dataset._pd = ch.style.display; ch.style.display = 'none';
    });
    panel.dataset._ph = panel.style.height;
    panel.dataset._pmh = panel.style.minHeight;
    panel.dataset._pr = panel.style.resize;
    panel.style.height = 'auto'; panel.style.minHeight = '0';
    panel.style.resize = 'none'; panel.dataset.min = '1';
}

function toggleMaximize(panel) {
    // Un maximizado minimizado vuelve a mostrarse maximizado. Sus hijos deben
    // restaurarse antes de tocar la geometría del contenedor.
    const wasMinimized = restoreMinimizedWindow(panel);
    if (wasMinimized && panel.dataset.max === '1') return;
    if (panel.dataset.max === '1') {
        panel.setAttribute('style', panel.dataset._preMax || panel.dataset.originStyle || '');
        panel.style.display = 'flex'; panel.style.resize = 'both'; panel.dataset.max = '0';
    } else {
        panel.dataset._preMax = panel.getAttribute('style') || '';
        // position:fixed -> rellena el viewport real (no el del contenedor),
        // así los iconos de la barra y los controles quedan siempre a la vista.
        panel.style.position = 'fixed';
        panel.style.left = '0'; panel.style.top = '0';
        panel.style.right = 'auto'; panel.style.bottom = 'auto';
        panel.style.width = '100vw'; panel.style.height = '100vh';
        panel.style.maxWidth = '100vw'; panel.style.maxHeight = '100vh';
        panel.style.zIndex = '4000';
        panel.style.display = 'flex'; panel.dataset.max = '1';
    }
}

function popOutWindow(panel) {
    const w = window.open('', '_blank', 'width=540,height=600');
    if (!w) { alert('Permite las ventanas emergentes para sacar el panel fuera de la interfaz.'); return; }
    const title = (panel._handle ? panel._handle.textContent.replace(/\s+/g, ' ').trim() : 'Panel') || 'Panel';
    const body = (panel._handle && panel._handle.nextElementSibling)
        ? Array.from(panel.children).filter(c => c !== panel._handle).map(c => c.outerHTML).join('')
        : panel.innerHTML;
    w.document.write('<!doctype html><html><head><meta charset="utf-8"><title>' + escapeHtml(title) + '</title>'
        + '<link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.1/css/all.min.css">'
        + '<style>body{margin:0;padding:12px;font-family:system-ui,"Segoe UI",sans-serif;background:#ffffff;color:#1a2733;}'
        + 'img{max-width:100%;} pre{white-space:pre-wrap;}</style></head><body>' + body + '</body></html>');
    w.document.close();
}

function _winBtn(icon, title) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'win-ctl';
    b.title = title;
    b.setAttribute('aria-label', title);
    b.innerHTML = '<i class="fa-solid ' + icon + '" aria-hidden="true"></i>';
    b.addEventListener('mousedown', e => e.stopPropagation());
    return b;
}

// Coloca las ventanas emergentes ordenadas en el lado derecho, en cascada,
// para que no se solapen y se vean todas las barras de título.
let _winCascade = 0;
function placeWindowRight(panel) {
    const margin = 16, step = 32;
    const w = panel.offsetWidth || parseInt(panel.style.width, 10) || 360;
    const slot = _winCascade++ % 6;
    const left = Math.max(margin, window.innerWidth - w - margin - slot * step);
    panel.style.right = 'auto';
    panel.style.bottom = 'auto';
    panel.style.left = left + 'px';
    panel.style.top = (80 + slot * step) + 'px';
}

// Persistencia de tamaño/posición de una ventana (localStorage).
function saveWinGeometry(panel) {
    if (!panel || !panel.id || panel.dataset.max === '1' || panel.dataset.min === '1') return;
    try {
        localStorage.setItem('wingeo:' + panel.id, JSON.stringify({
            left: panel.style.left, top: panel.style.top,
            width: panel.style.width, height: panel.style.height
        }));
    } catch (e) {}
}
function restoreWinGeometry(panel) {
    if (!panel || !panel.id) return false;
    try {
        const raw = localStorage.getItem('wingeo:' + panel.id);
        if (!raw) return false;
        const g = JSON.parse(raw);
        if (g.left)   { panel.style.left = g.left; panel.style.right = 'auto'; }
        if (g.top)    { panel.style.top = g.top; panel.style.bottom = 'auto'; }
        if (g.width)  panel.style.width = g.width;
        if (g.height) panel.style.height = g.height;
        return true;
    } catch (e) { return false; }
}

// Cierra una ventana: aborta su proceso/stream asociado y la oculta (o ejecuta
// su _onClose). Así, cerrar el gemelo (u otra ventana con proceso) lo cancela.
function closeWindow(panel) {
    if (!panel) return;
    try { if (panel._stream && typeof panel._stream.close === 'function') panel._stream.close(); } catch (e) {}
    panel._stream = null;
    panel._closed = true;
    if (typeof panel._onClose === 'function') { try { panel._onClose(panel); } catch (e) {} }
    else panel.style.display = 'none';
}

function makeDraggable(panel, handle, opts) {
    opts = opts || {};
    if (panel.dataset.originStyle === undefined) panel.dataset.originStyle = panel.getAttribute('style') || '';
    if (panel.dataset.persist === '1') restoreWinGeometry(panel);
    if (typeof opts.onClose === 'function') panel._onClose = opts.onClose;
    panel._handle = handle;
    if (handle) { handle.style.userSelect = 'none'; handle.style.touchAction = 'none'; }
    panel.style.resize = 'both';
    if (getComputedStyle(panel).overflow === 'visible') panel.style.overflow = 'hidden';

    // Controles tipo ventana de Windows (una sola vez):
    //   [funciones extra]  |  minimizar  maximizar  cerrar
    if (handle && !handle.querySelector('.win-controls')) {
        const ctl = document.createElement('span');
        ctl.className = 'win-controls';
        ctl.style.cssText = 'margin-left:auto;display:flex;gap:2px;align-items:center;';

        // Funciones extra: primero las propias de la ventana, luego pop-out y reset
        const extras = [];
        (opts.extras || []).forEach(x => {
            const b = _winBtn(x.icon, x.title);
            b.addEventListener('click', e => { e.stopPropagation(); x.onClick(panel); });
            extras.push(b);
        });
        const bPop = _winBtn('fa-up-right-from-square', 'Abrir en ventana aparte');
        const bRst = _winBtn('fa-rotate-left', 'Restaurar posición y tamaño');
        bPop.addEventListener('click', e => { e.stopPropagation(); popOutWindow(panel); });
        bRst.addEventListener('click', e => { e.stopPropagation(); resetWindow(panel); });
        extras.push(bPop, bRst);
        extras.forEach(b => ctl.appendChild(b));

        // Divisor entre las funciones extra y los controles de ventana
        const sep = document.createElement('span');
        sep.style.cssText = 'width:1px;height:14px;background:var(--border,#2a3a47);margin:0 5px;flex:0 0 auto;';
        ctl.appendChild(sep);

        // Controles estándar tipo Windows
        const bMin = _winBtn('fa-window-minimize', 'Minimizar');
        const bMax = _winBtn('fa-window-maximize', 'Maximizar / restaurar');
        const bCls = _winBtn('fa-xmark', 'Cerrar');
        const legacyClose = handle.querySelector('#nw-x, #pf-x, #rw-x');
        if (legacyClose) { bCls.id = legacyClose.id; legacyClose.remove(); }
        bCls.style.fontSize = '14px';
        bMin.addEventListener('click', e => { e.stopPropagation(); toggleMinimize(panel); });
        bMax.addEventListener('click', e => { e.stopPropagation(); toggleMaximize(panel); });
        bCls.addEventListener('click', e => { e.stopPropagation(); closeWindow(panel); });
        ctl.appendChild(bMin); ctl.appendChild(bMax); ctl.appendChild(bCls);
        handle.appendChild(ctl);
    }

    if (!panel.querySelector(':scope > .win-resizer')) {
        const rz = document.createElement('span');
        rz.className = 'win-resizer';
        rz.title = 'Redimensionar';
        rz.style.cssText = 'position:absolute;right:2px;bottom:2px;width:14px;height:14px;' +
            'cursor:nwse-resize;z-index:20;opacity:.65;';
        rz.innerHTML = '<i class="fa-solid fa-grip-lines" style="font-size:10px;transform:rotate(135deg);display:block;color:var(--text2,#93a4b3);"></i>';
        panel.appendChild(rz);
        let resizing = false, sx = 0, sy = 0, sw = 0, sh = 0;
        rz.addEventListener('mousedown', e => {
            const r = panel.getBoundingClientRect();
            resizing = true; sx = e.clientX; sy = e.clientY; sw = r.width; sh = r.height;
            panel.style.right = 'auto'; panel.style.bottom = 'auto';
            panel.style.left = r.left + 'px'; panel.style.top = r.top + 'px';
            e.stopPropagation(); e.preventDefault();
        });
        document.addEventListener('mousemove', e => {
            if (!resizing) return;
            panel.style.width = Math.max(220, sw + e.clientX - sx) + 'px';
            panel.style.height = Math.max(80, sh + e.clientY - sy) + 'px';
        }, {signal: opts.signal});
        document.addEventListener('mouseup', () => {
            if (resizing && panel.dataset.persist === '1') saveWinGeometry(panel);
            resizing = false;
        }, {signal: opts.signal});
    }

    let sx, sy, sl, st, dragging = false;
    handle.addEventListener('mousedown', e => {
        // No iniciar arrastre desde ningún botón/control (cerrar, min, max, etc.)
        if (e.target.closest('button') || e.target.closest('#vp-close') ||
            e.target.closest('.win-controls') || e.target.closest('.win-resizer')) return;
        dragging = true;
        sx = e.clientX; sy = e.clientY;
        const r = panel.getBoundingClientRect();
        sl = r.left; st = r.top;
        panel.style.right = 'auto'; panel.style.bottom = 'auto';
        panel.style.left = sl + 'px'; panel.style.top = st + 'px';
        e.preventDefault();
    });
    document.addEventListener('mousemove', e => {
        if (!dragging) return;
        panel.style.left = (sl + e.clientX - sx) + 'px';
        panel.style.top  = (st + e.clientY - sy) + 'px';
    }, {signal: opts.signal});
    document.addEventListener('mouseup', () => {
        if (dragging && panel.dataset.persist === '1') saveWinGeometry(panel);
        dragging = false;
    }, {signal: opts.signal});
}

// ═══════════════════════════════════════════
// FOTOS GEORREFERENCIADAS  ·  EXIF GPS → puntos + recorrido en el mapa
// ═══════════════════════════════════════════
const PHOTOS = {
    items: [],          // [{name, lon, lat, t, url, c:[x,y]}]
    layers: {},
    current: -1,
    tour: null,
};

function initPhotosModule() {
    if (!map) return;
    PHOTOS.layers.line = new ol.layer.Vector({
        source: new ol.source.Vector(),
        style: new ol.style.Style({
            stroke: new ol.style.Stroke({ color:'rgba(0,229,176,0.6)', width:3, lineDash:[8,5] })
        }),
        zIndex: 96
    });
    PHOTOS.layers.pts = new ol.layer.Vector({
        source: new ol.source.Vector(),
        style: stylePhoto,
        zIndex: 99
    });
    map.addLayer(PHOTOS.layers.line);
    map.addLayer(PHOTOS.layers.pts);

    // click en marcador de foto → mostrar foto
    map.on('singleclick', evt => {
        map.forEachFeatureAtPixel(evt.pixel, f => {
            const idx = f.get('photoIndex');
            if (idx != null) { showPhoto(idx); return true; }
        }, { hitTolerance: 6, layerFilter: l => l === PHOTOS.layers.pts });
    });

    makeDraggable(document.getElementById('photo-viewer'), document.getElementById('pv-bar'), { onClose: closePhotoView });
}
document.addEventListener('DOMContentLoaded', initPhotosModule);

function stylePhoto(feature) {
    const idx = feature.get('photoIndex');
    const active = idx === PHOTOS.current;
    return new ol.style.Style({
        image: new ol.style.RegularShape({
            points: 4, radius: active ? 11 : 8, angle: Math.PI/4,
            fill: new ol.style.Fill({ color: active ? '#ffeb3b' : '#00e5b0cc' }),
            stroke: new ol.style.Stroke({ color: active ? '#1a1a1a' : '#0e8c6e', width: 2 })
        }),
        text: new ol.style.Text({
            text: '', font: '900 9px "Font Awesome 6 Free"',
            fill: new ol.style.Fill({ color:'#0f1923' })
        })
    });
}

async function onPhotosSelected(fileList) {
    if (isStudyReadOnly()) { showToast('Consulta de resultados: no se importan fotos nuevas.',3000); return; }
    const files = [...fileList].filter(f => f.type.startsWith('image/'));
    if (!files.length) return;
    const status = document.getElementById('photo-status');
    status.style.display = 'block';
    status.innerHTML = `<div class="mini-spin" style="display:inline-block"></div> Leyendo EXIF de ${files.length} foto(s)...`;

    clearPhotos(true);
    const generation = PHOTOS.loadGeneration;
    let withGps = 0, without = 0, failed = 0;

    for (const file of files) {
        let meta = null;
        try {
            const resp = await apiFetch('/api/photo-exif', {
                method:'POST',
                headers:{ 'Content-Type':'application/octet-stream', 'X-Filename': encodeURIComponent(file.name) },
                body: file
            });
            meta = await resp.json();
            if (!resp.ok) throw new Error(meta.error || 'No se pudo leer el EXIF.');
        } catch (e) { meta = { found:false,error:e.message }; }
        if (generation !== PHOTOS.loadGeneration) return;

        if (meta && meta.found && visionHasPosition(meta)) {
            withGps++;
            PHOTOS.items.push({
                name: file.name,
                lon: Number(meta.lon), lat: Number(meta.lat),
                t: meta.timestamp || 0,
                datetime: meta.datetime || '',
                url: URL.createObjectURL(file),
                c: ol.proj.fromLonLat([Number(meta.lon), Number(meta.lat)])
            });
        } else if (meta?.error) {
            failed++;
        } else {
            without++;
        }
    }

    if (!PHOTOS.items.length) {
        status.innerHTML = `<i class="fa-solid fa-circle-info" style="color:var(--warning)"></i> ` + (failed ? `${failed} foto(s) no se pudieron leer; ${without} sin GPS verificable. Reintenta la lectura antes de concluir que faltan coordenadas.` : `Ninguna foto tiene GPS en sus EXIF (revisadas ${files.length}).`);
        return;
    }

    // Orden cronológico (si hay timestamps); si no, por nombre
    const haveTimes = PHOTOS.items.every(p => p.t);
    PHOTOS.items.sort((a,b) => haveTimes ? a.t - b.t : a.name.localeCompare(b.name));

    renderPhotos();
    status.innerHTML = `<i class="fa-solid fa-circle-check" style="color:var(--success)"></i> ${withGps} foto(s) con GPS` +
        (without ? ` · ${without} sin GPS` : '') + (failed ? ` · ${failed} no se pudieron leer` : '') + (haveTimes ? ' · ordenadas por fecha' : ' · ordenadas por nombre');
}

function renderPhotos() {
    const ptsSrc = PHOTOS.layers.pts.getSource();
    const lineSrc = PHOTOS.layers.line.getSource();
    ptsSrc.clear(); lineSrc.clear();

    PHOTOS.items.forEach((p, i) => {
        const f = new ol.Feature({ geometry: new ol.geom.Point(p.c) });
        f.set('photoIndex', i);
        f.set('name', p.name);
        ptsSrc.addFeature(f);
    });
    if (PHOTOS.items.length >= 2) {
        lineSrc.addFeature(new ol.Feature({
            geometry: new ol.geom.LineString(PHOTOS.items.map(p => p.c))
        }));
    }

    document.getElementById('photo-controls').style.display = 'block';
    { const eh = document.getElementById('trayecto-empty'); if (eh) eh.style.display = 'none'; }
    document.getElementById('ph-count').textContent = PHOTOS.items.length;
    document.getElementById('ph-length').textContent = photoLengthKm().toFixed(2) + ' km';
    fitPhotos();
}

function photoLengthKm() {
    let km = 0;
    for (let i = 1; i < PHOTOS.items.length; i++) {
        const a = ol.proj.toLonLat(PHOTOS.items[i-1].c), b = ol.proj.toLonLat(PHOTOS.items[i].c);
        const R = 6371, dLat = (b[1]-a[1])*Math.PI/180, dLon = (b[0]-a[0])*Math.PI/180;
        const s = Math.sin(dLat/2)**2 + Math.cos(a[1]*Math.PI/180)*Math.cos(b[1]*Math.PI/180)*Math.sin(dLon/2)**2;
        km += 2*R*Math.asin(Math.sqrt(s));
    }
    return km;
}

function showPhoto(idx) {
    if (idx < 0 || idx >= PHOTOS.items.length) return;
    PHOTOS.current = idx;
    const p = PHOTOS.items[idx];
    document.getElementById('photo-viewer')._closed = false;
    document.getElementById('photo-viewer').style.display = 'block';
    mountPhotoView(p.url);  // <img> normal o visor 360 si es equirectangular
    document.getElementById('pv-title').textContent = p.name;
    document.getElementById('pv-readout').textContent =
        `${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}`;
    document.getElementById('pv-pos').textContent = `${idx+1} / ${PHOTOS.items.length}`;
    PHOTOS.layers.pts.changed();
    map.getView().animate({ center: p.c, duration: 500 });

    showPopup(p.c, p.name, `
        <div class="popup-row"><span class="popup-k">Fecha</span><span class="popup-v">${escapeHtml(p.datetime || '—')}</span></div>
        <div class="popup-row"><span class="popup-k">Lat</span><span class="popup-v">${p.lat.toFixed(6)}</span></div>
        <div class="popup-row"><span class="popup-k">Lon</span><span class="popup-v">${p.lon.toFixed(6)}</span></div>`,
        `<button class="popup-action-btn" onclick="openStreetViewAt(${p.lat},${p.lon})"><i class="fa-solid fa-street-view"></i> Street View</button>`);
}

function stepPhoto(dir) {
    let n = PHOTOS.current + dir;
    if (n < 0) n = PHOTOS.items.length - 1;
    if (n >= PHOTOS.items.length) n = 0;
    showPhoto(n);
}

function playPhotoTour() {
    if (!PHOTOS.items.length) { showToast('Carga fotos con GPS antes de reproducir el recorrido.',3000); return; }
    if (PHOTOS.tour) { clearInterval(PHOTOS.tour); PHOTOS.tour = null; showToast('Recorrido detenido', 1500); return; }
    let i = 0;
    showPhoto(0);
    PHOTOS.tour = setInterval(() => {
        i++;
        if (i >= PHOTOS.items.length) { clearInterval(PHOTOS.tour); PHOTOS.tour = null; return; }
        showPhoto(i);
    }, 1800);
    showToast('Reproduciendo recorrido fotográfico', 2000);
}

function fitPhotos() {
    const ext = PHOTOS.layers.pts?.getSource().getExtent();
    if (ext && isFinite(ext[0])) {
        map.getView().fit(ext, { padding:[80,80,80,420], maxZoom:16, duration:600 });
    } else showToast('No hay fotos con GPS para encuadrar.',3000);
}

function clearPhotos(keepStatus) {
    PHOTOS.loadGeneration = (PHOTOS.loadGeneration || 0) + 1;
    closePhotoView();
    PHOTOS.items.forEach(p => URL.revokeObjectURL(p.url));
    PHOTOS.items = []; PHOTOS.current = -1;
    PHOTOS.layers.pts?.getSource().clear();
    PHOTOS.layers.line?.getSource().clear();
    document.getElementById('photo-viewer').style.display = 'none';
    document.getElementById('photo-controls').style.display = 'none';
    if (!keepStatus) {
        const s = document.getElementById('photo-status'); if (s) s.style.display = 'none';
    }
}

// ═══════════════════════════════════════════
// TRANSCRIPCIÓN WHISPER  ·  correlación voz ↔ momento del vídeo ↔ trayecto
// Lee el .txt de WhisperTranscriptor: líneas "[MM:SS] texto"
// ═══════════════════════════════════════════
const TRANSCRIPT = {
    segments: [],   // [{t, text, c:[x,y]|null}]
    savedFor: null, // Vídeo y generación de la publicación que se muestra.
    layer: null,
    current: -1,
};

function initTranscriptModule() {
    if (!map) return;
    TRANSCRIPT.layer = new ol.layer.Vector({
        source: new ol.source.Vector(),
        style: styleSpeech,
        zIndex: 97
    });
    map.addLayer(TRANSCRIPT.layer);

    map.on('singleclick', evt => {
        map.forEachFeatureAtPixel(evt.pixel, f => {
            const idx = f.get('segIndex');
            if (idx != null) { gotoSegment(idx); return true; }
        }, { hitTolerance: 6, layerFilter: l => l === TRANSCRIPT.layer });
    });

    // Subtítulos sincronizados
    if (VIDEO.el) VIDEO.el.addEventListener('timeupdate', syncSubtitle);

    makeDraggable(document.getElementById('transcript-window'), document.getElementById('tw-bar'));
}
document.addEventListener('DOMContentLoaded', initTranscriptModule);

// Estado del stream en vivo
TRANSCRIPT.es = null;       // EventSource activo
TRANSCRIPT.live = false;

function resetTranscript(savedFor = null) {
    TRANSCRIPT.pending?.cancel();
    if (TRANSCRIPT.es) { TRANSCRIPT.es.close(); TRANSCRIPT.es = null; }
    TRANSCRIPT.savedFor = savedFor;
    TRANSCRIPT.segments = [];
    TRANSCRIPT.current = -1;
    TRANSCRIPT.live = false;
    TRANSCRIPT._bucket = null;
    TRANSCRIPT._bucketEl = null;
    TRANSCRIPT.layer?.getSource().clear();
    const list = document.getElementById('tw-list');
    if (list) list.innerHTML = '';
    const sub = document.getElementById('vp-subtitle');
    // El subtítulo de la locución del técnico (locucion.js) no es de Whisper en vivo: no se apaga aquí.
    if (!(typeof locucionSubtituloActivo === 'function' && locucionSubtituloActivo())) sub?.classList.remove('show');
    KW.freq = {};
    KW.firstT = {};
    const chips = document.getElementById('tw-kw-chips');
    if (chips) chips.innerHTML = '';
}

// ── Visor de fotos: 360 automático si la imagen es equirectangular ──
let PV_PANO = null;
let PV_PHOTO_GENERATION = 0;
let PV_PHOTO_PROBE = null;
function resetPhotoView() {
    PV_PHOTO_GENERATION++;
    if (PV_PHOTO_PROBE) {
        PV_PHOTO_PROBE.onload = PV_PHOTO_PROBE.onerror = null;
        PV_PHOTO_PROBE.removeAttribute('src');
        PV_PHOTO_PROBE = null;
    }
    if (PV_PANO) {
        const previous = PV_PANO; PV_PANO = null;
        try { previous.destroy(); } catch (e) { console.warn('No se pudo cerrar el visor de la foto.'); }
    }
    document.getElementById('pv-img')?.removeAttribute('src');
    const pano = document.getElementById('pv-pano');
    if (pano) pano.style.display = 'none';
}

function closePhotoView() {
    if (PHOTOS.tour) { clearInterval(PHOTOS.tour); PHOTOS.tour = null; }
    resetPhotoView();
    const panel = document.getElementById('photo-viewer');
    if (panel) panel.style.display = 'none';
}

function mountPhotoView(url) {
    resetPhotoView();
    const generation = PV_PHOTO_GENERATION;
    const img = document.getElementById('pv-img');
    const pano = document.getElementById('pv-pano');
    pano.style.display = 'none';
    img.style.display = 'block';
    img.src = url;
    const probe = new Image();
    PV_PHOTO_PROBE = probe;
    probe.onload = () => {
        if (generation !== PV_PHOTO_GENERATION || PV_PHOTO_PROBE !== probe) return;
        PV_PHOTO_PROBE = null;
        probe.onload = probe.onerror = null;
        if (probe.naturalHeight > 0 && probe.naturalWidth === probe.naturalHeight * 2 && window.pannellum) {
            try {
                pano.style.display = 'block';
                PV_PANO = pannellum.viewer('pv-pano', {
                    type: 'equirectangular', panorama: url, autoLoad: true,
                    hfov: 90, minHfov: 15, maxHfov: 120, showControls: true, friction: 0.4,
                });
                img.style.display = 'none';
            } catch (e) {
                pano.style.display = 'none';
                console.warn('No se pudo abrir la vista 360 de la foto.');
            }
        }
    };
    probe.onerror = () => {
        if (generation !== PV_PHOTO_GENERATION || PV_PHOTO_PROBE !== probe) return;
        PV_PHOTO_PROBE = null;
        probe.onload = probe.onerror = null;
    };
    probe.src = url;
}

// ── Capa Mapillary: señales de tráfico con filtro de fecha ──
const MLY = { layer: null, token: null };
async function toggleMapillaryLayer(on) {
    const st = document.getElementById('mly-status');
    if (!on) { if (MLY.layer) { map.removeLayer(MLY.layer); MLY.layer = null; } st.textContent = ''; return; }
    if (!MLY.token) {
        try { MLY.token = (await fetchJson('/api/mapillary-token')).token || ''; } catch { MLY.token = ''; }
    }
    if (!MLY.token) {
        st.textContent = 'Sin MAPILLARY_TOKEN (variable de entorno o .env del módulo inventario).';
        document.getElementById('mly-on').checked = false;
        return;
    }
    MLY.layer = new ol.layer.VectorTile({
        zIndex: 55, declutter: true,
        source: new ol.source.VectorTile({
            format: new ol.format.MVT(),
            url: 'https://tiles.mapillary.com/maps/vtp/mly_map_feature_traffic_sign/2/{z}/{x}/{y}?access_token=' + MLY.token,
            maxZoom: 14,
        }),
        style: mlyStyle,
    });
    map.addLayer(MLY.layer);
    st.textContent = 'Capa activa (zoom ≥ 14 para ver señales).';
}

function mlyStyle(f) {
    const minYear = parseInt(document.getElementById('mly-year').value || '0', 10);
    const last = f.get('last_seen_at');           // epoch ms
    if (last && new Date(last).getFullYear() < minYear) return null;
    return new ol.style.Style({
        image: new ol.style.Circle({
            radius: 5,
            fill: new ol.style.Fill({ color: '#00b2ffcc' }),
            stroke: new ol.style.Stroke({ color: '#fff', width: 1.5 }),
        }),
    });
}

function refreshMapillaryFilter() { if (MLY.layer) MLY.layer.changed(); }

// ── IA: detección de señales (capa en el mapa, SSE) ──
const SIGNS = { layer: null, feats: [], es: null, stack: new Map() };
const SIGN_COLORS = { prohibicion: '#c62828', peligro: '#ef6c00',
                      obligacion: '#1565c0', stop: '#6a1b9a',
                      informacion: '#00897b' };

// ── Simbología de las señales del vídeo en el mapa (21/10/2026) ──
// Pictograma normalizado (códigos del RD 465/2025, en sincronía con _SENAL_ES
// de ..\Visión Artificial\aplicacion\main.py) sobre una tesela del color de su
// ESTADO APARENTE. Ese estado es la heurística de color de state_from_crop, no
// una inspección: la leyenda lo dice. La cifra de R-301 sale del NOMBRE, que es
// lo que enseña la ficha (el OCR y la revisión humana cambian el nombre, no
// `class`). Curvas, paneles direccionales, giros, pasos e incorporaciones van
// SIN sentido: el modelo confunde izquierda con derecha (fliplr=0.5, CLAUDE.md);
// sólo una revisión v4 explícita del campo sentido lo orienta.
// revisado:true por sí solo no acredita nombre, cifra ni sentido. La posición es el GPS de la CÁMARA: apilar y separar los
// pictogramas es solo legibilidad y siempre lleva línea guía a ese punto.
// SIGN_COLORS (por tipo) sigue siendo el color de los recuadros sobre el vídeo.
function signTextKey(value) {
    return String(value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
}

// Vocabulario cerrado de revisar_senales.py: Bueno, Aceptable, Posible
// degradacion, Sin datos. Lo desconocido o vacío cuenta como «sin datos».
function signEstadoKey(estado) {
    const value = signTextKey(estado);
    if (value === 'bueno' || value === 'buena') return 'bueno';
    if (value === 'aceptable') return 'aceptable';
    if (/degradac/.test(value)) return 'degradacion';
    return 'sin_datos';
}

function signEstadoLabel(key) {
    return ({bueno:'Buen estado aparente', aceptable:'Aceptable', degradacion:'Requiere comprobación', sin_datos:'Sin evaluar'})[key] || 'Sin evaluar';
}

// Valor resuelto del token --estado-<clave> de :root: el canvas de OpenLayers y
// el SVG del pictograma necesitan el color, no var(--…). Respaldo = :root.
function signEstadoColor(key) {
    const cache = signEstadoColor.cache || (signEstadoColor.cache = new Map());
    const estado = ['bueno', 'aceptable', 'degradacion', 'sin_datos'].includes(key) ? key : 'sin_datos';
    if (cache.has(estado)) return cache.get(estado);
    let color = '';
    try { color = getComputedStyle(document.documentElement).getPropertyValue('--estado-' + estado.replace('_', '-')).trim(); } catch (e) {}
    if (!color) color = ({bueno:'#2E7D32', aceptable:'#E0A100', degradacion:'#C62828', sin_datos:'#8A96A3'})[estado];
    cache.set(estado, color);
    return color;
}

function signCampoRevisado(props, campo) {
    return props?.revisado === true && props.revision_version === 4
        && Array.isArray(props.campos_revisados) && props.campos_revisados.includes(campo);
}

function signNombreConservado(props) {
    if (props?.revisado !== true) return false;
    // Compatibilidad con respuestas antiguas: conservar el nombre sin
    // atribuirle un alcance de revisión ni orientar el pictograma.
    return props.revision_version !== 4 || signCampoRevisado(props, 'nombre')
        || (Array.isArray(props.campos_heredados) && props.campos_heredados.includes('nombre'));
}

// Sólo el selector de sentido v4 acredita orientación. Nunca el texto del
// nombre, la clase, sentido_modelo ni una revisión que sólo cambió el estado.
function signSentidoRevisado(props) {
    if (!signCampoRevisado(props, 'sentido')) return null;
    return ['izquierda', 'derecha'].includes(props.sentido_revisado) ? props.sentido_revisado : null;
}

// Cifra de una señal de velocidad: del nombre; si no la trae, velocidad_kmh
// (salvo un nombre corregido o histórico, que no la actualiza); si no, «?».
// Cambiar sólo el estado no invalida la cifra automática. Nunca `class`.
function signSpeedDigits(props) {
    const nombre = String(props?.nombre ?? '');
    const m = /(\d{2,3})\s*km\s*\/\s*h/i.exec(nombre)
        || /(?:l[ií]mite|\blimit|velocidad\s+m[aáií]\w*(?:\s+aconsejada)?)\s+(\d{2,3})\b/i.exec(nombre);
    if (m) return m[1];
    if (signNombreConservado(props)) return '?';
    const kmh = Number(props?.velocidad_kmh);
    return Number.isInteger(kmh) && kmh >= 5 && kmh <= 150 ? String(kmh) : '?';
}

// Clase MTSD sin --gN → pictograma. Las familias con sentido salen neutras.
function signPictogramFromClass(base, props) {
    const p = (key, codigo, texto) => ({key, codigo: codigo || null, cifra: null, texto: texto ?? null, sentido: null});
    const clase = String(base || '');
    if (/^(?:regulatory|complementary)--maximum-speed-limit(?:-\d+)?$/.test(clase)) return {...p('velocidad', 'R-301'), cifra: signSpeedDigits(props)};
    if (/^regulatory--end-of-(?:maximum-)?speed-limit(?:-\d+)?$/.test(clase)) return {...p('fin_velocidad', 'R-501'), cifra: signSpeedDigits(props)};
    if (/^regulatory--minimum-speed-limit(?:-\d+)?$/.test(clase)) return {...p('velocidad_minima', 'R-411'), cifra: signSpeedDigits(props)};
    if (/^information--advisory-maximum-speed(?:-limit)?(?:-\d+)?$/.test(clase)) return {...p('velocidad_aconsejada', 'S-7'), cifra: signSpeedDigits(props)};
    if (/^warning--(?:curve|turn)-(?:left|right)$/.test(clase)) return p('peligro_codigo', 'P-13', 'P-13');
    if (/^warning--(?:double-curve|winding-road)-first-(?:left|right)$/.test(clase)) return p('peligro_codigo', 'P-14', 'P-14');
    if (/^complementary--(?:chevron-(?:left|right)(?:-unsure)?|go-(?:left|right))$/.test(clase)) return p('panel_direccional', null);
    if (/^regulatory--turn-(?:left|right)(?:-ahead)?$/.test(clase)) return p('obligacion_codigo', 'R-400', 'R-400');
    if (/^(?:regulatory|complementary)--keep-(?:left|right)$/.test(clase)) return p('obligacion_codigo', 'R-401', 'R-401');
    if (/^regulatory--no-(?:left|right)-turn$/.test(clase)) return p('prohibicion_codigo', null, 'R-302/3');
    if (/^warning--traffic-merges-(?:left|right)$/.test(clase)) return p('peligro_codigo', null, 'P-1c/d');
    if (/^warning--junction-with-a-side-road-(?:perpendicular|acute)-(?:left|right)$/.test(clase)) return p('peligro_codigo', null, 'P-1a/b');
    if (/^warning--road-narrows-(?:left|right)$/.test(clase)) return p('peligro_codigo', null, 'P-17a/b');
    const tabla = {
        'regulatory--no-overtaking': ['no_adelantar', 'R-305'],
        'regulatory--end-of-no-overtaking': ['fin_no_adelantar', 'R-502'],
        'regulatory--no-entry': ['no_entrada', 'R-101'],
        'regulatory--yield': ['ceda', 'R-1'],
        'regulatory--stop': ['stop', 'R-2'],
        'regulatory--go-straight': ['obligacion_recto', 'R-400c'],
        'regulatory--end-of-prohibition': ['prohibicion_codigo', 'R-500', 'R-500'],
        'regulatory--minimum-safe-distance': ['prohibicion_codigo', 'R-300', 'R-300'],
        'warning--slippery-road-surface': ['peligro_codigo', 'P-19', 'P-19'],
        'warning--uneven-road': ['peligro_codigo', 'P-15', 'P-15'],
        'warning--road-bump': ['peligro_codigo', 'P-15a', 'P-15a'],
        'warning--roadworks': ['peligro_codigo', 'P-18', 'P-18'],
        'warning--pedestrians-crossing': ['peligro_codigo', 'P-20a', 'P-20a'],
        'warning--wild-animals': ['peligro_codigo', 'P-24', 'P-24'],
        'warning--domestic-animals': ['peligro_codigo', 'P-23', 'P-23'],
        'warning--road-narrows': ['peligro_codigo', 'P-17', 'P-17'],
        'warning--crossroads': ['peligro_codigo', 'P-2', 'P-2'],
        'warning--junction-with-priority': ['peligro_codigo', 'P-1', 'P-1'],
        'warning--traffic-signals': ['peligro_codigo', 'P-3', 'P-3'],
        'warning--railroad-crossing-without-barriers': ['peligro_codigo', 'P-8', 'P-8'],
        'warning--steep-descent': ['peligro_codigo', 'P-16a', 'P-16a'],
        'warning--other-danger': ['peligro_codigo', 'P-50', '!'],
        'complementary--distance': ['distancia', 'S-800'],
        'complementary--length-of-section': ['distancia', 'S-810'],
        'information--motorway': ['autopista', 'S-1'],
        'information--end-of-motorway': ['fin_autopista', 'S-2'],
        'information--pedestrians-crossing': ['informacion_codigo', 'S-13', 'S-13'],
        'information--parking': ['informacion_codigo', 'S-17', 'S-17'],
        'information--tram-bus-stop': ['informacion_codigo', 'S-19', 'S-19'],
        'information--end-of-built-up-area': ['informacion_codigo', 'S-510', 'S-510'],
    };
    return tabla[clase] ? p(...tabla[clase]) : null;
}

// Nombre (el de la ficha) → pictograma. Se usa con corrección humana, que
// cambia el nombre y no la clase, y como respaldo de clases fuera de la tabla.
function signPictogramFromName(props, sentido) {
    const n = signTextKey(props?.nombre);
    if (!n) return null;
    const p = (key, codigo, texto) => ({key, codigo: codigo || null, cifra: null, texto: texto ?? null, sentido: null});
    const dirigido = (neutral, key, derecha, izquierda) => sentido ? {...p(key, sentido === 'derecha' ? derecha : izquierda), sentido} : neutral;
    const peligro = signTextKey(props?.tipo) === 'peligro';
    if (/\bfin\b.*\b(limit|velocidad)/.test(n)) return {...p('fin_velocidad', 'R-501'), cifra: signSpeedDigits(props)};
    if (/velocidad minima/.test(n)) return {...p('velocidad_minima', 'R-411'), cifra: signSpeedDigits(props)};
    if (/velocidad maxima aconsejada/.test(n)) return {...p('velocidad_aconsejada', 'S-7'), cifra: signSpeedDigits(props)};
    if (/\blimite\b|velocidad maxima|r-301/.test(n)) return {...p('velocidad', 'R-301'), cifra: signSpeedDigits(props)};
    if (/\bfin\b.*adelant/.test(n)) return p('fin_no_adelantar', 'R-502');
    if (/prohibido adelantar|adelantamiento prohibido|r-305/.test(n)) return p('no_adelantar', 'R-305');
    if (/entrada prohibida|r-101/.test(n)) return p('no_entrada', 'R-101');
    if (/ceda el paso/.test(n)) return p('ceda', 'R-1');
    if (/\bstop\b|detencion obligatoria/.test(n)) return p('stop', 'R-2');
    if (/curvas (peligrosas|sucesivas)|p-14/.test(n)) return dirigido(p('peligro_codigo', 'P-14', 'P-14'), 'peligro_curvas', 'P-14a', 'P-14b');
    if (/\bcurva\b|p-13/.test(n)) return dirigido(p('peligro_codigo', 'P-13', 'P-13'), 'peligro_curva', 'P-13a', 'P-13b');
    if (/panel direccional/.test(n)) return {...p('panel_direccional', null), sentido: sentido || null};
    if (/panel (de )?distancia|s-800/.test(n)) return p('distancia', 'S-800');
    if (/pavimento deslizante|p-19/.test(n)) return p('peligro_codigo', 'P-19', 'P-19');
    if (/resalt|baden/.test(n)) return p('peligro_codigo', 'P-15a', 'P-15a');
    if (/(pavimento|perfil) irregular/.test(n)) return p('peligro_codigo', 'P-15', 'P-15');
    if (/\bobras\b/.test(n)) return p('peligro_codigo', 'P-18', 'P-18');
    if (/animales domesticos|ganado/.test(n)) return p('peligro_codigo', 'P-23', 'P-23');
    if (/animales/.test(n)) return p('peligro_codigo', 'P-24', 'P-24');
    if (/peligro general|otros peligros/.test(n)) return p('peligro_codigo', 'P-50', '!');
    if (/paso (de|para) peatones/.test(n)) return peligro ? p('peligro_codigo', 'P-20a', 'P-20a') : p('informacion_codigo', 'S-13', 'S-13');
    if (/(giro|sentido) obligatorio/.test(n)) return /recto/.test(n) ? p('obligacion_recto', 'R-400c')
        : dirigido(p('obligacion_codigo', 'R-400', 'R-400'), 'obligacion_giro', 'R-400a', 'R-400b');
    if (/paso obligatorio/.test(n)) return dirigido(p('obligacion_codigo', 'R-401', 'R-401'), 'obligacion_paso', 'R-401a', 'R-401b');
    if (/\bfin de (autopista|autovia)/.test(n)) return p('fin_autopista', 'S-2');
    if (/autopista|autovia/.test(n)) return p('autopista', 'S-1');
    return null;
}

function signPictogramFallback(tipo) {
    const p = (key, codigo, texto) => ({key, codigo: codigo || null, cifra: null, texto: texto ?? null, sentido: null});
    switch (signTextKey(tipo)) {
        case 'prohibicion': return p('prohibicion', null, '?');
        case 'peligro': return p('peligro', null, '!');
        case 'obligacion': return p('obligacion', null);
        case 'informacion': return p('informacion', null, 'i');
        case 'stop': return p('stop', 'R-2');
        default: return p('desconocido', null, '?');
    }
}

// {key, codigo, cifra, texto, sentido}: qué dibujar para las propiedades de
// una señal. Un nombre corregido o histórico conserva prioridad sobre class.
// Revisar sólo el estado no altera el tipo. El sentido exige su propio campo.
function signPictogram(props) {
    const item = props || {};
    const sentido = signSentidoRevisado(item);
    if (signNombreConservado(item) || sentido) return signPictogramFromName(item, sentido) || signPictogramFallback(item.tipo);
    const base = String(item.class ?? '').trim().replace(/--g\d+$/, '');
    return signPictogramFromClass(base, item) || signPictogramFromName(item, null) || signPictogramFallback(item.tipo);
}

// SVG del pictograma (34 px): tesela redondeada del color de estado, placa
// blanca para que el rojo de estado no se confunda con la corona roja de la
// señal, y la señal con sus colores normalizados. Sin foreignObject ni fuentes
// remotas (no contamina el canvas de exportPNG).
function signPictogramSvg(pict, colorEstado, px) {
    const size = Number(px) > 0 ? Number(px) : 34;
    const p = pict || {key:'desconocido', texto:'?'};
    const ROJO = '#C8102E', AZUL = '#005BAC', NEGRO = '#1A1A1A', BLANCO = '#FFFFFF', GRIS = '#6B7A88', APAGADO = '#8D97A1';
    const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[ch]);
    const valor = String(colorEstado || '').trim();
    const fondo = /^[#a-z0-9(),.%\s-]{3,40}$/i.test(valor) ? valor : '#8A96A3';
    const letra = value => { const n = String(value ?? '').length; return n <= 1 ? 13 : n <= 2 ? 11 : n <= 3 ? 8.6 : n <= 4 ? 6.8 : n <= 5 ? 5.8 : 4.6; };
    const texto = (value, fill, cy = 17, fs = letra(value)) => `<text x="17" y="${(cy + fs * 0.36).toFixed(2)}" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-weight="bold" font-size="${fs}" fill="${fill}">${esc(value)}</text>`;
    const sentido = p.sentido === 'izquierda' || p.sentido === 'derecha' ? p.sentido : null;
    const orientado = dibujo => sentido ? `<g data-sentido="${sentido}"${sentido === 'izquierda' ? ' transform="translate(34 0) scale(-1 1)"' : ''}>${dibujo}</g>` : '';
    const anillo = (stroke, width = 3.2) => `<circle cx="17" cy="17" r="11.6" fill="${BLANCO}" stroke="${stroke}" stroke-width="${width}"/>`;
    const disco = fill => `<circle cx="17" cy="17" r="12.2" fill="${fill}"/>`;
    const cuadro = fill => `<rect x="5.5" y="5.5" width="23" height="23" rx="2.5" fill="${fill}"/>`;
    const triangulo = `<path d="M17 5 L30 28.4 H4 Z" fill="${BLANCO}" stroke="${ROJO}" stroke-width="2.6" stroke-linejoin="round"/>`;
    const tachado = `<path d="M9.4 24.6 L24.6 9.4" stroke="${NEGRO}" stroke-width="2.2"/>`;
    const coches = (izq, der) => `<rect x="9.6" y="13" width="6.4" height="9.5" rx="1.8" fill="${izq}"/><rect x="18" y="13" width="6.4" height="9.5" rx="1.8" fill="${der}"/>`;
    let cuerpo;
    switch (p.key) {
        case 'velocidad': cuerpo = anillo(ROJO) + texto(p.cifra || '?', NEGRO); break;
        case 'fin_velocidad': cuerpo = anillo(NEGRO, 1.2) + texto(p.cifra || '?', APAGADO) + tachado; break;
        case 'velocidad_minima': cuerpo = disco(AZUL) + texto(p.cifra || '?', BLANCO); break;
        case 'velocidad_aconsejada': cuerpo = cuadro(AZUL) + texto(p.cifra || '?', BLANCO); break;
        case 'no_adelantar': cuerpo = anillo(ROJO) + coches(NEGRO, ROJO); break;
        case 'fin_no_adelantar': cuerpo = anillo(NEGRO, 1.2) + coches(APAGADO, APAGADO) + tachado; break;
        case 'no_entrada': cuerpo = disco(ROJO) + `<rect x="9.4" y="15" width="15.2" height="4" fill="${BLANCO}"/>`; break;
        case 'ceda': cuerpo = `<path d="M5.5 8.5 H28.5 L17 28.2 Z" fill="${BLANCO}" stroke="${ROJO}" stroke-width="3" stroke-linejoin="round"/>`; break;
        case 'stop': cuerpo = `<path d="M12.3 5.6 H21.7 L28.4 12.3 V21.7 L21.7 28.4 H12.3 L5.6 21.7 V12.3 Z" fill="${ROJO}"/>` + texto('STOP', BLANCO, 17, 6.8); break;
        case 'obligacion_recto': cuerpo = disco(AZUL) + `<path d="M17 25.5 V13.5" stroke="${BLANCO}" stroke-width="3" stroke-linecap="round"/><path d="M11.6 15 L17 8.6 L22.4 15 Z" fill="${BLANCO}"/>`; break;
        case 'obligacion_giro': cuerpo = disco(AZUL) + orientado(`<path d="M13 25.5 V18 Q13 14.8 16.2 14.8 H19.5" stroke="${BLANCO}" stroke-width="3" fill="none" stroke-linecap="round"/><path d="M19 9.8 L25.2 14.8 L19 19.8 Z" fill="${BLANCO}"/>`); break;
        case 'obligacion_paso': cuerpo = disco(AZUL) + orientado(`<path d="M11.2 11.2 L20.2 20.2" stroke="${BLANCO}" stroke-width="3" stroke-linecap="round"/><path d="M24 15.6 V24 H15.6 Z" fill="${BLANCO}"/>`); break;
        case 'obligacion_codigo': cuerpo = disco(AZUL) + texto(p.texto || p.codigo || '', BLANCO); break;
        case 'obligacion': cuerpo = disco(AZUL); break;
        case 'peligro_curva': cuerpo = triangulo + orientado(`<path d="M14 26 V21 Q14 16.6 17.6 16" stroke="${NEGRO}" stroke-width="2.4" fill="none" stroke-linecap="round"/><path d="M17.4 12.8 L21.4 16 L17.4 19.2 Z" fill="${NEGRO}"/>`); break;
        case 'peligro_curvas': cuerpo = triangulo + orientado(`<path d="M13.6 26.4 C13.6 22.6 19.6 23 19.6 19.6 C19.6 17.1 16 16.7 16 14" stroke="${NEGRO}" stroke-width="2.2" fill="none" stroke-linecap="round"/><path d="M13.3 14.4 L16 10.4 L18.7 14.4 Z" fill="${NEGRO}"/>`); break;
        case 'peligro_codigo': case 'peligro': {
            // El código va abajo, donde el triángulo es ancho; «!» centrado.
            const rotulo = String(p.texto || p.codigo || '!');
            cuerpo = triangulo + (rotulo.length <= 1 ? texto(rotulo, NEGRO, 19.8, 12) : texto(rotulo, NEGRO, 22.4, rotulo.length <= 4 ? 6.4 : rotulo.length <= 5 ? 5.4 : 4.6));
            break;
        }
        case 'panel_direccional': cuerpo = `<rect x="5" y="9.5" width="24" height="15" rx="1.5" fill="${AZUL}"/>` + (sentido
            ? orientado(`<path d="M10 12.2 L14.8 17 L10 21.8 M17.2 12.2 L22 17 L17.2 21.8" stroke="${BLANCO}" stroke-width="2.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`)
            : `<rect x="10" y="12" width="2.6" height="10" fill="${BLANCO}"/><rect x="15.7" y="12" width="2.6" height="10" fill="${BLANCO}"/><rect x="21.4" y="12" width="2.6" height="10" fill="${BLANCO}"/>`); break;
        case 'distancia': cuerpo = `<rect x="5" y="10.5" width="24" height="13" rx="1" fill="${BLANCO}" stroke="${NEGRO}" stroke-width="1.5"/>` + texto('? m', NEGRO, 17, 7.4); break;
        case 'autopista': case 'fin_autopista': cuerpo = cuadro(AZUL) + `<path d="M11.2 26 L15.4 14.4 M22.8 26 L18.6 14.4" stroke="${BLANCO}" stroke-width="2.2" stroke-linecap="round"/><rect x="9" y="9.6" width="16" height="2.6" fill="${BLANCO}"/>`
            + (p.key === 'fin_autopista' ? `<path d="M8 26 L26 8" stroke="${ROJO}" stroke-width="2.6"/>` : ''); break;
        case 'informacion_codigo': cuerpo = cuadro(AZUL) + texto(p.texto || p.codigo || 'i', BLANCO); break;
        case 'informacion': cuerpo = cuadro(AZUL) + texto('i', BLANCO, 17, 14); break;
        case 'prohibicion_codigo': cuerpo = anillo(ROJO) + texto(p.texto || p.codigo || '?', NEGRO); break;
        case 'prohibicion': cuerpo = anillo(ROJO) + texto('?', NEGRO); break;
        default: cuerpo = cuadro(GRIS) + texto('?', BLANCO);
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 34 34">`
        + `<rect x="0.75" y="0.75" width="32.5" height="32.5" rx="7" fill="${fondo}" stroke="#1A2733" stroke-opacity="0.5" stroke-width="1"/>`
        + `<rect x="3.5" y="3.5" width="27" height="27" rx="5" fill="${BLANCO}"/>`
        + `<g transform="translate(17 17) scale(0.86) translate(-17 -17)">${cuerpo}</g></svg>`;
}

// Estilo del icono, cacheado por pictograma y estado: mismas teselas, mismo
// objeto (el SVG se decodifica una vez).
function signIconStyle(pict, estadoKey) {
    const cache = signIconStyle.cache || (signIconStyle.cache = new Map());
    const p = pict || {key:'desconocido'};
    const estado = ['bueno', 'aceptable', 'degradacion', 'sin_datos'].includes(estadoKey) ? estadoKey : 'sin_datos';
    const key = [p.key, p.codigo, p.cifra, p.texto, p.sentido, estado].map(value => value ?? '').join('|');
    let style = cache.get(key);
    if (!style) {
        const svg = signPictogramSvg(p, signEstadoColor(estado), 34);
        style = new ol.style.Style({ zIndex: 2, image: new ol.style.Icon({
            src: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg), width: 34, height: 34 }) });
        cache.set(key, style);
    }
    return style;
}

// Por debajo de z16 cada señal es un punto del color de su estado.
function signDotStyle(estadoKey) {
    const cache = signDotStyle.cache || (signDotStyle.cache = new Map());
    const estado = ['bueno', 'aceptable', 'degradacion', 'sin_datos'].includes(estadoKey) ? estadoKey : 'sin_datos';
    if (!cache.has(estado)) cache.set(estado, new ol.style.Style({ zIndex: 2, image: new ol.style.Circle({ radius: 3.5,
        fill: new ol.style.Fill({ color: signEstadoColor(estado) }), stroke: new ol.style.Stroke({ color: '#FFFFFF', width: 1.5 }) }) }));
    return cache.get(estado);
}

// Punto del GPS de la cámara cuando el pictograma va separado de él.
function signOriginStyle() {
    if (!signOriginStyle.cache) signOriginStyle.cache = new ol.style.Style({ zIndex: 1, image: new ol.style.Circle({ radius: 2.6,
        fill: new ol.style.Fill({ color: '#1A2733' }), stroke: new ol.style.Stroke({ color: '#FFFFFF', width: 1 }) }) });
    return signOriginStyle.cache;
}

function signIconsVisible(resolution) {
    // Resolución de z16 en EPSG:3857 (~2,39 m/px de mapa), con 1 % de holgura.
    return Number.isFinite(resolution) && resolution > 0 && resolution <= 156543.03392804097 / 65536 * 1.01;
}

// Lado en la imagen por el CENTRO de la caja (mismo criterio que
// detection_evidence.lateral_image): no es el lado del carril ni una medida.
function signSideFromBbox(bbox) {
    if (!Array.isArray(bbox) || bbox.length !== 4) return 'centro';
    const x = Number(bbox[0]), w = Number(bbox[2]);
    if (!Number.isFinite(x) || !Number.isFinite(w)) return 'centro';
    const center = x + w / 2;
    return center < 0.45 ? 'izquierda' : center > 0.55 ? 'derecha' : 'centro';
}

// Distancia sobre el terreno entre dos coordenadas EPSG:3857 (m).
function signGroundDistance(a, b) {
    if (!Array.isArray(a) || !Array.isArray(b)) return Infinity;
    const lat = 2 * Math.atan(Math.exp(((Number(a[1]) + Number(b[1])) / 2) / 6378137)) - Math.PI / 2;
    const d = Math.hypot(Number(a[0]) - Number(b[0]), Number(a[1]) - Number(b[1])) * Math.cos(lat);
    return Number.isFinite(d) ? d : Infinity;
}

// Mismo poste: mismo lado en imagen y |Δt| ≤ 0,5 s o ≤ 6 m del ancla (la
// primera del grupo; comparar con el ancla evita cadenas sin fin). Apilar no
// oculta ninguna señal: todas siguen dibujadas, una encima de otra.
function stackSignFeatures(features) {
    const stack = new Map();
    const items = (features || []).map(feature => ({feature, t: Number(feature.get('t')),
        side: signSideFromBbox(feature.get('bbox')), c: feature.getGeometry?.()?.getCoordinates?.()}))
        .filter(item => Array.isArray(item.c))
        .sort((a, b) => (Number.isFinite(a.t) ? a.t : Infinity) - (Number.isFinite(b.t) ? b.t : Infinity));
    const groups = [];
    for (const item of items) {
        const group = groups.find(g => g.side === item.side && ((Number.isFinite(g.anchor.t) && Number.isFinite(item.t)
            && Math.abs(g.anchor.t - item.t) <= 0.5) || signGroundDistance(g.anchor.c, item.c) <= 6));
        if (group) group.members.push(item); else groups.push({side: item.side, anchor: item, members: [item]});
    }
    groups.forEach(group => group.members.forEach((item, k) => stack.set(item.feature,
        {k, n: group.members.length, side: group.side, anchor: group.anchor.feature})));
    if (typeof SIGNS !== 'undefined') SIGNS.stack = stack;
    return stack;
}

// Normal unitaria hacia la DERECHA del sentido de marcha en el instante t del
// vídeo (GPS = vídeo + desfase), o null sin trayecto.
function signTrackNormal(t) {
    if (typeof VIDEO === 'undefined' || !Array.isArray(VIDEO.points) || VIDEO.points.length < 2 || !Number.isFinite(t)) return null;
    const at = videoTimeToIndex(t + (Number(VIDEO.offset) || 0));
    const a = at && at.i !== at.j && VIDEO.points[at.i]?.c, b = at && VIDEO.points[at.j]?.c;
    if (!a || !b) return null;
    const dx = b[0] - a[0], dy = b[1] - a[1], norm = Math.hypot(dx, dy);
    return norm ? [dy / norm, -dx / norm] : null;
}

// Dónde va el pictograma k de un poste: con lado conocido, a 26 px del GPS del
// ancla hacia ese lado y los siguientes cada 36 px hacia fuera; sin lado (o sin
// trayecto), el primero sobre el punto y los demás hacia arriba. null = sobre
// el punto. Son píxeles de pantalla: separación gráfica, NO posición medida.
function signStackOffset(info, resolution) {
    const anchor = info?.anchor;
    const base = anchor?.getGeometry?.()?.getCoordinates?.();
    if (!Array.isArray(base) || !(resolution > 0)) return null;
    let dir = [0, 1], start = 0;
    if (info.side === 'izquierda' || info.side === 'derecha') {
        const normal = signTrackNormal(Number(anchor.get('t')));
        if (normal) { const s = info.side === 'derecha' ? 1 : -1; dir = [normal[0] * s, normal[1] * s]; start = 26; }
    }
    const px = start + (Number(info.k) || 0) * 36;
    return px > 0 ? [base[0] + dir[0] * px * resolution, base[1] + dir[1] * px * resolution] : null;
}

// La geometría del estilo puede salir a un lado, pero la capa y sus fichas
// conservan el punto GPS y el instante propios de cada detección.
function signMapSymbol(feature, resolution, icon) {
    const plano = ordenMapaFilasSenales(resolution).get(feature);
    if (!plano || plano.origen === plano.punta) return icon;
    const {origen, ancla, punta} = plano;
    const conAncla = ancla !== origen;
    const estilos = [signOriginStyle(),
        new ol.style.Style({ zIndex: 0, geometry: new ol.geom.LineString(conAncla ? [origen, ancla, punta] : [origen, punta]),
            stroke: new ol.style.Stroke({ color: 'rgba(26,39,51,0.75)', width: 1.2, lineDash: [3, 3] }) })];
    if (conAncla) {
        signMapSymbol.anchor ||= new ol.style.Circle({radius:ORDEN_MAPA_RADIO_ANCLA_SENAL_PX,
            fill:new ol.style.Fill({color:ordenMapaColor('--orden-grupo-senales')}), stroke:new ol.style.Stroke({color:'#FFFFFF', width:1.7})});
        estilos.push(new ol.style.Style({zIndex:1, geometry:new ol.geom.Point(ancla), image:signMapSymbol.anchor}));
    }
    estilos.push(new ol.style.Style({zIndex:2, geometry:new ol.geom.Point(punta), image:icon.getImage()}));
    return estilos;
}

function signMapStyle(feature, resolution) {
    const estado = signEstadoKey(feature.get('estado'));
    // Por debajo de z16 las señales se agrupan en insignias (orden-mapa.js).
    if (!signIconsVisible(resolution)) return typeof ordenMapaAgrupa === 'function' && ordenMapaAgrupa(resolution) ? null : signDotStyle(estado);
    const icon = signIconStyle(signPictogram(feature.getProperties()), estado);
    if (typeof ordenMapaFilasSenales === 'function') return signMapSymbol(feature, resolution, icon);
    const stack = typeof SIGNS !== 'undefined' && typeof SIGNS.stack?.get === 'function' ? SIGNS.stack : null;
    const info = stack?.get(feature) || {k: 0, n: 1, side: 'centro', anchor: feature};
    const target = signStackOffset(info, resolution);
    if (!target) return icon;
    const origin = feature.getGeometry().getCoordinates();
    return [signOriginStyle(),
        new ol.style.Style({ zIndex: 0, geometry: new ol.geom.LineString([origin, target]),
            stroke: new ol.style.Stroke({ color: 'rgba(26,39,51,0.75)', width: 1.2, lineDash: [3, 3] }) }),
        new ol.style.Style({ zIndex: 2, geometry: new ol.geom.Point(target), image: icon.getImage() })];
}

// Recuento por estado de las señales con GPS (SIGNS.feats) y de las que pasan
// el umbral del mapa, que es lo único que se dibuja.
function signLegendCounts(features, umbral) {
    const u = Number(umbral);
    const filas = ['bueno', 'aceptable', 'degradacion', 'sin_datos'].map(key => ({key, etiqueta: signEstadoLabel(key), visibles: 0, total: 0}));
    let visibles = 0;
    for (const feature of features || []) {
        const fila = filas.find(item => item.key === signEstadoKey(feature.get('estado')));
        fila.total++;
        if (parseFloat(feature.get('score')) >= u) { fila.visibles++; visibles++; }
    }
    return {filas, visibles, total: (features || []).length, umbral: u};
}

function signLegendHtml(counts, restaurarFiltro=false) {
    const u = Number.isFinite(counts.umbral) ? counts.umbral.toFixed(2).replace('.', ',') : '—';
    return mapLegendHeader('Estado', 'visibles / total')
        + counts.filas.map(fila => mapLegendRow({token: '--estado-' + fila.key.replace('_', '-'), etiqueta: fila.etiqueta,
            valor: `${fila.visibles} / ${fila.total}`, titulo: `${fila.visibles} en el mapa de ${fila.total} con GPS`})).join('')
        + mapLegendPie(`${counts.visibles} de ${counts.total} visibles · confianza ≥ ${u}`)
        + (counts.visibles<counts.total || restaurarFiltro ?
            '<button type="button" class="f-btn secondary" id="ver-todas-senales" onclick="alternarFiltroInventarioSenales()">'+
            (restaurarFiltro?'Recuperar filtro':'Ver todas')+'</button>' : '')
        + '<details class="map-legend-details" data-legend-detail="senales-lectura"><summary>Cómo leer la señalización</summary>'
        + mapLegendPie('Tipo y cifra: detección automática pendiente de comprobación en campo; las correcciones manuales se indican en la ficha')
        + mapLegendPie('Estado aparente estimado por el color en la imagen; requiere comprobación en campo')
        + mapLegendPie('Posición del vehículo, no de la señal. La línea guía enlaza el símbolo con su punto GPS.')
        + mapLegendPie('Curvas y paneles direccionales sin sentido: la detección automática no distingue izquierda de derecha')
        + mapLegendPie('Con poco zoom se agrupan: el número es cuántas señales hay; pulse el grupo para acercar')
        + '</details>';
}

function renderSignLegend() {
    if (typeof showMapLegend !== 'function') return;
    const visible = Boolean(SIGNS.layer) && SIGNS.feats.length > 0 && isVisionCategoryVisible('senales')
        && SIGNS.layer.getVisible?.() !== false;
    if (!visible) { hideSignLegend(); return; }
    const control = document.getElementById('ia-umbral');
    const umbral = control ? parseFloat(control.value) : 0.65;
    showMapLegend('senales', signLegendHtml(signLegendCounts(SIGNS.feats, umbral), Boolean(control?.dataset?.filtroAnterior)), 10, {titulo: 'Señales · estado aparente'});
}

function alternarFiltroInventarioSenales() {
    const control=document.getElementById('ia-umbral');
    if (control.dataset.filtroAnterior) {
        control.value=control.dataset.filtroAnterior;
        delete control.dataset.filtroAnterior;
    } else {
        control.dataset.filtroAnterior=control.value;
        control.min='0';
        control.value='0';
    }
    applySignThreshold();
}

function hideSignLegend() {
    if (typeof hideMapLegend === 'function') hideMapLegend('senales');
}

function signTipoLegible(tipo) {
    const key = signTextKey(tipo);
    return ({prohibicion:'Prohibición', peligro:'Peligro', obligacion:'Obligación', informacion:'Información', stop:'Stop'})[key]
        || (key ? key.charAt(0).toUpperCase() + key.slice(1) : '');
}

// Ficha emergente de una señal del vídeo: tipo con tildes, estado del
// vocabulario con su ortografía y sin el id interno (que además sacaba el botón
// «Descargar ficha»). Modifica y devuelve la copia que recibe.
function signPopupProps(props, coord) {
    if (!props) return props;
    if (props.tipo) props.tipo = signTipoLegible(props.tipo);
    if (['bueno', 'aceptable', 'posible degradacion', 'sin datos'].includes(signTextKey(props.estado))) props.estado = signEstadoLabel(signEstadoKey(props.estado));
    // «Estado aparente»: heurística de color de la imagen, no una inspección.
    if (props.estado !== undefined && props.estado !== null && props.estado !== '') { props.estado_aparente = props.estado; delete props.estado; }
    if (!props.pk && !props.pk_vehiculo && coord && typeof pkLabel === 'function') {
        try { const pk = pkLabel(coord); if (pk) props.pk_vehiculo = pk; } catch (_) {}
    }
    if (props.pk) { props.pk_vehiculo = props.pk; delete props.pk; }
    props.tipo_y_cifra = 'Pendientes de comprobación en campo';
    if (props.revisado === true) {
        const campos = ['nombre', 'estado', 'sentido'].filter(campo => signCampoRevisado(props, campo));
        const heredados = Array.isArray(props.campos_heredados) && props.campos_heredados.length;
        props.revision_humana = campos.length ? campos.join(', ') + (heredados ? '; otros campos sin confirmar' : '')
            : 'Corrección conservada; campos sin confirmar';
    }
    delete props.id;
    return props;
}

function signPopupBody(feature, props) {
    // El id del GeoJSON es un índice; properties.id identifica la señal.
    // La miniatura vive en el inventario del vídeo, nunca en otra señal próxima.
    const id = feature.get('id'), time = feature.get('t');
    const matches = typeof SIGNS_VID !== 'undefined' && id !== null && id !== undefined
        ? SIGNS_VID.items.filter(sign => String(sign.id) === String(id) && sign.t === time) : [];
    const thumb = matches.length === 1 ? matches[0].thumb : null;
    const available = typeof thumb === 'string' && /^data:image\/(?:jpeg|png|webp);base64,[a-z0-9+/=\s]+$/i.test(thumb);
    return (available ? '<img id="sign-photo" src="'+escapeHtml(thumb)+'" alt="Fotografía real de la señal" '
        +'style="display:block;width:100%;max-height:230px;object-fit:contain;background:var(--bg3)">' : '')
        +'<div id="sign-photo-unavailable" class="popup-row"'+(available?' hidden style="display:none"':'')+'>Fotografía no disponible para esta señal.</div>'
        +renderProps(props);
}

function bindSignPopupPhoto(feature) {
    const image = document.getElementById('sign-photo');
    if (!image) return;
    const current = () => image.isConnected && document.getElementById('sign-photo') === image
        && APP_STATE.selectedFeature === feature;
    image.onerror = () => {
        if (!current()) return;
        image.hidden = true;
        image.style.display = 'none';
        const fallback = document.getElementById('sign-photo-unavailable');
        if (fallback) { fallback.hidden = false;fallback.style.display = ''; }
    };
    image.onload = () => {
        if (current() && popupOverlay.getPosition?.()) popupOverlay.panIntoView?.({margin:12,animation:{duration:180}});
    };
}

// ── Detección de señales sobre el VÍDEO (mapa + panel lateral + overlay) ──
const SIGNS_VID = { items: [], es: null, job:null, sequence:0, readState:'idle' };

function cancelVideoSignDetection() {
    if (SIGNS_VID.job) { SIGNS_VID.job.cancel(); return; }
    // Compatibilidad con streams anteriores sin objeto de operación.
    const es = SIGNS_VID.es;
    if (es) { es.close(); if (SIGNS_VID.es === es) SIGNS_VID.es = null; }
}

// «Rehacer siempre»: mientras esté marcado, cualquier detección ignora la caché.
// Es un interruptor de DEPURACIÓN: cuando el detector está dando resultados
// dudosos, lo que hace falta es que cada pasada sea una pasada de verdad, sin
// tener que acordarse de pulsar el botón correcto. Se recuerda entre recargas
// porque depurar son muchas vueltas.
function siempreRedetectar() {
    if (isStudyReadOnly()) return false;
    const el = document.getElementById('ia-siempre');
    return !!(el && el.checked);
}

function guardarSiempreRedetectar(v) {
    try { localStorage.setItem('ia-siempre', v ? '1' : '0'); } catch (e) {}
    if (v) showToast('Cada detección volverá a analizar el vídeo completo hasta que lo desmarque.', 3000);
}

document.addEventListener('DOMContentLoaded', () => {
    try {
        const el = document.getElementById('ia-siempre');
        if (el && localStorage.getItem('ia-siempre') === '1') el.checked = true;
    } catch (e) {}
});

async function detectSignsVideo(options) {
    if (isStudyReadOnly()) return {error:'Consulta de resultados: no se inicia una detección nueva; se muestran las señales ya detectadas.'};
    options = options || {};
    if (options.isCancelled?.()) return {cancelled:true, error:'Análisis cancelado.'};
    if (SIGNS_VID.job || SIGNS_VID.es) return {error:'Ya hay una detección de señales en curso. Espera a que termine o cancela el análisis.'};
    if (siempreRedetectar()) options.force = true;
    const name = options.name || VIDEO.currentName;
    const generation = VIDEO.loadGeneration;
    if (!name) {
        const text = 'Carga primero un vídeo del proyecto.';
        const status = document.getElementById('ia-status');
        if (status) { status.style.display = 'block'; status.textContent = text; }
        else showToast(text,3000);
        return {error:text};
    }
    // Las observaciones del cálculo no sustituyen el inventario consultable
    // hasta recibir la confirmación final. Así un error no deja datos parciales
    // en lista, mapa, exportación o recuadros del vídeo.
    const job = {name, generation, es:null, done:false, items:[], geojson:null};
    job.promise = new Promise(resolve => {
        job.finish = result => {
            if (job.done) return;
            job.done = true;
            if (job.es) {
                job.es.onmessage = null; job.es.onerror = null;
                try { job.es.close(); } catch (_) {}
            }
            if (SIGNS_VID.job === job) {
                SIGNS_VID.job = null;
                if (SIGNS_VID.es === job.es) SIGNS_VID.es = null;
            }
            job.items = []; job.geojson = null;
            resolve(result || {});
        };
        job.cancel = () => job.finish({cancelled:true, error:'Análisis cancelado.'});
    });
    SIGNS_VID.job = job;
    SIGNS_VID.sequence = (SIGNS_VID.sequence || 0) + 1;
    const current = () => !job.done && SIGNS_VID.job === job && name === VIDEO.currentName
        && generation === VIDEO.loadGeneration && !options.isCancelled?.();
    (async () => {
        try {
            options.onStart?.(job);
            if (!current()) { job.cancel(); return; }
            const streamUrl = await authorizedUrl('/api/detect-video-stream');
            if (!current()) { job.cancel(); return; }
            showSignsPanel(options.openPanel !== false);
            setSignsPanelStatus('<span class="tw-dot"></span> Analizando el vídeo…' + (SIGNS_VID.items.length ? ' Se mantienen los resultados anteriores.' : ''));
            const params = new URLSearchParams({file:name, umbral:String(options.umbral || 0.25)});
            if (options.force) params.set('force','1');
            if (options.thumbs === false) params.set('thumbs','0');
            const es = new EventSource(streamUrl + '&' + params.toString());
            job.es = es; SIGNS_VID.es = es;
            es.onmessage = ev => {
                if (!current()) { job.cancel(); return; }
                let msg; try { msg = JSON.parse(ev.data); } catch { return; }
                if (msg.skipped || msg.pending || (msg.done && msg.completed === false)) {
                    const text = msg.message || msg.error || 'La detección de señales no se ha completado.';
                    setSignsPanelStatus('<i class="fa-solid fa-circle-info" style="color:var(--warning)"></i> ' + escapeHtml(text));
                    if (options.updateVideoStatus) {
                        const st = document.getElementById('video-status');
                        if (st) st.textContent = text;
                    }
                    job.finish({...msg, message:text});
                } else if (msg.error) {
                    setSignsPanelStatus('<i class="fa-solid fa-triangle-exclamation" style="color:var(--warning)"></i> ' + escapeHtml(msg.error));
                    job.finish({error:msg.error});
                } else if (msg.done) {
                    const tot = msg.total !== undefined ? Number(msg.total) : job.items.length;
                    try {
                        if (!Number.isInteger(tot) || tot !== job.items.length
                            || !job.items.every(item => item && typeof item === 'object' && !Array.isArray(item)))
                            throw new Error('No se recibió el inventario completo de señales.');
                        if (job.items.length && !job.geojson)
                            throw new Error('No se recibió la capa de señales del análisis.');
                        if (job.geojson && (job.geojson.type !== 'FeatureCollection' || !Array.isArray(job.geojson.features)))
                            throw new Error('No se pudo leer la capa de señales del análisis.');
                        const located = new Map(), ids = new Set();
                        for (const item of job.items) {
                            if ((typeof item.id !== 'string' && !Number.isFinite(item.id)) || ids.has(item.id)
                                || ['track','segments','track_segments'].some(key => item[key] !== undefined && !Array.isArray(item[key])))
                                throw new Error('Una señal no conserva su identidad o seguimiento.');
                            ids.add(item.id);
                            if (item.lon == null && item.lat == null) continue;
                            if (!Number.isFinite(item.lon) || !Number.isFinite(item.lat)
                                || Math.abs(item.lon)>180 || Math.abs(item.lat)>90)
                                throw new Error('Una señal tiene una posición no válida.');
                            located.set(item.id, item);
                        }
                        for (const feature of job.geojson?.features || []) {
                            const point = feature?.geometry, item = located.get(feature?.properties?.id);
                            const coords = point?.coordinates;
                            if (feature?.type !== 'Feature' || point?.type !== 'Point' || !item
                                || !Array.isArray(coords) || coords.length !== 2 || !coords.every(Number.isFinite)
                                || coords[0] !== item.lon || coords[1] !== item.lat)
                                throw new Error('La capa de señales no corresponde con el inventario recibido.');
                            located.delete(item.id);
                        }
                        if (located.size) throw new Error('Faltan posiciones de señales en la capa recibida.');
                        if (job.geojson?.features.length) renderSignLayer(job.geojson);
                        else {
                            clearSignLayer(true);
                            const total = document.getElementById('ia-total');
                            if (total) total.textContent = '0 / 0';
                            const results = document.getElementById('ia-results');
                            if (results) results.style.display = 'none';
                        }
                        SIGNS_VID.cacheSha=null;
                        replaceVideoSigns(job.items);
                        SIGNS_VID.readState = 'ready';
                        refreshVisionCategoryCounts();
                        syncSignOverlay();
                    } catch (error) {
                        setSignsPanelStatus('<i class="fa-solid fa-triangle-exclamation" style="color:var(--warning)"></i> ' + escapeHtml(error.message));
                        job.finish({error:error.message, completed:false});
                        return;
                    }
                    const cache = msg.cached ? ' (resultados ya guardados)' : '';
                    setSignsProvenance({...msg, signs:SIGNS_VID.items}, Boolean(msg.cached));
                    setSignsPanelStatus(`<i class="fa-solid fa-check" style="color:var(--success)"></i> ${tot} señales${cache}` + (msg.raw !== undefined ? ` · ${msg.raw} detecciones en ${msg.frames} fotogramas` : ''));
                    if (options.updateVideoStatus) {
                        const st = document.getElementById('video-status');
                        if (st) st.innerHTML = `<i class="fa-solid fa-check" style="color:var(--success)"></i> Detección de señales completada${cache}: ${tot} señales.`;
                    }
                    job.finish(msg);
                } else if (msg.status) setSignsPanelStatus('<span class="tw-dot"></span> ' + escapeHtml(msg.status));
                else if (msg.sign) job.items.push(msg.sign);
                else if (msg.trackpt) addTrackPoint(msg.trackpt, job.items);
                else if (Array.isArray(msg.signs_consolidadas)) job.items = msg.signs_consolidadas;
                else if (msg.geojson) job.geojson = msg.geojson;
            };
            es.onerror = () => {
                if (!current()) { job.cancel(); return; }
                const text = 'conexión interrumpida durante la detección';
                setSignsPanelStatus('<i class="fa-solid fa-triangle-exclamation" style="color:var(--warning)"></i> ' + text);
                job.finish({error:text});
            };
        } catch (error) {
            if (!current()) { job.cancel(); return; }
            showToast(error.message,3000);
            job.finish({error:error.message});
        }
    })();
    return job.promise;
}

// Sustituye la lista de señales por la CONSOLIDADA que envía el servidor al
// terminar. Durante la detección se van mostrando las señales según aparecen,
// pero hasta que no acaba el vídeo no se sabe si dos apariciones eran el mismo
// cartel (el seguimiento se corta y reaparece con otro id). Al final llega la
// lista depurada y se repinta el panel entero.
function replaceVideoSigns(lista) {
    if (!Array.isArray(lista)) return;
    const list = document.getElementById('sv-list');   // el mismo que usa addVideoSign
    if (list) list.innerHTML = '';
    resetSignOverlay();
    SIGNS_VID.items = [];
    for (const s of lista) addVideoSign(s);
    refreshVisionCategoryCounts();
}

// Repinta la lista para recalcular el p.k. Hace falta porque las señales pueden
// estar ya en pantalla cuando termina de cargar el eje: sin esto se quedarían
// con el "PK sin asignar" del momento en que se pintaron.
function refrescarPKSenales() {
    if (!SIGNS_VID.items || !SIGNS_VID.items.length) return;
    replaceVideoSigns(SIGNS_VID.items.slice());
}

// Señales YA calculadas de un vídeo: se cargan solas al abrirlo, sin pulsar
// «Detectar señales» y sin lanzar ningún proceso. Si no hay nada calculado, el
// servidor responde 404 y aquí no pasa nada.
async function cargarSenalesGuardadas(nombre) {
    if (!nombre) return 0;
    const request = SIGNS_VID.readRequest = (SIGNS_VID.readRequest || 0) + 1;
    const generation = VIDEO.loadGeneration;
    const points = VIDEO.points;
    const sequence = SIGNS_VID.sequence || 0;
    const current = () => nombre === VIDEO.currentName && generation === VIDEO.loadGeneration
        && request === SIGNS_VID.readRequest
        && points === VIDEO.points
        && sequence === (SIGNS_VID.sequence || 0) && !SIGNS_VID.job && !SIGNS_VID.es;
    if (!current()) return 0;
    // Con «Rehacer siempre» puesto no tiene sentido pintar lo cacheado al abrir
    // el vídeo: sería justo lo que se quiere dejar de ver.
    if (siempreRedetectar()) return 0;
    SIGNS_VID.readState = 'loading';
    if (typeof refreshVisionCategoryCounts === 'function') refreshVisionCategoryCounts();
    try {
        const r = await fetch('/api/signs-cache?file=' + encodeURIComponent(nombre),
                              { cache: 'no-store' });
        if (!r.ok) {
            if (!current()) return 0;
            SIGNS_VID.readState = r.status === 404 ? 'ready' : 'error';
            if (r.status === 404 && typeof replaceVideoSigns === 'function') replaceVideoSigns([]);
            if (typeof refreshVisionCategoryCounts === 'function') refreshVisionCategoryCounts();
            const status = document.getElementById('signs-provenance');
            if (current() && status)
                status.textContent = r.status === 404 ? 'No hay señales detectadas guardadas para este vídeo. «Detectar señales» analiza el vídeo; no se ha iniciado.' : 'No se pudieron consultar las señales guardadas. Vuelva a cargar el vídeo para reintentarlo.';
            return 0;
        }
        const d = await r.json();
        if (!current()) return 0;
        if (!d || d.ok === false || d.error || !Array.isArray(d.signs)) throw new Error('Respuesta de señales no válida.');
        const lista = d.signs;
        SIGNS_VID.cacheSha=d.cache_sha256;
        setSignsProvenance(d, true);
        if (lista.length) showSignsPanel(false);
        if (typeof replaceVideoSigns === 'function') replaceVideoSigns(lista);
        SIGNS_VID.readState = 'ready';
        if (typeof refreshVisionCategoryCounts === 'function') refreshVisionCategoryCounts();
        if (!lista.length) return 0;
        setSignsPanelStatus(
            `<i class="fa-solid fa-circle-info"></i> ${lista.length} señales del inventario histórico · pendientes de comprobación en campo`);
        if (d.geojson && (d.geojson.features || []).length) renderSignLayer(d.geojson);
        return lista.length;
    } catch (e) {
        if (!current()) return 0;
        SIGNS_VID.readState = 'error';
        if (typeof refreshVisionCategoryCounts === 'function') refreshVisionCategoryCounts();
        const status = document.getElementById('signs-provenance');
        if (current() && status) status.textContent = 'No se pudieron leer las señales guardadas: ' + e.message;
        return 0;
    }
}

function signsProvenanceText(data, cached) {
    const signs = Array.isArray(data.signs) ? data.signs : [];
    const reviewed = signs.filter(sign => sign.revisado === true).length;
    const review = data.review || {};
    const unmatched = Number(review.unmatched || 0);
    const warnings = [...(Array.isArray(data.warnings) ? data.warnings : []), ...(Array.isArray(review.warnings) ? review.warnings : [])];
    // 21/10/2026: lenguaje de inspección (antes «Caché · 1 corregidas · …»).
    const avisos = typeof avisosTecnicos === 'function' ? avisosTecnicos(warnings) : [...new Set(warnings.map(String))];
    return `${cached ? 'Señales ya detectadas' : 'Detección nueva'} · ${reviewed} ${reviewed === 1 ? 'corregida' : 'corregidas'} por un técnico · ${signs.length-reviewed} sin revisar`
        + (unmatched > 0 ? ` · ${unmatched} ${unmatched === 1 ? 'corrección anterior' : 'correcciones anteriores'} sin aplicar` : '')
        + (avisos.length ? ` · ${avisos.length} ${avisos.length === 1 ? 'aviso' : 'avisos'}` : '');
}

function setSignsProvenance(data, cached) {
    const element = document.getElementById('signs-provenance');
    if (element) {
        element.textContent = signsProvenanceText(data, cached);
        const avisos = [...(data.warnings || []), ...(data.review?.warnings || [])];
        element.title = 'Posición del vehículo, no de la señal. Una corrección manual no equivale a una comprobación en campo.'
            + (cached ? ' Resultados ya guardados: no se ha repetido el análisis.' : '')
            + ' ' + (typeof avisosTecnicos === 'function' ? avisosTecnicos(avisos) : avisos.map(String)).join(' ');
    }
}

function addVideoSign(sign) {
    const hasPos = visionHasPosition(sign);
    const c = hasPos ? ol.proj.fromLonLat([Number(sign.lon), Number(sign.lat)]) : null;
    const idx = SIGNS_VID.items.push(Object.assign({}, sign, { c })) - 1;
    refreshVisionCategoryCounts();
    const pk = c ? pkLabel(c) : null;
    const list = document.getElementById('sv-list');
    if (!list) return;
    // Ficha de inventario: tipo · PK · coordenadas · estado. Y nada más. El
    // score es confianza del detector, un dato de depuración que no pinta en
    // una ficha que se lee como inventario de carretera.
    const coordTxt = hasPos ? `${Number(sign.lat).toFixed(5)}, ${Number(sign.lon).toFixed(5)} · posición del vehículo`
                            : 'sin posición (vídeo sin GPS)';
    // pkLabel ya devuelve "N-110 PK 197.400": no anteponerle otra "PK".
    const pkTxt = pk ? escapeHtml(pk)
                     : (hasPos ? 'PK sin asignar (falta el eje de la carretera)' : '—');
    const div = document.createElement('div');
    div.style.cssText = 'display:flex;gap:8px;align-items:center;padding:6px 8px;border-bottom:1px solid var(--border);cursor:pointer;';
    div.innerHTML =
        // object-fit:contain, NO cover: la miniatura ya viene encuadrada con su
        // proporción real desde el detector; con `cover` se recortaba otra vez
        // por el centro y de un panel ancho solo quedaba un trozo.
        (sign.thumb ? `<img src="${escapeHtml(sign.thumb)}" alt="${escapeHtml(sign.nombre || sign.tipo || 'señal')}" style="width:48px;height:48px;border-radius:4px;flex:0 0 auto;object-fit:contain;background:var(--bg2);border:1px solid ${SIGN_COLORS[sign.tipo] || 'var(--border)'}">` : '') +
        `<div style="flex:1;min-width:0;font-size:11px;line-height:1.4;">
           <div style="font-weight:600;color:var(--text0)">${escapeHtml(sign.nombre || sign.tipo)}</div>
           <div style="color:var(--text1);font-weight:600">${pkTxt}</div>
           <div style="color:var(--text2)">${coordTxt}</div>
           <div style="color:var(--text1)"><span style="color:var(--text2)">Estado aparente</span> ${escapeHtml(sign.estado ? (typeof signEstadoKey === 'function' && signEstadoKey(sign.estado) !== 'sin_datos' ? signEstadoLabel(signEstadoKey(sign.estado)) : sign.estado) : 'Sin evaluación')}</div>
           <div style="color:var(--text2)" title="${sign.revisado === true ? 'Corregida a mano; pendiente de comprobación en campo' : 'Sin revisión manual'}">${sign.revisado === true ? 'Corregida' : 'Sin revisar'}</div>
         </div>`;
    div.onclick = () => gotoVideoSign(idx);
    list.appendChild(div);
}

// Punto de trayectoria de una señal ya emitida: lo añadimos a su track para
// que el recuadro del vídeo la siga (no crea entrada nueva en lista ni mapa).
function addTrackPoint(tp, items = SIGNS_VID.items) {
    if (!tp || tp.id == null) return;
    const s = items.find(it => it.id === tp.id);
    if (!s) return;
    const valid = normalizedTrackPoints([tp]);
    if (!valid.length) return;
    (s.track || (s.track = [])).push(valid[0]);
    if (valid[0].segment !== null && valid[0].segment !== undefined) {
        const segments = s.segments || s.track_segments || (s.segments = []);
        let segment = segments.find(item => String(item.id) === String(valid[0].segment));
        if (!segment) { segment = {id:valid[0].segment,start:valid[0].t,end:valid[0].t}; segments.push(segment); }
        else {
            segment.start = Math.min(Number.isFinite(Number(segment.start)) ? Number(segment.start) : valid[0].t,valid[0].t);
            segment.end = Math.max(Number.isFinite(Number(segment.end)) ? Number(segment.end) : valid[0].t,valid[0].t);
        }
    }
    s._overlayTrack = null;
}

// Cajas normalizadas dentro de observaciones y segmentos continuos validados;
// no se extrapolan posiciones antes/después ni se unen pérdidas de seguimiento.
function normalizedTrackPoints(points) {
    const unique = new Map();
    for (const point of points || []) {
        if (!point || point.t === null || point.t === undefined || !Number.isFinite(Number(point.t))) continue;
        if (point.source === 'visual_tracking_backward') continue;
        if (typeof point.seed_t === 'number' && Number.isFinite(point.seed_t) && Number(point.t) + 1e-9 < point.seed_t) continue;
        if (!Array.isArray(point.bbox) || point.bbox.length !== 4 || !point.bbox.every(value => typeof value === 'number' && Number.isFinite(value)) || point.bbox[2] <= 0 || point.bbox[3] <= 0) continue;
        if (point.quality === false || point.valid === false) continue;
        const item = {...point,t:Number(point.t),bbox:point.bbox.slice()};
        // La misma observación puede contener varias cajas simultáneas.
        const key = `${item.t}:${item.segment ?? ''}:${item.bbox.join(',')}`;
        const previous = unique.get(key);
        if (!previous || item.source === 'detection' || previous.source !== 'detection') unique.set(key,item);
    }
    return [...unique.values()].sort((a,b) => a.t-b.t);
}

function signBoxAt(s, tc) {
    if (s.overlay_disabled === true) return null;
    if (!Number.isFinite(tc)) return null;
    const input = s.track?.length ? s.track : null;
    if (!s._overlayTrack || s._overlayTrackInput !== input || s._overlayTrackLength !== input?.length) {
        s._overlayTrack = normalizedTrackPoints(input || (s.bbox ? [{t:s.t,bbox:s.bbox}] : []));
        s._overlayTrackInput = input; s._overlayTrackLength = input?.length;
    }
    const track = s._overlayTrack;
    if (!track.length || tc < track[0].t || tc > track[track.length-1].t) return null;
    let lo = 0, hi = track.length - 1;
    while (hi-lo > 1) { const mid=(lo+hi)>>1; if (track[mid].t<=tc) lo=mid; else hi=mid; }
    const a=track[lo], b=track[hi];
    const point=tc === b.t ? b : a;
    const segments = s.segments || s.track_segments;
    if (Array.isArray(segments) && segments.length && !segments.some(segment => String(segment.id) === String(point.segment)
        && tc >= Number(segment.start) && tc <= Number(segment.end))) return null;
    if (Math.abs(tc-point.t)<1e-7) return point.bbox.slice();
    // Sin identidad de objeto no se emparejan cajas de un instante múltiple.
    if (track.filter(p => p.t === a.t).length > 1 || track.filter(p => p.t === b.t).length > 1) return null;
    const span=b.t-a.t;
    if (span<=0 || span>0.25 || a.segment !== b.segment) return null;
    const ratio=(tc-a.t)/span;
    return a.bbox.map((value,index)=>value+(b.bbox[index]-value)*ratio);
}

function signBoxesAt(s, tc) {
    const first = signBoxAt(s, tc);
    if (!first) return [];
    const exact = s._overlayTrack.filter(p => Math.abs(p.t - tc) < 1e-7);
    if (exact.length < 2) return [first];
    const segments = s.segments || s.track_segments;
    return exact.filter(p => !Array.isArray(segments) || !segments.length || segments.some(segment =>
        String(segment.id) === String(p.segment) && tc >= Number(segment.start) && tc <= Number(segment.end)))
        .map(p => p.bbox.slice());
}

function gotoVideoSign(idx) {
    const s = SIGNS_VID.items[idx];
    if (!s) return;
    const nominal = Number(s.t);
    const corrected = (s.track || []).filter(point => point.source === 'cache_detection'
        && point.cache_t !== null && point.cache_t !== undefined && Number.isFinite(Number(point.cache_t))
        && point.t !== null && point.t !== undefined && Number.isFinite(Number(point.t)))
        .reduce((closest, point) => !closest || Math.abs(Number(point.cache_t)-nominal) < Math.abs(Number(closest.cache_t)-nominal) ? point : closest, null);
    seekStudyVideo(corrected ? Number(corrected.t) : nominal);
    // Zoom ≥ 18: a menos escala las señales de un mismo tramo se apilan.
    if (s.c) {
        const view = map.getView(), zoom = Number(view.getZoom?.());
        view.animate({ center: s.c, zoom: Math.max(Number.isFinite(zoom) ? zoom : 0, 18), duration: 400 });
    }
}

function setSignsPanelStatus(html) {
    const s = document.getElementById('sv-status');
    if (s) s.innerHTML = html;
}

function openSignsInventory() {
    showSignsPanel(true, true);
    replaceVideoSigns(SIGNS_VID.items.slice());
}

function showSignsPanel(open = true, explicitlyRequested = false) {
    let win = document.getElementById('signs-window');
    if (!win) {
        win = document.createElement('div');
        win.id = 'signs-window';
        win.style.cssText = 'position:fixed;left:20px;bottom:20px;width:330px;height:50vh;display:flex;' +
            'flex-direction:column;background:var(--bg1,#0f1923);border:1px solid var(--border,#2a3a47);' +
            'border-radius:8px;z-index:1150;box-shadow:0 8px 30px rgba(0,0,0,.5);overflow:hidden;';
        const bar = document.createElement('div');
        bar.id = 'sv-bar';
        bar.style.cssText = 'display:flex;align-items:center;gap:8px;padding:8px 10px;background:var(--bg2,#16232e);cursor:move;flex:0 0 auto;';
        bar.innerHTML = '<i class="fa-solid fa-traffic-light" style="color:var(--accent)"></i>' +
            '<span style="font-weight:600;color:var(--text1,#dfe7ee)">Señales detectadas</span>';
        const st = document.createElement('div');
        st.id = 'sv-status';
        st.style.cssText = 'padding:6px 10px;font-size:11px;color:var(--text2,#93a4b3);flex:0 0 auto;';
        const list = document.createElement('div');
        list.id = 'sv-list';
        list.style.cssText = 'overflow:auto;flex:1 1 auto;';
        win.appendChild(bar); win.appendChild(st); win.appendChild(list);
        document.body.appendChild(win);
        if (SIGNS_VID.items.length) replaceVideoSigns(SIGNS_VID.items.slice());
        makeDraggable(win, bar);
        placeWindowRight(win);
    }
    win._requestedOpen = open;
    win.style.display = open && (explicitlyRequested || isVisionCategoryVisible('senales')) ? 'flex' : 'none';
}

function resetSignOverlay() {
    if (typeof syncStudyReviewMarks==='function') syncStudyReviewMarks(videoOverlayTime());
    if (typeof resetVisionOverlay === 'function') resetVisionOverlay();
    const overlay = document.getElementById('sign-overlay');
    if (!overlay) return;
    overlay.replaceChildren(); overlay._boxes = new Map(); overlay.style.display = 'none';
}

// Nodos estables por señal; solo cambia su geometría al presentar cada frame.
function syncSignOverlay(mediaTime) {
    let tc=videoOverlayTime(mediaTime);
    if (typeof syncStudyReconstruction === 'function') syncStudyReconstruction(tc);
    if (typeof drawAutomaticVideo==='function') {
        const shown=drawAutomaticVideo(tc);
        if (Number.isFinite(shown)) tc=shown;
    }
    if (typeof syncStudyReviewMarks==='function') syncStudyReviewMarks(tc);
    if (typeof dibujarInventarioContrastado==='function') dibujarInventarioContrastado(tc);
    // Ambos overlays comparten el instante presentado, incluso al filtrar.
    if (typeof syncVisionOverlay === 'function') syncVisionOverlay(tc);
    if (!VIDEO.el) return;
    const player = document.getElementById('video-player');
    let ov = document.getElementById('sign-overlay');
    if (!ov) {
        if (!player) return;
        ov = document.createElement('div');
        ov.id = 'sign-overlay';
        ov.style.cssText = 'position:absolute;left:0;top:0;right:0;bottom:0;pointer-events:none;z-index:6;display:none;';
        player.appendChild(ov);
    }
    ov._boxes ||= new Map();
    for (const node of ov._boxes.values()) node.style.display = 'none';
    if (!isVisionCategoryVisible('senales') && !isVisionCategoryVisible('balizamiento')) { ov.style.display = 'none'; return; }
    if (!SIGNS_VID.items.length) { ov.style.display = 'none'; return; }
    const v = VIDEO.el;
    if (v.seeking) { ov.style.display = 'none'; return; }
    if (!Number.isFinite(tc)) { ov.style.display='none'; return; }
    const boxW = v.clientWidth, boxH = v.clientHeight;
    let vw = boxW, vh = boxH, ox = v.offsetLeft, oy = v.offsetTop;
    if (v.videoWidth && v.videoHeight && boxW && boxH) {
        const mediaRatio = v.videoWidth / v.videoHeight;
        const boxRatio = boxW / boxH;
        if (mediaRatio > boxRatio) {
            vh = boxW / mediaRatio;
            oy += (boxH - vh) / 2;
        } else {
            vw = boxH * mediaRatio;
            ox += (boxW - vw) / 2;
        }
    }
    // Umbral de validación: no dibujar recuadros de baja confianza (falsos positivos).
    const uEl = document.getElementById('ia-umbral');
    const umbral = uEl ? parseFloat(uEl.value) : 0.65;
    const drawn = [];
    // Dibujamos de MAYOR a menor confianza: si dos tracks de la misma señal se
    // solapan (duplicado), se queda el de mayor score y el otro se descarta.
    const activos = [...SIGNS_VID.items].sort((a, b) => (parseFloat(b.score) || 0) - (parseFloat(a.score) || 0));
    const vinculados=new Set(Array.from(document.getElementById('automatic-video-overlay')?.querySelectorAll('[data-activo-contrastado]') || [],
        nodo=>nodo.getAttribute('data-activo-contrastado')));
    for (const s of activos) {
        const categoria=/panel direccional/i.test(s.nombre) ? 'balizamiento' : 'senales';
        if (!isVisionCategoryVisible(categoria)) continue;
        if (s.score != null && parseFloat(s.score) < umbral) continue;
        const boxes = signBoxesAt(s, tc);
        if (boxes.length && vinculados.size && SIGNS_VID.cacheSha && typeof activoPorVinculoInventario==='function' &&
                vinculados.has(activoPorVinculoInventario(SIGNS_VID.cacheSha,s.id)?.id)) continue;
        const captionIndex = boxes.reduce((best, box, index) => box[1] < boxes[best][1] ? index : best, 0);
        for (const [boxIndex, bb] of boxes.entries()) {
        let [bx, by, bw, bh] = bb;
        // Recortar al fotograma sin imponer una proporción fija al cartel.
        const right = Math.min(1,bx+bw), bottom = Math.min(1,by+bh);
        bx = Math.max(0,bx); by = Math.max(0,by);
        bw = right-bx; bh = bottom-by;
        if (bw <= 0 || bh <= 0) continue;
        const x = ox + bx * vw, y = oy + by * vh;
        const w = bw * vw, h = bh * vh;
        // Evitar duplicados solapados del mismo tipo en el mismo instante.
        if (drawn.some(d => d.tipo === s.tipo && Math.abs(d.x - x) < w * 0.9 && Math.abs(d.y - y) < h * 0.9)) continue;
        drawn.push({ tipo: s.tipo, x, y });
        const color = SIGN_COLORS[s.tipo] || '#ffeb3b';
        const label = String(s.nombre || s.tipo || 'Señal');
        const key = String(s.id ?? s.track_id ?? SIGNS_VID.items.indexOf(s)) + ':' + boxIndex;
        let node = ov._boxes.get(key);
        if (!node) {
            node = document.createElement('div');
            node.style.cssText = 'position:absolute;border:2px solid;border-radius:3px;box-shadow:0 0 0 1px rgba(0,0,0,.6);';
            const caption = document.createElement('div');
            caption.style.cssText = 'position:absolute;left:-2px;bottom:100%;color:#fff;font-size:10px;font-weight:600;padding:1px 5px;border-radius:3px;white-space:nowrap;';
            node.appendChild(caption); node._caption = caption; ov.appendChild(node); ov._boxes.set(key,node);
        }
        node.style.display = 'block'; node.style.left = x + 'px'; node.style.top = y + 'px';
        node.style.width = w + 'px'; node.style.height = h + 'px'; node.style.borderColor = color;
        node._caption.style.background = color;
        const caption = boxes.length > 1 ? `${label} · ${boxes.length} cajas` : label;
        node._caption.style.display = boxIndex === captionIndex ? 'block' : 'none';
        if (node._caption.textContent !== caption) node._caption.textContent = caption;
        node.setAttribute('role', 'img');
        node.setAttribute('aria-label', boxes.length > 1 ? `${label}, caja ${boxIndex + 1} de ${boxes.length}` : label);
        }
    }
    ov.style.display = drawn.length ? 'block' : 'none';
}

function renderSignLayer(geojson) {
    const fmt = new ol.format.GeoJSON();
    const features = fmt.readFeatures(geojson, {
        dataProjection: 'EPSG:4326', featureProjection: map.getView().getProjection() });
    const src = new ol.source.Vector({ features });
    // zIndex 101: por encima del trayecto (95-98) y de las capas VA (100); si
    // no, la línea del recorrido tapa los pictogramas, que caen encima de ella.
    const layer = new ol.layer.Vector({
        source: src, zIndex: 101, visible:isVisionCategoryVisible('senales'),
        style: (feature, resolution) => signMapStyle(feature, resolution),
    });
    // Interpretar y construir antes de retirar la capa anterior: un resultado
    // ilegible no debe borrar las señales que el técnico estaba consultando.
    try { map.addLayer(layer); }
    catch (error) { map.removeLayer(layer); throw error; }
    clearSignLayer(true);
    SIGNS.feats = features;
    SIGNS.layer = layer;
    // Mostrar los controles de la capa (umbral, encuadrar, quitar). Antes esto
    // solo lo hacía el flujo antiguo por carpeta DCIM, así que al detectar
    // señales DESDE UN VÍDEO —el camino normal— los puntos salían en el mapa
    // pero el umbral y los dos botones se quedaban invisibles.
    const panel = document.getElementById('ia-results');
    if (panel) panel.style.display = 'block';
    applySignThreshold();
    if (isVisionCategoryVisible('senales')) fitSignLayer();
}

function applySignThreshold() {
    const control=document.getElementById('ia-umbral');
    const u = parseFloat(control.value);
    if (u>0 && control.dataset?.filtroAnterior) delete control.dataset.filtroAnterior;
    document.getElementById('ia-umbral-val').textContent = u.toFixed(2);
    if (!SIGNS.layer) return;
    const src = SIGNS.layer.getSource();
    src.clear();
    const visibles = SIGNS.feats.filter(f => parseFloat(f.get('score')) >= u);
    src.addFeatures(visibles);
    document.getElementById('ia-total').textContent =
        `${visibles.length} / ${SIGNS.feats.length}`;
    // Apilado por poste entre las que se dibujan, y leyenda con «visibles / total».
    stackSignFeatures(visibles);
    renderSignLegend();
    // Reflejar el umbral también en los recuadros del vídeo
    try { syncSignOverlay(); } catch (e) {}
    if (typeof refreshStudyExportControls === 'function') refreshStudyExportControls();
}

function fitSignLayer() {
    if (!isVisionCategoryVisible('senales')) { showToast('Activa la categoría Señalización para encuadrar su capa.',3000); return; }
    if (!SIGNS.layer) { showToast('No hay una capa de señales cargada.',3000); return; }
    const ext = SIGNS.layer.getSource().getExtent();
    if (ext && isFinite(ext[0])) map.getView().fit(ext, { padding: [60, 60, 60, 60], maxZoom: 18 });
    else showToast('No hay señales con GPS que superen la confianza mínima visible.',3000);
}

function clearSignLayer(silencioso) {
    if (SIGNS.layer) { map.removeLayer(SIGNS.layer); SIGNS.layer = null; }
    SIGNS.feats = [];
    SIGNS.stack = new Map();
    if (typeof refreshStudyExportControls === 'function') refreshStudyExportControls();
    if (typeof hideSignLegend === 'function') hideSignLegend();
    if (!silencioso) {
        document.getElementById('ia-results').style.display = 'none';
        document.getElementById('ia-status').style.display = 'none';
    }
}

// ── Complementos: lista y lanzamiento desde plugins.json ──
async function loadPluginsTab() {
    const cont = document.getElementById('plugins-list');
    if (!cont) return;
    const refresh = document.getElementById('plugins-refresh');
    const request = (cont._catalogRequest || 0) + 1;
    cont._catalogRequest = request;
    if (refresh) refresh.disabled = true;
    // El identificador del catálogo es un dato, nunca código de un onclick.
    cont.onclick = event => {
        const button = event.target.closest('[data-plugin-id]');
        if (button && cont.contains(button) && !button.disabled) launchPlugin(button.dataset.pluginId, button);
    };
    try {
        const data = await fetchJson('/api/plugins');
        if (request !== cont._catalogRequest) return;
        const externos = data.plugins.filter(plugin => !plugin.integrado && plugin.ubicacion !== 'vision');
        if (!externos.length) {
            cont.innerHTML = '<div class="tr-empty">No hay complementos configurados.</div>';
            return;
        }
        cont.innerHTML = externos.map(p => `
            <div style="background:var(--bg3);border-radius:6px;padding:8px;">
                <div style="display:flex;align-items:center;gap:8px;">
                    <b style="font-size:12px;flex:1;">${escapeHtml(p.nombre)}</b>
                    <button class="f-btn" style="padding:3px 10px;font-size:11px;flex:0 0 auto;width:auto;min-width:70px;"
                            ${p.activo && p.available !== false ? '' : 'disabled'}
                            title="${escapeHtml(p.unavailable_reason || (p.activo ? 'Abrir módulo' : 'Desactivado'))}"
                            data-plugin-id="${escapeHtml(p.id)}">
                        <i class="fa-solid fa-play"></i> Abrir
                    </button>
                </div>
                <div style="font-size:10px;color:var(--text2);margin-top:3px;line-height:1.4;">
                    ${escapeHtml(p.descripcion)}${p.available === false ? '<br>' + escapeHtml(p.unavailable_reason) : ''}
                    ${p.process_state && p.process_state !== 'not_started' ? '<br>Estado: ' + escapeHtml(({starting:'Iniciándose',running:'En ejecución',closed:'Cerrado',failed:'No se pudo abrir o continuar'})[p.process_state] || p.process_state) : ''}</div>
            </div>`).join('');
    } catch (e) {
        if (request === cont._catalogRequest) cont.innerHTML = '<div class="tr-empty">No se pudo consultar la lista. Pulsa Actualizar para reintentar.</div>';
    } finally {
        if (refresh && request === cont._catalogRequest) refresh.disabled = false;
    }
}

async function launchPlugin(id, btn) {
    if (id === 'deteccion' && isStudyReadOnly()) { showToast('Consulta de resultados: no se inicia el análisis de fotografías.',3000); return; }
    if (btn?._launching) return;
    if (btn) { btn.disabled = true; btn._launching = true; }
    try {
        const response = await apiFetch(`/api/launch-plugin?id=${encodeURIComponent(id)}`);
        let r;
        try { r = await response.json(); }
        catch (_) { alert('El servidor devolvió una respuesta no válida al abrir el complemento (HTTP ' + response.status + ').'); return; }
        if (!r || typeof r !== 'object' || Array.isArray(r) || typeof r.ok !== 'boolean'
                || (r.ok && !(typeof r.lanzado === 'string' && r.lanzado.trim()) && !['layers','transcripcion'].includes(r.integrado))) {
            alert('El servidor devolvió una respuesta no válida al abrir el complemento.'); return;
        }
        if (!response.ok || !r.ok) {
            alert(typeof r.error === 'string' && r.error.trim() ? r.error : 'No se pudo abrir el complemento (HTTP ' + response.status + ').'); return;
        }
        else if (r.lanzado) showToast(r.reused ? 'Este módulo ya está abierto; consulta su ventana.' : 'Módulo iniciándose. Su estado se comprueba al actualizar Complementos.', 4000);
        if (r.integrado) {
            document.querySelector(`.stab[data-tab="${r.integrado === 'layers' ? 'layers' : 'video'}"]`)?.click();
            if (r.integrado === 'transcripcion') {
                const button = document.querySelector('button[onclick="transcribeNow()"]');
                const group = button?.closest('.lgroup');
                const header = group?.querySelector('.lgroup-hdr');
                if (header) toggleGroup(header, true);
                group?.classList.remove('collapsed');
                if (group) group.scrollIntoView({block:'nearest'});
                showToast(VIDEO.currentName ? 'Transcripción lista: pulsa Transcribir para analizar el audio.' : 'Selecciona primero un vídeo de estudio.', 3500);
            }
        }
    } catch (e) { alert('No se pudo abrir el complemento. Actualiza la lista para comprobar su disponibilidad.'); }
    finally {
        if (btn) { btn.disabled = false; btn._launching = false; }
        await loadPluginsTab();
    }
}

document.querySelector('.stab[data-tab="plugins"]')?.addEventListener('click', loadPluginsTab);
setTimeout(loadPluginsTab, 800);  // el script se carga al final del body

// Capas internas del mapa. El grupo visible de Contención y balizamiento gobierna ambas capas.
const VISION_CATEGORIES = ['firmes','marcas_viales','contencion','balizamiento','senales'];
const VISION = {capabilities:null, observations:[], layers:{}, visible:{firmes:false,marcas_viales:false,contencion:false,balizamiento:false,senales:false}, generation:0, readState:'idle'};

// `item` (opcional) es la observaci\u00f3n: en contencion_balizamiento la capa la
// decide su `group` (vision_bridge.CONTENTION_GROUPS). Sin grupo, o
// 'sin_asignar' (BO, POR), no se adivina la capa.
function visionCategory(domain, item) {
    const value = String(domain || '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
    if (/marcas/.test(value)) return 'marcas_viales';
    if (/firme|desgaste/.test(value)) return 'firmes';
    if (/contencion|balizamiento/.test(value)) {
        const group = item && typeof item === 'object' ? item.group : undefined;
        if (group === 'sin_asignar') return null;
        if (group === 'contencion' || group === 'balizamiento') return group;
        return value === 'contencion' || value === 'balizamiento' ? value : null;
    }
    if (/senal/.test(value)) return 'senales';
    return null;
}

// Capas que puede alimentar un dominio (filtro avanzado por dominio).
function visionDomainCategories(domain) {
    const value = String(domain || '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
    if (/contencion|balizamiento/.test(value) && value !== 'contencion' && value !== 'balizamiento') return ['contencion','balizamiento'];
    const category = visionCategory(domain);
    return category ? [category] : [];
}

function isVisionCategoryVisible(category) {
    if (typeof VISION === 'undefined') return true;
    if (category === 'contencion_balizamiento') return VISION.visible.contencion !== false || VISION.visible.balizamiento !== false;
    return VISION.visible[category] !== false;
}

function refreshVisionCategoryCounts() {
    if (typeof VISION === 'undefined') return;
    [...VISION_CATEGORIES, 'contencion_balizamiento'].forEach(category => {
        const count = document.getElementById('vision-count-'+category);
        if (!count) return;
        const state = category === 'senales' && typeof SIGNS_VID !== 'undefined' ? SIGNS_VID.readState : VISION.readState;
        if (state && state !== 'ready') {
            count.textContent = state === 'loading' ? 'Cargando…' : state === 'error' ? 'Error de carga' : 'Pendiente de cargar';
            return;
        }
        const observations = VISION.observations.filter(item=>{
            const layer = visionCategory(item.domain, item);
            return category === 'contencion_balizamiento' ? layer === 'contencion' || layer === 'balizamiento' : layer === category;
        }).length;
        const detections = category === 'senales' && typeof SIGNS_VID !== 'undefined' ? SIGNS_VID.items.length : 0;
        count.textContent = category === 'senales'
            ? `${detections} del inventario de señales`+(observations ? ` · ${observations} de otro análisis` : '')
            : ['contencion','balizamiento','contencion_balizamiento'].includes(category) ? `${observations} ${observations===1?'detección':'detecciones'}`
            : String(observations+detections);
    });
    if (typeof refreshStudyExportControls === 'function') refreshStudyExportControls();
}

function resetStudyVisionLayers(resetChoices = false) {
    SIGNS_VID.readState = 'idle';
    if (resetChoices) {
        const details = document.getElementById('study-vision-details');
        if (details?.open) details.close();
        if (typeof resetVideoVisionChoices === 'function') resetVideoVisionChoices();
        const review = document.getElementById('study-review-marks');
        if (review) review.checked = false;
        const redetect = document.getElementById('ia-siempre');
        if (redetect) {
            redetect.checked = false;
            guardarSiempreRedetectar(false);
        }
    }
    for (const category of VISION_CATEGORIES) {
        if (resetChoices) VISION.visible[category] = false;
        syncVisionCategoryControls(category);
    }
    clearVisionResults();
    SIGNS.layer?.setVisible(isVisionCategoryVisible('senales'));
    if (typeof hideSignLegend === 'function') hideSignLegend();
    const panel = document.getElementById('signs-window');
    if (panel) panel.style.display = 'none';
}

function syncVisionCategoryControls(category) {
    const grouped = ['contencion_balizamiento', 'contencion', 'balizamiento'].includes(category);
    for (const prefix of ['vision-layer-', 'vp-layer-']) {
        const control = document.getElementById(prefix + (grouped ? 'contencion_balizamiento' : category));
        if (!control) continue;
        control.checked = grouped ? Boolean(VISION.visible.contencion && VISION.visible.balizamiento) : Boolean(VISION.visible[category]);
        control.indeterminate = grouped && Boolean(VISION.visible.contencion) !== Boolean(VISION.visible.balizamiento);
    }
}

function setVisionCategoryVisibility(category, visible, {allTypes=false}={}) {
    const layers = category === 'contencion_balizamiento' ? ['contencion','balizamiento'] : [category];
    if (!layers.every(layer=>VISION_CATEGORIES.includes(layer))) return;
    let updateDomain = false;
    if (visible && allTypes) {
        const domain = document.getElementById('vision-domain');
        const classControl = document.getElementById('vision-class');
        updateDomain = Boolean(domain?.value);
        if (domain) domain.value = '';
        if (classControl) classControl.value = '';
        if (layers.includes('balizamiento') && typeof setBalizamientoTipo === 'function') {
            setBalizamientoTipo('', {refresh:false});
        }
    }
    for (const layer of layers) VISION.visible[layer] = Boolean(visible);
    syncVisionCategoryControls(category);
    if (category === 'senales') {
        SIGNS.layer?.setVisible(Boolean(visible));
        const panel = document.getElementById('signs-window'); if (panel) panel.style.display = visible && panel._requestedOpen !== false ? 'flex' : 'none';
        // La leyenda sigue al interruptor: oculta con la capa, de vuelta con ella.
        if (typeof renderSignLegend === 'function') renderSignLegend();
    }
    if (visible && typeof ensureVideoInventoryForCategory === 'function') ensureVideoInventoryForCategory();
    if (updateDomain) selectVisionDomain();
    else applyVisionFilters();
    if (typeof syncSignOverlay === 'function') syncSignOverlay();
}

function clearVisionResults() {
    if (typeof recibirInventarioContrastado==='function') recibirInventarioContrastado(null);
    VISION.carriagewaySource=null;
    if (typeof syncCarriagewaySurfaces==='function') syncCarriagewaySurfaces();
    if (typeof resetVisionMaskSource === 'function') resetVisionMaskSource();
    VISION.generation++;
    VISION.resultContext = null;
    VISION.readState = 'idle';
    if (typeof resetVisionTracking === 'function') resetVisionTracking();
    Object.values(VISION.layers).forEach(layer => map?.removeLayer(layer));
    VISION.layers = {}; VISION.observations = [];
    ['vision-observations','vision-status','vision-error'].forEach(id => { const el = document.getElementById(id); if (el) el.textContent = ''; });
    refreshVisionCategoryCounts();
    if (typeof resetFirmeTramos === 'function') resetFirmeTramos();
    if (typeof resetContencionBalizamiento === 'function') resetContencionBalizamiento();
}

function visionDomainLabel(domain) {
    return ({firme:'Firmes',senal:'Señalización',marcas_viales:'Marcas Viales',
        contencion_balizamiento:'Contención y balizamiento'})[domain.id] || domain.label;
}

async function loadVisionCapabilities() {
    const error = document.getElementById('vision-catalog-error');
    if (error) error.textContent = '';
    try {
        VISION.capabilities = await fetchJson('/api/vision-capabilities');
        const select = document.getElementById('vision-domain');
        select.innerHTML = '<option value="">Todas las categorías</option>' + (VISION.capabilities.domains || []).map(domain => `<option value="${escapeHtml(domain.id)}">${escapeHtml(visionDomainLabel(domain))}</option>`).join('');
        document.getElementById('vision-dataset').innerHTML = '<option value="">Vídeo abierto · resultados de este recorrido</option>' + (VISION.capabilities.datasets || []).map(dataset => `<option value="${escapeHtml(dataset.id)}">${escapeHtml(nubeNombreVisible(dataset.label || dataset.id))} · otro recorrido</option>`).join('');
        selectVisionDomain();
    } catch (err) {
        document.getElementById('vision-status').textContent = 'No se pudo consultar el catálogo: ' + err.message;
        if (error) error.textContent = 'No se pudo consultar el catálogo de Visión Artificial.';
    }
}

function selectVisionDomain() {
    const selected = document.getElementById('vision-domain').value;
    const domains = (VISION.capabilities?.domains || []).filter(domain => !selected || domain.id === selected);
    document.getElementById('vision-models').innerHTML = domains.map(domain => `<p><b>${escapeHtml(visionDomainLabel(domain))}</b>: `
        + (domain.models || []).map(model => `${escapeHtml(model.label || model.id)} · ${model.available ? 'modelo disponible' : 'no disponible'}${model.active ? ' · activo en origen' : ' · sin activar aquí'}${model.reason ? ' · ' + escapeHtml(model.reason) : ''}`).join('<br>') + '</p>').join('');
    const observed = new Set(VISION.observations.filter(item => visionObservationSelected(item, selected, '')).map(item => item.class_name));
    const classes = [...new Set([...observed,...domains.flatMap(domain => domain.classes || [])])].filter(Boolean).sort();
    document.getElementById('vision-class').innerHTML = '<option value="">Todos los tipos</option>' + classes.map(value => `<option value="${escapeHtml(value)}">${escapeHtml(visionClassLabel(value))}${observed.has(value) ? '' : ' · sin resultados cargados'}</option>`).join('');
    applyVisionFilters();
}

function visionClassLabel(value) {
    const observed = VISION.observations.find(item => item.class_name === value && item.class_label);
    if (observed) return observed.class_label;
    for (const domain of VISION.capabilities?.domains || []) {
        if (domain.class_labels?.[value]) return domain.class_labels[value];
    }
    return value;
}

function visionHasPosition(item) {
    return item.lon !== null && item.lon !== undefined && item.lat !== null && item.lat !== undefined
        && Number.isFinite(Number(item.lon)) && Number.isFinite(Number(item.lat))
        && Math.abs(Number(item.lon)) <= 180 && Math.abs(Number(item.lat)) <= 90;
}

function visionObservationSelected(item, domain, className) {
    if (className && item.class_name !== className) return false;
    return !domain || item.domain === domain || visionDomainCategories(domain).includes(visionCategory(item.domain,item));
}

function visionObservationBaseStyle(category) {
    // Cada marca conserva su observación; el símbolo no debe tapar el recorrido.
    const roadMark = category === 'marcas_viales';
    const image = {radius:roadMark ? 2 : 6,
        fill:new ol.style.Fill({color:roadMark ? '#7B3FA0'
            :getComputedStyle(document.documentElement).getPropertyValue('--ia').trim() || '#7B3FA0'})};
    if (!roadMark) image.stroke = new ol.style.Stroke({color:'#fff',width:1});
    return new ol.style.Style({image:new ol.style.Circle(image)});
}

async function loadVisionResults() {
    const dataset = document.getElementById('vision-dataset').value;
    const reportButton = document.getElementById('vision-report'); if (reportButton) reportButton.disabled = !dataset;
    const name = VIDEO.currentName;
    const videoGeneration = VIDEO.loadGeneration;
    const previous = VISION.resultContext;
    const sameStudy = previous && previous.name === name && previous.dataset === dataset && previous.videoGeneration === videoGeneration;
    const clearDisplay = () => {
        clearVisionResults();
        REPORT_STATE = null; REPORT_TEXT = '';
        const reportWindow = document.getElementById('report-window');
        if (reportWindow) reportWindow.style.display = 'none';
    };
    if (!sameStudy) clearDisplay();
    // Una petición nueva invalida la anterior sin retirar las capas que siguen en uso.
    const request = VISION.resultRequest = (VISION.resultRequest || 0) + 1;
    let generation = VISION.generation;
    const obsolete = () => request !== VISION.resultRequest || generation !== VISION.generation
        || name !== VIDEO.currentName || videoGeneration !== VIDEO.loadGeneration
        || dataset !== document.getElementById('vision-dataset').value;
    if (!dataset && !name) { showToast('Cargue un vídeo o elija los resultados de otro recorrido.', 3000); return {ok:false,error:'No hay un vídeo seleccionado.'}; }
    const status = document.getElementById('vision-status'); status.textContent = 'Leyendo resultados existentes…';
    const alert = document.getElementById('vision-error');
    if (alert) alert.textContent = '';
    const falloDeTramos = (error, conservarAnterior) => {
        if (obsolete()) return {cancelled:true};
        VISION.readState = 'ready';
        refreshVisionCategoryCounts();
        const detalle = 'No se pudieron cargar los tramos de firme' + (error?.message ? ' · ' + error.message : '');
        if (conservarAnterior) status.textContent = 'Se conserva el inventario GIS anterior';
        status.textContent += ' · ' + detalle;
        if (alert) alert.textContent = 'No se pudieron cargar los tramos de firme.';
        return {ok:false,partial:true,error:detalle};
    };
    VISION.readState = 'loading';
    if (typeof refreshVisionCategoryCounts === 'function') refreshVisionCategoryCounts();
    try {
        const data = await fetchJson('/api/vision-detections?' + (dataset ? 'dataset=' + encodeURIComponent(dataset) : 'file=' + encodeURIComponent(name)));
        if (obsolete()) return {cancelled:true};
        if (!data || data.ok === false || data.error || !Array.isArray(data.observations)
            || data.observations.some(item => !item || typeof item !== 'object')
            || (data.warnings != null && !Array.isArray(data.warnings))) {
            throw new Error(data?.error || 'No se recibieron resultados válidos del vídeo.');
        }
        if (!dataset && data.video !== name) throw new Error('Los resultados recibidos no corresponden al vídeo seleccionado.');
        const independent = data.association === 'independent' || Boolean(dataset);
        let tramosLeidos;
        if (sameStudy) {
            // La recarga tiene dos lecturas. Mantener la revisión anterior si cualquiera falla.
            if (!independent && typeof readFirmeTramos === 'function') {
                try { tramosLeidos = await readFirmeTramos(name); }
                catch (error) { return falloDeTramos(error, true); }
            }
            if (obsolete()) return {cancelled:true};
            clearDisplay();
            generation = VISION.generation;
        }
        VISION.resultContext = {name,dataset,videoGeneration};
        VISION.observations = data.observations;
        if (typeof recibirInventarioContrastado==='function') recibirInventarioContrastado(independent ? null : data.inventario_contrastado);
        VISION.readState = 'ready';
        VISION.independent = independent;
        VISION.carriagewaySource=independent ? null : data;
        if (typeof syncCarriagewaySurfaces==='function') syncCarriagewaySurfaces();
        if (typeof rememberVisionMaskSource === 'function') rememberVisionMaskSource(name,data,generation);
        VISION_CATEGORIES.forEach(category => {
            const records = VISION.observations.filter(item => visionCategory(item.domain, item) === category && visionHasPosition(item));
            // Contención (tramos) y Balizamiento (chinchetas por tipo): capa propia en contencion-balizamiento.js.
            const own = typeof buildContencionBalizamientoLayer === 'function' ? buildContencionBalizamientoLayer(category, records, data) : null;
            if (own) { VISION.layers[category] = own; own.setVisible(isVisionCategoryVisible(category)); map.addLayer(own); return; }
            const features = records.map(item => new ol.Feature({...item, geometry:new ol.geom.Point(ol.proj.fromLonLat([Number(item.lon),Number(item.lat)]))}));
            const layer = new ol.layer.Vector({source:new ol.source.Vector({features}), zIndex:100});
            // Canvas colours require a resolved value rather than a CSS token.
            const baseStyle=visionObservationBaseStyle(category);
            if (category === 'senales' && typeof ordenMapaFilasSenales === 'function') {
                layer.setStyle((feature, resolution) => ordenMapaAgrupa(resolution) ? null : signMapSymbol(feature, resolution, baseStyle));
            } else {
                layer.setStyle((feature, resolution) => typeof styleDetectionObservation === 'function'
                    ? styleDetectionObservation(feature, resolution, baseStyle) : baseStyle);
            }
            VISION.layers[category] = layer; layer.setVisible(isVisionCategoryVisible(category)); map.addLayer(layer);
        });
        const warnings = data.warnings || [];
        // 21/10/2026: lenguaje de inspección; los avisos internos, traducidos (lenguaje-tecnico.js).
        const avisos = typeof avisosTecnicos === 'function' ? avisosTecnicos(warnings) : warnings.map(String);
        const historicalModel = Array.isArray(data.sources) && data.sources.some(source => source?.model_provenance?.historical === true);
        status.textContent = (independent ? 'Resultados de otro recorrido · ' : '')
            + (VISION.observations.length ? `${VISION.observations.length} detecciones en el inventario GIS · ${VISION.observations.filter(visionHasPosition).length} con posición GPS` : independent ? 'Sin detecciones en esos resultados' : 'El inventario GIS de este vídeo está vacío')
            + (historicalModel ? ' · Modelo anterior' : '')
            + (avisos.length ? ` · ${avisos.length} ${avisos.length === 1 ? 'aviso' : 'avisos'}` : '');
        status.title = (independent ? 'Sin relación comprobada con el vídeo abierto. ' : '') + avisos.join(' ');
        const unclassified = VISION.observations.filter(item=>!visionCategory(item.domain, item)).length;
        refreshVisionCategoryCounts();
        if(unclassified)status.textContent += ` · ${unclassified} sin capa asignada`;
        selectVisionDomain();
        if (!independent && typeof loadDetectionEvidenceIndex === 'function') loadDetectionEvidenceIndex(name,generation);
        if (!independent && typeof loadVisionTracking === 'function') loadVisionTracking(name,data,generation);
        // Tramos de firme de 100 m (GET de solo lectura; el interruptor Firmes los enciende).
        if (!independent && typeof loadFirmeTramos === 'function') {
            let tramos;
            try { tramos = await loadFirmeTramos(name, undefined, tramosLeidos); }
            catch (error) { return falloDeTramos(error, false); }
            if (obsolete()) return {cancelled:true};
            if (!tramos) return falloDeTramos(null, false);
        }
        return {ok:true,done:true,data};
    } catch (err) {
        if (obsolete()) return {cancelled:true};
        VISION.readState = 'error';
        if (typeof refreshVisionCategoryCounts === 'function') refreshVisionCategoryCounts();
        status.textContent = 'No se pudieron leer los resultados: ' + err.message;
        if (alert) alert.textContent = 'No se pudieron leer los resultados de Visión Artificial.';
        return {ok:false,error:err.message};
    }
}

function applyVisionFilters() {
    if (typeof actualizarCapaInventario==='function') actualizarCapaInventario();
    const domain = document.getElementById('vision-domain').value;
    const className = document.getElementById('vision-class').value;
    // Tipo de balizamiento elegido en su leyenda (contencion-balizamiento.js).
    const typeHidden = (category, item) => typeof vaTipoOculto === 'function' && vaTipoOculto(category, item);
    Object.entries(VISION.layers).forEach(([key, layer]) => {
        layer.setVisible(isVisionCategoryVisible(key) && (!domain || visionDomainCategories(domain).includes(key)));
        // _hidden en silencio y UN solo refresco por capa (lección del 20/10/2026:
        // cada set normal dispara un 'change' y repinta).
        layer.getSource().getFeatures().forEach(feature => {
            const props = feature.getProperties();
            feature.set('_hidden', !visionObservationSelected(props, domain, className) || typeHidden(key, props), true);
        });
        if (layer._visionStyle) { layer.changed(); return; }
        const style = layer.getStyle(); layer._visionStyle = style;
        layer.setStyle((feature,resolution) => feature.get('_hidden') ? null : typeof style==='function'?style(feature,resolution):style);
    });
    // Con tramos de firme cargados, Firmes enciende los tramos y apaga las chinchetas de firme.
    if (typeof syncFirmeTramosVisibility === 'function') syncFirmeTramosVisibility();
    // Leyendas de contención/balizamiento y recuadros VA del fotograma actual.
    if (typeof syncContencionBalizamiento === 'function') syncContencionBalizamiento();
    const container = document.getElementById('vision-observations'); container.textContent = '';
    const selected = VISION.observations.filter(item => {
        const category = visionCategory(item.domain, item);
        return visionObservationSelected(item, domain, className) && (!category || isVisionCategoryVisible(category)) && !typeHidden(category, item);
    });
    if (selected.length > 200) {
        const info = document.createElement('p'); info.className = 'sec-hint';
        info.textContent = `200 de ${selected.length} detecciones en la lista; el mapa las muestra todas.`;
        container.appendChild(info);
    }
    selected.slice(0,200).forEach(item => {
        const entry = document.createElement('div'); entry.style.cssText = 'border-top:1px solid var(--borde);padding:6px;font-size:11px;';
        entry.textContent = `${typeof vaCbRotulo==='function'?vaCbRotulo(item):item.class_label || visionClassLabel(item.class_name || 'Sin clase')} · ${readableReviewState(item.review_status)}`
            + (!visionHasPosition(item) ? ' · sin posición GPS' : '')
            + (item.state ? ` · ${/no\s*evaluado/i.test(String(item.state)) ? 'estado sin evaluar' : item.state}` : '');
        entry.title = [item.state_reason, item.confidence != null && Number.isFinite(Number(item.confidence))
            ? 'Confianza ' + Number(item.confidence).toFixed(2).replace('.', ',') : ''].filter(Boolean).join(' · ');
        const roadContext=typeof observationRoadCaption==='function' ? observationRoadCaption(item) : '';
        if (roadContext) entry.textContent+=' · '+roadContext;
        if (!VISION.independent && item.t !== null && item.t !== undefined && Number.isFinite(Number(item.t))) {
            const button = document.createElement('button'); button.className = 'f-btn secondary'; button.textContent = `Ir a ${Number(item.t).toFixed(1).replace('.', ',')} s`;
            button.addEventListener('click', () => seekStudyVideo(Number(item.t))); entry.appendChild(button);
            if(typeof showDetectionEvidence==='function') {
                const photo=document.createElement('button');photo.className='f-btn secondary';photo.textContent='Ver fotografía';
                photo.onclick=()=>{
                    const feature=Object.values(VISION.layers).flatMap(layer=>layer.getSource().getFeatures()).find(f=>f.get('id')===item.id)
                        ||new ol.Feature({...item});
                    showDetectionEvidence(feature,featureReferenceCoordinate(feature) || map.getView().getCenter());
                };
                entry.appendChild(photo);
            }
        }
        container.appendChild(entry);
    });
    if (typeof refreshStudyExportControls === 'function') refreshStudyExportControls();
}

refreshVisionCategoryCounts();
setTimeout(loadVisionCapabilities, 1000);

function fitVisionLayers() {
    const extent = ol.extent.createEmpty();
    Object.values(VISION.layers).filter(layer => layer.getVisible()).forEach(layer => {
        layer.getSource().getFeatures().filter(feature => !feature.get('_hidden')).forEach(feature => ol.extent.extend(extent, feature.getGeometry().getExtent()));
    });
    // Con Firmes encendido las chinchetas de firme ceden el sitio a los tramos (firme-tramos.js).
    if (typeof FIRME_TRAMOS !== 'undefined' && FIRME_TRAMOS.layer?.getVisible()) ol.extent.extend(extent, FIRME_TRAMOS.layer.getSource().getExtent());
    if (ol.extent.isEmpty(extent)) { showToast('No hay resultados con posición propia para encuadrar.', 3000); return; }
    map.getView().fit(extent, {padding:[50,50,50,50],maxZoom:18,duration:500});
}

// ── Palabras clave de la transcripción (frecuencia sin stopwords) ──
const KW = {
    freq: {},
    firstT: {},   // palabra -> primer segundo en que se dice
    stop: new Set(("el la los las un una unos unas de del al a ante con en para por sin sobre y o u e " +
        "que se su sus es son fue era esta este esto estos estas ese esa eso esos esas mi tu te me nos " +
        "lo le les ya no si sí más menos muy mucho poco como cuando donde aqui aquí alli allí ahi ahí " +
        "pero porque pues entonces tambien también hay ha he has hemos han ser estar hace hacer vamos " +
        "vale bueno bien claro ahora luego antes despues después todo toda todos todas otro otra nada " +
        "algo cada cual cuales quien quienes desde hasta entre durante según segun tras eso esto").split(/\s+/)),
};

function updateKeywords(text, t) {
    const words = (text || '').toLowerCase()
        .normalize('NFD').replace(/[̀-ͯ]/g, m => m)  // conservar acentos
        .replace(/[^\wáéíóúüñ\s-]/gi, ' ').split(/\s+/);
    const sec = (typeof t === 'number' && isFinite(t)) ? Math.max(0, Math.floor(t)) : 0;
    for (const w of words) {
        if (w.length < 4 || KW.stop.has(w) || /^\d+$/.test(w)) continue;
        KW.freq[w] = (KW.freq[w] || 0) + 1;
        if (KW.firstT[w] === undefined) KW.firstT[w] = sec;  // primer momento
    }
    const top = Object.entries(KW.freq).sort((a, b) => b[1] - a[1]).slice(0, 14);
    const chips = document.getElementById('tw-kw-chips');
    if (!chips) return;
    chips.innerHTML = top.map(([w, n]) => {
        const ts = KW.firstT[w] || 0;
        const mm = String(Math.floor(ts / 60)).padStart(2, '0');
        const ss = String(Math.floor(ts % 60)).padStart(2, '0');
        return `<span onclick="kwSeek(${ts})" title="Ir a ${mm}:${ss}"
         style="cursor:pointer;background:var(--bg3);border:1px solid var(--accent);color:var(--text1);
         border-radius:10px;padding:2px 8px;font-size:10px;">${escapeHtml(w)}
         <b style="color:var(--accent)">${mm}:${ss}</b>${n > 1 ? ` ·${n}` : ''}</span>`;
    }).join('');
}

// Salta el vídeo (y el mapa) al segundo donde se dice la palabra clave
function kwSeek(sec) {
    if (VIDEO.el && isFinite(VIDEO.el.duration)) {
        VIDEO.el.currentTime = Math.max(0, Math.min(VIDEO.el.duration, sec));
        const _p = VIDEO.el.play();
        if (_p && _p.catch) _p.catch(() => {});  // continúa reproduciendo desde la palabra clave
    }
    const idx = (typeof currentSegmentIndex === 'function') ? currentSegmentIndex(sec) : -1;
    if (idx >= 0) { highlightTranscriptItem(idx); const s = TRANSCRIPT.segments[idx]; if (s && s.c) map.getView().animate({ center: s.c, duration: 400 }); }
    syncSubtitle();
}

function setTwState(html) {
    const el = document.getElementById('tw-state');
    if (el) el.innerHTML = html;
}

// ── Transcripción manual (botón "Transcribir ahora") ──
function transcribeNow() {
    const name = VIDEO.currentName;
    if (!name) {
        const st = document.getElementById('video-status');
        if (st) { st.style.display = 'block'; st.innerHTML = '<i class="fa-solid fa-circle-info" style="color:var(--warning)"></i> Carga primero un vídeo.'; }
        return;
    }
    document.getElementById('transcript-box').style.display = 'block';
    startAutoTranscription(name, 'es');
}

// ── Informe técnico determinista (civil_report.py; no usa Ollama) ──
let REPORT_TEXT = '';
let REPORT_STATE = null;
function reportContextMatchesCurrent(state) {
    if (!state) return false;
    if (state.context?.dataset) return document.getElementById('vision-dataset')?.value === state.context.dataset
        && (state.generation === undefined || state.generation === VISION.generation);
    const file = state.context?.file || state.video;
    return Boolean(file) && file === VIDEO.currentName
        && (state.generation === undefined || state.generation === VIDEO.loadGeneration);
}
function invalidateStudyReport() {
    REPORT_TEXT = ''; REPORT_STATE = null;
    const instructions = document.getElementById('report-instructions');
    if (instructions) instructions.value = instructions.defaultValue;
    const variant = document.getElementById('report-variant');
    if (variant) variant.selectedIndex = 0;
    const win = document.getElementById('report-window');
    if (win) win.style.display = 'none';
    clearVisionResults();
}

function reportCell(value) {
    if (typeof value === 'string' && value !== '') value = readableReviewState(value);
    return escapeHtml(value === null || value === undefined ? '' : typeof value === 'object' ? JSON.stringify(value) : value);
}

function readableReviewState(value) {
    return ({sin_revision:'Sin revisión',transcripcion_pendiente_contraste:'Transcripción pendiente de contraste',
        pendiente_verificacion:'Pendiente de verificación',pending_verification:'Pendiente de verificación',
        pendiente:'Pendiente de revisión',evaluar_en_inspeccion:'Prioridad por evaluar',
        comprobar_riesgo_circulacion:'Comprobar riesgo para la circulación',
        comprobar_riesgo_para_circulacion:'Comprobar riesgo para la circulación',
        no_evaluado:'Sin evaluación',independent:'Otro recorrido, sin relación comprobada',verified:'Correspondencia comprobada'})[value] || value || 'Sin revisión';
}

function renderReportTable(label, rows) {
    if (!Array.isArray(rows) || !rows.length) return `<h3>${escapeHtml(label)}</h3><p>Sin datos disponibles.</p>`;
    const keys = [...new Set(rows.flatMap(row => typeof row === 'object' && row ? Object.keys(row) : ['detalle']))];
    const labels = { id:'ID', domain:'Dominio', description:'Descripción', evidence_ids:'Evidencias',
        status:'Estado', priority:'Prioridad', location:'Localización', finding_id:'Hallazgo', action:'Actuación candidata',
        verification:'Verificación necesaria', acceptance:'Criterio de aceptación', name:'Métrica', value:'Valor', unit:'Unidad',
        source:'Fuente', limitation:'Limitación', label:'Fuente', path:'Ruta', kind:'Tipo', sha256:'Huella', detalle:'Detalle',
        observations:'Observaciones',findings:'Hallazgos',actions:'Actuaciones',human_reviewed:'Revisadas',
        class_name:'Clase',confidence:'Confianza',review_status:'Revisión',road:'Carretera',pk:'P.k.',
        t:'Tiempo (s)',lon:'Longitud',lat:'Latitud',state:'Estado',state_reason:'Motivo del estado',
        state_source:'Fuente del estado',evaluation_complete:'Evaluación completa',source_video:'Vídeo de origen',
        generated_at:'Fecha de generación',association:'Vinculación',dataset_id:'Fuente de resultados',
        pk_unit:'Unidad del p.k.',provenance:'Procedencia',method:'Método',requires_verification:'Necesita verificación',
        n_detections:'Fotogramas con la señal',sign_type:'Tipo de señal',frame:'Fotograma' };
    return `<h3>${escapeHtml(label)}</h3><div style="overflow:auto;"><table style="border-collapse:collapse;width:100%;font-size:11px;"><thead><tr>`
        + keys.map(key => `<th style="padding:5px;border:1px solid var(--borde);background:var(--fila);text-align:left;">${escapeHtml(labels[key] || key)}</th>`).join('')
        + '</tr></thead><tbody>' + rows.map(row => '<tr>' + keys.map(key => `<td style="padding:5px;border:1px solid var(--borde);vertical-align:top;">${reportCell(typeof row === 'object' && row ? row[key] : row)}</td>`).join('') + '</tr>').join('') + '</tbody></table></div>';
}

function renderTechnicalReport(report) {
    // Informe v6: el documento ya redactado por civil_report.py, el mismo que el PDF (informe-estado.js).
    if (report && report.document && typeof renderReportDocument === 'function') return renderReportDocument(report);
    const warnings = [...(Array.isArray(report.warnings) ? report.warnings : []),...(Array.isArray(report.limitations) ? report.limitations : [])];
    const notice = warnings.length ? '<div class="report-notice"><b>Avisos y límites de uso</b><ul>' + warnings.map(value=>'<li>'+reportCell(value)+'</li>').join('') + '</ul></div>' : '';
    return `<article class="technical-report"><header><div class="report-brand">ALVAC · PLATAFORMA VIAL</div><h2>Informe técnico · ${escapeHtml(report.video)}</h2><p>${escapeHtml(report.generated_at || '')}</p></header>`
        + '<p>Los hallazgos y actuaciones candidatas requieren verificación técnica; una detección no acredita un defecto.</p>'
        // 01 Resumen de estado (informe-estado.js): primero, como en el PDF.
        + (typeof renderStateSummary === 'function' ? renderStateSummary(report.state_summary) : '') + notice
        + renderReportTable('Volumen de evidencias (detecciones por fotograma)', report.summary ? [report.summary] : [])
        + renderReportTable('Hallazgos por verificar', report.findings)
        + renderReportTable('Actuaciones candidatas', report.actions)
        + renderReportTable('Métricas', report.metrics)
        + '<details><summary>Observaciones y evidencias (' + (Array.isArray(report.observations) ? report.observations.length : 0) + ')</summary>' + renderReportTable('Observaciones', report.observations) + '</details>'
        + renderReportTable('Fuentes', report.sources)
        + '</article>';
}

function showReport(html, raw, title, updateOnly = false) {
    let win = document.getElementById('report-window');
    if (updateOnly && (!win || win._closed || win.style.display === 'none')) return;
    if (!win) {
        win = document.createElement('div');
        win.id = 'report-window';
        win.style.cssText = 'position:fixed;right:20px;top:90px;width:min(900px,90vw);height:75vh;display:flex;' +
            'flex-direction:column;background:var(--bg1,#0f1923);border:1px solid var(--border,#2a3a47);' +
            'border-radius:8px;z-index:1200;box-shadow:0 8px 30px rgba(0,0,0,.5);overflow:hidden;';
        const bar = document.createElement('div');
        bar.id = 'rw-bar';
        bar.style.cssText = 'display:flex;align-items:center;gap:8px;padding:8px 10px;' +
            'background:var(--bg2,#16232e);cursor:move;flex:0 0 auto;';
        bar.innerHTML = '<i class="fa-solid fa-file-lines" style="color:var(--accent)"></i>' +
            '<span id="rw-title" style="font-weight:600;color:var(--text1,#dfe7ee)">Informe</span>';
        const body = document.createElement('div');
        body.id = 'rw-body';
        body.style.cssText = 'padding:12px;overflow:auto;color:var(--text1,#dfe7ee);font-size:12px;line-height:1.5;flex:1 1 auto;';
        const exports = document.createElement('div');
        exports.id = 'report-export-actions';
        exports.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap;padding:8px;background:var(--bg2);';
        const button = document.createElement('button'); button.id = 'report-export-pdf'; button.className = 'f-btn secondary';
        button.style.width = 'auto'; button.textContent = 'Exportar PDF';
        button.addEventListener('click', () => downloadReport()); exports.appendChild(button);
        win.appendChild(bar); win.appendChild(exports); win.appendChild(body);
        document.body.appendChild(win);
        makeDraggable(win, bar);
        placeWindowRight(win);
    }
    // Reset de estado de cierre/stream: por defecto cerrar solo oculta.
    win._onClose = null; win._stream = null; win._closed = false;
    win.style.display = 'flex';
    if (title) { const tt = document.getElementById('rw-title'); if (tt) tt.textContent = title; }
    document.getElementById('rw-body').innerHTML = html;
    if (raw !== undefined) REPORT_TEXT = raw;
    win._hasReport = raw !== undefined && Boolean(REPORT_STATE?.structured);
    const exportActions = document.getElementById('report-export-actions'); if (exportActions) { exportActions.hidden = !win._hasReport; exportActions.style.display = win._hasReport ? 'flex' : 'none'; }
    const pdfButton = document.getElementById('report-export-pdf');
    if (pdfButton) {
        pdfButton.disabled = !win._hasReport || Boolean(REPORT_STATE?._pdfDownloading);
        pdfButton.textContent = REPORT_STATE?._pdfDownloading ? 'Preparando PDF…' : 'Exportar PDF';
        pdfButton.title = win._hasReport ? 'Descargar el informe abierto como PDF.' : 'Abre un informe vigente antes de exportar.';
    }
}

async function downloadReport() {
    if (!reportContextMatchesCurrent(REPORT_STATE)) { showToast('Genera primero el informe del vídeo actual o de la fuente seleccionada.', 3000); return; }
    const state = REPORT_STATE;
    const current = () => REPORT_STATE === state && reportContextMatchesCurrent(state)
        && !document.getElementById?.('report-window')?._closed;
    const context = state.context || {file:state.video};
    const key = context.dataset ? 'dataset' : 'file';
    const name = context[key];
    const variant = state.variant && state.variant !== 'tecnico' ? state.variant : '';
    if (state._pdfDownloading) return;
    state._pdfDownloading = true;
    const button = document.getElementById?.('report-export-pdf');
    if (button) { button.disabled = true; button.textContent = 'Preparando PDF…'; }
    try {
        const response = await apiFetch(`/api/report-export?${key}=${encodeURIComponent(name)}&format=pdf`
            + (state.report_id ? '&report_id=' + encodeURIComponent(state.report_id) : '')
            + (variant ? '&variant=' + encodeURIComponent(variant) : ''));
        if (!current()) return;
        if (!response.ok) {
            let message = 'No se pudo exportar el PDF. Abre de nuevo el informe para comprobar que sigue vigente.';
            try { const error = await response.json(); if (typeof error.error === 'string') message = error.error; } catch (_) {}
            throw new Error(message);
        }
        const type = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
        if (type !== 'application/pdf') throw new Error('No se ha podido preparar el PDF del informe. No se ha descargado ningún archivo.');
        const blob = await response.blob();
        if (blob.size < 10 || await blob.slice(0,5).text() !== '%PDF-' || !(await blob.slice(-1024).text()).includes('%%EOF')) throw new Error('El PDF recibido está vacío, incompleto o no tiene una estructura válida.');
        if (!current()) return;
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a'); a.href = url;
        a.download = (state.title || name).replace(/\.[^.]+$/, '').replace(/[<>:"/\\|?*]/g,'_')
            + '_informe' + (variant ? '_' + variant : '') + '.pdf';
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) { if (current()) showToast(err.message, 4000); }
    finally {
        state._pdfDownloading = false;
        if (button && current()) { button.textContent = 'Exportar PDF'; button.disabled = !document.getElementById?.('report-window')?._hasReport; }
    }
}

async function generateReport(options = {}) {
    const name = VIDEO.currentName;
    const generation = VIDEO.loadGeneration;
    const variant = options.variant || 'tecnico';
    if (options.isCancelled?.()) return {cancelled:true};
    if (!name) {
        const st = document.getElementById('video-status');
        if (st) { st.style.display = 'block'; st.innerHTML = '<i class="fa-solid fa-circle-info" style="color:var(--warning)"></i> Carga primero un vídeo.'; }
        return;
    }
    const last = REPORT_STATE?.previous || REPORT_STATE;
    const previous = last?.video === name && last.generation === generation && last.report_id ? last : null;
    const request = {previous};
    const current = () => REPORT_STATE === request && VIDEO.currentName === name
        && VIDEO.loadGeneration === generation && !options.isCancelled?.();
    const cancel = () => {
        if (REPORT_STATE === request) { REPORT_STATE = null; REPORT_TEXT = ''; }
        return {cancelled:true};
    };
    const title = 'Informe técnico · ' + name;
    REPORT_STATE = request; REPORT_TEXT = '';
    showReport('<p>Preparando informe técnico a partir de evidencias disponibles…</p>', undefined, title);
    try {
        const response = await apiFetch('/api/report?file=' + encodeURIComponent(name)
            + (isStudyReadOnly() ? '&cached_only=1' : '')
            + (variant !== 'tecnico' ? '&variant=' + encodeURIComponent(variant) : ''));
        const r = await response.json();
        if (!current()) return cancel();
        if (response.ok === false || !r.ok) throw new Error(r.error || 'No se pudo generar el informe.');
        if (!r.structured || typeof r.structured !== 'object') throw new Error('No se ha podido preparar el informe técnico.');
        if (r.structured?.video !== name) throw new Error('El informe recibido no corresponde al vídeo seleccionado.');
        if ((r.structured.variant || 'tecnico') !== variant) throw new Error('El informe recibido no corresponde al contenido elegido.');
        const html = renderTechnicalReport(r.structured);
        REPORT_TEXT = r.report || '';
        REPORT_STATE = {video:name, generation, context:{file:name}, title:name, variant,
            structured:r.structured, report_id:r.report_id, text:REPORT_TEXT};
        const documentTitle = r.structured.document?.cover?.title;
        showReport(html, REPORT_TEXT, variant !== 'tecnico' && documentTitle ? documentTitle + ' · ' + name : title, true);
    } catch (e) {
        if (!current()) return cancel();
        const error = e.message || 'No se pudo abrir el informe.';
        const notice = '<p style="color:var(--warning)">' + escapeHtml(error) + '</p>';
        REPORT_STATE = previous ? {...previous, _pdfDownloading:false} : null;
        REPORT_TEXT = previous?.text || '';
        if (previous) {
            const previousTitle = previous.variant && previous.variant !== 'tecnico' && previous.structured.document?.cover?.title;
            showReport(notice + '<p>Se muestra el último informe abierto de este vídeo.</p>'
                + renderTechnicalReport(previous.structured), REPORT_TEXT, previousTitle ? previousTitle + ' · ' + name : title, true);
        } else showReport(notice, undefined, title, true);
        return {error};
    }
}

async function generateVisionReport() {
    const dataset = document.getElementById('vision-dataset').value;
    if (!dataset) { showToast('Elija los resultados de otro recorrido.', 3000); return; }
    const generation = VISION.generation;
    const request = {};
    const current = () => REPORT_STATE === request && document.getElementById('vision-dataset').value === dataset
        && VISION.generation === generation;
    REPORT_STATE = request; REPORT_TEXT = '';
    showReport('<p>Preparando el informe de esos resultados, sin mezclarlos con el vídeo abierto…</p>', undefined, 'Informe independiente');
    try {
        const response = await apiFetch('/api/report?dataset=' + encodeURIComponent(dataset) + (isStudyReadOnly() ? '&cached_only=1' : ''));
        const data = await response.json();
        if (!current()) return;
        if (!response.ok || !data.ok) throw new Error(data.error || 'No se pudo preparar el informe independiente.');
        const title = data.structured?.video || dataset;
        if (!data.structured || typeof data.structured !== 'object') throw new Error('No se ha podido preparar el informe técnico.');
        const html = '<p><b>Resultados de otro recorrido: sin relación comprobada con el vídeo abierto.</b></p>'
            + renderTechnicalReport(data.structured);
        REPORT_STATE = {context:{dataset},generation,title,structured:data.structured, report_id:data.report_id};
        REPORT_TEXT = data.report || '';
        showReport(html, REPORT_TEXT, 'Informe independiente · ' + title, true);
    } catch (err) {
        if (!current()) return;
        REPORT_STATE = null;
        showReport('<p>' + escapeHtml(err.message) + '</p>', undefined, 'Informe independiente', true);
    }
}

// ── Gemelo Digital: vídeo → nube de puntos (.ply) ──
function showGemeloProgress(lines, onClose) {
    let win = document.getElementById('gemelo-progress-window');
    if (!win) {
        win = document.createElement('div');
        win.id = 'gemelo-progress-window';
        win.style.cssText = 'position:fixed;right:20px;top:90px;width:min(560px,90vw);height:45vh;display:flex;' +
            'flex-direction:column;background:var(--bg1);border:1px solid var(--border);' +
            'border-radius:8px;z-index:1250;box-shadow:0 8px 30px rgba(0,0,0,.3);overflow:hidden;';
        const bar = document.createElement('div');
        bar.style.cssText = 'display:flex;align-items:center;gap:8px;padding:8px 10px;background:var(--bg2);cursor:move;flex:0 0 auto;';
        bar.textContent = 'Cálculo del Gemelo digital';
        const body = document.createElement('div');
        body.id = 'gemelo-progress-body';
        body.setAttribute('role', 'status');
        body.style.cssText = 'padding:12px;overflow:auto;white-space:pre-wrap;font-size:12px;line-height:1.5;flex:1 1 auto;';
        win.appendChild(bar); win.appendChild(body); document.body.appendChild(win);
        makeDraggable(win, bar); placeWindowRight(win);
    }
    win._onClose = onClose; win._closed = false;
    win.style.display = 'flex';
    document.getElementById('gemelo-progress-body').textContent = lines.slice(-30).join('\n');
    return win;
}

function cancelGemeloGeneration() {
    APP_STATE.gemeloRun?.cancel();
}

async function generateGemelo() {
    if (isStudyReadOnly()) { showToast('Abre el gemelo digital del vídeo cargado.',3500); return; }
    if (APP_STATE.gemeloRun) { showToast('Ya hay una reconstrucción en curso. Cierra su ventana para cancelarla.',3500); return; }
    const name = VIDEO.currentName;
    if (!name) {
        const st = document.getElementById('video-status');
        if (st) { st.style.display = 'block'; st.innerHTML = '<i class="fa-solid fa-circle-info" style="color:var(--warning)"></i> Carga primero un vídeo del proyecto.'; }
        return;
    }
    const generation = VIDEO.loadGeneration;
    const run = {};
    APP_STATE.gemeloRun = run;
    const lines = ['Generando gemelo digital de ' + name + '…', '(reconstrucción 3D — puede tardar varios minutos)'];
    let es = null, cancelled = false, completing = false, metricsController = null;
    const finish = () => {
        try { if (es) es.close(); } catch (e) {}
        const progress = document.getElementById('gemelo-progress-window');
        if (progress?._stream === es) progress._stream = null;
        if (APP_STATE.gemeloRun === run) APP_STATE.gemeloRun = null;
    };
    run.cancel = () => {
        cancelled = true;
        metricsController?.abort();
        finish();
        const progress = document.getElementById('gemelo-progress-window');
        if (progress?._onClose === run.cancel) progress.style.display = 'none';
    };
    const obsolete = () => cancelled || APP_STATE.gemeloRun !== run || VIDEO.currentName !== name || VIDEO.loadGeneration !== generation;
    // Cerrar la ventana cancela el proceso y NO la vuelve a abrir.
    const render = () => {
        if (obsolete()) return;
        const progress = showGemeloProgress(lines, run.cancel);
        progress._stream = es;
    };
    render();
    try {
        const url = await authorizedUrl('/api/gemelo-stream?file=' + encodeURIComponent(name));
        if (obsolete()) { finish(); return; }
        es = new EventSource(url);
    }
    catch (e) { lines.push('No se pudo iniciar el proceso.'); render(); finish(); return; }
    const progress = document.getElementById('gemelo-progress-window'); if (progress) progress._stream = es;
    es.onmessage = async ev => {
        if (obsolete()) { finish(); return; }
        if (completing) return;
        let msg; try { msg = JSON.parse(ev.data); } catch { return; }
        if (msg.status) { lines.push(msg.status); render(); }
        else if (msg.error) { lines.push('⚠ ' + msg.error); render(); finish(); }
        else if (msg.done) {
            completing = true;
            es.close();
            if (msg.ply) {
                const fname = String(msg.ply).split(/[\\/]/).pop();
                lines.push('✓ Nube generada: ' + fname + (msg.points ? ` (${msg.points} puntos)` : '') + (msg.cached ? ' (ya existía)' : ''));
                lines.push('Preparando capas de diagnóstico…');
                render();
                metricsController = new AbortController();
                try {
                    const response = await apiFetch('/api/gemelo-metrics?file=' + encodeURIComponent(fname), {signal:metricsController.signal});
                    const metrics = await response.json();
                    if (obsolete()) { finish(); return; }
                    if (!response.ok || !metrics?.ok || !metrics.layers) throw new Error(metrics?.error || 'No se recibieron capas verificables.');
                    lines.push('✓ Capas de diagnóstico preparadas.');
                } catch (error) {
                    if (obsolete()) { finish(); return; }
                    lines.push('Capas no disponibles: ' + error.message);
                } finally { metricsController = null; }
                if (obsolete()) { finish(); return; }
                lines.push('Abriendo visor 3D…');
                render();
                openNubeViewer('/media/nubes/' + encodeURIComponent(fname), fname);
                loadNubeOptions();
            } else { lines.push('No se recibió un archivo de reconstrucción verificable.'); render(); }
            finish();
        }
    };
    es.onerror = () => { if (completing) return; if (!obsolete()) { lines.push('(conexión interrumpida)'); render(); } finish(); };
}

// Visor RGB de la reconstrucción y selección espacial sobre el recorrido.
let GEM_MAP_LAYER = null;
let GEM_SELECTION_LAYER = null;

function gemMapClearSelection() {
    if (GEM_SELECTION_LAYER) { map.removeLayer(GEM_SELECTION_LAYER); GEM_SELECTION_LAYER = null; }
}
function gemMapSetSelection(owner, index) {
    const mapOwner = document.getElementById('gem-map-legend')?._owner;
    if (mapOwner && mapOwner !== owner) return;
    gemMapClearSelection();
    if (!owner || owner._closed || owner.style.display === 'none' || owner._mapVideo !== VIDEO.currentName
            || owner._mapGeneration !== VIDEO.loadGeneration) return;
    const row = owner._mapStations?.[index];
    if (!row) return;
    const features = [];
    const add = (geometry, kind) => { const f = new ol.Feature({geometry}); f.set('_gemKind',kind); features.push(f); };
    row.support.forEach(segment=>add(new ol.geom.LineString(segment),'support'));
    row.sections.forEach(segment=>add(new ol.geom.LineString(segment),'section'));
    add(new ol.geom.Point(row.center),'center');
    const styles = {
        support:new ol.style.Style({stroke:new ol.style.Stroke({color:'#ffb020',width:5})}),
        section:new ol.style.Style({stroke:new ol.style.Stroke({color:'#009fe3',width:4})}),
        center:new ol.style.Style({image:new ol.style.Circle({radius:6,fill:new ol.style.Fill({color:'#009fe3'}),stroke:new ol.style.Stroke({color:'#fff',width:2})})})
    };
    GEM_SELECTION_LAYER = new ol.layer.Vector({source:new ol.source.Vector({features}),style:f=>styles[f.get('_gemKind')],zIndex:100});
    map.addLayer(GEM_SELECTION_LAYER);
}
function gemMapSelectAt(pixel) {
    const owner = document.getElementById('gem-map-legend')?._owner || document.getElementById('nube-window');
    if (!owner || owner._closed || owner.style.display === 'none' || !owner._sectionPicking
            || owner._mapVideo !== VIDEO.currentName || owner._mapGeneration !== VIDEO.loadGeneration
            || !owner._mapStations) return false;
    const index = gemeloMapPick(owner._mapStations,pixel,p=>map.getPixelFromCoordinate(p));
    if (index === null || !owner._selectSection?.(index)) return false;
    return true;
}

function nubeConsultarEstacion(owner) {
    if (!owner || owner._closed) return;
    const rows = owner._metrics?.estaciones;
    const index = owner._selectedSection;
    const pk = nubePkEstacion(owner, owner._mapStations?.[index]);
    const panels = [owner.id === 'study-station-map' ? owner : document.getElementById('nw-station')];
    if (document.getElementById('gem-map-legend')?._owner === owner) panels.push(document.getElementById('gem-map-station'));
    const cambiarParametro = key => {
        owner._parameter = key;
        nubeConsultarEstacion(owner);
        nubeRotularEstaciones(owner);
    };
    for (const container of panels) {
        if (container) window.DatosTrazado.estacion(container, rows, index, pk, owner._metrics?.ingenieria_civil,
            i => owner._selectSection(i), owner._parameter, cambiarParametro);
    }
    const profile = document.getElementById('perfil-window');
    if (owner.id === 'nube-window' && profile && !profile._closed && Array.isArray(GEM_PROFILE)) {
        gemProfileRender(index, cambiarParametro);
    }
}

function nubePkEstacion(owner, station) {
    const road = inferRoadFromVideoName(owner._metrics?.source_video);
    if (!road || !station?.center || owner._metrics.source_association !== 'verified'
            || owner._metrics.source_video !== VIDEO.currentName || owner._mapVideo !== VIDEO.currentName
            || owner._mapGeneration !== VIDEO.loadGeneration) return null;
    return pkAtCoord(station.center, road);
}

function nubeRotularEstaciones(owner) {
    if (!GEM_MAP_LAYER || document.getElementById('gem-map-legend')?._owner !== owner) return;
    const stations = owner._mapStations || [];
    const interval = Math.max(1, Math.ceil(stations.length / 12));
    const key = owner._parameter || 'todos', labels = new Map();
    const dot = new ol.style.Circle({radius:3, fill:new ol.style.Fill({color:'#146b82'}),
        stroke:new ol.style.Stroke({color:'#fff',width:1})});
    const plain = new ol.style.Style({image:dot});
    if (['todos', 'pk'].includes(key)) {
        stations.forEach((station, index) => {
            if (!station || index % interval && index !== stations.length - 1) return;
            const lines = [];
            const pk = nubePkEstacion(owner,station);
            if (Number.isFinite(pk?.pk)) lines.push('PK ' + pk.pk.toLocaleString('es-ES',{minimumFractionDigits:3,maximumFractionDigits:3}));
            if (!lines.length) return;
            labels.set(station.station, new ol.style.Style({image:dot, text:new ol.style.Text({
                text:lines.join(' · '),font:'bold 12px sans-serif',offsetY:-12,
                fill:new ol.style.Fill({color:'#143541'}),stroke:new ol.style.Stroke({color:'#fff',width:3})
            })}));
        });
    }
    GEM_MAP_LAYER.setStyle(feature => labels.get(feature.get('s_m')) || plain);
}
function gemMapSelectAccident(hits) {
    if (!Array.isArray(hits) || hits.length !== 1 || hits[0].layer !== layers.accidentes
            || hits[0].clusterCount !== 1) return false;
    const feature=hits[0].feature, geometry=feature?.getGeometry?.();
    if (feature?.get?.('orden_grupo') || geometry?.getType?.() !== 'Point') return false;
    const coordinate=geometry.getCoordinates?.();
    if (!Array.isArray(coordinate) || coordinate.length < 2 || !coordinate.slice(0,2).every(Number.isFinite)) return false;
    const road=feature.get('Carretera') || feature.get('carretera');
    const normalize=value=>typeof value==='string' ? value.trim().toUpperCase().replace(/\s+/g,'').replace(/^([A-Z]+)(\d)/,'$1-$2') : '';
    const declared=normalize(road), videoRoad=normalize(inferRoadFromVideoName(VIDEO.currentName));
    // El nombre del vídeo por sí solo no acredita la carretera: también se
    // exige su eje oficial y proximidad al accidente y a la estación elegida.
    if (!declared || (videoRoad && declared!==videoRoad) || normalize(EJE.road)!==declared || !EJE.feats?.length) return false;
    const owner=document.getElementById('nube-window');
    if (!owner || owner._closed || owner.style.display==='none' || owner._mapVideo!==VIDEO.currentName
            || owner._mapGeneration!==VIDEO.loadGeneration || !owner._mapStations) return false;
    const ll=ol.proj.toLonLat(coordinate), latitude=ll?.[1];
    const index=gemeloMapNearestMetric(owner._mapStations,coordinate,latitude);
    if(index===null) return false;
    const station=owner._mapStations[index], scale=Math.cos(latitude*Math.PI/180);
    const closeToOfficialAxis=p=>EJE.feats.some(f=>{
        if (!referenciaPkValida(f,EJE.road,EJE.road)) return false;
        const q=f.getGeometry().getCoordinates();
        return Math.hypot(p[0]-q[0],p[1]-q[1])*scale<=15;
    });
    if (!station || !closeToOfficialAxis(coordinate) || !closeToOfficialAxis(station.center)) return false;
    return Boolean(owner._selectSection?.(index));
}
function gemMapPrepare(owner, metrics) {
    owner._mapStations = null;
    if (metrics?.frame !== 'ENU' || !metrics.geojson || !Array.isArray(metrics.estaciones)) return;
    const generation=owner._generation, video=VIDEO.currentName, videoGeneration=VIDEO.loadGeneration;
    fetch('/media/nubes/' + encodeURIComponent(metrics.geojson)).then(r=>{
        if (!r.ok) throw new Error('Eje no disponible'); return r.json();
    }).then(gj=>{
        if (owner._closed || owner._generation !== generation || owner._metrics !== metrics
                || VIDEO.currentName !== video || VIDEO.loadGeneration !== videoGeneration) return;
        owner._mapStations=gemeloMapStations(metrics,gj,ll=>ol.proj.fromLonLat(ll));
        owner._mapVideo=video; owner._mapGeneration=videoGeneration;
        if (Number.isInteger(owner._selectedSection)) gemMapSetSelection(owner,owner._selectedSection);
        nubeConsultarEstacion(owner);
        nubeRotularEstaciones(owner);
    }).catch(()=>{ /* Sin eje acreditado no se habilita la selección sobre el mapa. */ });
}

function ensureThree(cb) {
    const ready = () => window.THREE?.REVISION === '128' && typeof window.THREE.WebGLRenderer === 'function';
    if (ready()) return cb();
    if (window.THREE) return cb(new Error('La biblioteca del visor 3D es incompatible. Recarga la aplicación.'));
    if (!ensureThree._loading) {
        const attempt = new Promise((resolve, reject) => {
            const script = document.createElement('script');
            let settled = false;
            const finish = error => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                script.onload = script.onerror = null;
                if (error) { script.remove(); reject(error); }
                else resolve();
            };
            const timer = setTimeout(() => finish(new Error('No se pudo cargar la biblioteca local del visor 3D. Inténtalo de nuevo.')), 20000);
            script.src = '/estudio-n110/murcia/vendor/three-r128/three.min.js';
            script.integrity = 'sha384-CI3ELBVUz9XQO+97x6nwMDPosPR5XvsxW2ua7N1Xeygeh1IxtgqtCkGfQY9WWdHu';
            script.onload = () => finish(ready() ? null : new Error('La biblioteca local del visor 3D no tiene la versión esperada.'));
            script.onerror = () => finish(new Error('No se pudo cargar la biblioteca local del visor 3D. Inténtalo de nuevo.'));
            document.head.appendChild(script);
        });
        ensureThree._loading = attempt;
        const clear = () => { if (ensureThree._loading === attempt) ensureThree._loading = null; };
        attempt.then(clear, clear);
    }
    ensureThree._loading.then(() => cb(), error => cb(error));
}

function parsePLY(buf) {
    const bytes = new Uint8Array(buf);
    const probe = new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(bytes.length, 65536)));
    const idx = probe.indexOf('end_header');
    if (idx < 0) throw new Error('El archivo de la reconstrucción 3D no se puede leer.');
    const dataStart = idx + 'end_header'.length + 1;
    const lines = probe.substring(0, idx).split(/\r?\n/);
    let format = 'binary_little_endian', count = 0, inVertex = false, frame = null;
    const props = [];
    for (const ln of lines) {
        const t = ln.trim();
        if (t.startsWith('format')) format = t.split(/\s+/)[1];
        // Marco de la nube anclada (21/10/2026): «comment frame ENU» = metros, Z arriba.
        else if (/^comment\s+frame\s+\S+/.test(t)) frame = t.split(/\s+/)[2];
        else if (t.startsWith('element')) { const p = t.split(/\s+/); inVertex = (p[1] === 'vertex'); if (inVertex) count = parseInt(p[2], 10); }
        else if (t.startsWith('property') && inVertex) { const p = t.split(/\s+/); props.push({ type: p[1], name: p[p.length - 1] }); }
    }
    const positions = new Float32Array(count * 3);
    const hasColor = props.some(p => ['red', 'r', 'green', 'blue'].includes(p.name));
    const colors = hasColor ? new Float32Array(count * 3) : null;
    if (format.indexOf('binary') === 0) {
        const le = format.indexOf('little') >= 0;
        const dv = new DataView(buf, dataStart);
        let off = 0;
        const rd = (ty) => {
            let v;
            if (ty === 'float' || ty === 'float32') { v = dv.getFloat32(off, le); off += 4; }
            else if (ty === 'double' || ty === 'float64') { v = dv.getFloat64(off, le); off += 8; }
            else if (ty === 'uchar' || ty === 'uint8') { v = dv.getUint8(off); off += 1; }
            else if (ty === 'char' || ty === 'int8') { v = dv.getInt8(off); off += 1; }
            else if (ty === 'short' || ty === 'int16') { v = dv.getInt16(off, le); off += 2; }
            else if (ty === 'ushort' || ty === 'uint16') { v = dv.getUint16(off, le); off += 2; }
            else if (ty === 'int' || ty === 'int32') { v = dv.getInt32(off, le); off += 4; }
            else if (ty === 'uint' || ty === 'uint32') { v = dv.getUint32(off, le); off += 4; }
            else { v = dv.getFloat32(off, le); off += 4; }
            return v;
        };
        for (let i = 0; i < count; i++) {
            const r = {};
            for (const p of props) r[p.name] = rd(p.type);
            positions[i * 3] = r.x; positions[i * 3 + 1] = r.y; positions[i * 3 + 2] = r.z;
            if (colors) { colors[i * 3] = (r.red != null ? r.red : r.r || 0) / 255; colors[i * 3 + 1] = (r.green || 0) / 255; colors[i * 3 + 2] = (r.blue || 0) / 255; }
        }
    } else {
        const toks = new TextDecoder('latin1').decode(bytes.subarray(dataStart)).trim().split(/\s+/);
        let k = 0;
        for (let i = 0; i < count; i++) {
            const r = {};
            for (const p of props) r[p.name] = parseFloat(toks[k++]);
            positions[i * 3] = r.x; positions[i * 3 + 1] = r.y; positions[i * 3 + 2] = r.z;
            if (colors) { colors[i * 3] = (r.red || 0) / 255; colors[i * 3 + 1] = (r.green || 0) / 255; colors[i * 3 + 2] = (r.blue || 0) / 255; }
        }
    }
    return { positions, colors, count, frame };
}

function openNubeViewer(url, title) {
    let win = document.getElementById('nube-window');
    if (!win) {
        win = document.createElement('div');
        win.id = 'nube-window';
        win.style.cssText = 'position:fixed;right:20px;bottom:20px;width:560px;height:60vh;display:flex;' +
            'flex-direction:column;background:var(--bg1);border:1px solid var(--accent,#4fc3f7);border-radius:8px;' +
            'z-index:1250;box-shadow:0 8px 30px rgba(0,0,0,.6);overflow:hidden;';
        const bar = document.createElement('div');
        bar.id = 'nw-bar';
        bar.style.cssText = 'display:flex;align-items:center;gap:8px;padding:8px 10px;background:var(--bg2);cursor:move;flex:0 0 auto;';
        bar.innerHTML = '<i class="fa-solid fa-cubes" style="color:var(--accent)"></i>' +
            '<span id="nw-title" style="font-weight:600;color:var(--text0);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">Gemelo Digital — nube de puntos</span>' +
            '<button id="nw-x" title="Cerrar" style="margin-left:auto;background:none;border:none;color:var(--text2);cursor:pointer;font-size:16px">&times;</button>';
        const ctrl = document.createElement('div');
        ctrl.id = 'nw-ctrl';
        ctrl.style.cssText = 'display:flex;align-items:center;gap:8px;padding:6px 10px;background:var(--bg2);flex:0 0 auto;flex-wrap:wrap;border-bottom:1px solid var(--border);';
        ctrl.innerHTML =
            '<select id="nw-layer" hidden aria-label="Capa de la nube" onchange="nubeOnLayerChange(this.value)" ' +
            'style="background:var(--bg1);color:var(--text0);border:1px solid var(--border);border-radius:5px;padding:3px 6px;font-size:12px">' +
            '<option value="rgb">Color real (RGB)</option></select>' +
            '<button id="nw-map" title="Situar las estaciones de la reconstrucción sobre el mapa" onclick="nubeShowOnMap()" ' +
            'style="background:var(--bg2);color:var(--text0);border:1px solid var(--border);border-radius:5px;padding:3px 8px;font-size:12px;cursor:pointer">' +
            '<i class="fa-solid fa-map-location-dot"></i> Ver en el mapa</button>' +
            '<button id="nw-perfil" title="Consultar las observaciones y los controles necesarios" onclick="nubeOpenProfile()" ' +
            'style="background:var(--bg2);color:var(--text0);border:1px solid var(--border);border-radius:5px;padding:3px 8px;font-size:12px;cursor:pointer">' +
            '<i class="fa-solid fa-chart-line"></i> Inspección civil</button>' +
            '<button id="nw-select-section" disabled onclick="nubeToggleSectionSelection()" aria-pressed="false" ' +
            'style="background:var(--bg2);color:var(--text0);border:1px solid var(--border);border-radius:5px;padding:3px 8px;font-size:12px;cursor:pointer">Elegir sección</button>' +
            '<button id="nw-recorrido" disabled title="Recorrer el tramo desde la posición de la cámara" onclick="nubeToggleRecorrido()" ' +
            'style="background:var(--bg2);color:var(--text0);border:1px solid var(--border);border-radius:5px;padding:3px 8px;font-size:12px;cursor:pointer">' +
            '<i class="fa-solid fa-route"></i> <span>Recorrido</span></button>' +
            '<button type="button" class="f-btn secondary" id="nw-follow-vehicle" disabled aria-pressed="false" onclick="nubeSeguirVehiculo()">Centrar y seguir vehículo</button>' +
            '<div id="nw-legend" style="display:none;align-items:center;gap:6px;margin-left:auto"></div>';
        const body = document.createElement('div');
        body.id = 'nw-body';
        body.style.cssText = 'flex:1 1 auto;position:relative;overflow:hidden;background:var(--bg1);';
        const station = document.createElement('div');
        station.id = 'nw-station';
        station.style.cssText = 'flex:0 1 auto;max-height:29%;overflow:auto;padding:4px 10px;color:var(--text0);font-size:12px;';
        win.appendChild(bar); win.appendChild(ctrl); win.appendChild(station); win.appendChild(body);
        document.body.appendChild(win);
        makeDraggable(win, bar);
        placeWindowRight(win);
        const xb = document.getElementById('nw-x');
        if (xb) xb.addEventListener('click', () => closeWindow(win));
    }
    win.style.display = 'flex';
    win._closed = false;
    win._followVehicle = true;
    win._onClose = () => {
        if (typeof gemCloseProfile === 'function') gemCloseProfile();
        win._selectSection = null; win._selectedSection = null; win._mapStations = null;
        if (document.getElementById('nube-window') === win
                && document.getElementById('study-station-map')?._closed !== false) gemMapHide();
        win._generation = (win._generation || 0) + 1;
        win._mapRequest?.abort();
        nubeCancelarCarga(win.querySelector('#nw-body'));
        if (win.dataset) delete win.dataset.frameTime;
        win.style.display = 'none';
    };
    if (typeof gemCloseProfile === 'function') gemCloseProfile();
    if (document.getElementById('study-station-map')?._closed !== false) gemMapHide();
    win._mapStations = null;
    win._selectedSection = null; win._sectionPicking = true;
    win._selectSection = index => {
        if (win._closed || !Number.isInteger(index) || index < 0) return false;
        const row = win._metrics?.estaciones?.[index];
        if (row?.index !== index || !Number.isFinite(row.station_m)) return false;
        win.querySelector('#nw-body')?._cloudView?.selectSection?.(index);
        win._selectedSection = index;
        gemMapSetSelection(win,index);
        nubeConsultarEstacion(win);
        return true;
    };
    win._fname = decodeURIComponent(url.split('/').pop());
    win._baseUrl = url;
    win._metrics = null;
    if (win.dataset) delete win.dataset.frameTime;
    const station = document.getElementById('nw-station');
    if (station) { station.replaceChildren(); station._estacion = null; }
    win._generation = (win._generation || 0) + 1;
    // Nombre llano en el rótulo (sin «.ply» ni sufijos internos); el fichero, en el title.
    const visible = typeof nubeNombreVisible === 'function' ? nubeNombreVisible(title) : title;
    const titleElement = document.getElementById('nw-title'); if (titleElement) { titleElement.textContent = 'Gemelo Digital · ' + visible; titleElement.title = title; }
    const followVehicle = document.getElementById('nw-follow-vehicle');
    if (followVehicle) { followVehicle.disabled = true; followVehicle.setAttribute('aria-pressed', 'false'); }
    for (const id of ['nw-map','nw-perfil','nw-recorrido','nw-select-section']) { const button = document.getElementById(id); if (button) { button.disabled = true; button.title = 'Consultando los datos disponibles de esta reconstrucción.'; } }
    nubeSyncRecorridoButton();
    const sel = document.getElementById('nw-layer');
    if (sel) {
        [...sel.querySelectorAll('option[data-metric]')].forEach(o => o.remove());
        sel.value = 'rgb';
    }
    const lg = document.getElementById('nw-legend');
    if (lg) lg.style.display = 'none';
    nubeLoadCloud(url);
    nubeFetchMetrics(win._fname);   // calcula/recupera capas en segundo plano
    return win;
}

function nubeCancelarCarga(body) {
    if (!body) return;
    body._cloudGeneration = (body._cloudGeneration || 0) + 1;
    body._cloudAbort?.abort();
    body._cloudAbort = null;
    body._disposeCloud?.();
}

function nubeLoadCloud(url) {
    const body = document.getElementById('nw-body');
    const owner = document.getElementById('nube-window');
    if (!body || !owner) return;
    nubeCancelarCarga(body);
    const generation = body._cloudGeneration;
    const vigente = () => document.getElementById('nw-body') === body && body.isConnected &&
        document.getElementById('nube-window') === owner && !owner._closed &&
        owner.style.display !== 'none' && generation === body._cloudGeneration;
    if (!vigente()) return;
    const controller = new AbortController();
    body._cloudAbort = controller;
    body.innerHTML = '<div style="padding:12px;color:var(--text2)">Cargando nube…</div>';
    ensureThree((err) => {
        if (!vigente()) return;
        if (err) { body.innerHTML = '<div style="padding:12px;color:var(--text0)">No se pudo cargar el visor 3D. <a href="' + url + '" download style="color:var(--accent)">Descargar</a></div>'; return; }
        fetch(url, {signal:controller.signal}).then(r => {
            if (!vigente()) return;
            if (!r.ok) throw new Error('HTTP ' + r.status);
            return r.arrayBuffer();
        }).then(buf => {
            if (!vigente()) return;
            let cloud;
            try { cloud = parsePLY(buf); } catch (e) {
                body.innerHTML = '<div style="padding:12px;color:var(--text0)">No se pudo leer la nube (' + escapeHtml(e.message) + ').</div>'; return;
            }
            renderCloud(body, cloud);
        }).catch(error => { if (vigente() && error.name !== 'AbortError') body.innerHTML = '<div style="padding:12px;color:var(--text0)">No se pudo mostrar la reconstrucción: ' + escapeHtml(error.message) + '.</div>'; })
          .finally(() => {
              if (body._cloudAbort !== controller) return;
              body._cloudAbort = null;
              if (vigente() && typeof refreshStudyReconstruction === 'function') refreshStudyReconstruction();
          });
    });
}

function nubeSyncSectionSelection(owner) {
    const win = owner || document.getElementById('nube-window');
    const view = win?.querySelector('#nw-body')?._cloudView;
    const available = view?.setSections?.(win?._metrics) || 0;
    const button = document.getElementById('nw-select-section');
    if (button) {
        button.disabled = !available;
        button.setAttribute?.('aria-pressed', String(Boolean(available && win._sectionPicking)));
        button.title = available ? 'Pulse sobre la carretera: sección azul y tramo de la reconstrucción en ámbar.'
            : 'No hay secciones situadas en el mismo marco que esta nube.';
    }
    if (available && Number.isInteger(win._selectedSection)) view.selectSection(win._selectedSection);
    return available;
}

function nubeToggleSectionSelection() {
    const win = document.getElementById('nube-window');
    if (!win || document.getElementById('nw-select-section')?.disabled) return;
    win._sectionPicking = !win._sectionPicking;
    document.getElementById('nw-select-section')?.setAttribute('aria-pressed', String(win._sectionPicking));
}

function nubeFetchMetrics(fname) {
    const owner = document.getElementById('nube-window');
    if (owner) owner._metricsPending = true;
    const generation = owner?._generation;
    const sel = document.getElementById('nw-layer');
    if (sel) {
        sel.querySelector?.('#nw-loading')?.remove();
        const opt = document.createElement('option');
        opt.disabled = true; opt.id = 'nw-loading'; opt.textContent = '· consultando capas…';
        sel.appendChild(opt);
    }
    return apiFetch('/api/gemelo-metrics?file=' + encodeURIComponent(fname) + '&cached_only=1')
        // El motivo que da el servidor (frase llana), no el código HTTP.
        .then(r => r.ok ? r.json() : r.json().catch(() => ({})).then(body => { throw new Error(body?.error || 'el servidor no ha respondido.'); }))
        .then(d => {
            const win = document.getElementById('nube-window');
            if (!win || win !== owner || win._generation !== generation || win._fname !== fname) return;
            const s = document.getElementById('nw-layer');
            const ld = document.getElementById('nw-loading'); if (ld) ld.remove();
            if (!s || !d || !d.ok) throw new Error(d?.error || 'La fuente no proporciona capas verificables.');
            win._metrics = d;
            if (Array.isArray(d.estaciones) && d.estaciones.length) win._selectSection?.(0);
            else nubeConsultarEstacion(win);
            if (d.geojson) gemMapPrepare(win,d);
            for (const [id, available, reason] of [['nw-map',Boolean(d.geojson),'Esta reconstrucción no tiene datos georreferenciados.'],['nw-perfil',true,'']]) {
                const button = document.getElementById(id); if (button) { button.disabled = !available; button.title = available ? (id === 'nw-map' ? 'Situar las estaciones de la reconstrucción.' : 'Consultar métodos de medición y controles pendientes.') : reason; }
            }
            nubeAplicarRecorrido(d);
            if (typeof nubeSyncSectionSelection === 'function') nubeSyncSectionSelection(win);
            [...s.querySelectorAll('option[data-metric]')].forEach(o => o.remove());
            s.value = 'rgb';
        })
        .catch(error => {
            if (document.getElementById('nube-window') !== owner || owner?._generation !== generation) return;
            const ld = document.getElementById('nw-loading'); if (ld) ld.textContent = '· capas no disponibles';
            const station = document.getElementById('nw-station');
            if (station) station.textContent = 'No se pudieron consultar los parámetros: ' + error.message;
        }).finally(() => {
            if (!owner || owner._generation !== generation || document.getElementById('nube-window') !== owner) return;
            owner._metricsPending = false;
            if (typeof refreshStudyReconstruction === 'function') refreshStudyReconstruction();
        });
}

function nubeOnLayerChange(layer) {
    const win = document.getElementById('nube-window');
    if (layer === 'rgb' && win) nubeLoadCloud(win._baseUrl);
}

// Sólo geometrías de localización: una capa histórica puede contener además
// propiedades diagnósticas que acabarían visibles en una ficha del mapa.
function nubeShowOnMap(win = document.getElementById('nube-window')) {
    const d = win && win._metrics;
    if (!d) { alert('Aún se están calculando las capas. Inténtalo en unos segundos.'); return; }
    if (!d.geojson) { alert('Esta reconstrucción no está situada con el GPS del vídeo: no se puede llevar al mapa.'); return; }
    const direct = document.getElementById('study-station-map');
    if (direct && direct !== win && direct._closed === false) gemMapHide();
    win._mapRequest?.abort();
    const controller = new AbortController(), generation = win._generation;
    win._mapRequest = controller;
    const current = () => !controller.signal.aborted && win._mapRequest === controller
        && document.getElementById(win.id || 'nube-window') === win && !win._closed
        && generation === win._generation && win._metrics === d
        && (win.id !== 'study-station-map' || win._mapVideo === VIDEO.currentName && win._mapGeneration === VIDEO.loadGeneration);
    return fetch('/media/nubes/' + encodeURIComponent(d.geojson), {signal:controller.signal})
        .then(r => {
            if (!current()) return;
            if (!r.ok) throw new Error('Capa no disponible.');
            return r.json();
        })
        .then(gj => {
            if (!current()) return;
            const locations = (Array.isArray(gj?.features) ? gj.features : []).filter(feature => {
                const xy = feature?.geometry?.coordinates;
                return feature?.geometry?.type === 'Point' && Array.isArray(xy) && xy.length === 2
                    && xy.every(Number.isFinite) && Math.abs(xy[0]) <= 180 && Math.abs(xy[1]) < 85;
            }).map(feature => ({type:'Feature', geometry:feature.geometry, properties:
                Number.isFinite(feature.properties?.s_m) ? {s_m:feature.properties.s_m} : {}}));
            if (!locations.length) { alert('No hay estaciones localizadas.'); return; }
            const feats = new ol.format.GeoJSON().readFeatures({type:'FeatureCollection',features:locations}, {
                featureProjection:'EPSG:3857', dataProjection:'EPSG:4326'
            });
            if (GEM_MAP_LAYER) map.removeLayer(GEM_MAP_LAYER);
            const src = new ol.source.Vector({ features: feats });
            GEM_MAP_LAYER = new ol.layer.Vector({ source: src, zIndex: 60, declutter:true });
            map.addLayer(GEM_MAP_LAYER);
            try { map.getView().fit(src.getExtent(), { padding: [60, 60, 60, 60], maxZoom: 19, duration: 700 }); } catch (e) {}
            if (win.id === 'study-station-map') {
                win._mapStations = gemeloMapStations(d, gj, ll => ol.proj.fromLonLat(ll));
                win._mapVideo = VIDEO.currentName;
                win._mapGeneration = VIDEO.loadGeneration;
            }
            gemMapLegend(d, win);
            if (win.id === 'study-station-map') {
                const first = win._mapStations.findIndex(Boolean);
                if (first >= 0) win._selectSection(first);
            }
        })
        .catch(() => { if (current()) alert('No se pudo cargar la capa georreferenciada.'); })
        .finally(() => { if (win._mapRequest === controller) win._mapRequest = null; });
}

function gemMapLegend(d, owner) {
    let el = document.getElementById('gem-map-legend');
    if (!el) {
        el = document.createElement('div');
        el.id = 'gem-map-legend';
        el.style.cssText = 'position:absolute;left:12px;bottom:28px;z-index:1200;background:var(--bg1);' +
            'border:1px solid var(--border);border-radius:7px;padding:8px 10px;color:var(--text0);font-size:12px;' +
            'box-shadow:0 4px 16px rgba(0,0,0,.5);max-width:240px;';
        const wrap = document.getElementById('map-wrap') || document.getElementById('map') || document.body;
        wrap.appendChild(el);
    }
    el.innerHTML = '<strong>Estaciones de la reconstrucción</strong> ' +
        '<button onclick="gemMapHide()" title="Quitar capa">×</button>' +
        '<p>Situación aproximada a partir de la reconstrucción y la trayectoria GPS de la cámara.</p>' +
        '<div id="gem-map-station" style="max-height:32vh;overflow:auto"></div>';
    el.style.display = 'block';
    el._owner = owner;
    nubeConsultarEstacion(owner);
    nubeRotularEstaciones(owner);
}

function gemMapHide() {
    gemMapClearSelection();
    document.getElementById('nube-window')?._mapRequest?.abort();
    if (GEM_MAP_LAYER) { try { map.removeLayer(GEM_MAP_LAYER); } catch (e) {} GEM_MAP_LAYER = null; }
    const el = document.getElementById('gem-map-legend');
    if (el) { el.style.display = 'none'; el._owner = null; }
    const direct = document.getElementById('study-station-map');
    if (direct) {
        direct._closed = true;
        direct._mapRequest?.abort();
        direct._metricsRequest?.abort();
        direct._estacion = null;
        direct.replaceChildren();
    }
}


// ── Ventana Perfil longitudinal + Sección transversal (SVG, sin dependencias) ──
let GEM_PROFILE = null;

function gemCloseProfile() {
    const owner = document.getElementById('nube-window');
    if (owner) owner._profileRequest = (owner._profileRequest || 0) + 1;
    const profileWindow = document.getElementById('perfil-window');
    if (profileWindow) { profileWindow._closed = true; profileWindow.style.display = 'none'; }
    GEM_PROFILE = null;
}

function nubeOpenProfile(selectedIndex) {
    const owner = document.getElementById('nube-window');
    if (!owner || owner._closed || !owner._metrics) return;
    const rows = owner._metrics.estaciones;
    GEM_PROFILE = Array.isArray(rows) ? rows : [];
    gemEnsureProfileWindow();
    if (Number.isInteger(selectedIndex) && selectedIndex !== owner._selectedSection && owner._selectSection?.(selectedIndex)) return;
    nubeConsultarEstacion(owner);
}

function gemEnsureProfileWindow() {
    let w = document.getElementById('perfil-window');
    if (w) { w.style.display = 'flex'; w._closed = false; return; }
    w = document.createElement('div');
    w.id = 'perfil-window';
    w.style.cssText = 'position:fixed;left:20px;bottom:20px;width:min(620px, calc(100vw - 40px));height:60vh;max-height:calc(100vh - 40px);display:flex;' +
        'flex-direction:column;background:var(--bg1);border:1px solid var(--accent,#4fc3f7);border-radius:8px;' +
        'z-index:1260;box-shadow:0 8px 30px rgba(0,0,0,.6);overflow:hidden;';
    const bar = document.createElement('div');
    bar.id = 'pf-bar';
    bar.style.cssText = 'display:flex;align-items:center;gap:8px;padding:8px 10px;background:var(--bg2);cursor:move;flex:0 0 auto;';
    bar.innerHTML = '<i class="fa-solid fa-chart-line" style="color:var(--accent)"></i>' +
        '<span style="font-weight:600;color:var(--text0)">Inspección civil de la reconstrucción</span>' +
        '<button id="pf-x" title="Cerrar" style="margin-left:auto;background:none;border:none;color:var(--text2);cursor:pointer;font-size:16px">&times;</button>';
    const body = document.createElement('div');
    body.style.cssText = 'flex:1 1 auto;overflow:auto;padding:10px;color:var(--text0);';
    body.innerHTML =
        '<div id="pf-estacion"></div>' +
        '<div id="pf-datos-complementarios"></div>';
    w.appendChild(bar); w.appendChild(body);
    document.body.appendChild(w);
    makeDraggable(w, bar);
    w._onClose = gemCloseProfile;
    document.getElementById('pf-x').addEventListener('click', gemCloseProfile);
}

function gemProfileRender(index, cambiarParametro) {
    const owner = document.getElementById('nube-window');
    if (!owner || owner._closed || !Array.isArray(GEM_PROFILE)) return;
    const station = document.getElementById('pf-estacion');
    const pk = nubePkEstacion(owner, owner._mapStations?.[index]);
    window.DatosTrazado.estacion(station, GEM_PROFILE, index, pk, owner._metrics.ingenieria_civil,
        i => owner._selectSection?.(i) === true, owner._parameter, cambiarParametro);
    window.DatosTrazado.mount(document.getElementById('pf-datos-complementarios'), owner._metrics.ingenieria_civil);
}

// Conserva las fuentes y el alcance de las medidas en el registro de la presentación.
function gemeloAvisoPartes(d, extra) {
    // Texto de medida de los sidecars antiguos, solo si el servidor no manda ninguno.
    const historico = 'Mediciones NO VALIDADAS: escala derivada del GPS sin controles físicos independientes horizontales y verticales. Uso visual y diagnóstico; no usar como medidas técnicas fiables.';
    const limpio = texto => (typeof textoTecnico === 'function' ? textoTecnico(texto) : String(texto ?? '').replace(/\s+/g, ' ').trim());
    const colocacion = String(d?.geometric_quality?.warning || '').trim();
    let medida = String(d?.measurement_warning || '').trim();
    // El servidor antepone el aviso de colocación al de medida: aquí van por separado.
    if (colocacion && medida.startsWith(colocacion)) medida = medida.slice(colocacion.length).trim();
    const partes = [colocacion, d?.nota_coherencia, medida || historico, d?.nota_pendiente, d?.nota_longitud, ...(extra || [])].map(limpio).filter(Boolean);
    return [...new Set(partes)];
}


// ── Modo «Recorrido» (21/10/2026) ──
// Solo con la nube situada con el GPS de la cámara (marco ENU, metros, Z arriba)
// y su trayectoria en la procedencia; en el marco del modelo no hay recorrido.
function nubeStartMapTour(owner) {
    if (typeof VIDEO === 'undefined') return;
    const metrics = owner?._metrics;
    if (metrics?.source_association !== 'verified' || metrics.source_video !== VIDEO.currentName
        || metrics.frame !== 'ENU' || !VIDEO.el || !VIDEO.carFeat) return;
    VIDEO.cloudTour = {owner, metrics, name:VIDEO.currentName, generation:VIDEO.loadGeneration,
        points:VIDEO.points, time:null};
    VIDEO.el.pause();
}

function nubeMapTourTime() {
    const tour = VIDEO.cloudTour;
    if (!tour) return null;
    if (document.getElementById('nube-window') !== tour.owner || tour.owner._closed
        || tour.owner.style.display === 'none' || tour.owner._metrics !== tour.metrics
        || tour.name !== VIDEO.currentName || tour.generation !== VIDEO.loadGeneration || tour.points !== VIDEO.points) {
        delete VIDEO.cloudTour;
        return null;
    }
    return Number.isFinite(tour.time) ? tour.time : null;
}

function nubeUpdateMapTour(owner, time) {
    if (typeof VIDEO === 'undefined' || VIDEO.cloudTour?.owner !== owner) return;
    VIDEO.cloudTour.time = time;
    syncVideoFrame();
}

function nubeStopMapTour(owner) {
    if (typeof VIDEO === 'undefined' || VIDEO.cloudTour?.owner !== owner) return;
    delete VIDEO.cloudTour;
    syncVideoFrame();
}

function nubeRecorridoValido(rec) {
    return Boolean(rec && Array.isArray(rec.puntos_m) && rec.puntos_m.length >= 2);
}

function nubeAplicarRecorrido(d) {
    const view = document.getElementById('nw-body')?._cloudView;
    const available = d?.frame === 'ENU' && nubeRecorridoValido(d?.recorrido);
    if (view && d?.frame && view.frame !== d.frame) view.setFrame(d.frame);
    if (view && available) view.setPath(d.recorrido);
    const button = document.getElementById('nw-recorrido');
    if (button) {
        button.disabled = !available;
        button.title = available
            ? 'Recorrer el tramo a 1,5 m por encima de la cámara, mirando hacia delante. Posición: GPS de la cámara.'
            : 'Esta reconstrucción no está situada con el GPS de la cámara: no tiene recorrido.';
    }
    nubeSyncRecorridoButton();
}

function nubeToggleRecorrido() {
    const view = document.getElementById('nw-body')?._cloudView;
    if (!view || !view.hasPath()) {
        if (typeof showToast === 'function') showToast('La reconstrucción aún se está cargando.');
        return;
    }
    if (view.following()) view.stopPath();
    else {
        const owner = document.getElementById('nube-window');
        if (owner) owner._followVehicle = false;
        view.playPath();
    }
    nubeSyncRecorridoButton();
}

function nubeSyncRecorridoButton() {
    const label = document.getElementById('nw-recorrido')?.querySelector?.('span');
    if (!label) return;
    const view = document.getElementById('nw-body')?._cloudView;
    label.textContent = view?.following?.() ? 'Detener' : 'Recorrido';
}

function nubeSeguirVehiculo() {
    const win = document.getElementById('nube-window');
    if (!win || win._closed || document.getElementById('nw-follow-vehicle')?.disabled) return;
    win._followVehicle = true;
    refreshStudyReconstruction();
}

// ── Visor 3D de la nube (21/10/2026, cámara en órbita) ──
// La cámara gira alrededor de un punto de mira, con la vertical según el marco:
//  · ENU (nube situada con el GPS y la gravedad de la cámara: metros, Z arriba)
//    se ve con Z hacia arriba (pivot.rotation.x = −π/2): este a la derecha y
//    norte hacia el fondo;
//  · marco del modelo (cámara del primer fotograma, Y hacia abajo) se voltea
//    como antes (rotation.x = π).
// Arrastrar gira; botón derecho, central o Mayúsculas + arrastrar desplaza; la
// rueda acerca hasta 0,003·radio; doble clic centra la vista en el punto pulsado.
// API para animarla (grabación), en container._cloudView:
//   orbit(dYaw, dPitch)   radianes; dYaw > 0 lleva la cámara a su derecha y
//                         dPitch > 0 la sube (el arrastre del ratón usa
//                         orbit(−dx·0,01, dy·0,01))
//   zoom(f)               multiplica la distancia al punto de mira (f < 1 acerca)
//   focus([x,y,z], dist?) centra en un punto en coordenadas de la nube
//   followPath(u)         u ∈ [0,1] a lo largo del recorrido de la cámara (solo ENU)
//   playPath(s?) / stopPath() / following() / hasPath() / setPath(rec) /
//   setFrame(marco) / pick(clientX, clientY) / state() / frame
function renderCloud(container, cloud) {
    const ALTURA_RECORRIDO_M = 1.5;   // por encima de la cámara (≈2,8 m sobre la calzada)
    const MIRA_RECORRIDO_M = 12;      // mira a la calzada 12 m por delante
    const ALTURA_CAMARA_M = 1.3;      // solo si la procedencia no da la altura calibrada
    const giroMarco = marco => (marco === 'ENU' ? -Math.PI / 2 : Math.PI);
    container._disposeCloud?.();
    container.innerHTML = '';
    const W = container.clientWidth || 500, H = container.clientHeight || 360;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xeef1f5);
    const camera = new THREE.PerspectiveCamera(60, W / H, 0.01, 1e7);
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setSize(W, H);
    container.appendChild(renderer.domElement);

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(cloud.positions, 3));
    if (cloud.colors) geom.setAttribute('color', new THREE.BufferAttribute(cloud.colors, 3));
    geom.computeBoundingSphere();
    const bs = geom.boundingSphere;
    const radius = bs.radius || 1, center = bs.center;
    const mat = new THREE.PointsMaterial({ size: Math.max(0.01, radius / 400), vertexColors: !!cloud.colors, color: cloud.colors ? 0xffffff : 0x4fc3f7 });
    const points = new THREE.Points(geom, mat);
    const group = new THREE.Group(); group.add(points);
    group.position.set(-center.x, -center.y, -center.z);
    const pivot = new THREE.Group(); pivot.add(group); scene.add(pivot);

    const owner = container.closest ? container.closest('#nube-window') : null;
    let frame = cloud.frame || owner?._metrics?.frame || 'modelo';
    let angle = 0, path = null, anim = null, autoFit = true;
    const cam = { target: [0, 0, 0], yaw: 0, pitch: 0.3, dist: radius * 2.2 || 5 };
    const minDist = radius * 0.003, maxDist = radius * 20;
    const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
    // Coordenadas de la nube → escena (centrada y girada según el marco), y vuelta.
    const toScene = p => {
        const x = p[0] - center.x, y = p[1] - center.y, z = p[2] - center.z, c = Math.cos(angle), s = Math.sin(angle);
        return [x, y * c - z * s, y * s + z * c];
    };
    const fromScene = q => {
        const c = Math.cos(angle), s = Math.sin(angle);
        return [q[0] + center.x, q[1] * c + q[2] * s + center.y, -q[1] * s + q[2] * c + center.z];
    };

    function applyView() {
        cam.pitch = clamp(cam.pitch, -1.55, 1.55);
        cam.dist = clamp(cam.dist, minDist, maxDist);
        const cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch), t = cam.target;
        camera.position.set(t[0] + cam.dist * cp * Math.sin(cam.yaw), t[1] + cam.dist * sp, t[2] + cam.dist * cp * Math.cos(cam.yaw));
        camera.near = Math.max(radius * 1e-6, cam.dist * 0.002);
        camera.far = cam.dist + 2 * radius + Math.hypot(t[0], t[1], t[2]);
        camera.updateProjectionMatrix();
        camera.lookAt(t[0], t[1], t[2]);
        // Punto grande de lejos (se ve el tramo entero) y del orden de la malla de
        // fusión de cerca (nube anclada: vóxel de 5 cm).
        mat.size = Math.max(frame === 'ENU' ? 0.06 : radius * 1e-4, Math.min(radius / 400, cam.dist * 0.004));
    }
    // Orientación horizontal dominante, usando todos los puntos, incluidos los
    // extremos. Sólo orienta la cámara: no transforma ni filtra la geometría.
    const P = cloud.positions;
    let sx = 0, sy = 0, sxx = 0, sxy = 0, syy = 0;
    const count = P.length / 3;
    for (let i = 0; i < P.length; i += 3) {
        const x = P[i] - center.x, y = P[i + 1] - center.y;
        sx += x; sy += y; sxx += x * x; sxy += x * y; syy += y * y;
    }
    const heading = count ? -0.5 * Math.atan2(2 * (sxy - sx * sy / count),
        sxx - sx * sx / count - syy + sy * sy / count) : 0;

    function fitView() {
        const aspect = (container.clientWidth || W) / (container.clientHeight || H);
        // Un corredor largo aprovecha la diagonal del visor sin quedar visto
        // de canto. El marco del modelo conserva su orientación anterior.
        cam.pitch = frame === 'ENU' ? Math.PI / 3 : 0.3;
        cam.yaw = frame === 'ENU' ? -heading - Math.atan(1 / (aspect * Math.sin(cam.pitch))) : 0;
        const cy = Math.cos(cam.yaw), sy = Math.sin(cam.yaw), cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
        const right = [cy, 0, -sy], up = [-sp * sy, cp, -sp * cy], back = [cp * sy, sp, cp * cy];
        const c = Math.cos(angle), s = Math.sin(angle);
        const tanY = Math.tan(Math.PI / 6) * 0.9, tanX = tanY * aspect;
        let xplus = -Infinity, xminus = Infinity, yplus = -Infinity, yminus = Infinity, zmin = Infinity, zmax = -Infinity;
        // Límites en los ejes de la cámara, con todos los puntos reales.
        const project = i => {
            const x = P[i] - center.x, y = P[i + 1] - center.y, z = P[i + 2] - center.z;
            const qy = y * c - z * s, qz = y * s + z * c;
            return [x * right[0] + qz * right[2], x * up[0] + qy * up[1] + qz * up[2],
                    x * back[0] + qy * back[1] + qz * back[2]];
        };
        for (let i = 0; i < P.length; i += 3) {
            const [x, y, z] = project(i);
            xplus = Math.max(xplus, x + tanX * z); xminus = Math.min(xminus, x - tanX * z);
            yplus = Math.max(yplus, y + tanY * z); yminus = Math.min(yminus, y - tanY * z);
            zmin = Math.min(zmin, z); zmax = Math.max(zmax, z);
        }
        if (!count) return;
        const mx = (xplus + xminus) / 2, my = (yplus + yminus) / 2, mz = (zmin + zmax) / 2;
        cam.target = right.map((v, i) => v * mx + up[i] * my + back[i] * mz);
        // Las dos desigualdades del frustum fijan centro y distancia a la vez:
        // x ± tan(FOV/2)·z. Así ambos extremos caben, incluso con distinta
        // profundidad, y queda un margen del 10 % sin recortar ningún punto.
        cam.dist = Math.max((xplus - xminus) / (2 * tanX), (yplus - yminus) / (2 * tanY),
            zmax + radius * 0.02, mz + minDist) - mz;
    }
    function resetView() {
        angle = giroMarco(frame);
        pivot.rotation.x = angle;
        autoFit = true;
        fitView();
        applyView();
    }
    function orbit(dYaw, dPitch) {
        autoFit = false;
        cam.yaw += Number(dYaw) || 0; cam.pitch += Number(dPitch) || 0;
        applyView();
    }
    function zoom(f) {
        autoFit = false;
        if (Number(f) > 0) cam.dist *= Number(f);
        applyView();
        return cam.dist;
    }
    function pan(dx, dy) {
        autoFit = false;
        const k = 2 * cam.dist * Math.tan(Math.PI / 6) / (container.clientHeight || H);
        const cy = Math.cos(cam.yaw), sy = Math.sin(cam.yaw), cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
        const right = [cy, 0, -sy], up = [-sp * sy, cp, -sp * cy];
        cam.target = cam.target.map((v, i) => v - right[i] * dx * k + up[i] * dy * k);
        applyView();
    }
    function focus(xyz, dist) {
        if (!xyz || xyz.length !== 3) return false;
        const p = [Number(xyz[0]), Number(xyz[1]), Number(xyz[2])];
        if (!p.every(Number.isFinite)) return false;
        autoFit = false;
        cam.target = toScene(p);
        if (Number(dist) > 0) cam.dist = Number(dist);
        applyView();
        return true;
    }
    // Punto de la nube bajo el cursor (coordenadas de la nube) o null.
    function pick(clientX, clientY) {
        if (!THREE.Raycaster || !THREE.Vector2) return null;
        const canvas = renderer.domElement, rect = canvas.getBoundingClientRect();
        if (!rect.width || !rect.height) return null;
        const ray = new THREE.Raycaster();
        const pixel = 2 * cam.dist * Math.tan(Math.PI / 6) / rect.height;
        ray.params.Points.threshold = Math.max(mat.size * 0.5, pixel * 4);
        scene.updateMatrixWorld(); camera.updateMatrixWorld();
        ray.setFromCamera(new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1), camera);
        const hit = ray.intersectObject(points, false)[0];
        if (!hit || hit.index == null) return null;
        const i = hit.index * 3, P = cloud.positions;
        return [P[i], P[i + 1], P[i + 2]];
    }

    let selectionStations = [], selectionObjects = [], selectionLabel = null;
    function clearSectionHighlight() {
        for (const object of selectionObjects) {
            group.remove?.(object); object.geometry?.dispose(); object.material?.dispose();
        }
        selectionObjects = [];
        selectionLabel?.remove(); selectionLabel = null;
    }
    function setSections(metrics) {
        selectionStations = typeof gemeloSelectionStations === 'function' ? gemeloSelectionStations(metrics, frame) : [];
        return selectionStations.filter(Boolean).length;
    }
    function selectSection(index) {
        const row = Number.isInteger(index) ? selectionStations[index] : null;
        clearSectionHighlight();
        if (!row || !THREE.Line || !THREE.LineBasicMaterial) return false;
        const addLine = (coordinates, color) => {
            const geometry = new THREE.BufferGeometry();
            geometry.setAttribute('position',new THREE.BufferAttribute(new Float32Array(coordinates.flat()),3));
            const material = new THREE.LineBasicMaterial({color,depthTest:false,depthWrite:false});
            const line = new THREE.Line(geometry,material);line.renderOrder = 20;
            group.add(line);selectionObjects.push(line);
        };
        row.support.forEach(segment=>addLine(segment,0xffb020));
        row.sections.forEach(segment=>addLine(segment,0x009fe3));
        const dots = new THREE.BufferGeometry();
        dots.setAttribute('position',new THREE.BufferAttribute(new Float32Array(row.sections.length ? row.sections.flat().flat() : row.center),3));
        const material = new THREE.PointsMaterial({color:0x009fe3,size:5,sizeAttenuation:false,depthTest:false,depthWrite:false});
        const marker = new THREE.Points(dots,material);marker.renderOrder = 21;group.add(marker);selectionObjects.push(marker);
        if (row.support.length) {
            const geometry = new THREE.BufferGeometry();
            geometry.setAttribute('position',new THREE.BufferAttribute(new Float32Array(row.support.flat().flat()),3));
            const material = new THREE.PointsMaterial({color:0xffb020,size:3,sizeAttenuation:false,depthTest:false,depthWrite:false});
            const dots = new THREE.Points(geometry,material);dots.renderOrder = 20;group.add(dots);selectionObjects.push(dots);
        }
        if (typeof document !== 'undefined' && document.createElement) {
            selectionLabel = document.createElement('div'); selectionLabel.id = 'nw-selection-label';
            selectionLabel.style.cssText = 'position:absolute;left:8px;bottom:8px;background:var(--bg1);color:var(--text0);padding:6px 9px;border:1px solid var(--accent);border-radius:5px;font-size:12px;pointer-events:none';
            selectionLabel.textContent = (row.sections.length ? 'Sección ' : 'Estación ')+(row.index + 1)
                +(!row.sections.length ? ' · Sin sección transversal' : '')
                +(row.support.length ? ' · Entorno seleccionado en ámbar' : '');
            selectionLabel.title = (row.sections.length ? 'Azul: sección elegida.' : 'Azul: estación; no hay corte transversal publicado.')
                +' Ámbar: entorno de la estación en la reconstrucción.';
            container.appendChild(selectionLabel);
        }
        return true;
    }
    function pickProjectedSection(clientX, clientY) {
        const rect=renderer.domElement.getBoundingClientRect();
        if (!rect.width || !rect.height) return null;
        scene.updateMatrixWorld();camera.updateMatrixWorld();
        const project = p => {
            const xyz=toScene(p),q=new THREE.Vector3(xyz[0],xyz[1],xyz[2]).project(camera);
            if (![q.x,q.y,q.z].every(Number.isFinite) || q.z < -1 || q.z > 1 || Math.abs(q.x)>1 || Math.abs(q.y)>1) return null;
            return [rect.left+(q.x+1)*rect.width/2,rect.top+(1-q.y)*rect.height/2,q.z];
        };
        return gemeloSelectionProjected(selectionStations,project,[clientX,clientY],9);
    }

    // Recorrido: trayectoria de la cámara en las mismas coordenadas que la nube.
    function setPath(rec) {
        stopPath();
        const pts = (rec && Array.isArray(rec.puntos_m) ? rec.puntos_m : [])
            .filter(p => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite));
        path = null;
        if (pts.length < 2) return false;
        const cum = [0];
        for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]));
        const length = cum[cum.length - 1];
        if (!(length > 0)) return false;
        const t = Array.isArray(rec.t_s) && rec.t_s.length === pts.length && pts.length === rec.puntos_m.length
            && rec.t_s.every((value, i) => Number.isFinite(value) && (i === 0 || value >= rec.t_s[i - 1])) ? rec.t_s : null;
        path = { pts, cum, length, times:t, duration: t ? t[t.length - 1] - t[0] : null,
                 cameraHeight: Number.isFinite(rec.altura_camara_m) && rec.altura_camara_m > 0 ? rec.altura_camara_m : ALTURA_CAMARA_M };
        return true;
    }
    function pointAt(s) {
        const { pts, cum, length } = path;
        let i = 0;
        if (s >= length) i = pts.length - 2;
        else if (s > 0) {
            let lo = 0, hi = cum.length - 1;
            while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (cum[mid] <= s) lo = mid; else hi = mid; }
            i = lo;
        }
        const f = (s - cum[i]) / ((cum[i + 1] - cum[i]) || 1);   // > 1 al final: prolonga el último tramo
        return pts[i].map((v, k) => v + (pts[i + 1][k] - v) * f);
    }
    function followPath(u) {
        if (!path || frame !== 'ENU') return false;
        autoFit = false;
        const s = clamp(Number(u) || 0, 0, 1) * path.length;
        const eye = pointAt(s); eye[2] += ALTURA_RECORRIDO_M;
        const look = pointAt(s + MIRA_RECORRIDO_M); look[2] -= path.cameraHeight;
        const E = toScene(eye), T = toScene(look);
        const d = [E[0] - T[0], E[1] - T[1], E[2] - T[2]], dist = Math.hypot(d[0], d[1], d[2]) || 1;
        cam.target = T; cam.dist = dist;
        cam.pitch = Math.asin(clamp(d[1] / dist, -1, 1)); cam.yaw = Math.atan2(d[0], d[2]);
        applyView();
        if (anim && path.times && typeof nubeUpdateMapTour === 'function') {
            let i = 0;
            while (i < path.cum.length - 2 && path.cum[i + 1] <= s) i++;
            const ratio = (s - path.cum[i]) / ((path.cum[i + 1] - path.cum[i]) || 1);
            nubeUpdateMapTour(owner, path.times[i] + (path.times[i + 1] - path.times[i]) * ratio);
        }
        return true;
    }
    function playPath(seconds) {
        if (!path || frame !== 'ENU') return false;
        if (path.times && typeof nubeStartMapTour === 'function') nubeStartMapTour(owner);
        const duration = Number(seconds) > 0 ? Number(seconds) : Math.max(8, (path.duration || 60) / 3);
        anim = { t0: Date.now(), ms: duration * 1000 };
        followPath(0);
        return true;
    }
    function followTime(time, moveCamera = true) {
        if (!path?.times || frame !== 'ENU' || !Number.isFinite(time)) return false;
        const times = path.times;
        if (time < times[0] || time > times[times.length - 1]) return false;
        let lo = 0, hi = times.length - 1;
        while (hi - lo > 1) {
            const mid = (lo + hi) >> 1;
            if (times[mid] <= time) lo = mid; else hi = mid;
        }
        const span = times[hi] - times[lo];
        if (span > 2 && time !== times[lo] && time !== times[hi]) return false;
        if (!moveCamera) return true;
        const fraction = span > 0 ? (time - times[lo]) / span : 0;
        const distance = path.cum[lo] + fraction * (path.cum[hi] - path.cum[lo]);
        if (anim) stopPath();
        return followPath(distance / path.length);
    }
    function stopPath() {
        if (typeof nubeStopMapTour === 'function') nubeStopMapTour(owner);
        if (!anim) return;
        anim = null;
        if (typeof nubeSyncRecorridoButton === 'function') nubeSyncRecorridoButton();
    }

    camera.up.set(0, 1, 0);
    resetView();
    if (frame === 'ENU' && owner?._metrics?.recorrido) setPath(owner._metrics.recorrido);

    const canvas = renderer.domElement;
    function manualCamera() {
        stopPath();
        if (owner && owner._followVehicle !== false) {
            owner._followVehicle = false;
            if (typeof refreshStudyReconstruction === 'function') refreshStudyReconstruction();
        }
    }
    let dragging = null, px = 0, py = 0, selectionStart = null, selectionMoved = false;
    canvas.style.cursor = 'grab';
    canvas.title = 'Arrastrar: girar · Botón derecho o Mayúsculas + arrastrar: desplazar · Rueda: acercar o alejar · Doble clic: centrar en ese punto';
    canvas.addEventListener('contextmenu', e => e.preventDefault());
    canvas.addEventListener('pointerdown', e => {
        stopPath();
        selectionStart = e.button === 0 && !e.shiftKey ? [e.clientX,e.clientY] : null;
        selectionMoved = false;
        dragging = (e.button === 1 || e.button === 2 || e.shiftKey) ? 'pan' : 'orbit';
        px = e.clientX; py = e.clientY;
        canvas.style.cursor = dragging === 'pan' ? 'move' : 'grabbing';
    });
    const pointerUp = e => {
        const choose = selectionStart && !selectionMoved && e?.target === canvas && owner?._sectionPicking;
        dragging = null; canvas.style.cursor = 'grab'; selectionStart = null;
        if (choose && typeof gemeloSelectionNearest === 'function') {
            const projected = typeof THREE.Vector3 === 'function' && typeof THREE.Vector3.prototype.project === 'function'
                && typeof gemeloSelectionProjected === 'function';
            // Un miss de proyección es un miss: no saltar al primer punto de toda
            // la nube. El raycast queda para entornos antiguos sin proyección.
            const index = projected ? pickProjectedSection(e.clientX,e.clientY)
                : gemeloSelectionNearest(selectionStations,pick(e.clientX,e.clientY));
            if (index !== null) owner?._selectSection?.(index);
        }
    };
    window.addEventListener('pointerup', pointerUp);
    const pointerMove = e => {
        if (!dragging) return;
        if (selectionStart && Math.hypot(e.clientX-selectionStart[0],e.clientY-selectionStart[1]) > 5) selectionMoved = true;
        const dx = e.clientX - px, dy = e.clientY - py;
        if (!dx && !dy) return;
        manualCamera();
        px = e.clientX; py = e.clientY;
        if (dragging === 'pan') pan(dx, dy); else orbit(-dx * 0.01, dy * 0.01);
    };
    window.addEventListener('pointermove', pointerMove);
    canvas.addEventListener('wheel', e => {
        e.preventDefault();
        manualCamera();
        zoom(e.deltaY > 0 ? 1.1 : 0.9);
    }, { passive: false });
    canvas.addEventListener('dblclick', e => {
        const p = pick(e.clientX, e.clientY);
        if (!p) return;
        manualCamera();
        focus(p, Math.min(cam.dist, Math.max(radius * 0.05, minDist * 4)));
    });

    let raf, observer, disposed = false;
    container._disposeCloud = () => {
        if (disposed) return;
        disposed = true;
        stopPath();
        cancelAnimationFrame(raf);
        observer?.disconnect();
        clearSectionHighlight();selectionStations = [];
        window.removeEventListener('pointerup',pointerUp);
        window.removeEventListener('pointermove',pointerMove);
        geom.dispose(); mat.dispose(); renderer.dispose();
        container._disposeCloud = null;
        container._cloudView = null;
        if (anim) { anim = null; if (typeof nubeSyncRecorridoButton === 'function') nubeSyncRecorridoButton(); }
    };
    container._cloudView = {
        get frame() { return frame; },
        orbit, zoom, focus, followPath, followTime, playPath, stopPath, pick,
        following: () => !!anim,
        hasPath: () => !!path && frame === 'ENU',
        setPath,
        setSections,selectSection,
        setFrame: next => { stopPath();frame = next || 'modelo'; resetView();clearSectionHighlight();setSections(owner?._metrics);return frame; },
        state: () => ({ frame, target: fromScene(cam.target), yaw: cam.yaw, pitch: cam.pitch, dist: cam.dist,
                        minDist, following: !!anim, recorrido: !!path, automaticFit: autoFit }),
    };
    if (owner && typeof nubeSyncSectionSelection === 'function') nubeSyncSectionSelection(owner);
    function loop() {
        if (disposed) return;
        if (!container.isConnected || container.closest('#nube-window')?.style.display === 'none') { container._disposeCloud(); return; }
        if (anim) {
            const u = (Date.now() - anim.t0) / anim.ms;
            followPath(Math.min(1, u));
            if (u >= 1) stopPath();
        }
        renderer.render(scene, camera); raf = requestAnimationFrame(loop);
    }
    if (window.ResizeObserver) {
        try { observer = new ResizeObserver(() => {
            const w = container.clientWidth, h = container.clientHeight;
            if (!w || !h) return;
            camera.aspect = w / h;
            if (autoFit) fitView();
            applyView(); renderer.setSize(w, h);
        }); observer.observe(container); } catch (e) {}
    }
    loop();
}

// ── Transcripción automática en vivo (SSE) ──
async function startAutoTranscription(filename, lang, options) {
    if (isStudyReadOnly()) return {error:'Consulta de resultados: no se inicia una transcripción nueva; se muestra la guardada.'};
    options = options || {};
    const generation = VIDEO.loadGeneration;
    const changed = () => options.isCancelled?.() || VIDEO.currentName !== filename || VIDEO.loadGeneration !== generation;
    if (changed()) return {cancelled:true, error:'Análisis cancelado.'};
    if (TRANSCRIPT.pending || TRANSCRIPT.es || TRANSCRIPT.live) return {error:'Ya hay una transcripción en curso. Espera a que termine o cancela el análisis.'};
    const keepSaved = TRANSCRIPT.savedFor?.name === filename && TRANSCRIPT.savedFor.generation === generation;
    if (!keepSaved) resetTranscript();
    return new Promise(resolve => {
        const win = document.getElementById('transcript-window');
        win.style.display = 'flex';
        document.getElementById('tw-title').textContent = 'Transcripción';
        if (!keepSaved) document.getElementById('tw-list').innerHTML = '<div class="tr-empty">Esperando audio…</div>';
        setTwState('<span class="tw-dot"></span> iniciando…');
        TRANSCRIPT.live = true;
        const controller = new AbortController();
        let es = null, settled = false, finishing = false;
        const job = {cancel:() => settle({cancelled:true})};
        TRANSCRIPT.pending = job;
        win._onClose = job.cancel;
        const current = () => !settled && TRANSCRIPT.pending === job && !changed();
        const cleanup = () => {
            es?.close();
            controller.abort();
            if (TRANSCRIPT.es === es) TRANSCRIPT.es = null;
            if (TRANSCRIPT.pending === job) { TRANSCRIPT.pending = null; TRANSCRIPT.live = false; }
            if (win._onClose === job.cancel) win._onClose = null;
        };
        const settle = msg => {
            if (settled) return;
            if (msg?.cancelled && TRANSCRIPT.pending === job && VIDEO.currentName === filename && VIDEO.loadGeneration === generation) {
                setTwState(keepSaved ? 'Intento cancelado. Se conserva la transcripción guardada.' : 'Transcripción cancelada.');
                if (!keepSaved) document.getElementById('tw-list').textContent = 'Transcripción cancelada.';
            }
            settled = true; cleanup(); resolve(msg || {});
        };
        const fail = text => {
            if (!current()) { settle({cancelled:true}); return; }
            if (keepSaved) {
                setTwState('Falló el intento. Se conserva la transcripción guardada.');
                const status = document.getElementById('transcript-status');
                if (status) { status.style.display = 'block'; status.textContent = text; }
            } else {
                setTwState('error');
                flagTranscriptError(text);
            }
            settle({error:text});
        };
        options.onStart?.(job);
        const finish = async msg => {
            if (finishing) return;
            finishing = true; es.close();
            if (msg.completed === false) { fail('La transcripción no terminó correctamente.'); return; }
            try {
                const response = await fetch('/api/transcript-cache?file=' + encodeURIComponent(filename), {cache:'no-store',signal:controller.signal});
                if (!current()) { settle({cancelled:true}); return; }
                const data = await response.json();
                if (!current()) { settle({cancelled:true}); return; }
                if (!response.ok || data.ok !== true || data.cached !== true || !Array.isArray(data.segments) ||
                    data.segments.some(seg => !seg || !Number.isFinite(seg.t) || seg.t < 0 || typeof seg.text !== 'string' || !seg.text.trim())) {
                    throw new Error('No se pudo confirmar la transcripción guardada de este vídeo.');
                }
                const segments = data.segments.slice().sort((a,b) => a.t-b.t);
                cleanup();
                // La publicación validada sustituye texto, palabras clave y geometrías.
                resetTranscript({name:filename, generation});
                segments.forEach(addLiveSegment);
                const result = {...msg, completed:true, empty:segments.length === 0, count:segments.length};
                finishTranscription(result);
                settle(result);
            } catch (error) { fail(error.message || 'No se pudo consultar la transcripción guardada.'); }
        };
        (async () => {
            try {
                const streamUrl = await authorizedUrl(`/api/transcribe-stream?file=${encodeURIComponent(filename)}&lang=${encodeURIComponent(lang||'es')}`);
                if (!current()) { settle({cancelled:true}); return; }
                es = new EventSource(streamUrl); TRANSCRIPT.es = es;
                es.onmessage = ev => {
                    if (!current()) { settle({cancelled:true}); return; }
                    if (finishing) return;
                    let msg; try { msg = JSON.parse(ev.data); } catch { return; }
                    if (msg.status === 'loading_model') setTwState('<span class="tw-dot"></span> preparando la transcripción…');
                    else if (msg.status === 'extracting_audio') setTwState('<span class="tw-dot"></span> extrayendo audio…');
                    else if (msg.status === 'transcribing' || msg.seg) setTwState('<span class="tw-dot"></span> transcribiendo…');
                    else if (msg.status === 'cached') setTwState('transcripción ya guardada');
                    else if (msg.error) fail(msg.error);
                    else if (msg.done) void finish(msg);
                };
                es.onerror = () => { if (!finishing) fail('Conexión interrumpida; no se confirmó la transcripción.'); };
            } catch (error) { fail(error.message); }
        })();
    });
}

async function cargarTranscripcionGuardada(name, openWindow = false) {
    if (!name) { showToast('Carga primero un vídeo del proyecto.',3000); return; }
    const generation = VIDEO.loadGeneration;
    const points = VIDEO.points;
    const current = () => VIDEO.currentName === name && VIDEO.loadGeneration === generation && VIDEO.points === points;
    const status = document.getElementById('transcript-status');
    try {
        const response = await fetch('/api/transcript-cache?file=' + encodeURIComponent(name),{cache:'no-store'});
        const data = await response.json();
        if (!current()) return;
        if (typeof TRANSCRIPT !== 'undefined' && (TRANSCRIPT.live || TRANSCRIPT.es)) return;
        if (status) status.style.display = 'block';
        if (!response.ok || data.ok !== true) {
            if (status) status.textContent = data.error || 'No hay transcripción guardada y validada para este vídeo. No se ha iniciado ningún análisis.';
            if (openWindow) showToast(data.error || 'No hay transcripción guardada y validada.',3500);
            return;
        }
        if (data.cached !== true || !Array.isArray(data.segments) ||
                data.segments.some(seg => !seg || !Number.isFinite(seg.t) || seg.t < 0 || typeof seg.text !== 'string' || !seg.text.trim())) {
            throw new Error('El archivo de transcripción contiene datos inválidos.');
        }
        const segments = data.segments.slice().sort((a,b) => a.t-b.t);
        resetTranscript({name, generation});
        segments.forEach(addLiveSegment);
        const crudo = data.message || (segments.length ? `${segments.length} fragmentos de transcripción guardados.` : 'Sin texto reconocido en la transcripción guardada; no acredita ausencia física de voz.');
        const message = typeof textoTecnico === 'function' ? textoTecnico(crudo) : crudo;
        const avisos = typeof avisosTecnicos === 'function' ? avisosTecnicos(data.warnings) : (data.warnings || []);
        if (status) status.textContent = 'Transcripción automática ya guardada; no se ha repetido. ' + message + (avisos.length ? ' Avisos: ' + avisos.join(' ') : '');
        if (segments.length) {
            finishTranscription({cached:true});
            const win = document.getElementById('transcript-window'); if (win) win.style.display = 'flex';
        } else {
            setTwState('Transcripción guardada: sin texto reconocido');
            const list = document.getElementById('tw-list'); if (list) list.textContent = message;
            if (openWindow) { const viewer = document.getElementById('transcript-window'); if (viewer) viewer.style.display = 'flex'; }
        }
    } catch (error) {
        if (!current()) return;
        if (status) { status.style.display = 'block'; status.textContent = 'No se pudo consultar la transcripción guardada: ' + error.message; }
    }
}

function flagTranscriptError(text) {
    const list = document.getElementById('tw-list');
    list.innerHTML = `<div class="tr-empty"><i class="fa-solid fa-triangle-exclamation" style="color:var(--warning)"></i><br>${escapeHtml(text)}</div>`;
}

function addLiveSegment(seg) {
    const list = document.getElementById('tw-list');
    if (list.querySelector('.tr-empty')) list.innerHTML = '';

    const item = { t: seg.t, text: seg.text, c: null };
    item.c = videoTrackPosition(seg.t + VIDEO.offset);
    const idx = TRANSCRIPT.segments.push(item) - 1;
    updateKeywords(seg.text, seg.t);

    // marker
    if (item.c) {
        const f = new ol.Feature({ geometry: new ol.geom.Point(item.c) });
        f.set('segIndex', idx);
        TRANSCRIPT.layer.getSource().addFeature(f);
    }
    // Agrupar el texto en bloques de 10 segundos
    const bucket = Math.floor(seg.t / 10) * 10;
    if (bucket !== TRANSCRIPT._bucket) {
        TRANSCRIPT._bucket = bucket;
        const mm = String(Math.floor(bucket/60)).padStart(2,'0');
        const ss = String(Math.floor(bucket%60)).padStart(2,'0');
        const pkb = item.c ? pkLabel(item.c) : null;
        const div = document.createElement('div');
        div.className = 'tr-item' + (item.c ? '' : ' no-gps');
        div.dataset.idx = idx;
        div.innerHTML = `<span class="tr-time">${escapeHtml(mm + ':' + ss + (pkb ? ' · ' + pkb : ''))}</span><span class="tr-text"></span>`;
        div.onclick = () => gotoSegment(idx);
        list.appendChild(div);
        TRANSCRIPT._bucketEl = div.querySelector('.tr-text');
    }
    if (TRANSCRIPT._bucketEl) {
        const prev = TRANSCRIPT._bucketEl.textContent;
        TRANSCRIPT._bucketEl.textContent = prev ? (prev + ' ' + seg.text) : seg.text;
    }
    if (list.lastChild) list.lastChild.scrollIntoView({ block:'nearest' });
}

function finishTranscription(msg) {
    TRANSCRIPT.live = false;
    if (TRANSCRIPT.es) { TRANSCRIPT.es.close(); TRANSCRIPT.es = null; }
    const n = TRANSCRIPT.segments.length;
    if (!n && msg.empty) { setTwState('sin texto reconocido'); flagTranscriptError('No se ha reconocido texto utilizable; no acredita ausencia física de voz.'); return; }
    setTwState(`<i class="fa-solid fa-check" style="color:var(--success)"></i> ${n} ${n === 1 ? 'frase' : 'frases'}${msg.cached ? ' (ya guardadas)' : ''}`);
}

function styleSpeech(feature) {
    const active = feature.get('segIndex') === TRANSCRIPT.current;
    return new ol.style.Style({
        image: new ol.style.Circle({
            radius: active ? 10 : 7,
            fill: new ol.style.Fill({ color: active ? '#ffeb3b' : '#4fc3f7cc' }),
            stroke: new ol.style.Stroke({ color: active ? '#1a1a1a' : '#1f6f9c', width: 2 })
        }),
        text: new ol.style.Text({
            text: '', font: '900 9px "Font Awesome 6 Free"',  // comment icon
            fill: new ol.style.Fill({ color: active ? '#1a1a1a' : '#0f1923' })
        })
    });
}

function parseTimecodeToSeconds(tc) {
    // admite [MM:SS] o [HH:MM:SS]
    const parts = tc.split(':').map(Number);
    if (parts.some(isNaN)) return null;
    if (parts.length === 2) return parts[0]*60 + parts[1];
    if (parts.length === 3) return parts[0]*3600 + parts[1]*60 + parts[2];
    return null;
}

async function onTranscriptSelected(file) {
    if (!file) return;
    const status = document.getElementById('transcript-status');
    status.style.display = 'block';
    resetTranscript();
    let text = '';
    try { text = await file.text(); }
    catch { status.innerHTML = '<i class="fa-solid fa-circle-xmark" style="color:var(--danger)"></i> No se pudo leer el fichero.'; return; }

    const segs = [];
    text.split(/\r?\n/).forEach(line => {
        const m = line.match(/^\s*\[(\d{1,2}:\d{2}(?::\d{2})?)\]\s*(.+)$/);
        if (m) {
            const t = parseTimecodeToSeconds(m[1]);
            if (t != null) segs.push({ t, text: m[2].trim(), c: null });
        }
    });

    if (!segs.length) {
        status.innerHTML = '<i class="fa-solid fa-circle-info" style="color:var(--warning)"></i> El fichero no tiene líneas con formato <code>[MM:SS] texto</code>.';
        return;
    }
    segs.sort((a, b) => a.t - b.t);

    // Correlación con el trayecto (si hay GPS cargado)
    let located = 0;
    segs.forEach(s => {
        s.c = videoTrackPosition(s.t + VIDEO.offset);
        if (s.c) located++;
    });

    TRANSCRIPT.segments = segs;
    renderTranscript();
    syncSubtitle();

    status.innerHTML = `<i class="fa-solid fa-circle-check" style="color:var(--success)"></i> ${segs.length} frase(s) cargadas` +
        (located ? ` · ${located} situadas en el trayecto` : ' · sin trayecto GPS para situarlas (solo subtítulos)');
}

function renderTranscript() {
    // Markers
    const src = TRANSCRIPT.layer.getSource();
    src.clear();
    TRANSCRIPT.segments.forEach((s, i) => {
        if (!s.c) return;
        const f = new ol.Feature({ geometry: new ol.geom.Point(s.c) });
        f.set('segIndex', i);
        src.addFeature(f);
    });

    // NO abrir la ventana aquí: renderTranscript() también se ejecuta al cargar
    // el trayecto (hitos/relocate). La ventana solo se abre desde el botón
    // "Generar Transcripción" (startAutoTranscription). Aquí solo refrescamos
    // los marcadores del mapa y el contenido si la ventana ya está abierta.
    const list = document.getElementById('tw-list');
    list.innerHTML = '';
    KW.freq = {}; KW.firstT = {};
    let curBucket = null, curEl = null;
    TRANSCRIPT.segments.forEach((s, i) => {
        updateKeywords(s.text, s.t);
        const bucket = Math.floor(s.t / 10) * 10;
        if (bucket !== curBucket) {
            curBucket = bucket;
            const mm = String(Math.floor(bucket/60)).padStart(2,'0');
            const ss = String(Math.floor(bucket%60)).padStart(2,'0');
            const pkb = s.c ? pkLabel(s.c) : null;
            const div = document.createElement('div');
            div.className = 'tr-item' + (s.c ? '' : ' no-gps');
            div.dataset.idx = i;
            div.innerHTML = `<span class="tr-time">${escapeHtml(mm + ':' + ss + (pkb ? ' · ' + pkb : ''))}</span><span class="tr-text"></span>`;
            div.onclick = () => gotoSegment(i);
            list.appendChild(div);
            curEl = div.querySelector('.tr-text');
        }
        if (curEl) { const p = curEl.textContent; curEl.textContent = p ? (p + ' ' + s.text) : s.text; }
    });
}

function escapeHtml(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

function gotoSegment(idx) {
    const s = TRANSCRIPT.segments[idx];
    if (!s) return;
    TRANSCRIPT.current = idx;
    // Saltar el vídeo a ese momento y CONTINUAR reproduciendo desde ahí
    // (antes solo movía el playhead y el vídeo se quedaba parado).
    if (VIDEO.el && isFinite(VIDEO.el.duration)) {
        VIDEO.el.currentTime = Math.max(0, Math.min(VIDEO.el.duration, s.t));
        const _p = VIDEO.el.play();
        if (_p && _p.catch) _p.catch(() => {});  // ignora bloqueo de autoplay
    }
    if (s.c) map.getView().animate({ center: s.c, duration: 400 });
    TRANSCRIPT.layer.changed();
    highlightTranscriptItem(idx);
    syncSubtitle();
}

function highlightTranscriptItem(idx) {
    document.querySelectorAll('.tr-item').forEach(el => {
        el.classList.toggle('active', Number(el.dataset.idx) === idx);
    });
    const active = document.querySelector(`.tr-item[data-idx="${idx}"]`);
    active?.scrollIntoView({ block:'nearest' });
}

function currentSegmentIndex(tc) {
    const segs = TRANSCRIPT.segments;
    let idx = -1;
    for (let i = 0; i < segs.length; i++) {
        if (segs[i].t <= tc) idx = i; else break;
    }
    return idx;
}

function syncSubtitle() {
    if (!TRANSCRIPT.segments.length || !VIDEO.el) return;
    const tc = VIDEO.el.currentTime || 0;
    const idx = currentSegmentIndex(tc);
    // Los subtítulos NO se muestran sobre el vídeo: la transcripción va en la
    // ventana lateral. Aquí solo resaltamos la frase actual en esa ventana.
    // (La locución del técnico sí usa #vp-subtitle: locucion.js lo gobierna.)
    const sub = document.getElementById('vp-subtitle');
    if (sub && !(typeof locucionSubtituloActivo === 'function' && locucionSubtituloActivo())) sub.classList.remove('show');

    if (idx !== TRANSCRIPT.current && idx >= 0) {
        TRANSCRIPT.current = idx;
        if (TRANSCRIPT.layer) TRANSCRIPT.layer.changed();
        highlightTranscriptItem(idx);
    }
}

// ── Abrir una nube ya construida (sin reconstruir) ──
// Nombre legible del fichero de una reconstrucción (21/10/2026): sin extensión
// ni marcas internas de cálculo; la fecha, como fecha. El valor de la opción
// sigue siendo el nombre exacto del fichero.
function nubeNombreVisible(name) {
    return String(name || '').replace(/\.ply$/i, '')
        .replace(/(^|[_-])(?:c2w|w2c|cpu|gpu)(?=[_-]|$)/gi, '$1')
        .replace(/(^|_)modelo(?=_|$)/gi, '$1reconstrucción')
        .replace(/(^|_)NO_VALIDAD[OA](?=_|$)/g, '$1(sin validar)')
        .replace(/(^|_)(20\d{2})(\d{2})(\d{2})(?=_|$)/g, '$1$4/$3/$2')
        .replace(/_+/g, ' ').replace(/\s{2,}/g, ' ').replace(/[\s_-]+$/, '').trim() || String(name || '');
}

function resetStudyCloud() {
    const visibilityPanel = document.getElementById('study-visibility-panel');
    if (visibilityPanel) { visibilityPanel.hidden = true; visibilityPanel.open = false; }
    document.getElementById('study-visibility')?.replaceChildren();
    document.getElementById('pnoa-reference-window')?._closePnoa?.();
    APP_STATE.cloudRequest = (APP_STATE.cloudRequest || 0) + 1;
    APP_STATE.studyCloud = null;
    const button = document.getElementById('btn-open-nube');
    if (button) button.disabled = true;
    const stationButton = document.getElementById('btn-station-map');
    if (stationButton) stationButton.disabled = true;
    const status = document.getElementById('nube-status');
    if (status) status.textContent = 'Carga un vídeo para consultar su reconstrucción.';
    // Una nube abierta pertenece al estudio anterior; invalidar también sus cargas pendientes.
    const viewer = document.getElementById('nube-window');
    if (viewer && typeof closeWindow === 'function') closeWindow(viewer);
    if (typeof gemMapHide === 'function') gemMapHide();
    if (typeof closeWindow === 'function') closeWindow(document.getElementById('perfil-window'));
}

async function loadNubeOptions() {
    const button = document.getElementById('btn-open-nube');
    const status = document.getElementById('nube-status');
    if (!button || !status) return;
    const video = VIDEO.currentName, generation = VIDEO.loadGeneration;
    const visibilityPanel = document.getElementById('study-visibility-panel');
    if (visibilityPanel) {
        visibilityPanel.hidden = !video;
        if (video) {
            if (typeof window !== 'undefined' && window.VisibilidadTrazado)
                window.VisibilidadTrazado.mount(document.getElementById('study-visibility'), JSON.stringify([video, generation]));
        } else document.getElementById('study-visibility')?.replaceChildren();
    }
    const request = APP_STATE.cloudRequest = (APP_STATE.cloudRequest || 0) + 1;
    APP_STATE.studyCloud = null;
    button.disabled = true;
    const stationButton = document.getElementById('btn-station-map');
    if (stationButton) stationButton.disabled = true;
    if (document.getElementById('study-station-map')?._closed === false) gemMapHide();
    status.textContent = video ? 'Consultando reconstrucción…' : 'Carga un vídeo para consultar su reconstrucción.';
    if (!video) return;
    const obsolete = () => request !== APP_STATE.cloudRequest || video !== VIDEO.currentName || generation !== VIDEO.loadGeneration;
    try {
        const data = await fetchJson('/api/nubes-list?file=' + encodeURIComponent(video));
        if (obsolete()) return;
        const verified = (Array.isArray(data.cases) ? data.cases : []).filter(item =>
            item.association === 'verified' && item.source_video === video && data.nubes?.includes(item.file) &&
            typeof item.file === 'string' && /^[^\\/]+\.ply$/i.test(item.file));
        if (verified.length !== 1) {
            status.textContent = 'Sin gemelo digital verificado para este vídeo.';
            return;
        }
        APP_STATE.studyCloud = {...verified[0], video, generation};
        button.disabled = false;
        if (stationButton) stationButton.disabled = false;
        status.textContent = 'Del vídeo cargado · medidas sin validación topográfica.';
    } catch (error) {
        if (!obsolete()) status.textContent = 'No se pudo consultar la reconstrucción. Pulsa Actualizar para reintentar.';
    }
}

async function openStudyStationMap() {
    const owner = document.getElementById('study-station-map'), cloud = APP_STATE.studyCloud;
    if (!owner || !cloud || cloud.video !== VIDEO.currentName || cloud.generation !== VIDEO.loadGeneration) return;
    gemMapHide();
    const request = new AbortController();
    owner._metricsRequest = request;
    owner._generation = (owner._generation || 0) + 1;
    owner._closed = false;
    owner._sectionPicking = true;
    owner._parameter = 'todos';
    owner._mapVideo = cloud.video;
    owner._mapGeneration = cloud.generation;
    owner._metrics = owner._mapStations = owner._selectedSection = null;
    owner.textContent = 'Consultando estaciones…';
    const current = () => !request.signal.aborted && !owner._closed && cloud === APP_STATE.studyCloud
        && cloud.video === VIDEO.currentName && cloud.generation === VIDEO.loadGeneration;
    try {
        const response = await apiFetch('/api/gemelo-metrics?file=' + encodeURIComponent(cloud.file) + '&cached_only=1',
            {signal:request.signal});
        if (!current()) return;
        if (!response.ok) throw new Error('No se pudo consultar la reconstrucción.');
        const data = await response.json();
        if (!current()) return;
        if (!data.ok || data.source_association !== 'verified' || data.source_video !== cloud.video || !data.geojson
                || !Array.isArray(data.estaciones) || !data.estaciones.length) throw new Error('Sin estaciones verificadas para este vídeo.');
        owner._metrics = data;
        owner._selectSection = index => {
            if (!current() || !owner._mapStations?.[index]) return false;
            owner._selectedSection = index;
            gemMapSetSelection(owner,index);
            nubeConsultarEstacion(owner);
            return true;
        };
        owner.replaceChildren();
        activateTool('identify');
        await nubeShowOnMap(owner);
        if (current() && !owner._mapStations?.some(Boolean)) {
            owner.textContent = 'Sin estaciones situadas en el mapa para este vídeo.';
        }
    } catch (error) {
        if (current()) owner.textContent = error.message;
    }
}

function openNubeExistente() {
    const cloud = APP_STATE.studyCloud;
    if (!cloud || cloud.video !== VIDEO.currentName || cloud.generation !== VIDEO.loadGeneration) {
        showToast('No hay un gemelo digital verificado para este vídeo.', 3500);
        return;
    }
    const win = openNubeViewer('/media/nubes/' + encodeURIComponent(cloud.file), cloud.file);
    if (win) {
        win._studyVideoName = cloud.video;
        win._studyVideoGeneration = cloud.generation;
    }
}
document.addEventListener('DOMContentLoaded', loadNubeOptions);

function refreshStudyAudioControl() {
    const button = document.getElementById('study-export-audio');
    if (button) button.disabled = !VIDEO.currentName || APP_STATE.audioSelectionPending || Boolean(APP_STATE.audioExport);
}

document.addEventListener('change', event => {
    const control = event.target;
    if (control.id !== 'media-video-select' && control.id !== 'study-audio-source') return;
    const pending = control.id === 'media-video-select'
        ? Boolean(VIDEO.currentName && control.value !== encodeURIComponent(VIDEO.currentName))
        : APP_STATE.audioSelectionPending;
    resetStudyAudioExport(pending);
    refreshStudyAudioControl();
});

function resetStudyAudioExport(pendingSelection = false) {
    APP_STATE.audioSelectionPending = pendingSelection;
    APP_STATE.audioExport?.controller.abort();
    APP_STATE.audioExport = null;
    const status = document.getElementById('study-audio-status');
    if (status) status.textContent = pendingSelection ? 'Selecciona el vídeo y pulsa «Cargar» para exportar su audio.' : '';
}

async function exportStudyAudio() {
    const video = VIDEO.currentName, generation = VIDEO.loadGeneration;
    const source = document.getElementById('study-audio-source')?.value;
    if (!video || APP_STATE.audioSelectionPending || APP_STATE.audioExport || !['video','locucion'].includes(source)) return;
    const run = {controller:new AbortController()};
    APP_STATE.audioExport = run;
    const status = document.getElementById('study-audio-status');
    const obsolete = () => APP_STATE.audioExport !== run || VIDEO.currentName !== video || VIDEO.loadGeneration !== generation;
    refreshStudyAudioControl();
    if (status) status.textContent = 'Preparando MP3…';
    const timer = setTimeout(() => run.controller.abort(), 180000);
    try {
        const response = await apiFetch('/api/audio-export?' + new URLSearchParams({file:video,source,format:'mp3'}), {signal:run.controller.signal});
        if (obsolete()) return;
        if (!response.ok) {
            const body = await response.json().catch(() => ({}));
            throw new Error(body.error || 'No se pudo exportar el audio.');
        }
        if (!/^audio\/mpeg(?:;|$)/i.test(response.headers.get('Content-Type') || '')) throw new Error('La respuesta no contiene un MP3.');
        const blob = await response.blob();
        const header = new Uint8Array(await blob.slice(0,3).arrayBuffer());
        const mp3 = header.length === 3 && ((header[0] === 73 && header[1] === 68 && header[2] === 51) || (header[0] === 255 && (header[1] & 224) === 224));
        if (!mp3) throw new Error('El archivo recibido no es un MP3 válido.');
        if (obsolete()) return;
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = video.replace(/\.[^.]+$/, '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_') + '-' + source + '.mp3';
        try { link.click(); } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
        if (status) status.textContent = 'MP3 preparado para descargar.';
    } catch (error) {
        if (!obsolete() && status) {
            if (error.name === 'AbortError') status.textContent = 'Se agotó el tiempo. Puedes reintentar la exportación.';
            else if (error instanceof TypeError) status.textContent = 'Se interrumpió la descarga. Vuelve a exportar el audio.';
            else status.textContent = error.message;
        }
    } finally {
        clearTimeout(timer);
        if (APP_STATE.audioExport === run) { APP_STATE.audioExport = null; refreshStudyAudioControl(); }
    }
}


// ── Reiniciar estudio: cierra las ventanas de la pestaña Estudio y limpia lo analizado ──
function reiniciarEstudio() {
    if (!confirm('\u00bfReiniciar el estudio?\nSe cerrar\u00e1n las ventanas de an\u00e1lisis y se limpiar\u00e1 lo cargado en pantalla.')) return;
    if (typeof resetStudyAnalysis === 'function') resetStudyAnalysis();
    // 1) abortar streams en curso (detecci\u00f3n, transcripci\u00f3n, gemelo)
    cancelVideoSignDetection();
    [typeof SIGNS !== 'undefined' ? SIGNS : null,
     typeof TRANSCRIPT !== 'undefined' ? TRANSCRIPT : null].forEach(o => {
        try { if (o && o.es) { o.es.close(); o.es = null; } } catch (e) {}
    });
    // 2) cerrar ventanas creadas din\u00e1micamente (abortando su proceso/stream)
    if (typeof cancelGemeloGeneration === 'function') cancelGemeloGeneration();
    ['nube-window', 'perfil-window', 'report-window', 'gemelo-progress-window', 'signs-window'].forEach(id => {
        const el = document.getElementById(id);
        if (!el) return;
        closeWindow(el);
        try { if (el._stream && el._stream.close) el._stream.close(); } catch (e) {}
        el.remove();
    });
    // 3) ventanas fijas de la interfaz
    try { if (typeof closeVideoPlayer === 'function') closeVideoPlayer(); } catch (e) {}
    clearPhotos();
    ['transcript-window'].forEach(id => {
        const el = document.getElementById(id); if (el) el.style.display = 'none';
    });
    // 4) limpiar overlays, capas y estado de an\u00e1lisis
    try { SIGNS_VID.items = []; resetSignOverlay(); } catch (e) {}
    try { SIGNS.layer && SIGNS.layer.getSource().clear(); } catch (e) {}
    // Sin señales en la capa, ni leyenda ni recuentos que las reintroduzcan.
    try { SIGNS.feats = []; SIGNS.stack = new Map(); hideSignLegend(); } catch (e) {}
    resetStudyVisionLayers(true);
    document.querySelectorAll('#tab-video .lgroup-hdr').forEach(header => toggleGroup(header, false));
    document.querySelectorAll('#tab-video details').forEach(el => { el.open = false; });
    try { gemMapHide(); } catch (e) {}
    try { if (typeof resetTranscript === 'function') resetTranscript(); } catch (e) {}
    try { GEM_PROFILE = null; } catch (e) {}
    // 5) aviso
    const st = document.getElementById('video-status');
    if (st) { st.style.display = 'block'; st.innerHTML = '<i class="fa-solid fa-rotate-left"></i> Estudio reiniciado.'; }
}

// ═══════════════════════════════════════════════════════════════════════
// Estado de los servicios en Complementos.
// Consulta /api/estado-servicios al cargar y cada 30 s. Una luz apagada es
// información ("Ollama no está arrancado"), no un error de la plataforma.
// ═══════════════════════════════════════════════════════════════════════
async function actualizarLuces() {
    // 21/10/2026 (lenguaje para técnicos): el `title` lleva una frase llana y
    // el diagnóstico técnico del servidor (por qué está apagada y qué ruta se
    // ha mirado) va en `data-detalle`, fuera de la vista pero en la página para
    // quien tenga que arreglarlo.
    const pinta = (id, on, texto, titulo, detalle) => {
        const el = document.getElementById(id);
        if (!el) return;
        const p = el.querySelector('.punto'), b = el.querySelector('b');
        if (p) { p.classList.toggle('on', !!on); p.classList.toggle('off', !on); }
        if (b) b.textContent = texto;
        el.title = titulo || '';
        if (el.dataset) el.dataset.detalle = detalle || '';
    };
    const puerto = window.location.port || (window.location.protocol === 'https:' ? '443' : '80');
    pinta('luzGis', true, 'activo', 'Mapa y datos de la plataforma disponibles.', `Servidor GIS local en ${window.location.origin} (puerto ${puerto})`);
    const estado = (on, si, no) => on ? si : no;
    try {
        const r = await fetch('/api/estado-servicios', { cache: 'no-store' });
        const e = await r.json();
        const d = e.detalle || {};
        if (!r.ok) throw new Error('No se pudo comprobar el estado de los servicios.');
        pinta('luzIa', e.ia, estado(e.ia, 'disponible', 'no disponible'),
            estado(e.ia, 'Asistente de redacción disponible (opcional).', 'Asistente de redacción no disponible (opcional).')
                + ' Los informes técnicos no lo necesitan.', [d.ia, e.modelo_ia ? 'Modelo: ' + e.modelo_ia : ''].filter(Boolean).join(' · '));
        pinta('luzInformes', e.informes === true, e.informes === true ? 'disponibles' : 'sin confirmar',
            e.informes === true ? 'Informe técnico con las evidencias del recorrido disponible.' : 'No se ha podido confirmar el informe técnico.', d.informes);
        pinta('luzWhisper', e.whisper, estado(e.whisper, 'disponible', 'no disponible'),
            estado(e.whisper, 'Transcripción automática del audio disponible.', 'Transcripción automática no disponible en este equipo.'), d.whisper);
        pinta('luzGemelo', e.gemelo, estado(e.gemelo, 'disponible', 'no disponible'),
            estado(e.gemelo, 'Cálculo de reconstrucciones 3D disponible.', 'Cálculo de reconstrucciones 3D no disponible en este equipo; '
                + 'las ya calculadas se pueden abrir.'), d.gemelo);
    } catch (err) {
        const m = 'No se ha podido comprobar el estado de los servicios.';
        const detalle = 'El servidor GIS no responde a /api/estado-servicios: ' + (err?.message || err);
        pinta('luzGis', false, 'sin respuesta', m, detalle);
        pinta('luzInformes', false, '?', m, detalle);
        pinta('luzIa', false, '?', m, detalle); pinta('luzWhisper', false, '?', m, detalle); pinta('luzGemelo', false, '?', m, detalle);
    }
}
document.addEventListener('DOMContentLoaded', () => {
    actualizarLuces();
    setInterval(actualizarLuces, 30000);
});
