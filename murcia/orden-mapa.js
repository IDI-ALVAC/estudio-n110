'use strict';
// ═══════════════════════════════════════════════════════════════════════
// Orden del mapa del Estudio (21/10/2026). Con todas las capas de Visión
// Artificial encendidas se amontonaba todo sobre el recorrido. Este módulo
// reparte el sitio con una regla común, en píxeles de pantalla y SOLO como
// separación gráfica (la posición sigue siendo la del GPS de la cámara y
// cada símbolo apartado lleva su línea guía a ese punto):
//
//   centro   firme por tramos, centrado en el recorrido (semiancho 6 px; con la
//            vista cenital del tramo grabado, el ancho del carril que enseña
//            la imagen + 3 px de marco)
//   +6 px    contención (línea desplazada a su lado en la imagen)
//   +16 px   otras detecciones puntuales (firme sin tramos, marcas viales)
//   +22 px   balizamiento (iconos pequeños)
//   +48 px   señales. Cada señal conserva su punto GPS y un ancla lateral
//            fija como en balizamiento. Los iconos buscan hueco en la misma
//            fila antes de abrir otra hacia fuera. La guía pasa por el ancla.
//
// Por debajo de z16 los símbolos puntuales (señales, balizamiento, marcas
// sueltas de contención y demás detecciones) no se dibujan uno a uno: se
// agrupan en insignias con su número, por categoría y a su lado; pulsar una
// insignia acerca el mapa hasta verlos. Las líneas (firme y contención) se ven
// siempre.
//
// Con la vista cenital del tramo grabado pintada en el mapa (resolución ≤ 1,5
// m/píxel), el recorrido y la banda del firme pasan por DEBAJO del mosaico: el
// color del firme queda como marco y la imagen del firme se ve entera.
//
// Enganches (todos con typeof, para que cada módulo funcione sin este):
// signMapSymbol/signMapStyle (gis-core.js), vaCbGeometriaTramo,
// vaCbPuntaChincheta, vaCbEstiloChincheta y vaCbEstiloTramo
// (contencion-balizamiento.js), styleDetectionObservation (detection-view.js),
// firmeTramoStyle (firme-tramos.js), toggleCenital/resetCenital
// (cenital-view.js) y onMapClick (insignias).
//
// Simbología del mapa (ol.style): los tokens de :root se resuelven con
// getComputedStyle; aquí no hay colores literales salvo el blanco del borde.
// ═══════════════════════════════════════════════════════════════════════
const ORDEN_MAPA = {layer:null, programado:false, vigiladas:new WeakSet(), miembros:new WeakMap(),
    filas:null, colores:new Map(), estilos:new Map(), iniciado:false};

// z16 en EPSG:3857 con 1 % de holgura: la misma frontera que signIconsVisible.
const ORDEN_MAPA_RES_ICONOS = 156543.03392804097 / 65536 * 1.01;
// cenital-view.js pinta el mosaico con resolución ≤ 1,5 m/píxel de mapa.
const ORDEN_MAPA_RES_CENITAL = 1.5;
// Banda del firme: 8 px de color + borde blanco de 12 px → semiancho 6 px.
const ORDEN_MAPA_SEMIANCHO_PX = 6;
// La vista cenital enseña solo el carril de la cámara (≈ 3,9 m): semiancho en metros.
const ORDEN_MAPA_CENITAL_SEMIANCHO_M = 1.95;
const ORDEN_MAPA_MARCO_CENITAL_PX = 3;
// Separación, en píxeles, desde el borde de la banda central.
const ORDEN_MAPA_CARRIL_PX = {contencion:6, deteccion:16, balizamiento:22, senales:48};
// Escala de referencia para las anotaciones de contención, balizamiento y señales.
// Fija su separación GRÁFICA en EPSG:3857; no es una medida del arcén ni del
// objeto. El zoom y la activación del mosaico no mueven ese anclaje.
const ORDEN_MAPA_RES_REFERENCIA = 0.5;
// Pictograma de señal: 34 px, con 2 px adicionales entre filas.
const ORDEN_MAPA_PASO_SENAL_PX = 36;
const ORDEN_MAPA_ICONO_SENAL_PX = 34;
const ORDEN_MAPA_RADIO_ANCLA_SENAL_PX = 5;
// Insignias (por debajo de z16): radio de agrupación y carril por categoría.
const ORDEN_MAPA_RADIO_GRUPO_PX = 44;
const ORDEN_MAPA_CARRIL_GRUPO_PX = {firmes:0, marcas_viales:82, contencion:10, balizamiento:32, deteccion:32, senales:58};
const ORDEN_MAPA_ZINDEX = 102;
// Capas del recorrido y del firme: su orden normal y bajo el mosaico (89).
const ORDEN_MAPA_Z = {trayecto:[95, 86], recorrido:[96, 87], firme:[97, 88]};
const ORDEN_MAPA_TOKENS = {senales:'--orden-grupo-senales', balizamiento:'--orden-grupo-balizamiento',
    contencion:'--va-barrera-metalica', deteccion:'--ia'};
