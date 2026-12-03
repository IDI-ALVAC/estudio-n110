'use strict';
// ═══════════════════════════════════════════════════════════════════════
// Leyendas flotantes del mapa (21/10/2026). Componente común para señales,
// firme por tramos, contención y lo que venga: cada capa publica la suya con
// showMapLegend(clave, html, orden, {titulo}) y la retira con
// hideMapLegend(clave). Se apilan arriba a la izquierda, debajo de los chips de
// #active-filters (abajo a la izquierda están el vídeo, la escala y la leyenda
// del Gemelo; arriba a la derecha el zoom y la ventana de señales), por orden
// ascendente y plegables con un clic en la cabecera.
//
// Es HTML generado desde JS: SOLO var(--…), nunca colores literales (regla de
// CLAUDE.md). El html del cuerpo lo construye quien llama y debe venir ya
// escapado; para filas y pies están mapLegendRow / mapLegendHeader /
// mapLegendPie, que escapan y validan el token de color.
//
// Ids estables (los usa la grabación): contenedor #map-legends y cada leyenda
// #map-legend-<clave> con data-legend="<clave>".
//
// 21/10/2026 (orden del mapa): la pila no baja más allá del borde superior del
// vídeo (si está abierto y cae debajo) ni de la escala, y si no caben todas
// desplegadas se pliegan solas las más antiguas, como un acordeón: queda
// abierta la última que se ha encendido o desplegado a mano (`foco`). Lo que
// pliega el usuario sigue plegado; lo plegado solo vuelve a abrirse cuando hay
// sitio. Las plegadas enseñan su cabecera: un clic y se abren.
// ═══════════════════════════════════════════════════════════════════════
const MAP_LEGENDS = { plegadas: new Set(), auto: new Set(), recientes: new Map(), contador: 0, observer: null,
    vigilado: false, ajustando: false };
// Margen sobre el vídeo y sobre el pie del mapa (escala), en píxeles.
const MAP_LEGENDS_MARGEN = 8;
const MAP_LEGENDS_PIE = 36;
const MAP_LEGENDS_ANCHO = 290;

function mapLegendEscape(value) {
    return String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[ch]);
}

// Clave segura para id de elemento: letras, cifras, guion y guion bajo.
function mapLegendKey(key) {
    const value = String(key ?? '').trim();
    return /^[A-Za-z0-9_-]{1,40}$/.test(value) ? value : null;
}

function mapLegendStyleSheet() {
    if (document.getElementById('map-legend-style')) return;
    const style = document.createElement('style');
    style.id = 'map-legend-style';
    style.textContent = [
        '#map-legends{position:absolute;left:8px;top:44px;z-index:550;display:flex;flex-direction:column;gap:6px;',
        'width:max-content;max-width:min(280px,calc(100% - 16px));max-height:calc(100% - 60px);overflow-y:auto;pointer-events:none;}',
        '#map-legends:empty{display:none;}',
        '.map-legend{flex:0 0 auto;pointer-events:auto;background:var(--bg0);color:var(--text0);border:1px solid var(--border);',
        'border-radius:7px;box-shadow:var(--mapa-leyenda-sombra,none);font-size:11px;line-height:1.35;}',
        '.map-legend-cab{display:flex;align-items:center;gap:6px;width:100%;padding:5px 8px;background:var(--bg2);',
        'border:0;border-radius:7px 7px 0 0;color:var(--text0);font:inherit;font-weight:600;text-align:left;cursor:pointer;}',
        '.map-legend-cab .map-legend-flecha{margin-left:auto;color:var(--text2);transition:transform .15s;}',
        '.map-legend.plegada .map-legend-cab{border-radius:7px;}',
        '.map-legend.plegada .map-legend-flecha{transform:rotate(180deg);}',
        '.map-legend.plegada .map-legend-cuerpo{display:none;}',
        '.map-legend-cuerpo{padding:6px 8px 7px;}',
        // Acordeón (21/10/2026): la desplegada cede alto y su cuerpo se desplaza;
        // las cabeceras plegadas siempre quedan a la vista.
        '.map-legend:not(.plegada){flex:0 1 auto;min-height:60px;display:flex;flex-direction:column;}',
        '.map-legend:not(.plegada) .map-legend-cuerpo{overflow-y:auto;min-height:0;}',
        '.map-legend-fila{display:flex;align-items:center;gap:6px;padding:1px 0;}',
        '.map-legend-encabezado{color:var(--text2);font-size:10px;border-bottom:1px solid var(--border);margin-bottom:2px;padding-bottom:2px;}',
        '.map-legend-muestra{flex:0 0 auto;width:12px;height:12px;border-radius:3px;border:1px solid var(--border);}',
        '.map-legend-etiqueta{flex:1 1 auto;min-width:0;}',
        '.map-legend-valor{flex:0 0 auto;color:var(--text1);font-variant-numeric:tabular-nums;padding-left:8px;}',
        '.map-legend-pie{margin-top:4px;color:var(--text2);font-size:10px;}',
        '.map-legend-details{margin-top:6px;padding-top:4px;border-top:1px solid var(--border);}',
        '.map-legend-details>summary{cursor:pointer;color:var(--text1);font-size:10px;}',
        '.map-legend-details>summary:focus-visible{outline:2px solid var(--azul);outline-offset:2px;}',
    ].join('');
    (document.head || document.body).appendChild(style);
}

