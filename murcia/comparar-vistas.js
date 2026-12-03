/* Ventanas de Estudio. La colocación nunca sustituye un visor ni su reloj. */
'use strict';

const ventanasCuadricula = [
    'video-player', 'nube-window', 'pnoa-reference-window', 'study-unreal-window', 'cenital-viewer',
    'signs-window', 'locucion-window', 'transcript-window', 'firme-tramo-viewer',
    'perfil-window', 'gemelo-progress-window', 'report-window', 'photo-viewer'
];
const selectorVentanasEstudio = ventanasCuadricula.map(id => '#' + id).join(',');
const cajasManualesEstudio = new WeakMap();
let cuadriculaEstudio = null;
let esperaNubeComparacion = null;

function programarCuadriculaEstudio() {
    if (!cuadriculaEstudio || cuadriculaEstudio.pendiente) return;
    cuadriculaEstudio.pendiente = requestAnimationFrame(colocarCuadriculaEstudio);
}

function ordenarVentanasEstudio() {
    ventanasCuadricula.forEach(id => {
        const panel = document.getElementById(id);
        if (panel) cajasManualesEstudio.delete(panel);
    });
    if (cuadriculaEstudio) cuadriculaEstudio.frente = null;
    programarCuadriculaEstudio();
}

function cerrarComparacionVistas() {
    esperaNubeComparacion?.disconnect();
    esperaNubeComparacion = null;
    ordenarVentanasEstudio();
}

function colocarCuadriculaEstudio() {
    const estado = cuadriculaEstudio;
    estado.pendiente = 0;
    const abiertas = [];
    for (const id of ventanasCuadricula) {
        const panel = document.getElementById(id);
        if (!panel) continue;
        if (!estado.observados.has(panel)) {
            estado.observados.add(panel);
            estado.ventanas.observe(panel, {attributes:true, attributeFilter:['style','hidden','data-min','data-max','class']});
        }
        if (!panel.hidden && panel.dataset.min !== '1' && panel.getClientRects().length) abiertas.push(panel);
        else cajasManualesEstudio.delete(panel);
    }
    const estudio = estado.tab.classList.contains('active');
    const area = estado.mapa.getBoundingClientRect();
    const columnas = area.width < 450 ? 1 : Math.min(abiertas.length, Math.max(2,
        Math.round(Math.sqrt(abiertas.length * area.width / Math.max(1, area.height) / 1.6))));
    const filas = Math.ceil(abiertas.length / (columnas || 1));
    const margen = 5;
    const ancho = Math.max(1, Math.floor((area.width - margen * (columnas + 1)) / (columnas || 1)));
    const alto = Math.max(1, Math.floor((area.height - margen * (filas + 1)) / (filas || 1)));
    const reglas = [];
    abiertas.forEach((panel, i) => {
        const manual = cajasManualesEstudio.get(panel);
        if (!estudio || (!manual && abiertas.length === 1)) return;
        const w = Math.min(area.width, manual?.width ?? ancho);
        const h = Math.min(area.height, manual?.height ?? alto);
        const x = area.left + Math.min(Math.max(0, area.width - w), Math.max(0,
            manual?.left ?? (margen + i % columnas * (ancho + margen))));
        const y = area.top + Math.min(Math.max(0, area.height - h), Math.max(0,
            manual?.top ?? (margen + Math.floor(i / columnas) * (alto + margen))));
        // Minimizada, maximizada o a pantalla completa, prevalece la geometría propia de la ventana.
        const sel = '#' + panel.id + ':not([data-max="1"]):not([data-min="1"]):not(:fullscreen):not(.vp-fullscreen)';
        reglas.push(sel + '{position:fixed!important;left:' + x + 'px!important;top:' + y + 'px!important;' +
            'bottom:auto!important;right:auto!important;width:' + w + 'px!important;height:' + h +
            'px!important;min-width:0!important;min-height:0!important;max-width:none!important;max-height:none!important;' +
            'box-sizing:border-box;resize:none!important;transform:none!important;' +
            (estado.frente === panel ? 'z-index:1380!important;' : '') + '}');
        if (!panel.querySelector(':scope > .win-resizer')) {
            reglas.push(sel + '::after{content:"";position:absolute;right:2px;bottom:2px;width:14px;height:14px;' +
                'z-index:20;cursor:nwse-resize;touch-action:none;background:repeating-linear-gradient(135deg,transparent 0 3px,currentColor 3px 4px);' +
                'clip-path:polygon(100% 0,100% 100%,0 100%);opacity:.6;}');
        }
        if (panel.id === 'video-player') reglas.push(sel + ' #vp-video{flex:1 1 0;min-height:0;max-height:none;object-fit:contain}');
    });
    estado.activas = new Set(estudio ? abiertas.filter(panel => abiertas.length > 1 || cajasManualesEstudio.has(panel)) : []);
    const css = reglas.join('\n');
    if (estado.estilo.textContent !== css) estado.estilo.textContent = css;
}