const ORDEN_MAPA_NOMBRES = {firmes:['observación de firme','observaciones de firme'],marcas_viales:['marca vial','marcas viales'],
    senales:['señal', 'señales'],
    balizamiento:['detección de balizamiento', 'detecciones de balizamiento'],
    contencion:['marca suelta de contención', 'marcas sueltas de contención'],
    deteccion:['detección', 'detecciones'],
};

function ordenMapaRes(resolution) {
    const r = Number(resolution);
    if (Number.isFinite(r) && r > 0) return r;
    try { return Number(map.getView().getResolution()) || 0; } catch (_) { return 0; }
}

// ¿Se agrupan los símbolos puntuales a esta resolución? (por debajo de z16)
function ordenMapaAgrupa(resolution) {
    const r = Number(resolution);
    return Number.isFinite(r) && r > ORDEN_MAPA_RES_ICONOS;
}

// ¿Está pintada la vista cenital del tramo grabado a esta resolución?
function ordenMapaCenitalVisible(resolution) {
    if (typeof CENITAL === 'undefined' || !CENITAL || !CENITAL.raster) return false;
    if (typeof CENITAL.raster.getVisible === 'function' && CENITAL.raster.getVisible() === false) return false;
    if (typeof VIDEO !== 'undefined' && CENITAL.video && CENITAL.video !== VIDEO.currentName) return false;
    const r = Number(resolution);
    return Number.isFinite(r) && r > 0 && r <= ORDEN_MAPA_RES_CENITAL;
}

function ordenMapaLatitud() {
    try {
        const centro = map.getView().getCenter();
        const lat = ol.proj.toLonLat(centro)[1];
        if (Number.isFinite(lat)) return lat;
    } catch (_) { /* sin mapa: latitud media peninsular */ }
    return 40;
}

// Semiancho (px) de la banda central: el firme, o el carril de la vista
// cenital más su marco cuando el mosaico está pintado.
function ordenMapaSemiancho(resolution, latitud) {
    let px = ORDEN_MAPA_SEMIANCHO_PX;
    if (ordenMapaCenitalVisible(resolution)) {
        const lat = Number.isFinite(latitud) ? latitud : ordenMapaLatitud();
        const suelo = Number(resolution) * Math.cos(lat * Math.PI / 180);
        if (suelo > 0) px = Math.max(px, ORDEN_MAPA_CENITAL_SEMIANCHO_M / suelo + ORDEN_MAPA_MARCO_CENITAL_PX);
    }
    return px;
}

// Separación (px) del carril gráfico de una capa respecto al recorrido.
function ordenMapaDesplazamiento(capa, resolution) {
    const extra = ORDEN_MAPA_CARRIL_PX[capa] ?? ORDEN_MAPA_CARRIL_PX.deteccion;
    return ordenMapaSemiancho(resolution) + extra;
}

function ordenMapaSeparacionReferencia(capa) {
    const extra = ORDEN_MAPA_CARRIL_PX[capa] ?? ORDEN_MAPA_CARRIL_PX.deteccion;
    return (ORDEN_MAPA_SEMIANCHO_PX + extra) * ORDEN_MAPA_RES_REFERENCIA;
}

