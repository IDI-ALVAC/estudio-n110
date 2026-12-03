'use strict';
// ═══════════════════════════════════════════════════════════════════════
// Contención y balizamiento (21/10/2026): dos capas del mapa, sus leyendas,
// el desplegable de tipo y los recuadros de Visión Artificial sobre el vídeo.
//
// Un mismo dominio VA (contencion_balizamiento) y un mismo peso, dos normas
// (balizamiento OC 06/2023, contención OC 35/2014). La capa sale del GRUPO de
// la clase que manda el servidor (vision_bridge.CONTENTION_GROUPS →
// observations[].group); aquí no se reparte nada por intuición: sin grupo, o
// 'sin_asignar' (BO, POR), no hay capa.
//
// - Contención: detecciones de la misma fuente, clase y LADO EN IMAGEN con
//   como mucho una muestra analizada perdida forman una agrupación visual.
//   Los históricos sin índice de muestreo conservan la tolerancia temporal.
//   LineString sobre las posiciones de la CÁMARA. No es longitud medida de
//   barrera: no se dan metros. Un tramo de un solo fotograma es una marca corta.
// - Balizamiento: una chincheta SVG por detección y fotograma muestreado, color
//   por tipo, con un desplegable HTML PROPIO en su leyenda (el desplegable
//   nativo del navegador, abierto, no sale en las capturas de la grabación).
// - Recuadros del modelo en su fotograma; seguimiento visual únicamente en
//   los intervalos PTS acreditados por el nodo VA (vision-tracking.js).
//   Nunca se anticipan observaciones ni se interpolan huecos o pérdidas.
//
// Honestidad del dato: propuestas automáticas sin revisar, estado NO EVALUADO,
// posición = GPS de la cámara, BA es «Barrera metálica (sin confirmar)» (el peso
// se entrenó antes de separar el hormigón, BH: no se afirma el material),
// umbral de confianza = el del análisis (0,25 en N-110), recuentos por
// fotograma muestreado (no son número de elementos).
//
// HTML generado desde JS: SOLO var(--…) (tokens --va-* en :root de index.html).
// ol.style resuelve los tokens con getComputedStyle. Sin colores hex aquí.
//
// Enganches en gis-core.js (todos con typeof): loadVisionResults →
// buildContencionBalizamientoLayer, applyVisionFilters → vaTipoOculto y
// syncContencionBalizamiento, clearVisionResults → resetContencionBalizamiento,
// onMapClick → showContencionTramo (rama feature.get('va_tramo')),
// syncSignOverlay → syncVisionOverlay, resetSignOverlay → resetVisionOverlay.
// La ficha es la de detection-view.js (showDetectionEvidence con opciones).
//
// Ids estables (grabación): leyendas #map-legend-contencion y
// #map-legend-balizamiento; desplegable #va-balizamiento-tipo (botón,
// aria-expanded), lista #va-balizamiento-opciones con
// #va-balizamiento-opcion-<código> (data-tipo, aria-disabled si no hay
// detecciones); recuadros en #vision-overlay > .va-cb-caja[data-id].
// ═══════════════════════════════════════════════════════════════════════
const VA_CB = {filtro:'', abierto:false, tramos:new Map(), fuentes:[], colores:new Map(), iconos:new Map(),
    estilos:new Map(), escuchaDocumento:false, fusion:null};

const VA_CB_DOMINIO = 'contencion_balizamiento';
const VA_CB_CATEGORIAS = ['contencion', 'balizamiento'];
// Color por TIPO (clase del modelo). Solo clases que tiene el peso promovido;
// lo que el servidor no liste en groups[].classes no se ofrece en la leyenda.
// 21/10/2026 (lenguaje para técnicos): BA se rotula «Barrera metálica (sin
// confirmar)»; la salvedad es la misma de antes (el detector se entrenó antes
// de separar la barrera de hormigón y no afirma el material), dicha sin jerga.
const VA_CB_TIPOS = {
    BA:{token:'--va-barrera-metalica', rotulo:'Barrera metálica (sin confirmar)',
        nota:'La detección automática no distingue bionda, triple onda ni barrera de hormigón: el material está sin confirmar.'},
    PR:{token:'--va-pretil'}, IPN:{token:'--va-poste'}, PS:{token:'--va-poste'}, CP:{token:'--va-terminal'},
    HI:{token:'--va-hito-arista'}, HB:{token:'--va-hito-barrera'}, CF:{token:'--va-captafaro'},
    BZ:{token:'--va-baliza'}, PD:{token:'--va-panel'},
};
const VA_CB_TOKEN_OTRO = '--ia';
const VA_CB_GRUPOS = {contencion:'Contención', balizamiento:'Balizamiento', sin_asignar:'Sin grupo normativo asignado'};
const VA_CB_OTRAS_CATEGORIAS = {firmes:'Firmes', marcas_viales:'Marcas viales', senales:'Señales'};
// Igual que las demás capas VA: encima del recorrido (95-98) y de los tramos de
// firme (97), debajo de las señales (101).
const VA_CB_ZINDEX = 100;
// Separación SOLO gráfica hacia el lado en imagen (no es la posición del objeto).
// Se fija a escala de referencia: el zoom y el mosaico no mueven su anclaje.
const VA_CB_LADO_PX = {linea:12, chincheta:28};
const VA_CB_RES_REFERENCIA = 0.5;
// Icono de balizamiento: círculo de 14 px (antes chincheta de 24×32 que tapaba la línea).
const VA_CB_ICONO_PX = 14;
// Por debajo de z16 (≈ 2,4 m/px) la chincheta se reduce a un punto.
const VA_CB_RES_CHINCHETA = 2.4;

function vaCbEscape(value) {
    return String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'})[ch]);
}

// Coma decimal, como el resto de leyendas.
function vaCbNum(value, decimales) {
    const number = Number(value);
    if (value === null || value === undefined || value === '' || !Number.isFinite(number)) return '—';
    return number.toFixed(decimales === undefined ? 2 : decimales).replace('.', ',');
}