// Debajo de los chips de filtro: si ocupan más de una fila, la pila baja.
function positionMapLegends() {
    const stack = document.getElementById('map-legends');
    if (!stack) return;
    const filters = document.getElementById('active-filters');
    let top = 44;
    const bottom = filters ? Number(filters.offsetTop || 0) + Number(filters.offsetHeight || 0) : 0;
    if (bottom > 0) top = Math.max(top, bottom + 6);
    stack.style.top = top + 'px';
    ajustarMapLegends();
}

// Alto disponible (px) para la pila: hasta el pie del mapa o, si el vídeo está
// abierto y cae bajo la columna de leyendas, hasta su borde superior. null sin
// maquetación (p. ej. en pruebas sin navegador).
function mapLegendEspacio(stack) {
    const pila = stack || document.getElementById('map-legends');
    const wrap = pila?.parentNode;
    if (!pila || !wrap || typeof wrap.getBoundingClientRect !== 'function' || typeof pila.getBoundingClientRect !== 'function') return null;
    const caja = wrap.getBoundingClientRect();
    const alto = Number(caja?.height);
    if (!Number.isFinite(alto) || alto <= 0) return null;
    const top = parseFloat(pila.style?.top) || 44;
    let limite = alto - MAP_LEGENDS_PIE;
    const izquierda = pila.getBoundingClientRect().left;
    const tapa = elemento => {
        if (!elemento || typeof elemento.getBoundingClientRect !== 'function') return null;
        const estilo = typeof getComputedStyle === 'function' ? getComputedStyle(elemento) : null;
        if (estilo && (estilo.display === 'none' || estilo.visibility === 'hidden')) return null;
        const r = elemento.getBoundingClientRect();
        if (!(r.width > 0 && r.height > 0)) return null;
        const solapa = r.left < izquierda + MAP_LEGENDS_ANCHO && r.right > izquierda;
        return solapa && r.top - caja.top > top ? r.top - caja.top : null;
    };
    for (const id of ['video-player', 'photo-viewer', 'gem-map-legend']) {
        const borde = tapa(document.getElementById(id));
        if (borde !== null) limite = Math.min(limite, borde - MAP_LEGENDS_MARGEN);
    }
    return Math.max(60, Math.floor(limite - top));
}

// Acordeón: si la pila no cabe, pliega las leyendas más antiguas (nunca la del
// foco ni las que el usuario ya plegó) hasta que quepa; si sobra sitio, vuelve
// a abrir las que se plegaron solas. Devuelve las claves plegadas solas.
function ajustarMapLegends() {
    const stack = document.getElementById('map-legends');
    if (!stack || MAP_LEGENDS.ajustando) return [...MAP_LEGENDS.auto];
    const disponible = mapLegendEspacio(stack);
    if (disponible === null) return [...MAP_LEGENDS.auto];
    MAP_LEGENDS.ajustando = true;
    try {
        stack.style.maxHeight = disponible + 'px';
        const secciones = Array.from(stack.children || []).filter(s => s && s.dataset && s.dataset.legend);
        MAP_LEGENDS.auto.clear();
        secciones.forEach(s => applyMapLegendFold(s, MAP_LEGENDS.plegadas.has(s.dataset.legend)));
        // Alto NATURAL (sin el encogido del acordeón): cabecera + cuerpo completo.
        const natural = s => (Number(s._legendHead?.offsetHeight) || 0) + 2
            + (s.classList?.contains('plegada') ? 0 : Number(s._legendBody?.scrollHeight) || 0);
        let total = secciones.reduce((suma, s) => suma + natural(s), 0) + 6 * Math.max(0, secciones.length - 1);
        if (!Number.isFinite(total)) return [];
        const candidatas = secciones.filter(s => !MAP_LEGENDS.plegadas.has(s.dataset.legend))
            .sort((a, b) => (MAP_LEGENDS.recientes.get(a.dataset.legend) || 0) - (MAP_LEGENDS.recientes.get(b.dataset.legend) || 0));
        // La más reciente (foco) no se pliega sola.
        for (const s of candidatas.slice(0, -1)) {
            if (total <= disponible) break;
            const antes = natural(s);
            MAP_LEGENDS.auto.add(s.dataset.legend);
            applyMapLegendFold(s, true);
            total -= Math.max(0, antes - natural(s));
        }
        return [...MAP_LEGENDS.auto];
    } finally {
        MAP_LEGENDS.ajustando = false;
    }
}