// Normal unitaria a la DERECHA de la marcha en el instante t del vídeo (GPS =
// vídeo + desfase), o null sin trayecto.
function ordenMapaNormal(t) {
    if (typeof VIDEO === 'undefined' || !Array.isArray(VIDEO.points) || VIDEO.points.length < 2
        || typeof videoTimeToIndex !== 'function' || !['number', 'string'].includes(typeof t)
        || (typeof t === 'string' && !t.trim()) || !Number.isFinite(Number(t))) return null;
    const at = videoTimeToIndex(Number(t) + (Number(VIDEO.offset) || 0));
    const a = at && at.i !== at.j && VIDEO.points[at.i]?.c, b = at && VIDEO.points[at.j]?.c;
    if (!a || !b) return null;
    const dx = b[0] - a[0], dy = b[1] - a[1], norm = Math.hypot(dx, dy);
    return norm ? [dy / norm, -dx / norm] : null;
}

function ordenMapaRotacion() {
    try {
        const rotation = Number(map.getView().getRotation?.() || 0);
        return Number.isFinite(rotation) ? rotation : 0;
    } catch (_) { return 0; }
}

// Coordenadas de pantalla sin traslación para comprobar los solapes.
function ordenMapaPantalla(coord, resolution, rotation) {
    const cos = Math.cos(rotation), sin = Math.sin(rotation);
    return [(cos * coord[0] + sin * coord[1]) / resolution,
        (sin * coord[0] - cos * coord[1]) / resolution];
}

function ordenMapaPlanoSenal(feature, resolution, rotation, separacion) {
    const origen = feature.getGeometry()?.getCoordinates();
    if (!Array.isArray(origen) || !Number.isFinite(origen[0]) || !Number.isFinite(origen[1])) return null;
    const reference = feature.get('position_reference');
    const normal = !reference || reference === 'video_camera' ? ordenMapaNormal(feature.get('t')) : null;
    if (!normal) return {origen, ancla:origen, punta:origen, avance:null};
    const lado = ordenMapaLado(feature);
    const signo = lado === 'izquierda' ? -1 : 1;
    const dir = normal.map(value => value * signo);
    const pantalla = ordenMapaPantalla(dir, 1, rotation);
    const paso = ORDEN_MAPA_PASO_SENAL_PX * resolution / Math.max(Math.abs(pantalla[0]), Math.abs(pantalla[1]));
    const lateral = lado !== 'centro';
    // Cuando el lado en imagen es central, el ancla queda en el GPS. Si hay
    // un solape, la línea guía sigue señalando ese punto aunque se aparte el icono.
    const desplazar = distancia => distancia ? [origen[0] + dir[0] * distancia, origen[1] + dir[1] * distancia] : origen;
    return {origen, ancla:desplazar(lateral ? separacion.ancla : 0), punta:desplazar(lateral ? separacion.icono : 0),
        avance:dir.map(value => value * paso)};
}

// Intervalos enteros de filas que colisionan. Saltarlos permite encontrar un
// hueco para todos los grupos sin un máximo arbitrario de ocho filas.
function ordenMapaPrimeraFilaLibre(centro, colocados, avance) {
    const intervalos = [], limite = ORDEN_MAPA_PASO_SENAL_PX;
    for (const puesto of colocados) {
        let inicio = -Infinity, fin = Infinity;
        for (let eje = 0; eje < 2; eje++) {
            const distancia = centro[eje] - puesto[eje], delta = avance[eje];
            if (Math.abs(delta) < 1e-10) {
                if (Math.abs(distancia) >= limite) { inicio = 1; fin = 0; break; }
            } else {
                const a = (-limite - distancia) / delta, b = (limite - distancia) / delta;
                inicio = Math.max(inicio, Math.min(a, b)); fin = Math.min(fin, Math.max(a, b));
            }
        }
        const desde = Math.max(0, Math.floor(inicio) + 1), hasta = Math.ceil(fin) - 1;
        if (desde <= hasta) intervalos.push([desde, hasta]);
    }
    intervalos.sort((a, b) => a[0] - b[0]);
    let fila = 0;
    for (const [desde, hasta] of intervalos) {
        if (desde > fila) break;
        if (hasta >= fila) fila = hasta + 1;
    }
    return fila;
}

