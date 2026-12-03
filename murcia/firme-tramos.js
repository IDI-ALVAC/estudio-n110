'use strict';
// ═══════════════════════════════════════════════════════════════════════
// Firme por tramos de 100 m (21/10/2026). Capa del mapa, leyenda y ficha del
// tramo sobre GET /api/firme-tramos (tramos_capa.py → tramos.py, FUENTE ÚNICA
// del corte por hectómetro de p.k. y del color; el informe usa el mismo
// cálculo). Aquí no se corta ni se colorea nada: se pinta lo que manda el
// servidor (props.color / props.token) y se explica.
//
// Honestidad del dato (CLAUDE.md): el color es un INDICIO automático sin
// revisar (la clase más grave con conf ≥ umbral en ≥ N fotogramas), no un
// estado NT ni IRI; «sin indicios detectados» no es «buen estado»; la posición
// es la del GPS de la CÁMARA; la vista cenital solo enseña el carril de la
// cámara y su escala no está validada. Las juntas (JC, JA) nunca colorean.
//
// HTML generado desde JS: SOLO var(--…) (tokens --firme-* en :root de
// index.html). En ol.style se resuelven los tokens con getComputedStyle y, si
// faltan, se usa el hex de metadata.paleta del servidor.
//
// Enganches en gis-core.js (todos con typeof): loadVisionResults →
// loadFirmeTramos, clearVisionResults → resetFirmeTramos, applyVisionFilters →
// syncFirmeTramosVisibility, onMapClick → showFirmeTramo (rama
// feature.get('firme_tramo')). El interruptor Firmes enciende los tramos y
// apaga las chinchetas de firme; sus fotos siguen en «Ver detecciones».
//
// Ids estables (grabación): capa FIRME_TRAMOS.layer, leyenda #map-legend-firme,
// ficha #firme-tramo-viewer[data-tramo] con #firme-tramo-titulo,
// #firme-tramo-chip, #firme-tramo-cenital (img[data-t]), #firme-tramo-patologias,
// #firme-tramo-juntas, #firme-tramo-aviso y los botones #firme-tramo-reproducir,
// -anterior, -siguiente, -detecciones, -mapa y -cerrar.
// ═══════════════════════════════════════════════════════════════════════
const FIRME_TRAMOS = {generation:0, video:'', data:null, features:[], byId:new Map(), order:[], layer:null,
    selected:null, error:null, loading:false, stop:null, styles:new Map(), colors:new Map(), listaAbierta:false};

// De más a menos grave, como CRITERIO_FIRME["prioridad"] + sin indicios + sin analizar.
const FIRME_TRAMOS_ORDEN = ['negro', 'rojo', 'naranja', 'amarillo_fuerte', 'amarillo', 'azul', 'verde', 'gris'];
// Respaldo si la respuesta no trae metadata.paleta (mismos tokens que tramos.PALETA_FIRME).
const FIRME_TRAMOS_TOKENS = {negro:'--firme-bache', rojo:'--firme-malla', naranja:'--firme-mixta',
    amarillo_fuerte:'--firme-transversal', amarillo:'--firme-longitudinal', azul:'--firme-reparacion',
    verde:'--firme-sin-indicios', gris:'--firme-sin-dato'};
// Respaldo de textos si falta metadata.criterio (los manda el servidor, versionados).
const FIRME_TRAMOS_ETIQUETAS = {
    negro:{etiqueta:'Bache', clases:['D2'], modo:'alguna'},
    rojo:{etiqueta:'Fisuración en malla', clases:['F4'], modo:'alguna'},
    naranja:{etiqueta:'Fisuras longitudinal y transversal', clases:['F1', 'F2'], modo:'todas'},
    amarillo_fuerte:{etiqueta:'Fisura transversal', clases:['F2'], modo:'alguna'},
    amarillo:{etiqueta:'Fisura longitudinal u otro deterioro', clases:['F1', 'F3', 'D1', 'T1', 'T2', 'O1', 'O2'], modo:'alguna'},
    azul:{etiqueta:'Fisura sellada (reparación), sin deterioro detectado', clases:['F5'], modo:'alguna'},
    verde:{etiqueta:'Sin indicios detectados', clases:[], modo:'alguna'},
    gris:{etiqueta:'Sin analizar o no concluyente', clases:[], modo:'alguna'},
};
// Por encima del recorrido (95 completo, 96 recorrido) y por debajo del coche
// (98), de las capas VA (100) y de las señales (101).
const FIRME_TRAMOS_ZINDEX = 97;

function firmeEscape(value) {
    return String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'})[ch]);
}

// Coma decimal (como el informe y la leyenda de señales).
function firmeNum(value, decimales) {
    const numero = Number(value);
    if (value === null || value === undefined || value === '' || !Number.isFinite(numero)) return '—';
    return numero.toFixed(decimales ?? 2).replace('.', ',');
}

function firmePlural(n, uno, varios) {
    return Number(n) === 1 ? uno : varios;
}

// Token CSS del color: el que manda el servidor si es un --firme-*; si no, la tabla de respaldo.
function firmeTramoToken(color, propio) {
    const valido = token => typeof token === 'string' && /^--firme-[a-z-]+$/.test(token);
    if (valido(propio)) return propio;
    const paleta = FIRME_TRAMOS.data?.metadata?.paleta?.[color]?.token;
    if (valido(paleta)) return paleta;
    return FIRME_TRAMOS_TOKENS[color] || FIRME_TRAMOS_TOKENS.gris;
}

function firmeCssVar(token) {
    try {
        return String(getComputedStyle(document.documentElement).getPropertyValue(token) || '').trim();
    } catch (_) {
        return '';
    }
}

// Color resuelto para ol.style (el canvas no entiende var(--…)). Se cachea por
// color; se vacía al cargar otra respuesta.
function firmeTramoColor(color) {
    const clave = String(color || 'gris');
    if (FIRME_TRAMOS.colors.has(clave)) return FIRME_TRAMOS.colors.get(clave);
    let valor = firmeCssVar(firmeTramoToken(clave));
    if (!valor) valor = String(FIRME_TRAMOS.data?.metadata?.paleta?.[clave]?.hex || '').trim();
    if (!valor) return 'rgba(128,128,128,1)';
    FIRME_TRAMOS.colors.set(clave, valor);
    return valor;
}