function vaCbEsDominio(domain) {
    const value = String(domain || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    return /contencion|balizamiento/.test(value);
}

// Código de clase: «BA - Barrera» → «BA».
function vaCbCodigo(item) {
    const value = item && typeof item === 'object' ? item.class_name : item;
    return String(value ?? '').split(' - ', 1)[0].trim();
}

// Lado EN IMAGEN por el centro de la caja: mismo criterio que
// detection_evidence.lateral_image (nunca lado del carril ni distancia al eje).
function vaCbLadoImagen(bbox) {
    if (!Array.isArray(bbox) || bbox.length !== 4) return null;
    const x = Number(bbox[0]), w = Number(bbox[2]);
    if (!Number.isFinite(x) || !Number.isFinite(w)) return null;
    const centro = x + w / 2;
    return centro < 0.45 ? 'izquierda' : centro > 0.55 ? 'derecha' : 'centro';
}

function vaCbCategoria(item) {
    if (!item) return null;
    if (typeof visionCategory === 'function') return visionCategory(item.domain, item);
    return VA_CB_CATEGORIAS.includes(item.group) ? item.group : null;
}

function vaCbDominioHistorico() {
    const observaciones = (typeof VISION !== 'undefined' ? VISION.observations || [] : [])
        .filter(item => vaCbEsDominio(item.domain));
    const ids = new Set(observaciones.map(item => item.source).filter(Boolean));
    const fuentes = (Array.isArray(VA_CB.fuentes) ? VA_CB.fuentes : []).filter(source => source &&
        (ids.has(source.id) || vaCbEsDominio(source.model_provenance?.domain) || String(source.id || '').includes(VA_CB_DOMINIO)));
    if (!fuentes.some(source => source.model_provenance?.historical === true)) return null;
    // Con resultados históricos incompletos o incompatibles, sólo se ofrecen
    // clases observadas. El catálogo actual no acredita qué podía detectar ese vídeo.
    const indeterminado = {id:VA_CB_DOMINIO, groups:[]};
    const codigos = values => Array.isArray(values) && values.every(value => typeof value === 'string' && value.trim() === value && value)
        && new Set(values).size === values.length;
    if ([...ids].some(id => !fuentes.some(source => source.id === id))) return indeterminado;
    const modelos = [];
    for (const fuente of fuentes) {
        const modelo = fuente.model_provenance;
        if (modelo?.historical !== true || modelo.inference_allowed !== false || !vaCbEsDominio(modelo.domain)
                || !codigos(modelo.classes) || !modelo.classes.length || !Array.isArray(modelo.groups) || !modelo.groups.length) return indeterminado;
        const grupos = modelo.groups;
        if (new Set(grupos.map(grupo => grupo?.id)).size !== grupos.length || grupos.some(grupo => !grupo
                || !['contencion','balizamiento','sin_asignar'].includes(grupo.id)
                || !codigos(grupo.classes) || !codigos(grupo.not_in_model)
                || grupo.classes.some(codigo => !modelo.classes.includes(codigo))
                || grupo.not_in_model.some(codigo => modelo.classes.includes(codigo)))) return indeterminado;
        const asignadas = grupos.flatMap(grupo => grupo.classes);
        if (new Set(asignadas).size !== asignadas.length || modelo.classes.some(codigo => !asignadas.includes(codigo))) return indeterminado;
        if (observaciones.some(item => item.source === fuente.id && !modelo.classes.includes(vaCbCodigo(item)))) return indeterminado;
        modelos.push(modelo);
    }
    const firma = modelo => JSON.stringify({classes:[...modelo.classes].sort(), groups:modelo.groups.map(grupo =>
        ({id:grupo.id, classes:[...grupo.classes].sort(), not_in_model:[...grupo.not_in_model].sort()})).sort((a,b) => a.id.localeCompare(b.id))});
    if (modelos.some(modelo => firma(modelo) !== firma(modelos[0]))) return indeterminado;
    return {id:VA_CB_DOMINIO, groups:modelos[0].groups};
}

function vaCbDominioCatalogo() {
    const historico = vaCbDominioHistorico();
    if (historico) return historico;
    const domains = typeof VISION !== 'undefined' ? VISION.capabilities?.domains : null;
    return Array.isArray(domains) ? domains.find(domain => domain && domain.id === VA_CB_DOMINIO) || null : null;
}

function vaCbGrupoCatalogo(grupo) {
    const groups = vaCbDominioCatalogo()?.groups;
    return Array.isArray(groups) ? groups.find(item => item && item.id === grupo) || null : null;
}

// Nombre en pantalla de un código: observación > grupos > catálogo del dominio.
function vaCbEtiquetaCodigo(codigo) {
    const observations = typeof VISION !== 'undefined' ? VISION.observations || [] : [];
    const observed = observations.find(item => vaCbCodigo(item) === codigo && item.class_label);
    if (observed) return String(observed.class_label);
    for (const grupo of ['contencion', 'balizamiento', 'sin_asignar']) {
        const label = vaCbGrupoCatalogo(grupo)?.class_labels?.[codigo];
        if (label) return String(label);
    }
    return String(vaCbDominioCatalogo()?.class_labels?.[codigo] || codigo);
}

// Rótulo del tipo. BA va siempre como «Barrera metálica (sin confirmar)».
function vaCbRotulo(item) {
    const codigo = vaCbCodigo(item);
    if (VA_CB_TIPOS[codigo]?.rotulo && vaCbEsDominio(item?.domain ?? VA_CB_DOMINIO)) return VA_CB_TIPOS[codigo].rotulo;
    const label = item && typeof item === 'object' ? item.class_label : null;
    return String(label || (codigo ? vaCbEtiquetaCodigo(codigo) : '') || 'Detección');
}

function vaCbToken(item) {
    const codigo = vaCbCodigo(item);
    const dominio = item && typeof item === 'object' ? item.domain : VA_CB_DOMINIO;
    return vaCbEsDominio(dominio ?? VA_CB_DOMINIO) && VA_CB_TIPOS[codigo] ? VA_CB_TIPOS[codigo].token : VA_CB_TOKEN_OTRO;
}

// «Contención» / «Balizamiento» / «Sin grupo normativo decidido» o la capa
// de las demás detecciones VA (Firmes, Marcas viales, Señales).
function vaCbGrupoEtiqueta(item) {
    if (!item) return '';
    if (vaCbEsDominio(item.domain)) return VA_CB_GRUPOS[item.group] || VA_CB_GRUPOS[vaCbCategoria(item)] || 'Sin grupo asignado';
    const categoria = vaCbCategoria(item);
    return VA_CB_OTRAS_CATEGORIAS[categoria] || '';
}

// Clases del PESO para un grupo ([{codigo, etiqueta}]); sin catálogo, las observadas.
function vaCbClasesModelo(grupo) {
    const info = vaCbGrupoCatalogo(grupo);
    if (info && Array.isArray(info.classes)) return info.classes.map(codigo => ({codigo:String(codigo), etiqueta:String(info.class_labels?.[codigo] || vaCbEtiquetaCodigo(codigo))}));
    const observations = typeof VISION !== 'undefined' ? VISION.observations || [] : [];
    const codigos = [...new Set(observations.filter(item => vaCbEsDominio(item.domain) && vaCbCategoria(item) === grupo).map(vaCbCodigo).filter(Boolean))];
    return codigos.map(codigo => ({codigo, etiqueta:vaCbEtiquetaCodigo(codigo)}));
}

// Clases del catálogo que el peso NO tiene (BH, HV): «no detectable con el modelo actual».
function vaCbNoEnModelo(grupo) {
    const info = vaCbGrupoCatalogo(grupo);
    return Array.isArray(info?.not_in_model) ? info.not_in_model.map(codigo => ({codigo:String(codigo), etiqueta:String(info.class_labels?.[codigo] || codigo)})) : [];
}

// Parámetros del análisis (sources[].parameters) de la fuente de una
// observación (por su `source` exacto; sin `source`, la del dominio).
function vaCbParametros(item) {
    const fuentes = Array.isArray(VA_CB.fuentes) ? VA_CB.fuentes : [];
    const fuente = item && item.source
        ? fuentes.find(source => source && source.id === item.source)
        : fuentes.find(source => source && String(source.id || '').includes(VA_CB_DOMINIO));
    const parameters = fuente?.parameters;
    return parameters && typeof parameters === 'object' ? parameters : null;
}

function vaCbTiempo(item) {
    const value = item?.t;
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

function vaCbFuenteId(item) {
    const value = item?.source;
    return typeof value === 'string' && value.length && value.trim() === value ? value : null;
}

// El ordinal pertenece al análisis de la fuente, no al número de detecciones.
// También cuenta los fotogramas analizados en los que no hubo ninguna caja.
function vaCbIndiceMuestra(item) {
    const fuente = (VA_CB.fuentes || []).find(source => source?.id === vaCbFuenteId(item));
    const tabla = fuente?.sample_frames;
    if (tabla === undefined && item?.sample_index === undefined) return {declarado:false, indice:null};
    const indice = item?.sample_index;
    if (tabla?.schema_version !== 1 || !Array.isArray(tabla.samples) || !Number.isInteger(indice)
            || indice < 0 || indice >= tabla.samples.length) return {declarado:true, indice:null};
    const muestra = tabla.samples[indice];
    const t = vaCbTiempo(item);
    if (!muestra || t === null || muestra.t !== t || !Number.isInteger(item.frame)
            || muestra.frame !== item.frame) return {declarado:true, indice:null};
    return {declarado:true, indice};
}

function vaCbMuestrasConsecutivas(anterior, actual) {
    const a = vaCbIndiceMuestra(anterior), b = vaCbIndiceMuestra(actual);
    if (a.declarado || b.declarado) {
        return a.indice !== null && b.indice !== null && b.indice >= a.indice && b.indice - a.indice <= 2;
    }
    return vaCbTiempo(actual) - vaCbTiempo(anterior) <= vaCbHueco(actual).segundos + 1e-9;
}

function vaCbPositivo(value) {
    const number = Number(value);
    return value !== null && value !== undefined && value !== '' && Number.isFinite(number) && number > 0 ? number : null;
}

function vaCbSourceFps(item) {
    return vaCbPositivo(item?.source_fps) || vaCbPositivo(vaCbParametros(item)?.source_fps);
}

function vaCbFps(item) {
    return vaCbPositivo(vaCbParametros(item)?.fps);
}

// Tolerancia visual de históricos sin índice de muestreo. No acredita cuántas
// imágenes se analizaron en un hueco ni continuidad física. Sin fps, 1 s y aviso.
function vaCbHueco(item) {
    const fps = vaCbFps(item), sourceFps = vaCbSourceFps(item);
    return {segundos:(fps ? 2 / fps : 1) + (sourceFps ? 0.5 / sourceFps : 0.02), supuesto:!fps};
}

// Umbral de confianza del análisis (parameters.conf) de las fuentes de contención.
function vaCbUmbral() {
    const fuentes = (Array.isArray(VA_CB.fuentes) ? VA_CB.fuentes : []).filter(source => String(source?.id || '').includes(VA_CB_DOMINIO));
    const valores = [...new Set(fuentes.map(source => vaCbPositivo(source?.parameters?.conf)).filter(value => value !== null))];
    return valores.length === 1 ? valores[0] : valores.length ? Math.min(...valores) : null;
}

function vaCbMuestreo() {
    const fuentes = (Array.isArray(VA_CB.fuentes) ? VA_CB.fuentes : []).filter(source => String(source?.id || '').includes(VA_CB_DOMINIO));
    const fps = fuentes.map(source => vaCbPositivo(source?.parameters?.fps)).find(value => value !== null) || null;
    const sourceFps = fuentes.map(source => vaCbPositivo(source?.parameters?.source_fps)).find(value => value !== null) || null;
    return {fps, sourceFps, hueco:vaCbHueco({source_fps:sourceFps, source:fuentes[0]?.id})};
}

// Agrupa detecciones de contención: misma fuente, clase y lado en imagen.
// Usa ordinales de muestreo acreditados cuando existen; tolerancia temporal
// únicamente en históricos. Sin fuente o tiempo, conserva cada marca suelta.
// Función
// pura (sin OpenLayers): devuelve [{clave, codigo, lado, t0, t1, n_detecciones,
// n_fotogramas, conf_max, mejor, observaciones, coords:[[lon, lat]…]}].
function vaCbAgruparTramos(records) {
    const grupos = new Map();
    for (const item of records || []) {
        if (!item || typeof item !== 'object') continue;
        const codigo = vaCbCodigo(item);
        if (!codigo) continue;
        const lado = vaCbLadoImagen(item.bbox) || 'sin_lado';
        const source = vaCbFuenteId(item);
        const clave = source ? JSON.stringify([source, codigo, lado]) : Symbol();
        if (!grupos.has(clave)) grupos.set(clave, {codigo, lado, source, items:[]});
        grupos.get(clave).items.push(item);
    }
    const tramos = [];
    const nuevo = (codigo, lado, source, item) => ({codigo, lado, source, observaciones:[item]});
    for (const {codigo, lado, source, items} of grupos.values()) {
        const conTiempo = items.filter(item => vaCbTiempo(item) !== null)
            .sort((a, b) => vaCbTiempo(a) - vaCbTiempo(b) || (Number(b.confidence) || 0) - (Number(a.confidence) || 0));
        let actual = null;
        for (const item of conTiempo) {
            const ultima = actual?.observaciones[actual.observaciones.length - 1];
            if (ultima && vaCbMuestrasConsecutivas(ultima, item)) actual.observaciones.push(item);
            else { actual = nuevo(codigo, lado, source, item); tramos.push(actual); }
        }
        // Sin instante verificable no se puede encadenar: cada una va suelta.
        items.filter(item => vaCbTiempo(item) === null).forEach(item => tramos.push(nuevo(codigo, lado, source, item)));
    }
    tramos.forEach(tramo => {
        const obs = tramo.observaciones;
        const tiempos = obs.map(vaCbTiempo).filter(t => t !== null);
        tramo.t0 = tiempos.length ? Math.min(...tiempos) : null;
        tramo.t1 = tiempos.length ? Math.max(...tiempos) : null;
        tramo.n_detecciones = obs.length;
        tramo.n_fotogramas = tiempos.length ? new Set(tiempos).size : 0;
        tramo.mejor = obs.reduce((best, item) => (Number(item.confidence) || 0) > (Number(best.confidence) || 0) ? item : best, obs[0]);
        tramo.conf_max = Number(tramo.mejor.confidence);
        // Posiciones de la CÁMARA, una por instante (varias cajas del mismo
        // fotograma comparten coordenada).
        const vistos = new Set();
        tramo.coords = [];
        for (const item of obs) {
            if (!(typeof visionHasPosition === 'function' ? visionHasPosition(item) : Number.isFinite(Number(item.lon)) && Number.isFinite(Number(item.lat)))) continue;
            const key = vaCbTiempo(item) !== null ? vaCbTiempo(item) : `${item.lon},${item.lat}`;
            if (vistos.has(key)) continue;
            vistos.add(key); tramo.coords.push([Number(item.lon), Number(item.lat)]);
        }
    });
    tramos.sort((a, b) => (a.t0 ?? Infinity) - (b.t0 ?? Infinity) || a.codigo.localeCompare(b.codigo) || a.lado.localeCompare(b.lado));
    const usados = new Map();
    tramos.forEach(tramo => {
        const base = `${tramo.codigo}-${tramo.lado}`;
        const n = (usados.get(base) || 0) + 1; usados.set(base, n);
        tramo.clave = `${base}-${n}`;
    });
    return tramos;
}

function vaCbLadoTexto(lado) {
    return lado === 'derecha' || lado === 'izquierda' ? `a la ${lado} en imagen` : lado === 'centro' ? 'centrada en imagen' : 'sin lado en imagen';
}

function vaCbTramoNombre(tramo) {
    return `Contención · ${vaCbRotulo({domain:VA_CB_DOMINIO, class_name:tramo.codigo, class_label:tramo.mejor?.class_label})} · ${vaCbLadoTexto(tramo.lado)}`;
}

function vaCbTramoFeature(tramo) {
    const coords = tramo.coords.map(coord => ol.proj.fromLonLat(coord));
    const geometry = coords.length >= 2 ? new ol.geom.LineString(coords) : coords.length ? new ol.geom.Point(coords[0]) : null;
    if (!geometry) return null;
    const mejor = tramo.mejor || {};
    return new ol.Feature({geometry, va_tramo:tramo.clave, nombre:vaCbTramoNombre(tramo), domain:mejor.domain || VA_CB_DOMINIO,
        group:'contencion', class_name:tramo.codigo, class_label:mejor.class_label || vaCbEtiquetaCodigo(tramo.codigo),
        lado:tramo.lado, n_detecciones:tramo.n_detecciones, n_fotogramas:tramo.n_fotogramas, t0:tramo.t0, t1:tramo.t1,
        conf_max:tramo.conf_max, id_mejor:mejor.id, source:mejor.source, review_status:'pendiente', state:'NO EVALUADO',
        position_reference:mejor.position_reference || 'video_camera'});
}

// Exportar observaciones originales, no convertir una agrupación visual en un
// elemento medido. Conservar la clave del grupo sin alterar sus fuentes.
function vaCbExportObservaciones(feature) {
    const clave=feature?.get?.('va_tramo'), tramo=VA_CB.tramos.get(clave);
    if (!tramo?.observaciones?.length) throw new Error('Faltan las observaciones de la agrupación seleccionada.');
    return tramo.observaciones.map(item=>{
        const valid=value=>value!==null && value!==undefined && value!=='' && Number.isFinite(Number(value));
        if (item.id===undefined || item.id===null || item.id==='' || !valid(item.lon) || !valid(item.lat)
                || Math.abs(Number(item.lon))>180 || Math.abs(Number(item.lat))>90) {
            throw new Error('Una observación no conserva su identidad o posición original.');
        }
        return new ol.Feature({...item, visual_group:clave, position_reference:'video_camera',
            position_note:'GPS de la cámara; no es una posición medida del elemento.',
            geometry:new ol.geom.Point(ol.proj.fromLonLat([Number(item.lon),Number(item.lat)]))});
    });
}

// Capa propia de Contención (tramos) o Balizamiento (chinchetas); null para el resto.
function buildContencionBalizamientoLayer(category, records, data) {
    if (!VA_CB_CATEGORIAS.includes(category)) return null;
    if (data && Array.isArray(data.sources)) VA_CB.fuentes = data.sources;
    let features;
    if (category === 'contencion') {
        VA_CB.tramos = new Map();
        features = vaCbAgruparTramos(records).map(tramo => {
            VA_CB.tramos.set(tramo.clave, tramo);
            return vaCbTramoFeature(tramo);
        }).filter(Boolean);
    } else {
        features = (records || []).map(item => new ol.Feature({...item, geometry:new ol.geom.Point(ol.proj.fromLonLat([Number(item.lon), Number(item.lat)]))}));
    }
    const layer = new ol.layer.Vector({source:new ol.source.Vector({features}), zIndex:VA_CB_ZINDEX});
    layer.setStyle(category === 'contencion' ? vaCbEstiloTramo : vaCbEstiloChincheta);
    layer._vaCb = category;
    return layer;
}

// ── Simbología del mapa (ol.style: tokens resueltos con getComputedStyle) ──
function vaCbColor(token) {
    if (VA_CB.colores.has(token)) return VA_CB.colores.get(token);
    let value = '';
    try { value = getComputedStyle(document.documentElement).getPropertyValue(token).trim(); } catch (_) { value = ''; }
    if (!value && token !== VA_CB_TOKEN_OTRO) value = vaCbColor(VA_CB_TOKEN_OTRO);
    if (!value) value = 'gray';
    VA_CB.colores.set(token, value);
    return value;
}

// Vector unitario de la marcha en el instante t (GPS de la cámara), o null.
function vaCbDireccion(t) {
    if (typeof VIDEO === 'undefined' || !Array.isArray(VIDEO.points) || VIDEO.points.length < 2
        || typeof videoTimeToIndex !== 'function' || t === null || t === undefined || !Number.isFinite(Number(t))) return null;
    const at = videoTimeToIndex(Number(t) + (Number(VIDEO.offset) || 0));
    if (!at || at.i === at.j) return null;
    const a = VIDEO.points[at.i]?.c, b = VIDEO.points[at.j]?.c;
    if (!a || !b) return null;
    const dx = b[0] - a[0], dy = b[1] - a[1], norm = Math.hypot(dx, dy);
    return norm ? [dx / norm, dy / norm] : null;
}

function vaCbSigno(lado) {
    return lado === 'derecha' ? 1 : lado === 'izquierda' ? -1 : 0;
}

// Desplaza una polilínea `metros` a su derecha (negativo: izquierda) según su
// propio sentido de avance. Solo gráfico.
function vaCbDesplazarLinea(coords, metros) {
    if (!metros || !Array.isArray(coords) || coords.length < 2) return coords;
    return coords.map((coord, i) => {
        const a = coords[Math.max(0, i - 1)], b = coords[Math.min(coords.length - 1, i + 1)];
        const dx = b[0] - a[0], dy = b[1] - a[1], norm = Math.hypot(dx, dy);
        return norm ? [coord[0] + dy / norm * metros, coord[1] - dx / norm * metros] : coord;
    });
}

function vaCbDesplazarPunto(coord, direccion, metros) {
    if (!direccion || !metros) return coord;
    return [coord[0] + direccion[1] * metros, coord[1] - direccion[0] * metros];
}

// Separación gráfica (px) de un carril: la de orden-mapa.js si está cargado.
function vaCbCarrilPx(capa, resolution) {
    if (typeof ordenMapaDesplazamiento === 'function') return ordenMapaDesplazamiento(capa, resolution);
    return capa === 'contencion' ? VA_CB_LADO_PX.linea : VA_CB_LADO_PX.chincheta;
}

// Unidades de la proyección, nunca metros medidos de calzada. La ubicación
// original no se modifica; la exportación conserva el GPS de la cámara.
function vaCbSeparacionReferencia(capa) {
    if (typeof ordenMapaSeparacionReferencia === 'function') return ordenMapaSeparacionReferencia(capa);
    return (capa === 'contencion' ? VA_CB_LADO_PX.linea : VA_CB_LADO_PX.chincheta) * VA_CB_RES_REFERENCIA;
}

function vaCbReferenciaCamara(feature) {
    const reference = feature.get('position_reference');
    return reference === undefined || reference === null || reference === 'video_camera';
}

// Por debajo de z16 los símbolos puntuales van en insignias (orden-mapa.js).
function vaCbAgrupado(resolution) {
    return typeof ordenMapaAgrupa === 'function' && ordenMapaAgrupa(resolution);
}

// Geometría DIBUJADA del tramo (con la separación hacia su lado) a una resolución.
function vaCbGeometriaTramo(feature, resolution) {
    const geometry = feature.getGeometry();
    if (!vaCbReferenciaCamara(feature)) return geometry;
    const metros = vaCbSigno(feature.get('lado')) * vaCbSeparacionReferencia('contencion');
    if (!geometry || !metros) return geometry;
    if (geometry.getType() === 'LineString') return new ol.geom.LineString(vaCbDesplazarLinea(geometry.getCoordinates(), metros));
    const direccion = vaCbDireccion(feature.get('t0'));
    return direccion ? new ol.geom.Point(vaCbDesplazarPunto(geometry.getCoordinates(), direccion, metros)) : geometry;
}

function vaCbEstiloTramo(feature, resolution) {
    if (feature.get('_hidden')) return null;
    const color = vaCbColor(vaCbToken({domain:VA_CB_DOMINIO, class_name:feature.get('class_name')}));
    const geometry = vaCbGeometriaTramo(feature, resolution);
    if (geometry && geometry.getType() === 'LineString') {
        return [new ol.style.Style({geometry, stroke:new ol.style.Stroke({color:'white', width:9, lineCap:'round', lineJoin:'round'})}),
            new ol.style.Style({geometry, stroke:new ol.style.Stroke({color, width:5, lineCap:'round', lineJoin:'round'})})];
    }
    // Una barrera aislada sigue siendo Point. Su símbolo corto orientado al
    // rumbo identifica el tipo longitudinal, sin inventar extremos ni metros.
    // Sin rumbo no se atribuye una orientación. Por debajo de z16 se agrupa.
    if (vaCbAgrupado(resolution)) return null;
    const direccion = vaCbDireccion(feature.get('t0'));
    if (['BA', 'BH'].includes(vaCbCodigo(feature.get('class_name'))) && direccion) {
        const rotation = Math.atan2(direccion[0], direccion[1]);
        return [7, 4].map((width, index) => new ol.style.Style({geometry,
            image:new ol.style.RegularShape({points:2, radius:9, rotation, rotateWithView:true,
                stroke:new ol.style.Stroke({color:index ? color : 'white', width, lineCap:'round'})})}));
    }
    const key = 'marca|' + color;
    if (!VA_CB.estilos.has(key)) {
        VA_CB.estilos.set(key, new ol.style.RegularShape({points:4, radius:7, angle:Math.PI / 4,
            fill:new ol.style.Fill({color}), stroke:new ol.style.Stroke({color:'white', width:2})}));
    }
    return new ol.style.Style({geometry, image:VA_CB.estilos.get(key)});
}

// Chincheta SVG en línea (data URI, sin CDN ni Font Awesome en el canvas).
function vaCbChinchetaSvg(codigo, color, colorTexto) {
    const texto = String(codigo || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 3);
    const size = texto.length > 2 ? 6.5 : 8;
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="32" viewBox="0 0 24 32">'
        + `<path d="M12 31C12 31 2.5 18.6 2.5 11.6A9.5 9.5 0 0 1 21.5 11.6C21.5 18.6 12 31 12 31Z" fill="${vaCbEscape(color)}" stroke="white" stroke-width="2"/>`
        + '<circle cx="12" cy="11.6" r="6.6" fill="white"/>'
        + `<text x="12" y="${(11.6 + size * 0.36).toFixed(1)}" text-anchor="middle" font-family="Segoe UI,Arial,sans-serif" font-size="${size}" font-weight="700" fill="${vaCbEscape(colorTexto)}">${vaCbEscape(texto)}</text>`
        + '</svg>';
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}

// Icono pequeño de balizamiento (21/10/2026): círculo del color del tipo con
// borde blanco. La chincheta de 24×32 tapaba la línea de contención y a las
// vecinas; el tipo lo dicen el color, la leyenda y la ficha.
function vaCbIconoSvg(color) {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16">'
        + `<circle cx="8" cy="8" r="6.4" fill="${vaCbEscape(color)}" stroke="white" stroke-width="2"/></svg>`;
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}

function vaCbIcono(codigo, color) {
    const key = 'icono|' + color;
    if (!VA_CB.iconos.has(key)) {
        VA_CB.iconos.set(key, new ol.style.Icon({src:vaCbIconoSvg(color), width:VA_CB_ICONO_PX, height:VA_CB_ICONO_PX}));
    }
    return VA_CB.iconos.get(key);
}

// Ancla fija de la anotación, separada del GPS solo para leer el lado EN IMAGEN.
// Sin lado o rumbo se conserva el GPS. No se deduce carril ni margen de calzada.
// `fila` (opcional): filas extra hacia fuera cuando otro icono ocupa el sitio.
function vaCbPuntaChincheta(feature, resolution, fila) {
    const origen = feature.getGeometry()?.getCoordinates();
    const lado = vaCbLadoImagen(feature.get('bbox'));
    const direccion = vaCbDireccion(feature.get('t'));
    const signo = vaCbSigno(lado);
    const lateral = vaCbReferenciaCamara(feature) && direccion && signo;
    const ancla = lateral ? vaCbDesplazarPunto(origen, direccion, signo * vaCbSeparacionReferencia('balizamiento')) : origen;
    // Sólo la etiqueta puede abrirse para evitar una colisión. El ancla sigue
    // visible y fija; esta fila de lectura nunca se exporta como localización.
    const extra = Math.max(0, Number(fila) || 0) * (VA_CB_ICONO_PX + 2) * (Number(resolution) || 0);
    const punta = extra && Array.isArray(ancla) ? lateral
        ? vaCbDesplazarPunto(ancla, direccion, signo * extra)
        : [ancla[0], ancla[1] + extra] : ancla;
    return {origen, ancla, punta, desplazada:Boolean(lateral || extra), etiquetaDesplazada:Boolean(extra)};
}

// Iconos que se pisarían (21/10/2026, orden del mapa): detecciones SEGUIDAS
// del mismo tipo y del mismo lado cuyo icono cae a menos de un icono del
// anterior se dibujan como uno solo con su número («×3»); al acercar el mapa
// se separan. Dos cajas del MISMO fotograma nunca se fusionan: el GPS de la
// cámara es compartido, pero no acredita que sean el mismo objeto.
// No se oculta ninguna: todas siguen en la capa, la lista y el
// vídeo. Devuelve Map(feature → n), con n = 0 para las que van dentro de otra.
// Cacheado por resolución y revisión de la capa (un mismo pintado, un cálculo).
function vaCbFusionBalizamiento(resolution) {
    const layer = typeof VISION !== 'undefined' ? VISION.layers?.balizamiento : null;
    const r = Number(resolution);
    if (!layer || !(r > 0)) return new Map();
    const revision = typeof layer.getRevision === 'function' ? layer.getRevision() : (Number(layer.changes) || 0);
    const cache = VA_CB.fusion;
    if (cache && cache.layer === layer && cache.resolucion === r && cache.revision === revision && cache.filtro === VA_CB.filtro) return cache.mapa;
    const items = (layer.getSource?.()?.getFeatures?.() || []).filter(f => !f.get('_hidden') && !vaTipoOculto('balizamiento', f.getProperties?.() || {}))
        .map(f => ({f, t:Number(f.get('t')), codigo:vaCbCodigo(f.get('class_name')), lado:vaCbLadoImagen(f.get('bbox')) || 'sin_lado'}))
        .sort((a, b) => (Number.isFinite(a.t) ? a.t : Infinity) - (Number.isFinite(b.t) ? b.t : Infinity));
    const mapa = new Map();
    const filas = new Map();
    const ultimo = new Map();
    const colocados = [];
    const pixel = punta => [punta[0] / r, -punta[1] / r];
    for (const item of items) {
        const punta = vaCbPuntaChincheta(item.f, r).punta;
        if (!Array.isArray(punta)) { mapa.set(item.f, 1); continue; }
        const p = pixel(punta);
        const source = String(item.f.get('source') || '');
        const clave = source + '|' + item.codigo + '|' + item.lado;
        const frame = item.f.get('frame'), t = item.f.get('t');
        const valido = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
        const frameKey = valido(frame) && Number.isInteger(Number(frame)) && Number(frame) >= 0 ? String(Number(frame)) : null;
        const timeKey = valido(t) && Number(t) >= 0 ? Number(t).toFixed(6) : null;
        const previo = ultimo.get(clave);
        if (previo && (frameKey !== null && previo.frames.size > 0 || timeKey !== null && previo.times.size > 0)
                && !(frameKey !== null && previo.frames.has(frameKey))
                && !(timeKey !== null && previo.times.has(timeKey))
                && Math.hypot(p[0] - previo.p[0], p[1] - previo.p[1]) < VA_CB_ICONO_PX) {
            mapa.set(previo.f, (mapa.get(previo.f) || 1) + 1);
            mapa.set(item.f, 0);
            if (frameKey !== null) previo.frames.add(frameKey);
            if (timeKey !== null) previo.times.add(timeKey);
            continue;
        }
        mapa.set(item.f, 1);
        ultimo.set(clave, {f:item.f, p, frames:new Set(frameKey === null ? [] : [frameKey]),
            times:new Set(timeKey === null ? [] : [timeKey])});
        // Otra caja ya ocupa el sitio: este icono sale una fila más afuera.
        // El límite depende de las cajas presentes, no de tres filas fijas.
        let fila = 0, q = p;
        while (fila < items.length && colocados.some(c => Math.hypot(c[0] - q[0], c[1] - q[1]) < VA_CB_ICONO_PX + 1)) {
            fila++;
            q = pixel(vaCbPuntaChincheta(item.f, r, fila).punta);
        }
        if (fila) filas.set(item.f, fila);
        colocados.push(q);
    }
    VA_CB.fusion = {layer, resolucion:r, revision, filtro:VA_CB.filtro, mapa, filas};
    return mapa;
}

// Fila extra (0, 1, 2…) del icono de una detección a esta resolución.
function vaCbFilaBalizamiento(feature, resolution) {
    vaCbFusionBalizamiento(resolution);
    return VA_CB.fusion?.filas?.get(feature) || 0;
}

function vaCbEstiloChincheta(feature, resolution) {
    if (feature.get('_hidden')) return null;
    const codigo = vaCbCodigo(feature.get('class_name'));
    const color = vaCbColor(vaCbToken({domain:feature.get('domain'), class_name:codigo}));
    if (Number(resolution) > VA_CB_RES_CHINCHETA) {
        if (vaCbAgrupado(resolution)) return null;
        const key = 'punto|' + color;
        if (!VA_CB.estilos.has(key)) VA_CB.estilos.set(key, new ol.style.Style({image:new ol.style.Circle({radius:4,
            fill:new ol.style.Fill({color}), stroke:new ol.style.Stroke({color:'white', width:1})})}));
        return VA_CB.estilos.get(key);
    }
    const veces = vaCbFusionBalizamiento(resolution).get(feature) ?? 1;
    if (veces === 0) return null;
    const {origen, ancla, punta, desplazada, etiquetaDesplazada} = vaCbPuntaChincheta(feature, resolution, vaCbFilaBalizamiento(feature, resolution));
    const estilos = [];
    if (desplazada) {
        estilos.push(new ol.style.Style({geometry:new ol.geom.LineString([origen, punta]),
            stroke:new ol.style.Stroke({color:vaCbColor('--text2'), width:1, lineDash:[3, 3]})}));
    }
    if (etiquetaDesplazada) estilos.push(new ol.style.Style({geometry:new ol.geom.Point(ancla),
        image:new ol.style.Circle({radius:2.5, fill:new ol.style.Fill({color}), stroke:new ol.style.Stroke({color:'white', width:1})})}));
    estilos.push(new ol.style.Style({geometry:new ol.geom.Point(punta), image:vaCbIcono(codigo, color),
        text:veces > 1 ? new ol.style.Text({text:'×' + veces, offsetX:13, textAlign:'left', font:'bold 10px "Segoe UI", Arial, sans-serif',
            fill:new ol.style.Fill({color:vaCbColor('--texto')}), stroke:new ol.style.Stroke({color:'white', width:3})}) : undefined}));
    return estilos;
}

// ── Filtro por tipo de balizamiento ──
function vaTipoOculto(category, props) {
    return category === 'balizamiento' && Boolean(VA_CB.filtro) && vaCbCodigo(props) !== VA_CB.filtro;
}

function vaCbFiltrosAvanzados() {
    const read = id => (typeof document !== 'undefined' && document.getElementById(id)?.value) || '';
    return {domain:read('vision-domain'), className:read('vision-class')};
}

// ¿Se ve esta observación? Capa encendida, filtros avanzados y tipo de balizamiento.
function vaCbObservacionVisible(item) {
    const category = vaCbCategoria(item);
    if (!category || (typeof isVisionCategoryVisible === 'function' && !isVisionCategoryVisible(category))) return false;
    const {domain, className} = vaCbFiltrosAvanzados();
    if (domain && typeof visionDomainCategories === 'function' && !visionDomainCategories(domain).includes(category)) return false;
    if (typeof visionObservationSelected === 'function' && !visionObservationSelected(item, domain, className)) return false;
    return !vaTipoOculto(category, item);
}

// Aplica el tipo elegido. _hidden se escribe en silencio y la capa se refresca
// UNA vez (lección del 20/10/2026: cada set normal dispara un repintado).
function setBalizamientoTipo(codigo, {refresh=true}={}) {
    const fila = codigo && vaCbRecuentos().balizamiento.clases.find(item => item.codigo === codigo);
    VA_CB.filtro = codigo && fila && fila.n > 0 ? String(codigo) : '';
    VA_CB.abierto = false;
    if (!refresh) return VA_CB.filtro;
    if (typeof applyVisionFilters === 'function') applyVisionFilters();
    else syncContencionBalizamiento();
    const boton = typeof document !== 'undefined' ? document.getElementById('va-balizamiento-tipo') : null;
    try { boton?.focus?.(); } catch (_) { /* foco opcional */ }
    return VA_CB.filtro;
}

function toggleBalizamientoTipos(abrir) {
    VA_CB.abierto = abrir === undefined ? !VA_CB.abierto : Boolean(abrir);
    const boton = typeof document !== 'undefined' ? document.getElementById('va-balizamiento-tipo') : null;
    const lista = typeof document !== 'undefined' ? document.getElementById('va-balizamiento-opciones') : null;
    const resumen = typeof document !== 'undefined' ? document.getElementById('va-balizamiento-resumen') : null;
    if (boton && lista && resumen) {
        // El clic exterior también puede activar un <summary>. Reconstruir
        // innerHTML aquí elimina su nodo antes de la acción nativa y pierde
        // apertura y foco. Sólo cambia la visibilidad del selector existente.
        boton.setAttribute('aria-expanded', String(VA_CB.abierto));
        lista.hidden = !VA_CB.abierto;
        resumen.hidden = VA_CB.abierto;
        if (typeof positionMapLegends === 'function') positionMapLegends();
    } else renderContencionBalizamientoLegends();
    if (VA_CB.abierto && typeof document !== 'undefined') {
        const lista = document.getElementById('va-balizamiento-opciones');
        const actual = lista?.querySelector?.('[aria-selected="true"]');
        try { (actual || lista)?.focus?.(); } catch (_) { /* foco opcional */ }
    }
    return VA_CB.abierto;
}

// ── Recuentos y leyendas ──
function vaCbRecuentos() {
    const observations = typeof VISION !== 'undefined' ? VISION.observations || [] : [];
    const tienePosicion = item => typeof visionHasPosition === 'function' ? visionHasPosition(item) : true;
    const result = {umbral:vaCbUmbral(), muestreo:vaCbMuestreo()};
    for (const grupo of VA_CB_CATEGORIAS) {
        const items = observations.filter(item => vaCbEsDominio(item.domain) && vaCbCategoria(item) === grupo);
        const modelo = vaCbClasesModelo(grupo);
        const enModelo = new Set(modelo.map(item => item.codigo));
        const extra = [...new Set(items.map(vaCbCodigo).filter(codigo => codigo && !enModelo.has(codigo)))]
            .map(codigo => ({codigo, etiqueta:vaCbEtiquetaCodigo(codigo)}));
        const clases = [...modelo, ...extra].map(({codigo, etiqueta}) => {
            const propias = items.filter(item => vaCbCodigo(item) === codigo);
            const conGps = propias.filter(tienePosicion);
            const fila = {codigo, etiqueta:vaCbRotulo({domain:VA_CB_DOMINIO, class_name:codigo, class_label:etiqueta}),
                token:vaCbToken({domain:VA_CB_DOMINIO, class_name:codigo}), n:propias.length, conGps:conGps.length,
                enModelo:enModelo.has(codigo), nota:VA_CB_TIPOS[codigo]?.nota || ''};
            if (grupo === 'contencion') {
                const tramos = [...VA_CB.tramos.values()].filter(tramo => tramo.codigo === codigo);
                fila.tramos = tramos.filter(tramo => tramo.n_fotogramas >= 2).length;
                fila.sueltas = tramos.length - fila.tramos;
                fila.fotogramas = new Set(propias.filter(item => vaCbTiempo(item) !== null)
                    .map(item => JSON.stringify([vaCbFuenteId(item) || item.id, vaCbTiempo(item)]))).size;
            } else {
                fila.visibles = conGps.filter(vaCbObservacionVisible).length;
            }
            return fila;
        });
        const conGps = items.filter(tienePosicion);
        result[grupo] = {clases, total:items.length, conGps:conGps.length, sinGps:items.length - conGps.length,
            visibles:conGps.filter(vaCbObservacionVisible).length, noEnModelo:vaCbNoEnModelo(grupo)};
    }
    return result;
}

function vaCbFila(fila) {
    return typeof mapLegendRow === 'function' ? mapLegendRow(fila)
        : `<div class="map-legend-fila"><span class="map-legend-etiqueta">${vaCbEscape(fila.etiqueta)}</span><span class="map-legend-valor">${vaCbEscape(fila.valor)}</span></div>`;
}

function vaCbPie(texto) {
    return typeof mapLegendPie === 'function' ? mapLegendPie(texto) : `<p class="map-legend-pie">${vaCbEscape(texto)}</p>`;
}

// El criterio se consulta a demanda; las cifras y su estado quedan visibles.
function vaCbDetalle(html) {
    return '<details class="map-legend-details" data-legend-detail="criteria"><summary>Criterio y alcance</summary>' + html + '</details>';
}

function vaCbCabecera(etiqueta, valor) {
    return typeof mapLegendHeader === 'function' ? mapLegendHeader(etiqueta, valor) : vaCbFila({etiqueta, valor});
}

function vaCbMuestra(token, forma) {
    return typeof mapLegendSwatch === 'function' ? mapLegendSwatch(token, forma) : '';
}

// Lenguaje de inspección (21/10/2026): sin las siglas de imágenes por segundo ni «umbral».
function vaCbTextoUmbral(recuento) {
    const fps = recuento.muestreo?.fps;
    const ritmo = fps ? ` · ${vaCbNum(fps, fps % 1 ? 1 : 0)} ${fps === 1 ? 'imagen analizada' : 'imágenes analizadas'} por segundo de vídeo` : '';
    return recuento.umbral !== null && recuento.umbral !== undefined
        ? `Confianza mínima de la detección: ${vaCbNum(recuento.umbral)}${ritmo}.`
        : 'Confianza mínima de la detección: no declarada.';
}

function vaCbPlural(n, uno, varios) {
    return `${n} ${n === 1 ? uno : varios}`;
}

// La presencia por hectómetros procede del mismo cálculo que el informe.
// Las agrupaciones gráficas del mapa no se cuentan como tramos de 100 m.
function vaCbPresenciaInforme(grupo) {
    const data = typeof FIRME_TRAMOS !== 'undefined' ? FIRME_TRAMOS.data : null;
    const video = typeof VIDEO !== 'undefined' ? VIDEO.currentName : null;
    if (!data?.features?.length || FIRME_TRAMOS.video !== video) return 'Presencia por tramos de 100 m: pendiente de consultar.';
    const criterio = data.metadata?.criterio_contencion;
    if (!criterio || data.features.some(f => !f.properties?.contencion?.[grupo])) return 'Presencia por tramos de 100 m: no disponible.';
    const presentes = data.features.filter(f => f.properties.contencion[grupo].presente === true).length;
    return `Presencia según criterio del informe: ${presentes} de ${data.features.length} tramos de 100 m · confianza ≥ ${vaCbNum(criterio.min_confidence)} en ≥ ${criterio.min_fotogramas} fotogramas.`;
}

function vaCbCriterioObservacion(item) {
    const data = typeof FIRME_TRAMOS !== 'undefined' ? FIRME_TRAMOS.data : null;
    if (!item?.id || !data?.features || typeof VIDEO==='undefined' || FIRME_TRAMOS.video!==VIDEO.currentName) return '';
    const grupo = vaCbCategoria(item);
    if (grupo==='firmes') return vaCbFirmeOverlayInfo(item)?.text || '';
    if (!VA_CB_CATEGORIAS.includes(grupo)) return '';
    for (const feature of data.features) {
        const clases = feature.properties?.contencion?.[grupo]?.clases || {};
        const clase = Object.values(clases).find(value => value.ids?.includes(item.id));
        if (!clase) continue;
        const tramo = feature.properties?.firme_tramo || feature.id;
        if (clase.presente===true) return `${tramo}: presencia según criterio del informe.`;
        const minimo = data.metadata?.criterio_contencion?.min_fotogramas;
        return `${tramo}: sin presencia persistente`
            + (Number.isFinite(clase.fotogramas_validos) && Number.isFinite(minimo)
                ? ` (${clase.fotogramas_validos} de ${minimo} fotogramas requeridos).` : '.');
    }
    return '';
}

function vaCbLeyendaContencionHtml(recuento) {
    const datos = recuento.contencion;
    const presentes = datos.clases.filter(fila => fila.n > 0);
    const ausentes = datos.clases.filter(fila => fila.n === 0 && fila.enModelo);
    let html = vaCbCabecera('Tipo detectado', 'observado');
    presentes.forEach(fila => {
        html += vaCbFila({token:fila.token, forma:'linea', etiqueta:fila.etiqueta,
            valor:`${vaCbPlural(fila.tramos, 'secuencia', 'secuencias')} · ${vaCbPlural(fila.sueltas, 'suelta', 'sueltas')}`,
            titulo:`${vaCbPlural(fila.n, 'detección', 'detecciones')}${fila.fotogramas
                ? ` en ${vaCbPlural(fila.fotogramas, 'fotograma analizado', 'fotogramas analizados')}`
                : ' sin instante asociado'}. ${fila.nota}`.trim()});
    });
    if (!presentes.length) html += vaCbPie('Sin detecciones de contención en este vídeo.');
    html += vaCbPie('Lado en imagen · separación gráfica fija, sin posición del elemento.');
    let detalle = '';
    if (ausentes.length) detalle += vaCbPie(`Sin detecciones: ${ausentes.map(fila => fila.etiqueta).join(', ')}.`);
    if (datos.noEnModelo.length) detalle += vaCbPie(`No se detecta automáticamente: ${datos.noEnModelo.map(item => item.etiqueta).join(', ')}.`);
    detalle += vaCbPie('Secuencia: observaciones próximas del mismo análisis, tipo y lado de la imagen; suelta: observación aislada. '
        + 'La línea sigue el recorrido del vehículo: no es una longitud medida de barrera.');
    detalle += vaCbPie(vaCbPresenciaInforme('contencion'));
    detalle += vaCbPie(vaCbTextoUmbral(recuento) + ' Detección automática pendiente de comprobación en campo; estado sin evaluar.');
    html += vaCbDetalle(detalle);
    if (datos.sinGps) html += vaCbPie(`${vaCbPlural(datos.sinGps, 'detección', 'detecciones')} sin posición GPS: solo en la lista y en el vídeo.`);
    return html;
}

function vaCbOpcionHtml(fila, seleccionado) {
    const deshabilitada = fila.n === 0;
    const id = fila.codigo ? `va-balizamiento-opcion-${vaCbEscape(fila.codigo)}` : 'va-balizamiento-opcion-todos';
    return `<li role="option" id="${id}" class="va-cb-opcion${deshabilitada ? ' deshabilitada' : ''}" data-tipo="${vaCbEscape(fila.codigo)}"`
        + ` aria-selected="${seleccionado ? 'true' : 'false'}" tabindex="-1"${deshabilitada ? ' aria-disabled="true"' : ''}>`
        + (fila.token ? vaCbMuestra(fila.token, 'circulo') : '<span class="map-legend-muestra va-cb-todos"></span>')
        + `<span class="map-legend-etiqueta">${vaCbEscape(fila.etiqueta)}</span>`
        + `<span class="map-legend-valor">${deshabilitada ? 'sin detecciones' : vaCbEscape(fila.n)}</span></li>`;
}

function vaCbLeyendaBalizamientoHtml(recuento) {
    const datos = recuento.balizamiento;
    const presentes = datos.clases.filter(fila => fila.n > 0);
    const elegida = datos.clases.find(fila => fila.codigo === VA_CB.filtro && fila.n > 0) || null;
    const todos = {codigo:'', etiqueta:'Todos los tipos', n:datos.conGps, token:null};
    let html = '<div class="va-cb-filtro" id="va-balizamiento-filtro">'
        + '<span class="va-cb-filtro-titulo" id="va-balizamiento-tipo-titulo">Filtrar por tipo</span>'
        + `<button type="button" id="va-balizamiento-tipo" class="va-cb-desplegable" aria-haspopup="listbox" aria-controls="va-balizamiento-opciones"`
        + ` aria-expanded="${VA_CB.abierto ? 'true' : 'false'}" aria-labelledby="va-balizamiento-tipo-titulo va-balizamiento-tipo">`
        + (elegida ? vaCbMuestra(elegida.token, 'circulo') : '<span class="map-legend-muestra va-cb-todos"></span>')
        + `<span class="va-cb-actual">${vaCbEscape(elegida ? elegida.etiqueta : todos.etiqueta)}</span>`
        + `<span class="map-legend-valor">${vaCbEscape(elegida ? elegida.n : todos.n)}</span>`
        + '<i class="fa-solid fa-chevron-down va-cb-flecha" aria-hidden="true"></i></button>'
        + `<ul id="va-balizamiento-opciones" class="va-cb-opciones" role="listbox" tabindex="-1" aria-label="Tipo de balizamiento"${VA_CB.abierto ? '' : ' hidden'}>`
        + vaCbOpcionHtml(todos, !elegida)
        + datos.clases.map(fila => vaCbOpcionHtml(fila, elegida === fila)).join('')
        + '</ul></div>';
    html += `<div id="va-balizamiento-resumen"${VA_CB.abierto ? ' hidden' : ''}>`;
    presentes.forEach(fila => {
        html += vaCbFila({token:fila.token, forma:'circulo', etiqueta:fila.etiqueta,
            valor:elegida && elegida !== fila ? `oculto · ${fila.n}` : String(fila.n)});
    });
    html += '</div>';
    if (!presentes.length) html += vaCbPie('Sin detecciones de balizamiento en este vídeo.');
    html += vaCbPie(`${datos.visibles} de ${datos.conGps} detecciones visibles.`);
    html += vaCbPie('Lado en imagen · separación gráfica fija, sin posición del elemento.');
    let detalle = vaCbPie(vaCbTextoUmbral(recuento)) + vaCbPie(vaCbPresenciaInforme('balizamiento'));
    detalle += vaCbPie('Cada icono es una detección en un fotograma analizado (las seguidas que se pisarían van juntas, «×3»): '
        + 'el recuento no es el número de elementos.');
    detalle += vaCbPie('Posición del vehículo, no del elemento; el icono se aparta hacia su lado de la imagen solo para leerlo. '
        + 'Estado sin evaluar; detección automática pendiente de comprobación en campo.');
    detalle += vaCbPie('Con poco zoom se agrupan: el número es cuántas detecciones hay; pulse el grupo para acercar.');
    if (datos.noEnModelo.length) detalle += vaCbPie(`No se detecta automáticamente: ${datos.noEnModelo.map(item => item.etiqueta).join(', ')}.`);
    html += vaCbDetalle(detalle);
    if (datos.sinGps) html += vaCbPie(`${vaCbPlural(datos.sinGps, 'detección', 'detecciones')} sin posición GPS: solo en la lista y en el vídeo.`);
    return html;
}

function vaCbHojaEstilo() {
    if (typeof document === 'undefined' || document.getElementById('va-cb-style')) return;
    const style = document.createElement('style');
    style.id = 'va-cb-style';
    style.textContent = [
        '.va-cb-filtro{display:flex;flex-direction:column;gap:3px;margin-bottom:5px;}',
        '.va-cb-filtro-titulo{color:var(--text2);font-size:10px;}',
        '.va-cb-desplegable{display:flex;align-items:center;gap:6px;width:100%;padding:3px 6px;background:var(--bg0);color:var(--text0);',
        'border:1px solid var(--border);border-radius:5px;font:inherit;text-align:left;cursor:pointer;}',
        '.va-cb-desplegable[aria-expanded="true"]{border-color:var(--azul);}',
        '.va-cb-desplegable[aria-expanded="true"] .va-cb-flecha{transform:rotate(180deg);}',
        '.va-cb-desplegable:focus-visible,.va-cb-opcion:focus-visible,.va-cb-opciones:focus-visible{outline:2px solid var(--azul);outline-offset:1px;}',
        '.va-cb-actual{flex:1 1 auto;min-width:0;}',
        '.va-cb-flecha{color:var(--text2);font-size:10px;transition:transform .15s;}',
        '.va-cb-opciones{list-style:none;margin:0;padding:2px;border:1px solid var(--azul);border-radius:5px;background:var(--bg0);}',
        '.va-cb-opciones[hidden]{display:none;}',
        '.va-cb-opcion{display:flex;align-items:center;gap:6px;padding:3px 5px;border-radius:4px;cursor:pointer;}',
        '.va-cb-opcion:hover,.va-cb-opcion:focus{background:var(--bg2);}',
        '.va-cb-opcion[aria-selected="true"]{font-weight:600;background:var(--fila);}',
        '.va-cb-opcion.deshabilitada{color:var(--text2);cursor:not-allowed;}',
        '.va-cb-opcion.deshabilitada .map-legend-muestra{opacity:.4;}',
        '.va-cb-todos{background:var(--bg3);}',
        '#vision-overlay .va-cb-caja{position:absolute;border:2px solid;border-radius:2px;box-shadow:0 0 0 1px var(--va-caja-contorno);}',
        '#vision-overlay .va-cb-rotulo{position:absolute;left:-2px;bottom:100%;background:var(--texto);color:var(--bg0);font-size:10px;',
        'font-weight:600;padding:1px 5px 1px 4px;border-left:4px solid;border-radius:3px;white-space:normal;',
        'width:max-content;box-sizing:border-box;overflow-wrap:anywhere;line-height:13px;',
        'font-family:inherit;text-align:left;border-top:0;border-right:0;border-bottom:0;pointer-events:auto;cursor:pointer;}',
        '#vision-overlay .va-cb-rotulo:focus-visible{outline:2px solid var(--azul);outline-offset:2px;}',
        '#vision-overlay .va-cb-guia{position:absolute;height:1px;transform-origin:0 50%;pointer-events:none;}',
        '#vision-overlay .va-cb-aviso{position:absolute;font:10px/14px sans-serif;color:var(--bg0);background:var(--texto);',
        'padding:2px 5px;border-radius:3px;pointer-events:none;}',
        '#vision-overlay .va-cb-lista{position:absolute;overflow:auto;pointer-events:auto;background:var(--texto);',
        'color:var(--bg0);padding:3px;border-radius:3px;box-sizing:border-box;}',
        '#vision-overlay .va-cb-lista .va-cb-rotulo{position:static;display:block;max-width:100%;width:100%;margin:2px 0;}',
    ].join('');
    (document.head || document.body).appendChild(style);
}

function vaCbHayResultados(grupo) {
    const observations = typeof VISION !== 'undefined' ? VISION.observations || [] : [];
    return observations.some(item => vaCbEsDominio(item.domain) && vaCbCategoria(item) === grupo)
        || (Array.isArray(VA_CB.fuentes) && VA_CB.fuentes.some(source => String(source?.id || '').includes(VA_CB_DOMINIO)));
}

function vaCbLeyendaVisible(grupo) {
    const layer = typeof VISION !== 'undefined' ? VISION.layers?.[grupo] : null;
    return Boolean(layer) && (typeof layer.getVisible !== 'function' || layer.getVisible())
        && (typeof isVisionCategoryVisible !== 'function' || isVisionCategoryVisible(grupo)) && vaCbHayResultados(grupo);
}

function renderContencionBalizamientoLegends() {
    if (typeof showMapLegend !== 'function') return;
    const recuento = vaCbRecuentos();
    if (VA_CB.filtro && !recuento.balizamiento.clases.some(fila => fila.codigo === VA_CB.filtro && fila.n > 0)) VA_CB.filtro = '';
    vaCbHojaEstilo();
    if (vaCbLeyendaVisible('contencion')) showMapLegend('contencion', vaCbLeyendaContencionHtml(recuento), 30, {titulo:'Contención · observada en vídeo'});
    else if (typeof hideMapLegend === 'function') hideMapLegend('contencion');
    if (vaCbLeyendaVisible('balizamiento')) {
        const section = showMapLegend('balizamiento', vaCbLeyendaBalizamientoHtml(recuento), 40, {titulo:'Balizamiento · detecciones'});
        vaCbEnlazarDesplegable(section);
    } else {
        VA_CB.abierto = false;
        if (typeof hideMapLegend === 'function') hideMapLegend('balizamiento');
    }
}

function vaCbOpcionesActivas(lista) {
    return Array.from(lista?.querySelectorAll?.('[data-tipo]') || []).filter(li => li.getAttribute('aria-disabled') !== 'true');
}

function vaCbTecladoOpciones(event) {
    const lista = event.currentTarget;
    const opciones = vaCbOpcionesActivas(lista);
    if (!opciones.length) return;
    const actual = opciones.indexOf(typeof document !== 'undefined' ? document.activeElement : null);
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const paso = event.key === 'ArrowDown' ? 1 : -1;
        opciones[(actual + paso + opciones.length) % opciones.length].focus();
    } else if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        if (actual >= 0) setBalizamientoTipo(opciones[actual].dataset.tipo);
    } else if (event.key === 'Escape') {
        event.preventDefault();
        toggleBalizamientoTipos(false);
        try { document.getElementById('va-balizamiento-tipo')?.focus(); } catch (_) { /* foco opcional */ }
    }
}