function ordenMapaColocarSenal(plano, colocados, resolution, rotation) {
    const centro = ordenMapaPantalla(plano.punta, resolution, rotation);
    if (!plano.avance) return centro;
    const [dx, dy] = plano.avance;
    const normal = ordenMapaPantalla(plano.avance, resolution, rotation);
    const tangente = [-dy / ORDEN_MAPA_PASO_SENAL_PX, dx / ORDEN_MAPA_PASO_SENAL_PX];
    const delante = ordenMapaPantalla(tangente, resolution, rotation);
    const detras = delante.map(value => -value);
    // Dos anchos de icono a cada lado permiten ordenar los pictogramas sobre
    // una misma banda. Si hace falta otra fila, siempre sale por su propio lado.
    const alcance = 2 * ORDEN_MAPA_PASO_SENAL_PX;
    for (let fila = 0; ; fila++) {
        const candidato = centro.map((pixel, eje) => pixel + normal[eje] * fila);
        const avanza = ordenMapaPrimeraFilaLibre(candidato, colocados, delante);
        const retrocede = avanza ? ordenMapaPrimeraFilaLibre(candidato, colocados, detras) : 0;
        const desplazamiento = avanza <= retrocede ? avanza : -retrocede;
        const maximo = !fila && plano.ancla === plano.origen ? 0 : alcance;
        if (Math.abs(desplazamiento) <= maximo) {
            if (fila || desplazamiento) {
                plano.punta = plano.punta.map((coord, eje) =>
                    coord + plano.avance[eje] * fila + tangente[eje] * desplazamiento);
            }
            return ordenMapaPantalla(plano.punta, resolution, rotation);
        }
    }
}

// Ambas capas de señales comparten la misma disposición y se leen en orden de
// paso. Los resultados independientes no pueden usar el rumbo del vídeo abierto.
function ordenMapaFilasSenales(resolution) {
    const historicas = typeof SIGNS !== 'undefined' ? SIGNS.layer : null;
    const observaciones = typeof VISION !== 'undefined' && !VISION.independent ? VISION.layers?.senales : null;
    const fuentes = [historicas, observaciones].filter(layer => layer?.getVisible()).map(layer => layer.getSource());
    const revisiones = fuentes.map(source => source.getRevision?.());
    const capaRevision = observaciones?.getRevision?.();
    const puntos = typeof VIDEO !== 'undefined' ? VIDEO.points : null;
    const offset = typeof VIDEO !== 'undefined' ? VIDEO.offset : 0;
    const cache = ORDEN_MAPA.filas;
    const rotation = ordenMapaRotacion(), semiancho = ordenMapaSemiancho(resolution);
    const ancla = ordenMapaSeparacionReferencia('senales');
    // El icono necesita sitio en pantalla. El ancla gráfica sigue fija aunque
    // cambien el zoom o el ancho dibujado de la vista cenital.
    const margenPunto = ORDEN_MAPA_ICONO_SENAL_PX / 2 + ORDEN_MAPA_RADIO_ANCLA_SENAL_PX + 2;
    const margenBalizamiento = ORDEN_MAPA_ICONO_SENAL_PX / 2 + 9;
    const icono = Math.max(ancla + margenPunto * resolution, ordenMapaDesplazamiento('senales', resolution) * resolution,
        ordenMapaSeparacionReferencia('balizamiento') + margenBalizamiento * resolution);
    const separacion = {ancla, icono};
    if (cache && cache.resolution === resolution && cache.rotation === rotation && cache.semiancho === semiancho
        && cache.puntos === puntos && cache.offset === offset && cache.capaRevision === capaRevision
        && cache.fuentes.length === fuentes.length
        && fuentes.every((source, i) => source === cache.fuentes[i] && revisiones[i] === cache.revisiones[i])) return cache.posiciones;
    const posiciones = new Map();
    const lista = fuentes.flatMap(source => source.getFeatures()).filter(feature => !feature.get('_hidden'))
        .sort((a, b) => (a.get('t') ?? Infinity) - (b.get('t') ?? Infinity));
    const colocados = [];
    for (const feature of lista) {
        const plano = ordenMapaPlanoSenal(feature, resolution, rotation, separacion);
        if (!plano) continue;
        colocados.push(ordenMapaColocarSenal(plano, colocados, resolution, rotation));
        posiciones.set(feature, plano);
    }
    ORDEN_MAPA.filas = {fuentes, revisiones, capaRevision, puntos, offset, resolution, rotation, semiancho, posiciones};
    return posiciones;
}