// La pila se reajusta cuando el vídeo (o el visor de fotos) se abre, se mueve
// o cambia de tamaño, y al redimensionar la ventana.
function vigilarMapLegends() {
    if (MAP_LEGENDS.vigilado) return;
    MAP_LEGENDS.vigilado = true;
    const reajustar = () => ajustarMapLegends();
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') window.addEventListener('resize', reajustar);
    for (const id of ['video-player', 'photo-viewer']) {
        const elemento = document.getElementById(id);
        if (!elemento) continue;
        if (typeof MutationObserver === 'function') new MutationObserver(reajustar).observe(elemento, {attributes: true, attributeFilter: ['style', 'class']});
        if (typeof ResizeObserver === 'function') new ResizeObserver(reajustar).observe(elemento);
    }
}

function mapLegendStack() {
    let stack = document.getElementById('map-legends');
    if (stack) return stack;
    const wrap = document.getElementById('map-wrap') || document.body;
    stack = document.createElement('div');
    stack.id = 'map-legends';
    stack.setAttribute('aria-label', 'Leyendas del mapa');
    wrap.appendChild(stack);
    const filters = document.getElementById('active-filters');
    if (filters && typeof MutationObserver === 'function' && !MAP_LEGENDS.observer) {
        MAP_LEGENDS.observer = new MutationObserver(positionMapLegends);
        MAP_LEGENDS.observer.observe(filters, { childList: true, subtree: true });
    }
    positionMapLegends();
    return stack;
}

function mapLegendOrder(section) {
    const value = Number(section?.dataset?.orden);
    return Number.isFinite(value) ? value : 100;
}

// Crea o actualiza la leyenda `key`. `html` es el cuerpo (ya escapado);
// `orden` la coloca en la pila (menor = más arriba); opciones.titulo es texto.
function showMapLegend(key, html, orden, opciones) {
    const id = mapLegendKey(key);
    if (!id) return null;
    mapLegendStyleSheet();
    const stack = mapLegendStack();
    let section = document.getElementById('map-legend-' + id);
    if (!section) {
        // Recién encendida: pasa a ser el foco del acordeón.
        MAP_LEGENDS.recientes.set(id, ++MAP_LEGENDS.contador);
        section = document.createElement('section');
        section.id = 'map-legend-' + id;
        section.className = 'map-legend';
        section.dataset.legend = id;
        const head = document.createElement('button');
        head.type = 'button';
        head.className = 'map-legend-cab';
        const title = document.createElement('span');
        title.className = 'map-legend-titulo';
        const arrow = document.createElement('i');
        arrow.className = 'fa-solid fa-chevron-up map-legend-flecha';
        arrow.setAttribute('aria-hidden', 'true');
        head.appendChild(title); head.appendChild(arrow);
        head.addEventListener('click', () => toggleMapLegend(id));
        const body = document.createElement('div');
        body.className = 'map-legend-cuerpo';
        body.addEventListener('toggle', event => {
            if (event.target?.open) MAP_LEGENDS.recientes.set(id, ++MAP_LEGENDS.contador);
            positionMapLegends();
        }, true);
        section.appendChild(head); section.appendChild(body);
        section._legendHead = head; section._legendTitle = title; section._legendBody = body;
    }
    const opts = opciones || {};
    const titulo = String(opts.titulo || section.dataset.titulo || id);
    section.dataset.titulo = titulo;
    section._legendTitle.textContent = titulo;
    const abiertos = new Set(Array.from(section._legendBody.querySelectorAll?.('details[data-legend-detail]') || [])
        .filter(detail => detail.open).map(detail => detail.dataset.legendDetail));
    section._legendBody.innerHTML = String(html ?? '');
    for (const detail of section._legendBody.querySelectorAll?.('details[data-legend-detail]') || []) {
        detail.open = abiertos.has(detail.dataset.legendDetail);
    }
    section.dataset.orden = String(Number.isFinite(Number(orden)) ? Number(orden) : mapLegendOrder(section));
    applyMapLegendFold(section, MAP_LEGENDS.plegadas.has(id));
    // Recolocar según el orden (insertBefore mueve el nodo si ya estaba).
    const siblings = Array.from(stack.children).filter(node => node !== section);
    const next = siblings.find(node => mapLegendOrder(node) > mapLegendOrder(section)
        || (mapLegendOrder(node) === mapLegendOrder(section) && String(node.dataset?.legend) > id));
    if (next) stack.insertBefore(section, next); else stack.appendChild(section);
    section.hidden = false;
    vigilarMapLegends();
    positionMapLegends();
    return section;
}