// El cuerpo de la leyenda se rehace con innerHTML: se enlaza en cada pintado.
function vaCbEnlazarDesplegable(section) {
    if (!section || typeof section.querySelector !== 'function') return;
    const boton = section.querySelector('#va-balizamiento-tipo');
    const lista = section.querySelector('#va-balizamiento-opciones');
    boton?.addEventListener?.('click', event => { event?.stopPropagation?.(); toggleBalizamientoTipos(); });
    boton?.addEventListener?.('keydown', event => {
        if (event.key === 'ArrowDown' && !VA_CB.abierto) { event.preventDefault(); toggleBalizamientoTipos(true); }
    });
    for (const opcion of Array.from(lista?.querySelectorAll?.('[data-tipo]') || [])) {
        opcion.addEventListener('click', event => {
            event?.stopPropagation?.();
            if (opcion.getAttribute('aria-disabled') === 'true') return;
            setBalizamientoTipo(opcion.dataset.tipo || '');
        });
    }
    lista?.addEventListener?.('keydown', vaCbTecladoOpciones);
    // Un clic fuera del desplegable lo cierra (un solo oyente para toda la página).
    if (!VA_CB.escuchaDocumento && typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
        VA_CB.escuchaDocumento = true;
        document.addEventListener('click', event => {
            if (!VA_CB.abierto) return;
            const filtro = document.getElementById('va-balizamiento-filtro');
            if (filtro && event.target && typeof filtro.contains === 'function' && filtro.contains(event.target)) return;
            toggleBalizamientoTipos(false);
        });
    }
}