function iniciarCuadriculaEstudio() {
    const mapa = document.getElementById('map-wrap');
    const tab = document.querySelector('.stab[data-tab="video"]');
    if (!mapa || !tab || cuadriculaEstudio) return;
    const estilo = document.createElement('style');
    document.head.append(estilo);
    const ventanas = new MutationObserver(programarCuadriculaEstudio);
    cuadriculaEstudio = {mapa, tab, estilo, ventanas, observados:new WeakSet(), activas:new Set(), pendiente:0, frente:null};
    ventanas.observe(document.body, {childList:true});
    ventanas.observe(mapa, {childList:true});
    ventanas.observe(tab, {attributes:true, attributeFilter:['class']});
    new ResizeObserver(programarCuadriculaEstudio).observe(mapa);
    let gesto = null;
    document.addEventListener('pointerdown', event => {
        const panel = event.target.closest(selectorVentanasEstudio);
        if (!cuadriculaEstudio.activas.has(panel) || event.button !== 0 || gesto || panel.dataset.max === '1' ||
            panel.matches(':fullscreen,.vp-fullscreen')) return;
        const r = panel.getBoundingClientRect();
        const tamano = !!event.target.closest('.win-resizer') ||
            (event.clientX >= r.right - 17 && event.clientY >= r.bottom - 17);
        const barra = panel._handle || panel.querySelector('header,.cenital-heading,.firme-tramo-cab');
        if (!tamano && (!barra?.contains(event.target) || event.target.closest('button,a,input,label,select,.win-controls'))) return;
        const area = mapa.getBoundingClientRect();
        gesto = {panel, tamano, r, area, id:event.pointerId, x:event.clientX, y:event.clientY};
        panel.setPointerCapture(event.pointerId);
        event.preventDefault();
        event.stopPropagation();
    }, true);
    document.addEventListener('pointermove', event => {
        if (!gesto || gesto.id !== event.pointerId) return;
        const {panel, r, area, x, y, tamano} = gesto;
        const dx = event.clientX - x, dy = event.clientY - y;
        if (!dx && !dy) return;
        const left = r.left - area.left, top = r.top - area.top;
        cajasManualesEstudio.set(panel, tamano ? {
            left, top,
            width:Math.max(Math.min(220,r.width), Math.min(area.width-left, r.width+dx)),
            height:Math.max(Math.min(80,r.height), Math.min(area.height-top, r.height+dy))
        } : {left:left+dx, top:top+dy, width:r.width, height:r.height});
        cuadriculaEstudio.frente = panel;
        programarCuadriculaEstudio();
    }, true);
    const terminar = event => {
        if (gesto?.id === event.pointerId) gesto = null;
    };
    document.addEventListener('pointerup', terminar, true);
    document.addEventListener('pointercancel', terminar, true);
    document.addEventListener('lostpointercapture', terminar, true);
    programarCuadriculaEstudio();
}
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', iniciarCuadriculaEstudio, {once:true});
} else {
    iniciarCuadriculaEstudio();
}

function abrirComparacionVistas() {
    if (!VIDEO.currentName || !VIDEO.el) { showToast('Carga un vídeo para comparar sus vistas.'); return; }
    cerrarComparacionVistas();
    toggleStudyVideo(true);
    const abrirNube = document.getElementById('btn-open-nube');
    function incorporarNube() {
        if (abrirNube.disabled) return;
        esperaNubeComparacion?.disconnect();
        esperaNubeComparacion = null;
        const nube = document.getElementById('nube-window');
        if (nube && !nube._closed && nube._studyVideoName === VIDEO.currentName &&
            nube._studyVideoGeneration === VIDEO.loadGeneration && nube.style.display !== 'none') return;
        openNubeExistente();
    }
    if (abrirNube.disabled) {
        esperaNubeComparacion = new MutationObserver(incorporarNube);
        esperaNubeComparacion.observe(abrirNube, {attributes:true, attributeFilter:['disabled']});
    } else incorporarNube();
    openPnoaReference();
    openStudyUnreal();
}