// '#rrggbb' | '#rgb' | 'rgb(…)' → rgba con alfa (solo simbología del mapa).
function firmeRgba(color, alpha) {
    const valor = String(color || '').trim();
    let r, g, b;
    let m = valor.match(/^#([0-9a-f]{6})$/i);
    if (m) { r = parseInt(m[1].slice(0, 2), 16); g = parseInt(m[1].slice(2, 4), 16); b = parseInt(m[1].slice(4, 6), 16); }
    else if ((m = valor.match(/^#([0-9a-f]{3})$/i))) { [r, g, b] = [...m[1]].map(ch => parseInt(ch + ch, 16)); }
    else if ((m = valor.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i))) { [r, g, b] = [m[1], m[2], m[3]].map(Number); }
    else return valor;
    return `rgba(${r},${g},${b},${alpha})`;
}

// Con el mosaico cenital pintado (resolución ≤ 1,5 m/px) la banda de 8 px
// taparía el firme. Con orden-mapa.js la capa pasa DEBAJO del mosaico y la
// banda se ensancha hasta asomar como un marco de color alrededor de la imagen;
// sin él, se adelgaza y se vuelve translúcida.
function firmeCenitalFino(resolution) {
    if (typeof ordenMapaCenitalVisible === 'function') return ordenMapaCenitalVisible(resolution);
    return Number(resolution) <= 1.5 && typeof CENITAL !== 'undefined' && Boolean(CENITAL?.raster);
}

function firmeTramoStyle(feature, resolution) {
    const color = String(feature.get('color') || 'gris');
    const seleccionado = FIRME_TRAMOS.selected != null && FIRME_TRAMOS.selected === feature.get('firme_tramo');
    const fino = firmeCenitalFino(resolution);
    const marco = fino && typeof ordenMapaSemiancho === 'function' ? Math.max(8, Math.round(2 * ordenMapaSemiancho(resolution))) : 0;
    const parcial = feature.get('parcial') === true;
    const clave = `${color}|${seleccionado ? 1 : 0}|${fino ? 1 : 0}|${marco}|${parcial ? 1 : 0}`;
    const cacheado = FIRME_TRAMOS.styles.get(clave);
    if (cacheado) return cacheado;
    const valor = firmeTramoColor(color);
    // Gris (sin analizar, parcial o fuera del eje) va discontinuo: «no hay dato», no «bien».
    const discontinuo = color === 'gris' || parcial ? [10, 8] : undefined;
    let estilo;
    if (marco) {
        // Bajo el mosaico (orden-mapa.js): el color asoma 3 px a cada lado de la imagen.
        estilo = [];
        if (seleccionado) estilo.push(new ol.style.Style({zIndex:0, stroke:new ol.style.Stroke({
            color:firmeCssVar('--texto') || 'rgba(26,39,51,1)', width:marco + 5, lineCap:'butt'})}));
        estilo.push(new ol.style.Style({zIndex:1, stroke:new ol.style.Stroke({color:valor, width:marco, lineCap:'butt', lineDash:discontinuo})}));
    } else if (fino) {
        estilo = [new ol.style.Style({stroke:new ol.style.Stroke({color:firmeRgba(valor, seleccionado ? 0.85 : 0.55),
            width:seleccionado ? 6 : 4, lineCap:'butt', lineDash:discontinuo})})];
    } else {
        estilo = [];
        if (seleccionado) {
            estilo.push(new ol.style.Style({zIndex:0, stroke:new ol.style.Stroke({
                color:firmeCssVar('--texto') || 'rgba(26,39,51,1)', width:17, lineCap:'butt'})}));
        }
        estilo.push(new ol.style.Style({zIndex:1, stroke:new ol.style.Stroke({color:'rgba(255,255,255,0.95)', width:12, lineCap:'butt'})}));
        estilo.push(new ol.style.Style({zIndex:2, stroke:new ol.style.Stroke({color:valor, width:8, lineCap:'butt', lineDash:discontinuo})}));
        // Marca de hectómetro al principio de cada tramo.
        estilo.push(new ol.style.Style({zIndex:3,
            geometry:f => new ol.geom.Point(f.getGeometry().getFirstCoordinate()),
            image:new ol.style.Circle({radius:3, fill:new ol.style.Fill({color:'rgba(255,255,255,1)'}),
                stroke:new ol.style.Stroke({color:'rgba(26,39,51,0.9)', width:1})})}));
    }
    FIRME_TRAMOS.styles.set(clave, estilo);
    return estilo;
}

// Lo que applyVisionFilters decidiría para la capa de chinchetas de firme.
function firmeChinchetasBase() {
    if (typeof isVisionCategoryVisible === 'function' && !isVisionCategoryVisible('firmes')) return false;
    const dominio = document.getElementById('vision-domain')?.value || '';
    return !dominio || typeof visionCategory !== 'function' || visionCategory(dominio) === 'firmes';
}

function firmeTramosVisible() {
    return Boolean(FIRME_TRAMOS.layer && FIRME_TRAMOS.features.length
        && (typeof VIDEO === 'undefined' || FIRME_TRAMOS.video === VIDEO.currentName)
        && firmeChinchetasBase());
}

// Interruptor Firmes: con tramos, capa de tramos y leyenda; sin tramos (error,
// sin GPS, servidor antiguo) quedan las chinchetas de siempre.
function syncFirmeTramosVisibility() {
    const visible = firmeTramosVisible();
    if (FIRME_TRAMOS.layer) FIRME_TRAMOS.layer.setVisible(visible);
    const chinchetas = typeof VISION !== 'undefined' ? VISION.layers?.firmes : null;
    if (chinchetas) chinchetas.setVisible(firmeChinchetasBase() && !visible);
    if (visible) renderFirmeLegend();
    else {
        hideFirmeLegend();
        if (FIRME_TRAMOS.selected != null) closeFirmeTramo();
    }
    if (typeof refreshStudyExportControls === 'function') refreshStudyExportControls();
    return visible;
}

// Código del catálogo de deterioros de la NT 1/2026 (F1 → F.1). Las juntas
// (JC, JA) no son de la NT: sin código visible, solo su nombre.
function firmeCodigoNT(codigo) {
    const valor = String(codigo ?? '').trim();
    return /^[DFOT]\d$/.test(valor) ? valor[0] + '.' + valor.slice(1) : '';
}

// Textos del servidor (tramos.py) en lenguaje de inspección: «conf.» →
// «confianza», códigos internos (F4) → código de la NT (F.4).
function firmeTextoLlano(texto) {
    const valor = typeof textoTecnico === 'function' ? textoTecnico(texto) : String(texto ?? '');
    return valor.replace(/\bconf\.\s*/g, 'confianza ')
        .replace(/\(([DFOT])(\d)\)/g, '($1.$2)').replace(/\b([DFOT])(\d)\b(?![.\d])/g, '$1.$2');
}

// Sufijo en #vision-status (solo errores o ausencia de tramos; la leyenda dice el resto).
function firmeTramosEstado(texto) {
    const status = document.getElementById('vision-status');
    if (!status) return;
    const base = String(status.textContent || '').replace(/(?:^| · )Firme por tramos: .*$/, '');
    status.textContent = texto ? (base ? base + ' · ' : '') + 'Firme por tramos: ' + firmeTextoLlano(texto) : base;
}

// Solo lee resultados ya calculados (GET, válido en modo consulta). opciones:
// {conf, road} se pasan tal cual al servidor (conf ajusta el umbral y el
// servidor avisa de que entonces no es comparable con el informe).
async function readFirmeTramos(nombre, opciones) {
    const params = new URLSearchParams({file:nombre});
    if (opciones?.conf !== undefined && opciones?.conf !== null) params.set('conf', String(opciones.conf));
    if (opciones?.road) params.set('road', String(opciones.road));
    const response = await fetch('/api/firme-tramos?' + params.toString());
    let body;
    try { body = await response.json(); } catch (_) { body = null; }
    if (!response.ok) throw new Error(body?.error || 'el servicio de tramos no respondió');
    if (!body || !Array.isArray(body.features)) throw new Error('sin datos de tramos');
    if (body.metadata?.video && body.metadata.video !== nombre) throw new Error('los tramos corresponden a otro vídeo');
    return body;
}

async function loadFirmeTramos(video, opciones, datosLeidos) {
    const nombre = video || (typeof VIDEO !== 'undefined' ? VIDEO.currentName : '');
    resetFirmeTramos();
    if (!nombre || (typeof VISION !== 'undefined' && VISION.independent)) return null;
    const generation = FIRME_TRAMOS.generation;
    const visionGeneration = typeof VISION !== 'undefined' ? VISION.generation : null;
    const obsoleta = () => generation !== FIRME_TRAMOS.generation
        || (typeof VIDEO !== 'undefined' && nombre !== VIDEO.currentName)
        || (visionGeneration !== null && VISION.generation !== visionGeneration);
    FIRME_TRAMOS.video = nombre;
    FIRME_TRAMOS.loading = true;
    let data;
    try {
        data = datosLeidos ?? await readFirmeTramos(nombre, opciones);
        if (obsoleta()) return null;
    } catch (error) {
        if (obsoleta()) return null;
        FIRME_TRAMOS.loading = false;
        FIRME_TRAMOS.error = error.message || String(error);
        firmeTramosEstado('no disponible (' + FIRME_TRAMOS.error + ')');
        syncFirmeTramosVisibility();
        return null;
    }
    FIRME_TRAMOS.loading = false;
    try {
        renderFirmeTramos(data, nombre);
    } catch (error) {
        // Nunca a medias: sin capa vuelven las chinchetas de firme.
        resetFirmeTramos();
        firmeTramosEstado('no se pudo dibujar (' + (error?.message || error) + ')');
        return null;
    }
    if (!data.features.length) {
        const motivo = (data.metadata?.avisos || []).find(aviso => /GPS|tramos/i.test(String(aviso)));
        firmeTramosEstado('sin tramos' + (motivo ? ' (' + motivo + ')' : ''));
    } else firmeTramosEstado('');
    return data;
}

// `video`: el pedido (por defecto el de la respuesta); la ficha y el vídeo solo
// actúan mientras siga abierto ese mismo vídeo.
function renderFirmeTramos(data, video) {
    FIRME_TRAMOS.video = String(video || FIRME_TRAMOS.video || data?.metadata?.video || '');
    const features = new ol.format.GeoJSON().readFeatures(data, {dataProjection:'EPSG:4326', featureProjection:'EPSG:3857'});
    for (const feature of features) {
        if (!feature.get('firme_tramo')) feature.set('firme_tramo', String(feature.getId() ?? ''), true);
        // Título si el tramo sale en el panel de resultados junto a otro elemento.
        feature.set('nombre', 'Tramo de firme · ' + (feature.get('etiqueta') || feature.get('firme_tramo')), true);
    }
    features.sort((a, b) => (Number(a.get('indice')) || 0) - (Number(b.get('indice')) || 0));
    FIRME_TRAMOS.data = data;
    FIRME_TRAMOS.features = features;
    FIRME_TRAMOS.byId = new Map(features.map(feature => [String(feature.get('firme_tramo')), feature]));
    FIRME_TRAMOS.order = features.map(feature => String(feature.get('firme_tramo')));
    FIRME_TRAMOS.colors.clear();
    FIRME_TRAMOS.styles.clear();
    if (features.length && typeof map !== 'undefined' && map) {
        FIRME_TRAMOS.layer = new ol.layer.Vector({source:new ol.source.Vector({features}), zIndex:FIRME_TRAMOS_ZINDEX,
            visible:false, style:(feature, resolution) => firmeTramoStyle(feature, resolution)});
        map.addLayer(FIRME_TRAMOS.layer);
    }
    syncFirmeTramosVisibility();
    if (typeof renderContencionBalizamientoLegends === 'function') renderContencionBalizamientoLegends();
    // También en pausa: reutiliza el PTS presentado, sin adelantar el vídeo.
    if (typeof syncVisionOverlay === 'function') syncVisionOverlay();
}

function resetFirmeTramos() {
    FIRME_TRAMOS.generation++;
    disarmFirmeTramoStop();
    closeFirmeTramo();
    if (FIRME_TRAMOS.layer && typeof map !== 'undefined' && map) map.removeLayer(FIRME_TRAMOS.layer);
    FIRME_TRAMOS.layer = null;
    FIRME_TRAMOS.data = null;
    FIRME_TRAMOS.features = [];
    FIRME_TRAMOS.byId = new Map();
    FIRME_TRAMOS.order = [];
    FIRME_TRAMOS.video = '';
    FIRME_TRAMOS.error = null;
    FIRME_TRAMOS.loading = false;
    FIRME_TRAMOS.listaAbierta = false;
    syncFirmeTramosVisibility();
    if (typeof renderContencionBalizamientoLegends === 'function') renderContencionBalizamientoLegends();
    // Al retirar los tramos no debe permanecer su clasificación en las cajas.
    if (typeof syncVisionOverlay === 'function') syncVisionOverlay();
}

// ── Leyenda (map-legend.js, orden 20: debajo de la de señales) ──
function firmeTramosLeyendaFilas(data) {
    const criterio = data?.metadata?.criterio || {};
    const textos = {};
    for (const regla of Array.isArray(criterio.prioridad) ? criterio.prioridad : []) {
        if (regla?.color) textos[regla.color] = {etiqueta:regla.etiqueta, clases:regla.clases || [], modo:regla.modo};
    }
    if (criterio.sin_indicios?.color) textos[criterio.sin_indicios.color] = {etiqueta:criterio.sin_indicios.etiqueta, clases:[]};
    if (criterio.sin_analizar?.color) textos[criterio.sin_analizar.color] = {etiqueta:criterio.sin_analizar.etiqueta, clases:[]};
    const conteo = {};
    for (const feature of data?.features || []) {
        const color = feature?.properties?.color || 'gris';
        conteo[color] = (conteo[color] || 0) + 1;
    }
    return FIRME_TRAMOS_ORDEN.map(color => {
        const texto = {...FIRME_TRAMOS_ETIQUETAS[color], ...(textos[color] || {})};
        // Códigos de la NT 1/2026 (F.1, D.2…), que es como los lee un técnico.
        const clases = (Array.isArray(texto.clases) ? texto.clases : []).map(firmeCodigoNT).filter(Boolean);
        const codigos = !clases.length ? '' : texto.modo === 'todas' ? clases.join('+')
            : clases.length <= 2 ? clases.join(', ') : clases.slice(0, 2).join(', ') + '…';
        return {color, token:firmeTramoToken(color), tramos:conteo[color] || 0,
            etiqueta:(texto.etiqueta || color) + (codigos ? ` (${codigos})` : ''),
            titulo:clases.length ? 'Deterioros de la NT 1/2026: ' + clases.join(', ') : String(texto.etiqueta || '')};
    });
}

function firmeTramosLeyendaHtml(data) {
    const meta = data?.metadata || {};
    const umbral = meta.umbral?.min_confidence ?? meta.criterio?.min_confidence;
    const minimo = meta.criterio?.min_fotogramas;
    const total = (data?.features || []).length;
    let html = mapLegendHeader('Patología más grave detectada', `${total} ${firmePlural(total, 'tramo', 'tramos')}`);
    html += firmeTramosLeyendaFilas(data).map(fila => mapLegendRow({token:fila.token, etiqueta:fila.etiqueta,
        valor:String(fila.tramos), titulo:fila.titulo, forma:'linea'})).join('');
    html += mapLegendPie('Valoración automática · «sin indicios» no confirma buen estado.');
    html += '<details class="map-legend-details" data-legend-detail="criteria"><summary>Criterio y alcance</summary>';
    html += mapLegendPie(`Detección automática pendiente de comprobación en campo: confianza mínima ${firmeNum(umbral, 2)} `
        + `en ${minimo ?? '—'} o más fotogramas. «Sin indicios» no significa buen estado.`);
    html += mapLegendPie('Las juntas de carril y de arcén no dan color. Discontinuo: tramo parcial o sin analizar. '
        + 'Posición del vehículo, no del deterioro.');
    html += '</details>';
    if (meta.umbral?.ajustado) html += mapLegendPie('Confianza mínima distinta de la del informe: colores no comparables con él.');
    return html;
}

function renderFirmeLegend() {
    if (typeof showMapLegend !== 'function' || !FIRME_TRAMOS.data) return null;
    return showMapLegend('firme', firmeTramosLeyendaHtml(FIRME_TRAMOS.data), 20, {titulo:'Firme · tramos de 100 m'});
}

function hideFirmeLegend() {
    if (typeof hideMapLegend === 'function') hideMapLegend('firme');
}

// ── Ficha del tramo ──
function firmeTramoFeature(ref) {
    if (ref && typeof ref.get === 'function') return ref;
    if (typeof ref === 'number') return FIRME_TRAMOS.byId.get(FIRME_TRAMOS.order[ref]) || null;
    return FIRME_TRAMOS.byId.get(String(ref ?? '')) || null;
}

function firmeTramoProps(ref) {
    const feature = firmeTramoFeature(ref);
    if (!feature) return null;
    const props = {...feature.getProperties()};
    delete props.geometry;
    return props;
}

// Clases por gravedad (orden de la prioridad del criterio) y luego por código.
function firmeTramoClasesOrdenadas(clases, criterio) {
    const reglas = Array.isArray(criterio?.prioridad) ? criterio.prioridad : [];
    const rango = codigo => {
        const i = reglas.findIndex(regla => (regla.clases || []).includes(codigo));
        return i < 0 ? reglas.length : i;
    };
    return Object.values(clases || {}).filter(c => c && c.codigo)
        .sort((a, b) => rango(a.codigo) - rango(b.codigo) || String(a.codigo).localeCompare(String(b.codigo)));
}

function firmeTramoClaseHtml(clase, grupo) {
    const n = Number(clase.n) || 0, fotogramas = Number(clase.fotogramas) || 0;
    const cuenta = grupo === 'junta' ? 'no da color'
        : clase.presente ? 'cumple el criterio' : 'no cumple: ' + (firmeTextoLlano(clase.motivo) || 'vista en pocos fotogramas');
    return `<li class="${grupo === 'deterioro' && clase.presente ? 'presente' : ''}" data-clase="${firmeEscape(clase.codigo)}">`
        + `<b>${firmeEscape(firmeCodigoNT(clase.codigo))}</b><span>${firmeEscape(clase.etiqueta || clase.codigo)} — `
        + `${n} ${firmePlural(n, 'detección', 'detecciones')} en ${fotogramas} ${firmePlural(fotogramas, 'fotograma', 'fotogramas')}`
        + ` · confianza máx. ${firmeNum(clase.conf_max, 2)}</span>`
        + `<span class="firme-tramo-cuenta">${firmeEscape(cuenta)}</span></li>`;
}

// Cada detección del intervalo con su papel: cuenta para el color, no llega al
// criterio, junta o apartada por el filtro del servidor (con su motivo).
function firmeMotivoExclusion(apartada) {
    if (apartada?.regla === 'junta') return 'junta: no es deterioro y no da color al tramo';
    if (apartada?.regla === 'fisura_en_malla') return 'fisura dentro de una fisuración en malla del mismo fotograma: se cuenta como parte de la malla';
    if (apartada?.regla === 'distancia') {
        const distancia = apartada.distancia_nominal_m;
        return 'fuera de la zona de firme analizada' + (distancia !== null && distancia !== undefined && Number.isFinite(Number(distancia))
            ? ' (' + firmeNum(distancia, 1) + ' m estimados desde la cámara; escala sin validar)' : ': no se puede estimar la distancia desde la cámara');
    }
    if (apartada?.regla === 'sin_tiempo') return 'sin un instante verificable en el vídeo';
    if (apartada?.regla === 'sin_tramo') return 'fuera del intervalo con recorrido conocido';
    return 'no cumple el criterio de selección del análisis';
}

function firmeTramoDetecciones(props, data, observaciones) {
    if (!props) return [];
    const firme = props.firme || {};
    const porId = new Map((observaciones || []).filter(o => o && o.id).map(o => [o.id, o]));
    const filas = [];
    const vistos = new Set();
    const anadir = (clase, grupo) => {
        const validos = new Set(clase.ids_validos || []);
        for (const id of clase.ids || []) {
            if (!id || vistos.has(id)) continue;
            vistos.add(id);
            const o = porId.get(id) || {};
            const valida = validos.has(id);
            let motivo;
            if (grupo === 'junta') motivo = 'junta: no da color';
            else if (!valida) motivo = 'por debajo de la confianza mínima';
            else if (clase.presente) motivo = 'cuenta para el color';
            else motivo = 'deterioro visto en pocos fotogramas';
            filas.push({id, grupo, codigo:clase.codigo, etiqueta:clase.etiqueta || o.class_label || clase.codigo,
                t:Number.isFinite(Number(o.t)) ? Number(o.t) : null,
                conf:Number.isFinite(Number(o.confidence)) ? Number(o.confidence) : null,
                cuenta:grupo === 'deterioro' && Boolean(clase.presente) && valida, motivo});
        }
    };
    Object.values(firme.clases || {}).forEach(clase => anadir(clase, 'deterioro'));
    Object.values(firme.juntas || {}).forEach(clase => anadir(clase, 'junta'));
    const t0 = Number(props.t0), t1 = Number(props.t1), desfase = Number(data?.metadata?.desfase_s) || 0;
    for (const apartada of data?.metadata?.filtrado?.excluidas || []) {
        const t = Number(apartada?.t) + desfase;
        if (!apartada?.id || vistos.has(apartada.id) || !Number.isFinite(t)) continue;
        if (!(t >= t0 && (t < t1 || (props.cierra_t1 && t === t1)))) continue;
        vistos.add(apartada.id);
        const o = porId.get(apartada.id) || {};
        filas.push({id:apartada.id, grupo:'apartada', codigo:apartada.class_name, etiqueta:o.class_label || apartada.class_name,
            t:Number(apartada.t), conf:Number.isFinite(Number(apartada.confidence)) ? Number(apartada.confidence) : null,
            cuenta:false, motivo:'apartada: ' + firmeMotivoExclusion(apartada)});
    }
    return filas.sort((a, b) => (a.t ?? Infinity) - (b.t ?? Infinity) || String(a.id).localeCompare(String(b.id)));
}

function firmeTramoDeteccionesHtml(filas) {
    if (!filas.length) return '<p class="firme-tramo-pie">Sin detecciones de firme en este intervalo.</p>';
    return '<p class="firme-tramo-pie">Pulsa una fila para ver la fotografía real (recorte y fotograma completo).</p>'
        + filas.map(f => {
            const codigo = firmeCodigoNT(f.codigo);
            return `<button type="button" class="firme-tramo-det${f.cuenta ? '' : ' no-cuenta'}" data-det="${firmeEscape(f.id)}">`
                + `${firmeEscape(f.t === null ? '— s' : firmeNum(f.t, 2) + ' s')} · ${codigo ? `<b>${firmeEscape(codigo)}</b> ` : ''}${firmeEscape(f.etiqueta)}`
                + ` · confianza ${firmeEscape(firmeNum(f.conf, 2))} · ${firmeEscape(f.motivo)}</button>`;
        }).join('');
}

function firmeTramoAvisosContextuales(props, data) {
    const meta = data?.metadata || {};
    const firme = props?.firme || {};
    const avisos = [];
    if ((props?.color || firme.color) === 'verde') avisos.push('«Sin indicios detectados» no acredita buen estado.');
    if (props?.parcial) avisos.push('Tramo parcial: no concluyente.');
    if (props?.referencia === 'fuera_de_eje') avisos.push('La posición del vehículo queda fuera del eje de la carretera: sin p.k.');
    if (props?.referencia === 'distancia_gps') avisos.push('Sin eje con p.k.: tramo medido por distancia recorrida.');
    if (meta.umbral?.ajustado) avisos.push('Confianza mínima distinta de la del informe: los colores no son comparables con él.');
    return avisos;
}

function firmeTramoAvisos(props, data) {
    const avisos = [];
    if (props?.firme?.revisado !== true) avisos.push('Indicio automático pendiente de comprobación en campo: no es un estado según la Nota Técnica, ni una auscultación, ni un IRI.');
    avisos.push('Posición del vehículo, no del deterioro; cada detección se asigna por su instante (la calzada vista queda unos metros por delante).');
    avisos.push(props?.cenital?.aviso || 'Vista cenital aproximada: solo el carril recorrido; medidas sin contraste topográfico en campo.');
    return [...avisos, ...firmeTramoAvisosContextuales(props, data)];
}

// HTML de la ficha. posicion = {indice, total, video}. Solo var(--…).
function firmeTramoEtiqueta(props) {
    const pk = valor => {
        const metros = Math.round(Number(valor) * 1000);
        return Math.floor(metros / 1000) + '+' + String(metros % 1000).padStart(3, '0');
    };
    if (props?.parcial && props.pk_ini != null && props.pk_fin != null
        && Number.isFinite(Number(props.pk_ini)) && Number.isFinite(Number(props.pk_fin))) {
        return 'p.k. ' + pk(props.pk_ini) + ' – ' + pk(props.pk_fin) + ' (parcial)';
    }
    return props?.etiqueta || props?.firme_tramo || 'tramo';
}

function firmeTramoPanelHtml(props, data, posicion) {
    const e = firmeEscape;
    const firme = props?.firme || {};
    const meta = data?.metadata || {};
    const pos = posicion || {};
    const color = props?.color || firme.color || 'gris';
    const token = firmeTramoToken(color, props?.token);
    const duracion = Number(props?.duracion_s);
    const titulo = `Firme · ${firmeTramoEtiqueta(props)}`
        + (Number.isFinite(duracion) ? ` · ${firmeNum(duracion, 1)} s` : '');
    const fotogramas = props?.fotogramas_analizados;
    const resumen = [props?.firme_tramo,
        Number.isFinite(Number(props?.longitud_m)) ? `${firmeNum(props.longitud_m, 0)} m de recorrido GPS` : null,
        fotogramas !== null && fotogramas !== undefined
            ? `${fotogramas} ${firmePlural(fotogramas, 'fotograma analizado', 'fotogramas analizados')}${props.fotogramas_estimados ? ' (estimado)' : ''}`
            : null,
        props?.parcial ? 'tramo parcial' : null].filter(Boolean).join(' · ');
    let html = '<div class="firme-tramo-cab">'
        + `<strong id="firme-tramo-titulo">${e(titulo)}</strong>`
        + '<button type="button" class="firme-tramo-cerrar" id="firme-tramo-cerrar" aria-label="Cerrar la ficha del tramo">×</button></div>';
    html += '<div class="firme-tramo-contenido"><div class="firme-tramo-estado">'
        + `<span class="firme-chip" id="firme-tramo-chip" data-color="${e(color)}">`
        + `<span class="firme-chip-muestra${color === 'gris' || props?.parcial ? ' discontinua' : ''}" style="background:var(${token})"></span>`
        + `${e(props?.etiqueta_color || firme.etiqueta || color)}</span>`
        + `<span class="firme-tramo-meta">${e(resumen)}</span></div>`;
    if (firme.motivo_color) html += `<p class="firme-tramo-motivo" id="firme-tramo-motivo">${e(firmeTextoLlano(firme.motivo_color))}</p>`;

    // Tira cenital: bloques publicados con t en [t0, t1), en orden de t; en
    // cada bloque el eje X es el avance, así que seguidos leen en el sentido de la marcha.
    const bloques = (props?.cenital?.bloques || [])
        .filter(b => b && typeof b.url === 'string' && b.url.startsWith('/api/cenital-image?'))
        .slice().sort((a, b) => Number(a.t) - Number(b.t));
    html += `<div class="firme-tramo-sec">Vista cenital del tramo grabado${bloques.length
        ? ` · ${bloques.length} ${firmePlural(bloques.length, 'bloque', 'bloques')} · sentido de la marcha →` : ''}</div>`;
    if (bloques.length) {
        html += '<div class="firme-tramo-tira" id="firme-tramo-cenital" role="list" aria-label="Tira cenital del tramo">'
            + bloques.map((b, k) => {
                const ancho = Number(b.width), alto = Number(b.height);
                const tamano = Number.isFinite(ancho) && ancho > 0 && Number.isFinite(alto) && alto > 0 ? ` width="${ancho}" height="${alto}"` : '';
                const fin = b.t_end !== undefined && b.t_end !== null ? '–' + firmeNum(b.t_end, 2) : '';
                return `<img role="listitem" src="${e(b.url)}" alt="Bloque cenital ${e(b.id)}" data-id="${e(b.id)}" data-t="${e(b.t)}"`
                    + ` title="${e(firmeNum(b.t, 2) + fin)} s · pulsa para verlo en el vídeo"${tamano}`
                    + ` loading="${k < 4 ? 'eager' : 'lazy'}" decoding="async">`;
            }).join('') + '</div>';
    } else {
        const motivo = meta.cenital && meta.cenital.disponible === false
            ? (meta.cenital.motivo || 'Vista cenital no disponible.') : 'Sin bloques cenitales publicados en este intervalo.';
        html += `<p class="firme-tramo-pie" id="firme-tramo-sin-cenital">${e(motivo)}</p>`;
    }

    const criterio = meta.criterio || {};
    const clases = firmeTramoClasesOrdenadas(firme.clases, criterio);
    html += '<div class="firme-tramo-sec">Indicios de deterioro · detección automática sin comprobar</div>';
    html += clases.length
        ? '<ul class="firme-tramo-clases" id="firme-tramo-patologias">' + clases.map(c => firmeTramoClaseHtml(c, 'deterioro')).join('') + '</ul>'
        : '<p class="firme-tramo-pie" id="firme-tramo-patologias">Ninguna detección automática de deterioro en este intervalo.</p>';
    if (firme.reparacion_observada) {
        html += '<p class="firme-tramo-pie">Además, fisura sellada (F.5): reparación observada; no da color mientras haya deterioro.</p>';
    }
    const juntas = firmeTramoClasesOrdenadas(firme.juntas, criterio);
    if (juntas.length) {
        html += '<div class="firme-tramo-sec">Juntas · no son deterioro, no dan color</div>'
            + '<ul class="firme-tramo-clases firme-tramo-juntas" id="firme-tramo-juntas">'
            + juntas.map(c => firmeTramoClaseHtml(c, 'junta')).join('') + '</ul>';
    }
    const contextuales = firmeTramoAvisosContextuales(props, data);
    html += contextuales.map(aviso => `<p class="firme-tramo-nota">${e(aviso)}</p>`).join('');
    html += '<details class="firme-tramo-detalles" id="firme-tramo-detalles"><summary>Detalles y limitaciones</summary>'
        + '<ul class="firme-tramo-avisos" id="firme-tramo-aviso">'
        + firmeTramoAvisos(props, data).filter(aviso => !contextuales.includes(aviso))
            .map(aviso => `<li>${e(aviso)}</li>`).join('') + '</ul></details>';

    const n = firmeTramoDetecciones(props, data, typeof VISION !== 'undefined' ? VISION.observations : []).length;
    const indice = Number.isInteger(pos.indice) ? pos.indice : -1, total = Number(pos.total) || 0;
    const intervalo = `${firmeNum(props?.t0, 2)}–${firmeNum(props?.t1, 2)} s del vídeo`;
    html += '<div class="firme-tramo-lista" id="firme-tramo-lista" hidden></div></div><div class="firme-tramo-acciones">'
        + `<button type="button" class="f-btn" id="firme-tramo-reproducir" title="${e(intervalo)}"${pos.video === false ? ' disabled' : ''}>Reproducir tramo</button>`
        + `<button type="button" class="f-btn secondary" id="firme-tramo-anterior"${indice > 0 ? '' : ' disabled'}>Anterior</button>`
        + `<button type="button" class="f-btn secondary" id="firme-tramo-siguiente"${indice >= 0 && indice < total - 1 ? '' : ' disabled'}>Siguiente</button>`
        + `<button type="button" class="f-btn secondary" id="firme-tramo-detecciones" aria-expanded="false" aria-controls="firme-tramo-lista">Ver detecciones (${n})</button>`
        + `<button type="button" class="f-btn secondary" id="firme-tramo-mapa"${meta.cenital?.disponible
            ? ' title="Acerca el mapa al tramo y enciende la vista cenital del tramo grabado">Ver en el mapa con vista cenital' : '>Ver en el mapa'}</button></div>`;
    return html;
}

function firmeTramoStyleSheet() {
    if (document.getElementById('firme-tramos-style')) return;
    const style = document.createElement('style');
    style.id = 'firme-tramos-style';
    style.textContent = [
        '#firme-tramo-viewer{position:absolute;right:12px;bottom:40px;z-index:590;width:min(660px,calc(100% - 24px));',
        'max-height:calc(100% - 110px);display:flex;flex-direction:column;overflow:hidden;padding:10px 12px;background:var(--bg0);color:var(--text0);',
        'border:1px solid var(--borde);border-radius:8px;box-shadow:var(--mapa-leyenda-sombra,none);font-size:12px;line-height:1.4;}',
        '.firme-tramo-cab{display:flex;align-items:center;gap:8px;flex-shrink:0;}',
        '.firme-tramo-contenido{overflow:auto;min-height:0;flex:1 1 auto;}',
        '.firme-tramo-cab strong{flex:1 1 auto;font-size:13px;color:var(--texto);}',
        '.firme-tramo-cerrar{border:0;background:transparent;color:var(--text1);font-size:18px;line-height:1;cursor:pointer;padding:0 4px;}',
        '.firme-tramo-estado{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:6px;}',
        '.firme-chip{display:inline-flex;align-items:center;gap:6px;padding:2px 9px 2px 4px;border:1px solid var(--border);',
        'border-radius:12px;background:var(--bg2);font-weight:600;}',
        '.firme-chip-muestra{display:inline-block;width:24px;height:8px;border-radius:4px;border:1px solid var(--border);}',
        '.firme-chip-muestra.discontinua{border-style:dashed;}',
        '.firme-tramo-meta{color:var(--text2);font-size:11px;}',
        '.firme-tramo-motivo{margin:4px 0 2px;color:var(--text1);font-size:11px;}',
        '.firme-tramo-sec{margin:8px 0 3px;font-weight:600;color:var(--text1);font-size:11px;}',
        '.firme-tramo-tira{display:flex;align-items:center;overflow-x:auto;overflow-y:hidden;height:118px;',
        'background:var(--bg3);border:1px solid var(--border);border-radius:4px;}',
        '.firme-tramo-tira img{flex:0 0 auto;display:block;height:112px;width:auto;max-width:none;cursor:pointer;}',
        '.firme-tramo-pie{margin:3px 0;color:var(--text2);font-size:10.5px;}',
        '.firme-tramo-clases{list-style:none;margin:0;padding:0;}',
        '.firme-tramo-clases li{display:flex;gap:6px;align-items:baseline;padding:2px 0;border-top:1px solid var(--bg3);font-size:11px;}',
        '.firme-tramo-clases b{min-width:24px;}',
        '.firme-tramo-clases .firme-tramo-cuenta{margin-left:auto;padding-left:8px;color:var(--text2);text-align:right;}',
        '.firme-tramo-clases li.presente .firme-tramo-cuenta{color:var(--text0);font-weight:600;}',
        '.firme-tramo-detalles{margin:8px 0 4px;font-size:10.5px;color:var(--text1);}',
        '.firme-tramo-detalles summary{cursor:pointer;padding:3px 0;}',
        '.firme-tramo-detalles summary:focus-visible{outline:2px solid var(--accent);outline-offset:2px;}',
        '.firme-tramo-nota{margin:4px 0;font-size:10.5px;color:var(--text1);}',
        '.firme-tramo-avisos{margin:4px 0;padding:0 0 0 18px;',
        'color:var(--text1);font-size:10.5px;}',
        '.firme-tramo-acciones{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px;flex-shrink:0;}',
        '.firme-tramo-acciones .f-btn{width:auto;flex:1 1 auto;margin-top:0;}',
        '.firme-tramo-lista{margin-top:6px;max-height:180px;overflow:auto;}',
        '.firme-tramo-det{display:block;width:100%;text-align:left;border:0;border-top:1px solid var(--bg3);background:transparent;',
        'color:var(--text0);font:inherit;font-size:11px;padding:3px 2px;cursor:pointer;}',
        '.firme-tramo-det:hover{background:var(--bg2);}',
        '.firme-tramo-det.no-cuenta{color:var(--text2);}',
    ].join('');
    (document.head || document.body).appendChild(style);
}

function showFirmeTramo(ref) {
    const feature = firmeTramoFeature(ref);
    if (!feature || (typeof VIDEO !== 'undefined' && FIRME_TRAMOS.video !== VIDEO.currentName)) return false;
    const props = firmeTramoProps(feature);
    const id = String(props.firme_tramo);
    firmeTramoStyleSheet();
    let panel = document.getElementById('firme-tramo-viewer');
    if (!panel) {
        panel = document.createElement('section');
        panel.id = 'firme-tramo-viewer';
        panel.setAttribute('aria-label', 'Tramo de firme');
        (document.getElementById('map-wrap') || document.body).appendChild(panel);
    }
    panel.dataset.tramo = id;
    const conVideo = typeof VIDEO !== 'undefined' && Boolean(VIDEO.el && VIDEO.currentName);
    panel.innerHTML = firmeTramoPanelHtml(props, FIRME_TRAMOS.data,
        {indice:FIRME_TRAMOS.order.indexOf(id), total:FIRME_TRAMOS.order.length, video:conVideo});
    const pulsar = (selector, accion) => {
        const elemento = panel.querySelector(selector);
        if (elemento) elemento.onclick = accion;
        return elemento;
    };
    pulsar('#firme-tramo-cerrar', () => closeFirmeTramo());
    pulsar('#firme-tramo-reproducir', () => playFirmeTramo(id));
    pulsar('#firme-tramo-anterior', () => stepFirmeTramo(-1));
    pulsar('#firme-tramo-siguiente', () => stepFirmeTramo(1));
    pulsar('#firme-tramo-detecciones', () => toggleFirmeTramoDetecciones());
    pulsar('#firme-tramo-mapa', () => fitFirmeTramo(id, {cenital:true}));
    pulsar('#firme-tramo-cenital', event => {
        const imagen = event?.target?.closest?.('img[data-t]');
        if (imagen) seekFirmeTramoBloque(Number(imagen.dataset.t));
    });
    pulsar('#firme-tramo-lista', event => {
        const fila = event?.target?.closest?.('[data-det]');
        if (fila) openFirmeTramoEvidence(fila.dataset.det);
    });
    if (typeof panel.querySelectorAll === 'function') {
        panel.querySelectorAll('#firme-tramo-cenital img').forEach(imagen => {
            imagen.onerror = () => { imagen.alt = 'Imagen no disponible'; imagen.title = 'Imagen cenital no disponible'; };
        });
    }
    if (FIRME_TRAMOS.listaAbierta) toggleFirmeTramoDetecciones(true);
    FIRME_TRAMOS.selected = id;
    FIRME_TRAMOS.layer?.changed();
    if (typeof colocarPanelesEstudio === 'function') colocarPanelesEstudio();
    return true;
}

function closeFirmeTramo() {
    document.getElementById('firme-tramo-viewer')?.remove();
    const habia = FIRME_TRAMOS.selected != null;
    FIRME_TRAMOS.selected = null;
    if (habia) FIRME_TRAMOS.layer?.changed();
}

function stepFirmeTramo(delta) {
    const actual = FIRME_TRAMOS.order.indexOf(String(FIRME_TRAMOS.selected));
    const siguiente = actual + Number(delta || 0);
    if (actual < 0 || siguiente < 0 || siguiente >= FIRME_TRAMOS.order.length) return false;
    const id = FIRME_TRAMOS.order[siguiente];
    if (!showFirmeTramo(id)) return false;
    fitFirmeTramo(id, {soloSiFuera:true});
    return true;
}

function toggleFirmeTramoDetecciones(abrir) {
    const panel = document.getElementById('firme-tramo-viewer');
    const lista = panel?.querySelector('#firme-tramo-lista');
    if (!lista) return false;
    const mostrar = abrir === undefined ? Boolean(lista.hidden) : Boolean(abrir);
    if (mostrar) {
        const props = firmeTramoProps(panel.dataset.tramo);
        lista.innerHTML = firmeTramoDeteccionesHtml(firmeTramoDetecciones(props, FIRME_TRAMOS.data,
            typeof VISION !== 'undefined' ? VISION.observations : []));
    }
    lista.hidden = !mostrar;
    panel.querySelector('#firme-tramo-detecciones')?.setAttribute('aria-expanded', String(mostrar));
    FIRME_TRAMOS.listaAbierta = mostrar;
    return mostrar;
}

// Ficha de la detección (detection-view.js) aunque la capa de chinchetas esté apagada.
function openFirmeTramoEvidence(id) {
    if (typeof showDetectionEvidence !== 'function' || !id) return false;
    let feature = null;
    const capa = typeof VISION !== 'undefined' ? VISION.layers?.firmes : null;
    if (capa) feature = capa.getSource().getFeatures().find(f => f.get('id') === id) || null;
    if (!feature) {
        const item = (typeof VISION !== 'undefined' ? VISION.observations || [] : []).find(o => o.id === id);
        if (!item) return false;
        const conGps = typeof visionHasPosition === 'function' ? visionHasPosition(item)
            : Number.isFinite(Number(item.lon)) && Number.isFinite(Number(item.lat));
        feature = new ol.Feature(conGps
            ? {...item, geometry:new ol.geom.Point(ol.proj.fromLonLat([Number(item.lon), Number(item.lat)]))} : {...item});
    }
    const coordenada = feature.getGeometry?.()?.getCoordinates?.() || firmeTramoCentro(FIRME_TRAMOS.selected)
        || (typeof map !== 'undefined' && map ? map.getView().getCenter() : undefined);
    showDetectionEvidence(feature, coordenada);
    return true;
}

// ── Vídeo: reproducir el intervalo del tramo y pausar al final ──
// t0/t1 son tiempos del GPS (= vídeo + VIDEO.offset, como el resto del Estudio).
function playFirmeTramo(ref) {
    const feature = firmeTramoFeature(ref);
    if (!feature || typeof VIDEO === 'undefined' || !VIDEO.el || FIRME_TRAMOS.video !== VIDEO.currentName) return false;
    const t0 = Number(feature.get('t0')), t1 = Number(feature.get('t1'));
    if (!Number.isFinite(t0) || !Number.isFinite(t1) || t1 <= t0) return false;
    const desfase = Number(VIDEO.offset) || 0;
    const inicio = Math.max(0, t0 - desfase), fin = t1 - desfase;
    if (typeof toggleStudyVideo === 'function') toggleStudyVideo(true);
    if (!seekStudyVideo(inicio)) {
        if (typeof showToast === 'function') showToast('El vídeo aún no está listo para reproducir el tramo.', 3000);
        return false;
    }
    armFirmeTramoStop(inicio, fin);
    try {
        const promesa = VIDEO.el.play();
        if (promesa && typeof promesa.catch === 'function') promesa.catch(() => disarmFirmeTramoStop());
    } catch (_) {
        disarmFirmeTramoStop();
        return false;
    }
    return true;
}

// timeupdate llega cada ~250 ms: además se programa un temporizador al final
// del tramo para no pasarse. Si el usuario salta fuera del tramo, se desarma.
function armFirmeTramoStop(inicio, fin) {
    disarmFirmeTramoStop();
    const el = typeof VIDEO !== 'undefined' ? VIDEO.el : null;
    if (!el || !Number.isFinite(fin)) return null;
    const stop = {el, inicio, fin, timer:null, handlers:{}};
    const ahora = () => Number(el.currentTime) || 0;
    const parar = () => {
        if (FIRME_TRAMOS.stop !== stop) return true;
        if (ahora() < fin - 0.02) return false;
        disarmFirmeTramoStop();
        el.pause();
        if (ahora() > fin + 0.05) seekStudyVideo(fin);
        return true;
    };
    const programar = () => {
        clearTimeout(stop.timer);
        stop.timer = null;
        if (FIRME_TRAMOS.stop !== stop || el.paused) return;
        const ritmo = Number(el.playbackRate) > 0 ? Number(el.playbackRate) : 1;
        stop.timer = setTimeout(() => { if (!parar()) programar(); }, Math.max(15, (fin - ahora()) * 1000 / ritmo));
    };
    stop.handlers.timeupdate = () => { if (!parar()) programar(); };
    stop.handlers.play = programar;
    stop.handlers.pause = () => { clearTimeout(stop.timer); stop.timer = null; };
    stop.handlers.seeking = () => {
        const t = ahora();
        if (t < inicio - 0.25 || t > fin + 0.25) disarmFirmeTramoStop();
    };
    for (const [tipo, manejador] of Object.entries(stop.handlers)) el.addEventListener(tipo, manejador);
    FIRME_TRAMOS.stop = stop;
    programar();
    return stop;
}

function disarmFirmeTramoStop() {
    const stop = FIRME_TRAMOS.stop;
    if (!stop) return;
    FIRME_TRAMOS.stop = null;
    clearTimeout(stop.timer);
    for (const [tipo, manejador] of Object.entries(stop.handlers)) stop.el.removeEventListener(tipo, manejador);
}

// Bloque de la tira: su t es tiempo del vídeo (el del fotograma que lo formó).
function seekFirmeTramoBloque(t) {
    if (!Number.isFinite(t) || typeof VIDEO === 'undefined' || FIRME_TRAMOS.video !== VIDEO.currentName) return false;
    disarmFirmeTramoStop();
    if (typeof toggleStudyVideo === 'function') toggleStudyVideo(true);
    return seekStudyVideo(t);
}

// ── Mapa ──
function fitFirmeTramo(ref, opciones) {
    const feature = firmeTramoFeature(ref);
    if (!feature || typeof map === 'undefined' || !map) return false;
    const extension = feature.getGeometry().getExtent();
    const vista = map.getView();
    if (opciones?.soloSiFuera) {
        const visible = vista.calculateExtent(map.getSize());
        if (ol.extent.containsExtent(visible, extension)) return true;
    }
    const padding = typeof espacioLibreMapaEstudio === 'function' ? espacioLibreMapaEstudio() : [80, 80, 80, 80];
    vista.fit(extension, {padding, maxZoom:19, duration:600});
    // El mosaico cenital se pinta en el mapa con resolución ≤ 1,5 m/px.
    if (opciones?.cenital && FIRME_TRAMOS.data?.metadata?.cenital?.disponible) {
        const activa = typeof CENITAL !== 'undefined' && Boolean(CENITAL.raster) && CENITAL.video === FIRME_TRAMOS.video;
        if (!activa && typeof toggleCenital === 'function') toggleCenital(true);
    }
    return true;
}

function fitFirmeTramos() {
    if (!FIRME_TRAMOS.layer || typeof map === 'undefined' || !map) return false;
    const extension = FIRME_TRAMOS.layer.getSource().getExtent();
    if (!extension || !Number.isFinite(extension[0])) return false;
    map.getView().fit(extension, {padding:[80, 80, 80, 80], maxZoom:17, duration:600});
    return true;
}

// Punto medio del tramo en coordenadas del mapa (para pulsarlo desde la grabación).
function firmeTramoCentro(ref) {
    const geometria = firmeTramoFeature(ref)?.getGeometry?.();
    if (!geometria) return null;
    if (typeof geometria.getCoordinateAt === 'function') return geometria.getCoordinateAt(0.5);
    const puntos = geometria.getCoordinates?.() || [];
    return puntos.length ? puntos[Math.floor(puntos.length / 2)] : null;
}

// Primer tramo del color más grave presente (para enseñar uno elegido por los datos, no a mano).
function firmeTramoDestacado() {
    let mejor = null;
    for (const id of FIRME_TRAMOS.order) {
        const rango = FIRME_TRAMOS_ORDEN.indexOf(String(FIRME_TRAMOS.byId.get(id)?.get('color')));
        if (rango < 0 || rango >= FIRME_TRAMOS_ORDEN.indexOf('verde')) continue;
        if (!mejor || rango < mejor.rango) mejor = {id, rango};
    }
    return mejor ? mejor.id : null;
}