// Tras cada cambio de capas o filtros (applyVisionFilters): leyendas y recuadros.
function syncContencionBalizamiento() {
    renderContencionBalizamientoLegends();
    syncVisionOverlay();
}

function resetContencionBalizamiento() {
    VA_CB.filtro = ''; VA_CB.abierto = false; VA_CB.tramos = new Map(); VA_CB.fuentes = []; VA_CB.fusion = null;
    if (typeof hideMapLegend === 'function') { hideMapLegend('contencion'); hideMapLegend('balizamiento'); }
    resetVisionOverlay();
}

// ── Ficha (detection-view.js) ──
// Umbral de LA FUENTE de esa detección (firme y contención pueden diferir).
function vaCbConfianzaTexto(props, tramo) {
    const umbral = vaCbPositivo(vaCbParametros(props)?.conf);
    const valor = tramo ? `máx. ${vaCbNum(tramo.conf_max)}` : vaCbNum(props?.confidence);
    return valor + (umbral !== null ? ` (mínimo exigido ${vaCbNum(umbral)})` : '');
}

function vaCbTramoPk(tramo) {
    if (typeof pkAtCoord !== 'function' || !tramo?.coords?.length) return '';
    const a = pkAtCoord(ol.proj.fromLonLat(tramo.coords[0]));
    const b = pkAtCoord(ol.proj.fromLonLat(tramo.coords[tramo.coords.length - 1]));
    if (!a || !b) return '';
    return a.road === b.road && Math.abs(a.pk - b.pk) >= 0.0005
        ? `${a.road} PK ${a.pk.toFixed(3)} – ${b.pk.toFixed(3)}` : `${a.road} PK ${a.pk.toFixed(3)}`;
}