function applyMapLegendFold(section, plegada) {
    section.classList.toggle('plegada', Boolean(plegada));
    const head = section._legendHead;
    if (head) {
        head.setAttribute('aria-expanded', plegada ? 'false' : 'true');
        head.title = plegada ? 'Desplegar leyenda' : 'Plegar leyenda';
    }
}

// Pliega o despliega; el estado se recuerda mientras dure la página aunque la
// leyenda se repinte (p. ej. al mover el umbral de confianza).
function toggleMapLegend(key, plegada) {
    const id = mapLegendKey(key);
    if (!id) return false;
    // Una plegada sola (acordeón) se despliega con el primer clic.
    const actual = MAP_LEGENDS.plegadas.has(id) || MAP_LEGENDS.auto.has(id);
    const next = plegada === undefined ? !actual : Boolean(plegada);
    if (next) MAP_LEGENDS.plegadas.add(id); else MAP_LEGENDS.plegadas.delete(id);
    MAP_LEGENDS.auto.delete(id);
    // Desplegada a mano: pasa a ser el foco y las demás ceden el sitio.
    if (!next) MAP_LEGENDS.recientes.set(id, ++MAP_LEGENDS.contador);
    const section = document.getElementById('map-legend-' + id);
    if (section) applyMapLegendFold(section, next);
    ajustarMapLegends();
    return next;
}

function hideMapLegend(key) {
    const id = mapLegendKey(key);
    if (!id) return;
    const section = document.getElementById('map-legend-' + id);
    if (section && section.parentNode) section.parentNode.removeChild(section);
    MAP_LEGENDS.auto.delete(id);
    MAP_LEGENDS.recientes.delete(id);
    ajustarMapLegends();
}

function isMapLegendVisible(key) {
    const id = mapLegendKey(key);
    const section = id ? document.getElementById('map-legend-' + id) : null;
    return Boolean(section && section.parentNode && !section.hidden);
}

// Muestra de color: SOLO un token CSS (--algo). Cualquier otra cosa sale sin
// color, para que nadie cuele un hex por aquí.
function mapLegendSwatch(token, forma) {
    const valid = /^--[A-Za-z0-9-]+$/.test(String(token || ''));
    const radius = forma === 'linea' ? 'height:4px;border-radius:2px;' : forma === 'circulo' ? 'border-radius:50%;' : '';
    return `<span class="map-legend-muestra" style="${valid ? `background:var(${token});` : ''}${radius}"></span>`;
}

function mapLegendRow(fila) {
    const item = fila || {};
    return `<div class="map-legend-fila"${item.titulo ? ` title="${mapLegendEscape(item.titulo)}"` : ''}>`
        + (item.token ? mapLegendSwatch(item.token, item.forma) : '')
        + `<span class="map-legend-etiqueta">${mapLegendEscape(item.etiqueta)}</span>`
        + (item.valor !== undefined && item.valor !== null ? `<span class="map-legend-valor">${mapLegendEscape(item.valor)}</span>` : '')
        + '</div>';
}

function mapLegendHeader(etiqueta, valor) {
    return '<div class="map-legend-fila map-legend-encabezado">'
        + `<span class="map-legend-etiqueta">${mapLegendEscape(etiqueta)}</span>`
        + (valor ? `<span class="map-legend-valor">${mapLegendEscape(valor)}</span>` : '')
        + '</div>';
}

function mapLegendPie(texto) {
    return `<p class="map-legend-pie">${mapLegendEscape(texto)}</p>`;
}