// ── Color de tokens para ol.style ──
function ordenMapaColor(token) {
    if (ORDEN_MAPA.colores.has(token)) return ORDEN_MAPA.colores.get(token);
    let valor = '';
    try { valor = String(getComputedStyle(document.documentElement).getPropertyValue(token) || '').trim(); } catch (_) { valor = ''; }
    if (!valor) valor = 'gray';
    ORDEN_MAPA.colores.set(token, valor);
    return valor;
}

// ── Insignias por debajo de z16 ──
// Categoría de insignia de una capa de VISION.layers.
function ordenMapaCategoriaCapa(clave) {
    return ['balizamiento', 'contencion', 'senales'].includes(clave) ? clave : 'deteccion';
}

// Capas que aportan símbolos puntuales.
function ordenMapaCandidatas() {
    const out = [];
    if (typeof SIGNS !== 'undefined' && SIGNS.layer) out.push({capa:SIGNS.layer, categoria:'senales'});
    if (typeof VISION !== 'undefined' && VISION.layers) {
        for (const [clave, capa] of Object.entries(VISION.layers)) if (capa) {
            out.push({capa, categoria:ordenMapaCategoriaCapa(clave), independiente:VISION.independent});
        }
    }
    return out;
}

function ordenMapaLado(feature) {
    const lado=feature.get('lado');
    if (lado==='izquierda' || lado==='derecha' || lado==='centro') return lado;
    const bbox = feature.get('bbox');
    if (!Array.isArray(bbox) || bbox.length !== 4) return 'centro';
    const x = Number(bbox[0]), w = Number(bbox[2]);
    if (!Number.isFinite(x) || !Number.isFinite(w)) return 'centro';
    const c = x + w / 2;
    return c < 0.45 ? 'izquierda' : c > 0.55 ? 'derecha' : 'centro';
}

// Grupos de símbolos visibles, por categoría y en orden de paso: cada grupo
// reúne los que caen a menos de ORDEN_MAPA_RADIO_GRUPO_PX del primero.
// Función pura sobre las capas: devuelve [{categoria, miembros, centro, lado, t}].
function ordenMapaAgrupar(resolution, candidatas) {
    const r = Number(resolution);
    if (!(r > 0)) return [];
    const porCategoria = new Map();
    for (const {capa, categoria, independiente} of candidatas || ordenMapaCandidatas()) {
        if (typeof capa.getVisible === 'function' && !capa.getVisible()) continue;
        for (const feature of capa.getSource?.()?.getFeatures?.() || []) {
            if (feature.get('_hidden')) continue;
            const geometria = feature.getGeometry?.();
            if (!geometria || geometria.getType() !== 'Point') continue;
            const c = geometria.getCoordinates();
            if (!Array.isArray(c) || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) continue;
            if (!porCategoria.has(categoria)) porCategoria.set(categoria, []);
            const referencia = feature.get('position_reference');
            const sinRumbo = categoria === 'senales' && (independiente || (referencia && referencia !== 'video_camera'));
            const t = sinRumbo ? NaN : Number(feature.get('t') ?? feature.get('t0'));
            porCategoria.get(categoria).push({feature, c, sinRumbo, t:Number.isFinite(t) ? t : null});
        }
    }
    const grupos = [];
    for (const [categoria, items] of porCategoria) {
        items.sort((a, b) => (a.t ?? Infinity) - (b.t ?? Infinity));
        let actual = null;
        for (const item of items) {
            const p = [item.c[0] / r, -item.c[1] / r];
            if (actual && Math.hypot(p[0] - actual.ancla[0], p[1] - actual.ancla[1]) <= ORDEN_MAPA_RADIO_GRUPO_PX) actual.items.push(item);
            else { actual = {categoria, ancla:p, items:[item]}; grupos.push(actual); }
        }
    }
    return grupos.map(grupo => {
        const n = grupo.items.length;
        const centro = [grupo.items.reduce((s, i) => s + i.c[0], 0) / n, grupo.items.reduce((s, i) => s + i.c[1], 0) / n];
        const lados = {izquierda:0, derecha:0, centro:0};
        grupo.items.forEach(i => { lados[ordenMapaLado(i.feature)]++; });
        const lado = lados.derecha > lados.izquierda ? 'derecha' : lados.izquierda > lados.derecha ? 'izquierda' : 'centro';
        const tiempos = grupo.items.map(i => i.t).filter(t => t !== null);
        const t = tiempos.length && !grupo.items.some(item => item.sinRumbo) ? tiempos[Math.floor(tiempos.length / 2)] : null;
        return {categoria:grupo.categoria, miembros:grupo.items.map(i => i.feature), centro, lado, t};
    });
}