// Resumen del tramo para la ficha (todo texto ya redactado).
function vaCbTramoResumen(tramo) {
    const tieneTiempo = vaCbTiempo({t:tramo.t0}) !== null && vaCbTiempo({t:tramo.t1}) !== null;
    return {clave:tramo.clave, titulo:vaCbTramoNombre(tramo), conf_max:tramo.conf_max, n_detecciones:tramo.n_detecciones,
        n_fotogramas:tramo.n_fotogramas, t0:tramo.t0, t1:tramo.t1, lado:tramo.lado, pk:vaCbTramoPk(tramo),
        detecciones:vaCbPlural(tramo.n_detecciones, 'detección', 'detecciones')
            + (tieneTiempo ? (tramo.n_fotogramas===1 ? ` a ${vaCbNum(tramo.t0)} s` : ` entre ${vaCbNum(tramo.t0)} y ${vaCbNum(tramo.t1)} s`)
                + ` · ${vaCbPlural(tramo.n_fotogramas, 'fotograma analizado', 'fotogramas analizados')}` : ' · sin instante asociado')
            + (tramo.n_fotogramas <= 1 ? ' · continuidad no determinada' : '')};
}

// Clic en un tramo: foto del punto consultado. Sólo sin coordenada se usa la
// mejor observación. Es proximidad al GPS de la cámara, no geolocalización
// nueva de la barrera ni una interpolación entre fotogramas.
function vaCbObservacionEnTramo(tramo, coord) {
    if (!Array.isArray(coord) || coord.length < 2 || !coord.every(Number.isFinite)) return tramo.mejor;
    let elegida = null, distancia = Infinity;
    for (const item of tramo.observaciones || []) {
        if (!visionHasPosition(item)) continue;
        const punto = ol.proj.fromLonLat([Number(item.lon), Number(item.lat)]);
        const d = Math.hypot(punto[0]-coord[0], punto[1]-coord[1]);
        if (d < distancia-1e-6 || Math.abs(d-distancia) <= 1e-6
                && Number(item.confidence) > Number(elegida?.confidence)) {
            distancia = d; elegida = item;
        }
    }
    return elegida || tramo.mejor;
}

function showContencionTramo(feature, coord) {
    const clave = feature?.get?.('va_tramo');
    const tramo = clave ? VA_CB.tramos.get(clave) : null;
    if (!tramo || typeof showDetectionEvidence !== 'function') return false;
    const ancla = coord || contencionTramoCentro(clave);
    showDetectionEvidence(feature, ancla, {tramo:vaCbTramoResumen(tramo), observacion:vaCbObservacionEnTramo(tramo, coord)});
    return true;
}

// ── Apoyo para encuadrar y pulsar (grabación) ──
// Tramo con más detecciones (en N-110, la barrera metálica de la derecha de 4,52 a 11,00 s).
function contencionTramoDestacado() {
    let mejor = null;
    for (const tramo of VA_CB.tramos.values()) {
        if (!mejor || tramo.n_detecciones > mejor.n_detecciones) mejor = tramo;
    }
    return mejor ? mejor.clave : null;
}

function vaCbFeatureTramo(clave) {
    const layer = typeof VISION !== 'undefined' ? VISION.layers?.contencion : null;
    return layer?.getSource?.().getFeatures().find(feature => feature.get('va_tramo') === clave) || null;
}

// Coordenada (EPSG:3857) del punto medio de la línea DIBUJADA a la resolución actual.
function contencionTramoCentro(clave) {
    const feature = vaCbFeatureTramo(clave);
    if (!feature) return null;
    const resolution = typeof map !== 'undefined' && map?.getView ? map.getView().getResolution() : 0;
    const geometry = vaCbGeometriaTramo(feature, resolution);
    if (!geometry) return null;
    if (geometry.getType() !== 'LineString') return geometry.getCoordinates();
    const coords = geometry.getCoordinates();
    return coords[Math.floor((coords.length - 1) / 2)];
}