function ordenMapaNombreGrupo(categoria, n) {
    const [uno, varios] = ORDEN_MAPA_NOMBRES[categoria] || ORDEN_MAPA_NOMBRES.deteccion;
    return `${n} ${n === 1 ? uno : varios} · acerque el mapa para verlas una a una`;
}

// Posición dibujada de la insignia: a su lado de la marcha, en su carril
// (null sin trayecto: sobre el punto).
function ordenMapaPosicionGrupo(feature, resolution) {
    const centro = feature.getGeometry().getCoordinates();
    const r = Number(resolution);
    const normal = feature.get('normalCamara') || ordenMapaNormal(feature.get('t'));
    if (!normal || !(r > 0)) return null;
    const lado = feature.get('lado');
    const signo = lado === 'izquierda' ? -1 : lado === 'derecha' ? 1 : (normal[1] >= 0 ? 1 : -1);
    const px = ORDEN_MAPA_CARRIL_GRUPO_PX[feature.get('orden_grupo')] ?? ORDEN_MAPA_CARRIL_GRUPO_PX.deteccion;
    return [centro[0] + normal[0] * signo * px * r, centro[1] + normal[1] * signo * px * r];
}

function ordenMapaEstiloGrupo(feature, resolution) {
    if (!ordenMapaAgrupa(resolution)) return null;
    const categoria = feature.get('orden_grupo');
    const n = Number(feature.get('n')) || 0;
    const clave = `${categoria}|${n}`;
    let base = ORDEN_MAPA.estilos.get(clave);
    if (!base) {
        const color = ordenMapaColor(ORDEN_MAPA_TOKENS[categoria] || ORDEN_MAPA_TOKENS.deteccion);
        const radio = n >= 100 ? 12 : n >= 10 ? 10.5 : 9;
        const imagen = categoria === 'senales'
            ? new ol.style.RegularShape({points:4, radius:radio * 1.3, angle:Math.PI / 4, fill:new ol.style.Fill({color}),
                stroke:new ol.style.Stroke({color:'#FFFFFF', width:2})})
            : new ol.style.Circle({radius:radio, fill:new ol.style.Fill({color}), stroke:new ol.style.Stroke({color:'#FFFFFF', width:2})});
        base = {imagen, texto:new ol.style.Text({text:String(n), font:'bold 11px "Segoe UI", Arial, sans-serif',
            fill:new ol.style.Fill({color:'#FFFFFF'})})};
        ORDEN_MAPA.estilos.set(clave, base);
    }
    const origen = feature.getGeometry().getCoordinates();
    const desplazado = ordenMapaPosicionGrupo(feature, resolution);
    const punto = desplazado || origen;
    const estilos = [];
    if (desplazado) {
        estilos.push(new ol.style.Style({zIndex:0, geometry:new ol.geom.LineString([origen, punto]),
            stroke:new ol.style.Stroke({color:ordenMapaColor('--text2'), width:1, lineDash:[2, 3]})}));
    }
    estilos.push(new ol.style.Style({zIndex:1, geometry:new ol.geom.Point(punto), image:base.imagen, text:base.texto}));
    return estilos;
}

function ordenMapaCapa() {
    if (ORDEN_MAPA.layer || typeof map === 'undefined' || !map) return ORDEN_MAPA.layer;
    ORDEN_MAPA.layer = new ol.layer.Vector({source:new ol.source.Vector(), zIndex:ORDEN_MAPA_ZINDEX,
        style:(feature, resolution) => ordenMapaEstiloGrupo(feature, resolution)});
    ORDEN_MAPA.layer.set('orden_mapa', true, true);
    map.addLayer(ORDEN_MAPA.layer);
    return ORDEN_MAPA.layer;
}