function fitContencionTramo(clave) {
    const feature = vaCbFeatureTramo(clave || contencionTramoDestacado());
    if (!feature || typeof map === 'undefined') return false;
    map.getView().fit(feature.getGeometry().getExtent(), {padding:[90, 90, 90, 90], maxZoom:18, duration:500});
    return true;
}

// Coordenada del cuerpo de la chincheta de una detección (para pulsarla).
function balizamientoChinchetaCentro(id) {
    const layer = typeof VISION !== 'undefined' ? VISION.layers?.balizamiento : null;
    const feature = layer?.getSource?.().getFeatures().find(item => item.get('id') === id);
    if (!feature) return null;
    const resolution = typeof map !== 'undefined' && map?.getView ? map.getView().getResolution() : 0;
    if (Number(resolution) > VA_CB_RES_CHINCHETA) return feature.getGeometry().getCoordinates();
    // El icono va centrado en su punta (círculo, no chincheta), en su fila.
    return vaCbPuntaChincheta(feature, resolution, vaCbFilaBalizamiento(feature, resolution)).punta;
}

// ── Geometría de VA sobre el vídeo: sólo en el fotograma de origen ──
function vaCbRequiereMascara(item) {
    if (item?.geometry_type!=='segmentation') return false;
    const firme=item.domain==='firme';
    const barrera=item.domain===VA_CB_DOMINIO && ['BA','BH','PR'].includes(vaCbCodigo(item));
    if (!firme && !barrera) return false;
    const mask=item.segmentation;
    const legacy=mask?.source==='ultralytics.Results.masks.xyn'
        && (mask.schema_version===undefined || mask.schema_version===1);
    return !legacy;
}

function vaCbEnFotograma(item, tc) {
    if (vaCbRequiereMascara(item)) {
        // El productor redondea el PTS a seis decimales al guardar la observación.
        const tolerance=5e-7+Number.EPSILON*Math.max(1,Math.abs(tc));
        return Number.isInteger(item.frame) && item.frame>=0 && Number.isFinite(item.t) && item.t>=0
            && Number.isFinite(tc) && Math.abs(tc-item.t)<=tolerance;
    }
    const t = Number(item?.t), fps = vaCbSourceFps(item);
    if (item?.t === null || item?.t === undefined || !Number.isFinite(t) || !fps || !Number.isFinite(Number(tc))) return false;
    if (typeof visionOriginalFrameContains === 'function') return visionOriginalFrameContains(item,Number(tc),fps);
    return Number(tc) >= t && Number(tc) < t + 1 / fps;
}

function vaCbCajaValida(bbox) {
    if (!Array.isArray(bbox) || bbox.length !== 4) return null;
    const values = bbox.map(Number);
    if (!values.every(Number.isFinite) || values[2] <= 0 || values[3] <= 0) return null;
    const x = Math.max(0, values[0]), y = Math.max(0, values[1]);
    const w = Math.min(1, values[0] + values[2]) - x, h = Math.min(1, values[1] + values[3]) - y;
    return w > 0 && h > 0 ? [x, y, w, h] : null;
}

// Rectángulo útil del vídeo dentro del reproductor (bandas negras incluidas).
function vaCbRectVideo(video) {
    const boxW = video.clientWidth, boxH = video.clientHeight;
    let vw = boxW, vh = boxH, ox = video.offsetLeft || 0, oy = video.offsetTop || 0;
    if (video.videoWidth && video.videoHeight && boxW && boxH) {
        const mediaRatio = video.videoWidth / video.videoHeight;
        if (mediaRatio > boxW / boxH) { vh = boxW / mediaRatio; oy += (boxH - vh) / 2; }
        else { vw = boxH * mediaRatio; ox += (boxW - vw) / 2; }
    }
    return {ox, oy, vw, vh};
}

function vaCbOverlay(crear) {
    if (typeof document === 'undefined') return null;
    let overlay = document.getElementById('vision-overlay');
    if (!overlay && crear) {
        const player = document.getElementById('video-player');
        if (!player) return null;
        overlay = document.createElement('div');
        overlay.id = 'vision-overlay';
        overlay.setAttribute('role', 'group');
        overlay.setAttribute('aria-label', 'Detecciones del vídeo, pendientes de revisión');
        overlay.style.cssText = 'position:absolute;left:0;top:0;right:0;bottom:0;pointer-events:none;z-index:5;display:none;';
        player.appendChild(overlay);
    }
    if (overlay) overlay._boxes ||= new Map();
    return overlay;
}

// Presentación del mismo criterio que la ficha de firme; no recalcula filtros.
// Que una caja exista en el fotograma no significa que cuente como deterioro.
function vaCbFirmeOverlayInfo(item) {
    if (vaCbCategoria(item)!=='firmes') return null;
    const desconocida={kind:'sin_clasificar', cuenta:false, text:'sin clasificación por tramos', token:'--text2'};
    if (typeof FIRME_TRAMOS==='undefined' || typeof VIDEO==='undefined'
            || FIRME_TRAMOS.video!==VIDEO.currentName || !FIRME_TRAMOS.data
            || typeof firmeTramoDetecciones!=='function') return desconocida;
    const data=FIRME_TRAMOS.data, observations=typeof VISION!=='undefined' ? VISION.observations : [];
    let cached=VA_CB.firmeOverlay;
    if (!cached || cached.data!==data || cached.observations!==observations || cached.video!==VIDEO.currentName) {
        const byId=new Map();
        for (const feature of data.features || []) {
            for (const row of firmeTramoDetecciones(feature.properties, data, observations)) byId.set(row.id,row);
        }
        const excluded=new Map();
        for (const row of [...(data.metadata?.filtrado?.juntas || []), ...(data.metadata?.filtrado?.excluidas || []), ...(data.metadata?.sin_tramo || [])]) {
            if (row?.id) excluded.set(row.id,row);
        }
        cached={data,observations,video:VIDEO.currentName,byId,excluded}; VA_CB.firmeOverlay=cached;
    }
    const excluded=cached.excluded.get(item.id), row=cached.byId.get(item.id);
    if (excluded || row?.grupo==='junta' || row?.grupo==='apartada') {
        const junta=excluded?.regla==='junta' || row?.grupo==='junta';
        const text=junta ? 'junta: no es deterioro'
            : typeof firmeMotivoExclusion==='function' && excluded ? firmeMotivoExclusion(excluded) : 'apartada del diagnóstico del firme';
        return {kind:junta?'junta':'apartada',cuenta:false,text,token:'--text2'};
    }
    if (!row) return desconocida;
    return {kind:row.cuenta?'indicio':'no_cuenta',cuenta:Boolean(row.cuenta),
        text:row.cuenta?'indicio usado en el diagnóstico por tramos':row.motivo,
        token:row.cuenta?vaCbToken(item):'--text2'};
}

function vaCbPosicionRotulo(rect, x, y, width, height) {
    const gap=4, left=rect.ox+gap, top=rect.oy+gap;
    return {
        left: Math.max(left, Math.min(x, rect.ox+rect.vw-gap-width)),
        top: Math.max(top, Math.min(y-height-2, rect.oy+rect.vh-gap-height)),
    };
}

// Rótulo breve; la explicación y la confianza siguen disponibles en la ficha.
function vaCbTextoRotulo(item,evaluacion,origin,hasMask,time) {
    const type=vaCbRotulo(item);
    const extra=[];
    const area=origin==='model' && typeof observationRoadCaption==='function' ? observationRoadCaption(item,time) : '';
    if (origin!=='model') extra.push('seguimiento');
    else if (hasMask) extra.push('segmentación');
    const states={junta:'junta, no deterioro',apartada:'excluida del diagnóstico',indicio:'indicio',
        no_cuenta:'no computa en el tramo',sin_clasificar:'sin clasificar'};
    if (evaluacion) extra.push(states[evaluacion.kind] || 'sin clasificar');
    if (area) extra.push(area);
    const confidence=origin==='model' ? ' '+vaCbNum(item.confidence) : '';
    const provenance=origin!=='model' ? 'seguimiento visual · ' : hasMask ? 'segmentación · ' : '';
    return {short:[type,...extra].join(' · '),
        detail:`${type}${confidence} · ${provenance}${evaluacion ? evaluacion.text+' · ' : ''}${area ? area+' · ' : ''}pendiente de revisión`};
}

function vaCbAbrirFichaRotulo(node) {
    const context=node?._context;
    if (!context || typeof VIDEO==='undefined' || typeof VISION==='undefined' || VISION.independent
            || context.video!==VIDEO.currentName || context.load!==(VIDEO.loadGeneration||0)
            || context.generation!==VISION.generation || context.observations!==VISION.observations
            || !VISION.observations.includes(context.item) || node.style.display==='none'
            || typeof showDetectionEvidence!=='function') return false;
    VIDEO.el?.pause?.();
    const item=context.item;
    const feature=Object.values(VISION.layers||{}).flatMap(layer=>layer.getSource?.()?.getFeatures?.()||[])
        .find(value=>value.get('id')===item.id) || new ol.Feature({...item});
    const anchor=typeof featureReferenceCoordinate==='function' ? featureReferenceCoordinate(feature) : null;
    showDetectionEvidence(feature,anchor || map.getView().getCenter());
    return true;
}

// Distribución geométrica: usa dimensiones medidas, no proximidad entre anclas.
// Si no cabe todo, devuelve overflow y el consumidor muestra una lista desplazable.
function vaCbPlanRotulos(rect,labels,obstacles=[]) {
    const gap=4,left=rect.ox+gap,right=rect.ox+rect.vw-gap,top=rect.oy+gap;
    // Franja inferior reservada a los mandos nativos; las cajas no se recortan.
    const bottom=rect.oy+rect.vh-Math.min(60,rect.vh*.4)-gap;
    const placed=obstacles.map(value=>({...value})),result=[];
    const overlap=(a,b)=>a.left<b.left+b.width+gap && a.left+a.width+gap>b.left
        && a.top<b.top+b.height+gap && a.top+a.height+gap>b.top;
    for (const label of labels) {
        const width=label.width,height=label.height;
        if (width>right-left || height>bottom-top) return {overflow:true,positions:[]};
        const clampX=x=>Math.max(left,Math.min(x,right-width));
        const clampY=y=>Math.max(top,Math.min(y,bottom-height));
        const preferred={left:clampX(label.x),top:clampY(label.y-height-2),width,height};
        const xs=[preferred.left,left,right-width];
        const ys=[preferred.top,clampY(label.y+4),top,bottom-height];
        for (const box of placed) {
            xs.push(clampX(box.left-width-gap),clampX(box.left+box.width+gap));
            ys.push(clampY(box.top-height-gap),clampY(box.top+box.height+gap));
        }
        const candidates=[];
        for (const x of new Set(xs)) for (const y of new Set(ys)) {
            const candidate={left:x,top:y,width,height};
            if (!placed.some(box=>overlap(candidate,box))) candidates.push(candidate);
        }
        candidates.sort((a,b)=>Math.abs(a.top-preferred.top)+Math.abs(a.left-preferred.left)*.35
            -Math.abs(b.top-preferred.top)-Math.abs(b.left-preferred.left)*.35);
        const chosen=candidates[0];
        if (!chosen) return {overflow:true,positions:[]};
        placed.push(chosen);result.push(chosen);
    }
    return {overflow:false,positions:result};
}

function vaCbDistribuirRotulos(overlay,rect,labels,noticeText='Pendiente de revisión') {
    if (!overlay._aviso) {
        const notice=document.createElement('div');notice.className='va-cb-aviso';
        notice.setAttribute('role','status');
        overlay.appendChild(notice);overlay._aviso=notice;
    }
    const notice=overlay._aviso;
    if (notice.textContent!==noticeText) notice.textContent=noticeText;
    notice.style.left=(rect.ox+4)+'px';notice.style.top=(rect.oy+4)+'px';
    notice.style.maxWidth=Math.max(1,rect.vw-8)+'px';
    const measured=notice.getBoundingClientRect?.();
    const obstacle={left:rect.ox+4,top:rect.oy+4,width:measured?.width||130,height:measured?.height||18};
    const plan=vaCbPlanRotulos(rect,labels,[obstacle]);
    overlay.dataset.rotulos=plan.overflow?'lista':'anclados';
    if (plan.overflow) {
        if (!overlay._lista) {
            const list=document.createElement('div');list.className='va-cb-lista';
            list.setAttribute('role','group');list.setAttribute('aria-label','Fotografías de todas las detecciones');
            overlay.appendChild(list);overlay._lista=list;
        }
        const list=overlay._lista;list.style.display='block';
        list.style.left=(rect.ox+4)+'px';list.style.top=(rect.oy+obstacle.height+12)+'px';
        list.style.width=Math.max(1,Math.min(275,rect.vw-8))+'px';
        list.style.maxHeight=Math.max(20,rect.vh-Math.min(60,rect.vh*.4)-obstacle.height-24)+'px';
        const current=[];
        for (const [index,label] of labels.entries()) {
            const node=label.node;node._guia.style.display='none';node._rotulo.style.display='none';
            let action=node._listAction;
            if (!action) {
                action=document.createElement(node._videoMaskOnly ? 'span' : 'button');
                action.className='va-cb-rotulo';
                if (!node._videoMaskOnly) {
                    action.type='button';
                    action.addEventListener('click',event=>{event.stopPropagation();vaCbAbrirFichaRotulo(node);});
                    action.addEventListener('focus',()=>VIDEO.el?.pause?.());
                }
                node._listAction=action;
            }
            action.textContent=(index+1)+'. '+label.text;action.title=node._rotulo.title;
            action.setAttribute('aria-label',action.title);action.style.borderLeftColor=node._rotulo.style.borderLeftColor;
            current.push(action);
        }
        if (current.length!==list.children.length || current.some((action,index)=>list.children[index]!==action)) list.replaceChildren(...current);
        return;
    }
    if (overlay._lista) overlay._lista.style.display='none';
    for (const [index,label] of labels.entries()) {
        const node=label.node,position=plan.positions[index];
        node._rotulo.style.left=(position.left-label.x-2)+'px';
        node._rotulo.style.top=(position.top-label.y-2)+'px';
        const endX=Math.max(position.left,Math.min(label.x,position.left+position.width));
        const endY=Math.max(position.top,Math.min(label.y,position.top+position.height));
        const dx=endX-label.x,dy=endY-label.y,length=Math.hypot(dx,dy);
        node._guia.style.display=length>5?'block':'none';node._guia.style.left='-2px';node._guia.style.top='-2px';
        node._guia.style.width=length+'px';node._guia.style.background=node._rotulo.style.borderLeftColor;
        node._guia.style.transform='rotate('+Math.atan2(dy,dx)+'rad)';
    }
}

function syncVisionOverlay(mediaTime) {
    const video = typeof VIDEO !== 'undefined' ? VIDEO.el : null;
    if (!video) return 0;
    const overlay = vaCbOverlay(true);
    if (!overlay) return 0;
    const ocultarCajas=()=>{for(const node of overlay._boxes.values()) node.style.display='none';};
    const observations = typeof VISION !== 'undefined' ? VISION.observations || [] : [];
    // Fuente independiente: sin sincronía acreditada con el vídeo abierto, sin cajas.
    if ((typeof VISION !== 'undefined' && VISION.independent) || video.seeking) { ocultarCajas();overlay.style.display = 'none'; return 0; }
    const tc = typeof videoOverlayTime==='function' ? videoOverlayTime(mediaTime)
        : Number.isFinite(mediaTime) ? mediaTime : Number(video.currentTime) || 0;
    if (!Number.isFinite(tc)) { ocultarCajas();overlay.style.display='none'; return 0; }
    vaCbHojaEstilo();
    const rect = vaCbRectVideo(video);
    // El rótulo debe medirse visible para mantenerlo dentro de la imagen.
    overlay.style.display = 'block';
    const rotulos = [];
    const visibles=new Set();
    let dibujadas = 0;
    // Mantener el aviso entre los fotogramas muestreados.
    const muestraSegmentada=observations.find(item=>vaCbRequiereMascara(item) && vaCbObservacionVisible(item));
    let mascaraNoDisponible=muestraSegmentada && (typeof visionMaskMatchesAlignedVideo!=='function'
        || !visionMaskMatchesAlignedVideo({item:muestraSegmentada,mask:muestraSegmentada.segmentation})) ? muestraSegmentada : null;
    const entries = typeof visionOverlayEntries === 'function' ? visionOverlayEntries(observations,tc)
        : observations.filter(item=>vaCbEnFotograma(item,tc)).map(item=>({key:String(item.id),item,bbox:item.bbox,origin:'model'}));
    for (const entry of entries) {
        const item=entry.item;
        if (!vaCbObservacionVisible(item)) continue;
        const requiereMascara=vaCbRequiereMascara(item);
        if (requiereMascara && (entry.origin!=='model' || !vaCbEnFotograma(item,tc))) continue;
        const caja = vaCbCajaValida(entry.bbox);
        if (!caja) {
            if (requiereMascara) mascaraNoDisponible ||= item;
            continue;
        }
        const key = entry.key;
        let node = overlay._boxes.get(key);
        if (!node) {
            node = document.createElement('div');
            node.className = 'va-cb-caja';
            node.dataset.id = key;
            node._videoMaskOnly=Boolean(entry.videoMaskOnly);
            const rotulo = document.createElement(entry.videoMaskOnly ? 'span' : 'button');
            rotulo.className = 'va-cb-rotulo';
            if (!entry.videoMaskOnly) {
                rotulo.type='button';
                rotulo.addEventListener('click', event=>{event.stopPropagation();vaCbAbrirFichaRotulo(node);});
                rotulo.addEventListener('focus',()=>VIDEO.el?.pause?.());
            }
            const guia=document.createElement('div');guia.className='va-cb-guia';guia.setAttribute('aria-hidden','true');
            node.appendChild(guia);node._guia=guia;
            node.appendChild(rotulo); node._rotulo = rotulo;
            overlay.appendChild(node); overlay._boxes.set(key, node);
        }
        const evaluacion=vaCbFirmeOverlayInfo(item);
        const color = `var(${evaluacion?.token || vaCbToken(item)})`;
        node.dataset.clasificacion=evaluacion?.kind || 'sin_evaluar';
        node.dataset.observationId=String(item.id);
        node.dataset.trackId=entry.trackId || '';
        node.dataset.origin=entry.origin;
        node.dataset.pts=String(entry.sample?.pts ?? item.t);
        node.dataset.seedPts=String(entry.sample?.seed_pts ?? item.t);
        node.dataset.frame=String(entry.sample?.frame ?? item.frame);
        const x = rect.ox + caja[0] * rect.vw, y = rect.oy + caja[1] * rect.vh;
        // La caja conserva sus coordenadas; sólo se distribuyen sus rótulos.
        node.style.display = 'block';
        node.style.left = x + 'px'; node.style.top = y + 'px';
        node.style.width = (caja[2] * rect.vw) + 'px'; node.style.height = (caja[3] * rect.vh) + 'px';
        const hasMask=typeof visionOverlayMask==='function' && visionOverlayMask(node,entry,rect,caja,color,requiereMascara);
        if ((entry.videoMaskOnly || requiereMascara) && !hasMask) {
            if (requiereMascara) mascaraNoDisponible ||= item;
            continue;
        }
        // Mantener los 2 px de borde: son parte del anclaje del SVG y del rótulo.
        node.style.borderColor=requiereMascara ? 'transparent' : color;
        node.style.boxShadow=requiereMascara ? 'none' : '';
        node._rotulo.style.borderLeftColor=color;
        node.dataset.geometry=hasMask ? 'segmentation' : 'bbox';
        const label=vaCbTextoRotulo(item,evaluacion,entry.origin,hasMask,tc);
        node._rotulo.textContent=label.short;
        node._rotulo.title=label.detail+(entry.videoMaskOnly ? '' : ' · Ver fotografía y detalle');
        node._rotulo.setAttribute('aria-label',node._rotulo.title);
        node._rotulo.style.display='block';
        node._rotulo.style.maxWidth=Math.max(1,Math.min(260,rect.vw-8))+'px';
        node._rotulo.style.left='0px';node._rotulo.style.top='0px';node._rotulo.style.bottom='auto';
        node._context={item,video:VIDEO.currentName,load:VIDEO.loadGeneration||0,generation:VISION.generation,
            observations:VISION.observations};
        const labelRect=node._rotulo.getBoundingClientRect?.();
        const width=labelRect?.width || node._rotulo.offsetWidth || Math.min(260,label.short.length*6+12);
        const height=labelRect?.height || node._rotulo.offsetHeight || 17;
        rotulos.push({node,x,y,width,height,text:label.short});
        visibles.add(node);
        dibujadas++;
    }
    for(const node of overlay._boxes.values()) if(!visibles.has(node)) node.style.display='none';
    if (dibujadas || mascaraNoDisponible) {
        const tipo=mascaraNoDisponible?.domain==='firme' ? 'firme' : 'barrera';
        const aviso=mascaraNoDisponible ? `Segmentación de ${tipo} no disponible en esta reproducción.` : 'Pendiente de revisión';
        vaCbDistribuirRotulos(overlay,rect,rotulos,aviso);
    }
    overlay.style.display = dibujadas || mascaraNoDisponible ? 'block' : 'none';
    return dibujadas;
}

function resetVisionOverlay() {
    VA_CB.firmeOverlay=null;
    const overlay = vaCbOverlay(false);
    if (!overlay) return;
    overlay.replaceChildren?.(); overlay._boxes = new Map(); overlay._aviso=null;overlay._lista=null; overlay.style.display = 'none';
}