// Recalcula las insignias (solo por debajo de z16) y el orden de capas con el
// mosaico cenital. Devuelve el número de insignias.
function ordenMapaActualizar() {
    ORDEN_MAPA.programado = false;
    if (typeof map === 'undefined' || !map) return 0;
    for (const {capa} of ordenMapaCandidatas()) ordenMapaVigilar(capa);
    ordenMapaAjustarCapas();
    const capa = ordenMapaCapa();
    if (!capa) return 0;
    const fuente = capa.getSource();
    const res = ordenMapaRes();
    if (!ordenMapaAgrupa(res)) {
        if (fuente.getFeatures().length) fuente.clear();
        return 0;
    }
    const grupos = ordenMapaAgrupar(res);
    const features = grupos.map(grupo => {
        const feature = new ol.Feature({geometry:new ol.geom.Point(grupo.centro), orden_grupo:grupo.categoria,
            n:grupo.miembros.length, lado:grupo.lado, t:grupo.t, nombre:ordenMapaNombreGrupo(grupo.categoria, grupo.miembros.length)});
        ORDEN_MAPA.miembros.set(feature, grupo.miembros);
        return feature;
    });
    fuente.clear();
    if (features.length) fuente.addFeatures(features);
    return features.length;
}

function ordenMapaProgramar() {
    if (ORDEN_MAPA.programado) return;
    ORDEN_MAPA.programado = true;
    const ejecutar = () => { try { ordenMapaActualizar(); } catch (error) { ORDEN_MAPA.programado = false; console.error('orden del mapa', error); } };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(ejecutar); else setTimeout(ejecutar, 0);
}

function ordenMapaVigilar(capa) {
    if (!capa || capa === ORDEN_MAPA.layer || ORDEN_MAPA.vigiladas.has(capa) || typeof capa.on !== 'function') return;
    ORDEN_MAPA.vigiladas.add(capa);
    capa.on('change', ordenMapaProgramar);
    capa.on('change:visible', ordenMapaProgramar);
}

// Con el mosaico cenital pintado, recorrido y firme pasan bajo la imagen (89).
function ordenMapaAjustarCapas() {
    if (typeof map === 'undefined' || !map) return false;
    const debajo = ordenMapaCenitalVisible(ordenMapaRes());
    const poner = (capa, par) => {
        if (!capa || typeof capa.setZIndex !== 'function') return;
        const z = par[debajo ? 1 : 0];
        if (capa.getZIndex?.() !== z) capa.setZIndex(z);
    };
    if (typeof VIDEO !== 'undefined' && VIDEO.layers) { poner(VIDEO.layers.full, ORDEN_MAPA_Z.trayecto); poner(VIDEO.layers.done, ORDEN_MAPA_Z.recorrido); }
    if (typeof FIRME_TRAMOS !== 'undefined' && FIRME_TRAMOS) poner(FIRME_TRAMOS.layer, ORDEN_MAPA_Z.firme);
    return debajo;
}

// Pulsar una insignia: encuadra sus elementos a un zoom en el que se ven uno a uno.
function ordenMapaAbrirGrupo(feature) {
    const miembros = ORDEN_MAPA.miembros.get(feature) || [];
    if (!miembros.length || typeof map === 'undefined' || !map) return false;
    const extension = ol.extent.createEmpty();
    miembros.forEach(m => { const g = m.getGeometry?.(); if (g) ol.extent.extend(extension, g.getExtent()); });
    if (ol.extent.isEmpty(extension)) return false;
    const vista = map.getView();
    const size = map.getSize() || [800, 600];
    const pad = 120;
    const ancho = Math.max(1, size[0] - 2 * pad), alto = Math.max(1, size[1] - 2 * pad);
    const res = Math.max((extension[2] - extension[0]) / ancho, (extension[3] - extension[1]) / alto, 1e-6);
    const zoom = Math.min(18, Math.max(16.6, Math.log2(156543.03392804097 / res)));
    vista.animate({center:ol.extent.getCenter(extension), zoom, duration:500});
    return true;
}

function ordenMapaIniciar() {
    if (ORDEN_MAPA.iniciado || typeof map === 'undefined' || !map) return false;
    ORDEN_MAPA.iniciado = true;
    ordenMapaCapa();
    map.getView().on('change:resolution', ordenMapaProgramar);
    const capas = map.getLayers?.();
    if (capas && typeof capas.on === 'function') {
        capas.on('add', evento => { ordenMapaVigilar(evento?.element); ordenMapaProgramar(); });
        capas.on('remove', ordenMapaProgramar);
    }
    ordenMapaProgramar();
    return true;
}
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('DOMContentLoaded', ordenMapaIniciar);
}
