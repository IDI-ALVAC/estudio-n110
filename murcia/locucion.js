'use strict';
// ═══════════════════════════════════════════════════════════════════════
// Locución del técnico en Estudio (21/10/2026). Panel de frases, subtítulos
// en el reproductor y audio sincronizado con el vídeo sobre GET /api/locucion
// y /api/locucion-audio (locucion.py: vinculada SOLO si casan por SHA256 el
// vídeo y el audio). La captura y el procesamiento explícitos se gestionan
// en grabacion-locucion.js. La escucha funciona en modo consulta.
//
// Honestidad del dato (CLAUDE.md): la locución la grabó un técnico DESPUÉS,
// mirando el vídeo; NO es audio de la cámara. El texto es la transcripción
// automática de Whisper sin revisar. Se rotula SIEMPRE, en el panel y en el
// subtítulo, con locucionRotulo(). Lo dicho después del último fotograma
// (dentro_video=false) va aparte, sin instante en el vídeo ni p.k. El p.k. de
// cada frase es pkAtCoord() en la posición del GPS de la CÁMARA en ese
// instante (no la del objeto del que se habla).
//
// Relojes: t/t_fin de los segmentos son del AUDIO (Whisper sobre el m4a) y
// desfase_s = t_audio − t_vídeo (0 en N-110). Instante en el vídeo de una
// frase = t − desfase_s; el GPS va en t_vídeo + VIDEO.offset, como el resto
// del Estudio. Escuchar: audio.currentTime = vídeo.currentTime + desfase_s,
// con play, pausa, saltos y velocidad a la vez; el sonido de la cámara se
// silencia mientras suena la locución y se restaura al dejar de escucharla.
//
// HTML generado desde JS: SOLO var(--…) (tokens --locucion-* en :root de
// index.html).
//
// Enganches en gis-core.js (todos con typeof): closeVideoPlayer →
// resetLocucion; syncSubtitle y resetTranscript no apagan #vp-subtitle
// mientras locucionSubtituloActivo(); setVideoTrack → refrescarPKLocucion
// cuando llega el eje con p.k.
//
// Ids estables (grabación): botón #study-locucion; ventana
// #locucion-window[data-estado] (cargando | vinculada | no_vinculada |
// sin_locucion | error) con #locucion-rotulo, casilla #locucion-subtitulos,
// botón #locucion-escuchar[aria-pressed], #locucion-estado, lista
// #locucion-frases > li > button.locucion-frase[data-i] (.activa en la frase
// que suena), lista #locucion-fuera > li.locucion-fuera-fila[data-i] con
// button.locucion-oir, y #locucion-procedencia. Audio oculto #locucion-audio.
// Subtítulo #vp-subtitle[data-fuente=locucion] > .locucion-sub-texto +
// .locucion-sub-rotulo.
// ═══════════════════════════════════════════════════════════════════════
const LOCUCION = {video:'', peticion:0, data:null, status:null, error:null, cargando:false,
    frases:{dentro:[], fuera:[]}, abierta:false, subtitulos:true, escuchar:false, activa:-1,
    audio:null, mutedPrevio:null, suelta:null, errorAudio:'', enlazado:false};

// Más de esta diferencia entre audio y vídeo durante la reproducción → se recoloca el audio.
const LOCUCION_DERIVA_S = 0.3;
const LOCUCION_AUDIO_RUTA = '/api/locucion-audio?';

function locucionEscape(value) {
    return String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'})[ch]);
}

function locucionNum(value) {
    if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
    const numero = Number(value);
    return Number.isFinite(numero) ? numero : null;
}

// Coma decimal, sin ceros de relleno (0 → «0», 0.25 → «0,25»).
function locucionDecimal(value) {
    const numero = locucionNum(value);
    if (numero === null) return '—';
    return String(Math.round(numero * 100) / 100).replace('.', ',');
}

function locucionTiempo(t) {
    const total = Math.max(0, Math.floor(Number(t) || 0));
    const h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = total % 60;
    const dos = n => String(n).padStart(2, '0');
    return (h ? h + ':' + dos(m) : dos(m)) + ':' + dos(s);
}

// Rótulo obligatorio, el mismo que civil_report.locution_label: «Locución de un
// técnico grabada después, sobre el vídeo; no es audio de la cámara ·
// transcripción automática sin revisar». 21/10/2026: sin motor ni modelo (jerga
// para un técnico); quedan en el dato (locucion.transcripcion).
function locucionRotulo(locucion) {
    if (locucion === LOCUCION.data?.locucion && typeof LOCUCION.data?.rotulo === 'string') return LOCUCION.data.rotulo;
    const tr = locucion && typeof locucion.transcripcion === 'object' && locucion.transcripcion ? locucion.transcripcion : {};
    return 'Locución de un técnico grabada después, sobre el vídeo; no es audio de la cámara · '
        + (tr.revisada === true ? 'transcripción revisada' : 'transcripción automática sin revisar');
}

// Avisos y notas del dato, en lenguaje para técnicos (lenguaje-tecnico.js).
function locucionTextoLlano(texto) {
    const valor = String(texto ?? '').trim();
    if (/^Transcripción automática sin revisar/.test(valor)) return 'Transcripción automática sin revisar: puede contener errores de reconocimiento.';
    const tal = valor.match(/^Texto tal cual lo devuelve [^;]*;\s*(.*)$/);
    if (tal) return 'Texto tal cual sale de la transcripción automática; ' + tal[1];
    if (/^La locución declara otro vídeo/.test(valor)) return 'La locución declara otro vídeo: sus instantes no son de este vídeo y no se vincula.';
    if (/desfase_s/.test(valor)) return 'El desfase entre la locución y el vídeo no es un tiempo válido.';
    if (/dentro_video/.test(valor)) return 'No se puede determinar si la frase corresponde al vídeo o es posterior a su final.';
    if (/^Falta el audio de la locución/.test(valor)) return 'Falta el audio de la locución: no se vincula al vídeo.';
    if (/^El audio de la locución no es el transcrito/.test(valor)) return 'El audio disponible no corresponde a la transcripción: no se vincula al vídeo.';
    if (/^ilegible:|^Locución ilegible/.test(valor)) return 'No se puede leer la locución guardada.';
    return typeof textoTecnico === 'function' ? textoTecnico(valor) : valor;
}

function locucionDesfase(data) {
    return locucionNum(data?.locucion?.desfase_s) ?? 0;
}

// Solo la ruta del propio servidor: nunca una URL que venga de otro sitio.
function locucionAudioUrl(data) {
    const url = (data === undefined ? LOCUCION.data : data)?.audio_url;
    return typeof url === 'string' && url.startsWith(LOCUCION_AUDIO_RUTA) ? url : null;
}

function locucionDuracionVideo() {
    const duracion = Number(typeof VIDEO !== 'undefined' ? VIDEO.el?.duration : NaN);
    return Number.isFinite(duracion) && duracion > 0 ? duracion : null;
}

// {dentro:[…], fuera:[…]} con {i (índice en segmentos), t, t_fin (audio), tv, tv_fin (vídeo), texto}.
// Solo si la locución está vinculada. «fuera» = dentro_video false (o, si no
// viene, instante en el vídeo ≥ su duración).
function locucionFrases(data, duracion) {
    const salida = {dentro:[], fuera:[]};
    if (!data || data.vinculada !== true) return salida;
    const segmentos = Array.isArray(data.locucion?.segmentos) ? data.locucion.segmentos : [];
    const desfase = locucionDesfase(data);
    const fin = locucionNum(duracion);
    segmentos.forEach((segmento, i) => {
        if (!segmento || typeof segmento !== 'object') return;
        const t = locucionNum(segmento.t), tFin = locucionNum(segmento.t_fin);
        const texto = typeof segmento.texto === 'string' ? segmento.texto.trim() : '';
        if (t === null || tFin === null || tFin < t || !texto) return;
        const tv = t - desfase, tvFin = tFin - desfase;
        const fuera = segmento.dentro_video === false || (segmento.dentro_video !== true && fin !== null && tv >= fin);
        (fuera ? salida.fuera : salida.dentro).push({i, t, t_fin:tFin, tv, tv_fin:tvFin, texto});
    });
    return salida;
}

// Posición (coordenada del mapa) del GPS de la cámara en un instante del vídeo.
function locucionCoordenada(tv) {
    if (typeof VIDEO === 'undefined' || typeof videoTrackPosition !== 'function'
        || tv === null || tv === undefined || tv === '' || !Number.isFinite(Number(tv))) return null;
    return videoTrackPosition(Number(tv) + (Number(VIDEO.offset) || 0));
}

function locucionPkTexto(info) {
    const pk = Number(info?.pk);
    if (!info || !Number.isFinite(pk)) return null;
    const metros = Math.round(pk * 1000);
    const km = Math.floor(metros / 1000), resto = metros - km * 1000;
    return (info.road ? info.road + ' · ' : '') + 'p.k. ' + km + '+' + String(resto).padStart(3, '0');
}

function locucionPk(tv, indice) {
    const coord = locucionCoordenada(tv);
    if (!coord) return {texto:'sin posición', titulo:'Sin trayecto GPS cargado: la frase no se sitúa en el recorrido.', pk:null, coord:null};
    const info = LOCUCION.data?.localizacion?.segmentos?.find(fila => fila.index === indice);
    const texto = typeof info?.pk_label === 'string' ? info.pk_label : null;
    if (!texto || locucionNum(info?.pk) === null) return {texto:'sin p.k. contrastado', titulo:'No hay una referencia de p.k. común con el informe para esta frase.', pk:null, coord};
    return {texto, titulo:'p.k. de la posición del GPS de la cámara en ese instante (no la del objeto del que se habla)',
        pk:Number(info.pk), road:info.road || null, coord};
}

function locucionEstado() {
    if (LOCUCION.cargando) return 'cargando';
    if (LOCUCION.data) return LOCUCION.data.vinculada === true ? 'vinculada' : 'no_vinculada';
    if (LOCUCION.status === 404) return 'sin_locucion';
    return LOCUCION.error ? 'error' : 'cargando';
}

function locucionEstadoTexto() {
    const data = LOCUCION.data;
    if (!data || data.vinculada !== true) return '';
    const sincronizacion = data?.localizacion?.synchronization?.label;
    const base = 'Desfase locución–vídeo: ' + locucionDecimal(locucionDesfase(data)) + ' s. '
        + (typeof sincronizacion === 'string' ? sincronizacion : 'Sincronización estimada; sin contraste temporal independiente.');
    if (!locucionAudioUrl(data)) return 'Sin audio vinculado: solo texto. ' + base;
    if (LOCUCION.errorAudio) return LOCUCION.errorAudio + ' ' + base;
    if (LOCUCION.suelta) return 'Sonando una frase posterior al vídeo: solo audio, sin posición.';
    if (!LOCUCION.escuchar) return 'Pulsa «Escuchar la locución» para oírla a la vez que el vídeo. ' + base;
    const video = typeof VIDEO !== 'undefined' ? VIDEO.el : null;
    if (video && !video.paused && !video.ended) return 'Sonando la locución a la vez que el vídeo; el sonido de la cámara queda silenciado. ' + base;
    return 'La locución sonará al reproducir el vídeo (play, pausa y saltos a la vez); el sonido de la cámara queda silenciado. ' + base;
}

function locucionBotonEscucharHtml() {
    return '<i class="fa-solid fa-headphones"></i> ' + (LOCUCION.escuchar ? 'Dejar de escuchar la locución' : 'Escuchar la locución');
}

function locucionControlesHtml(data) {
    const conAudio = Boolean(locucionAudioUrl(data));
    return '<div class="locucion-controles" id="locucion-controles">'
        + `<label class="locucion-casilla"><input type="checkbox" id="locucion-subtitulos" data-accion="subtitulos"${LOCUCION.subtitulos ? ' checked' : ''}> Subtítulos en el vídeo</label>`
        + `<button type="button" class="f-btn secondary" id="locucion-escuchar" data-accion="escuchar" aria-pressed="${LOCUCION.escuchar}"`
        + (conAudio ? ' title="Reproduce el audio de la locución sincronizado con el vídeo"' : ' disabled title="Sin audio vinculado a este vídeo"')
        + `>${locucionBotonEscucharHtml()}</button></div>`
        + `<p class="locucion-nota" id="locucion-estado" role="status">${locucionEscape(locucionEstadoTexto())}</p>`;
}

function locucionFraseHtml(frase, activa) {
    const pk = locucionPk(frase.tv, frase.i);
    const localizacion = LOCUCION.data?.localizacion?.segmentos?.find(fila => fila.index === frase.i);
    const rango = typeof localizacion?.interval_label === 'string' ? localizacion.interval_label
        : locucionTiempo(Math.max(0, frase.tv)) + '–' + locucionTiempo(Math.max(0, frase.tv_fin));
    return `<li><button type="button" class="locucion-frase${activa ? ' activa' : ''}" data-accion="frase" data-i="${frase.i}"`
        + `${activa ? ' aria-current="true"' : ''} title="Ir a ${locucionTiempo(Math.max(0, frase.tv))} del vídeo">`
        + `<span class="locucion-t">${locucionEscape(rango)}</span>`
        + `<span class="locucion-pk${pk.pk === null ? ' sin-pk' : ''}" title="${locucionEscape(pk.titulo)}">${locucionEscape(pk.texto)}</span>`
        + `<span class="locucion-texto">${locucionEscape(frase.texto)}</span></button></li>`;
}

function locucionFueraHtml(frase, conAudio) {
    const suena = LOCUCION.suelta && LOCUCION.suelta.i === frase.i;
    return `<li class="locucion-fuera-fila${suena ? ' activa' : ''}" data-i="${frase.i}">`
        + `<span class="locucion-t" title="Instante en el audio de la locución">${locucionTiempo(frase.t)}–${locucionTiempo(frase.t_fin)}</span>`
        + `<span class="locucion-texto">${locucionEscape(frase.texto)}</span>`
        + (conAudio ? `<button type="button" class="locucion-oir" data-accion="oir" data-i="${frase.i}" title="Oír solo el audio de esta frase: el vídeo ya ha terminado y no tiene posición">Oír</button>` : '')
        + '</li>';
}

function locucionProcedenciaHtml(data, abierta) {
    const loc = data?.locucion && typeof data.locucion === 'object' ? data.locucion : {};
    const comprobacion = data?.comprobacion || {};
    const tr = loc.transcripcion && typeof loc.transcripcion === 'object' ? loc.transcripcion : {};
    const filas = [];
    if (loc.origen) filas.push('Origen: ' + loc.origen);
    // 21/10/2026: la comprobación (huellas del vídeo y del audio) se dice en
    // llano; las huellas siguen en el dato.
    const video = comprobacion.video_sha256 || {}, audio = comprobacion.audio_sha256 || {};
    filas.push('Correspondencia con este vídeo: ' + (video.coincide ? 'comprobada' : 'no comprobada')
        + ' · audio de la locución: ' + (audio.presente === false ? 'ausente' : audio.coincide ? 'comprobado' : 'no coincide') + '.');
    if (comprobacion.estructura && comprobacion.estructura.valida === false && comprobacion.estructura.motivo) filas.push('Estructura: ' + locucionTextoLlano(comprobacion.estructura.motivo) + '.');
    if (data?.vinculada) {
        filas.push('Desfase locución–vídeo: ' + locucionDecimal(locucionDesfase(data)) + ' s' + (loc.desfase_metodo ? '. Cómo se ha fijado: ' + locucionTextoLlano(loc.desfase_metodo) : '.'));
        filas.push('Transcripción: automática · ' + (tr.revisada === true ? 'revisada' : 'sin revisar') + (tr.nota ? '. ' + locucionTextoLlano(tr.nota) : '.'));
    }
    // Avisos del servidor (incluido el de las frases posteriores al vídeo), en llano.
    (Array.isArray(data?.avisos) ? data.avisos : []).forEach(aviso => {
        if (typeof aviso !== 'string' || !aviso || (data?.vinculada && /^Desfase locución–vídeo:/.test(aviso))) return;
        const texto = locucionTextoLlano(aviso);
        if (texto && !filas.includes(texto)) filas.push(texto);
    });
    return `<details class="locucion-procedencia" id="locucion-procedencia"${abierta ? ' open' : ''}><summary>Procedencia y comprobación</summary><ul>`
        + filas.map(fila => `<li>${locucionEscape(fila)}</li>`).join('') + '</ul></details>';
}

function locucionPanelHtml() {
    const data = LOCUCION.data;
    let html = `<p class="locucion-rotulo" id="locucion-rotulo">${locucionEscape(locucionRotulo(data?.locucion))}</p>`;
    const estado = locucionEstado();
    if (estado === 'cargando') return html + '<p class="locucion-nota">Consultando la locución guardada…</p>';
    if (estado === 'sin_locucion' || estado === 'error') {
        return html + `<div class="locucion-aviso" id="locucion-error">${locucionEscape(locucionTextoLlano(LOCUCION.error || 'Sin locución para este vídeo.'))}</div>`;
    }
    if (estado === 'no_vinculada') {
        return html + '<div class="locucion-aviso" id="locucion-no-vinculada">La locución no corresponde a este vídeo (o su audio no coincide): no se muestran sus frases ni su audio.</div>'
            + locucionProcedenciaHtml(data, true);
    }
    const {dentro, fuera} = LOCUCION.frases;
    const conAudio = Boolean(locucionAudioUrl(data));
    html += locucionControlesHtml(data);
    html += `<div class="locucion-sec">Durante el vídeo · ${dentro.length} ${dentro.length === 1 ? 'frase' : 'frases'}</div>`
        + '<p class="locucion-nota">Instante del vídeo, p.k. del GPS de la cámara en ese instante y frase. Pulsar una frase lleva el vídeo a ese instante.</p>'
        + '<ol class="locucion-lista" id="locucion-frases">'
        + dentro.map((frase, k) => locucionFraseHtml(frase, k === LOCUCION.activa)).join('') + '</ol>';
    if (fuera.length) {
        html += `<div class="locucion-sec">Después del final del vídeo, sin posición · ${fuera.length} ${fuera.length === 1 ? 'frase' : 'frases'}</div>`
            + '<p class="locucion-nota">Dichas después del último fotograma: no tienen instante en el vídeo ni p.k.</p>'
            + '<ol class="locucion-lista" id="locucion-fuera">' + fuera.map(frase => locucionFueraHtml(frase, conAudio)).join('') + '</ol>';
    }
    return html + locucionProcedenciaHtml(data, false);
}

function locucionStyleSheet() {
    if (document.getElementById('locucion-style')) return;
    const style = document.createElement('style');
    style.id = 'locucion-style';
    style.textContent = [
        '#locucion-window{position:absolute;right:12px;top:12px;z-index:600;width:min(390px,calc(100% - 24px));',
        'max-height:calc(100% - 64px);display:flex;flex-direction:column;background:var(--bg0);color:var(--text0);',
        'border:1px solid var(--accent);border-radius:8px;box-shadow:var(--mapa-leyenda-sombra,none);overflow:hidden;}',
        '#locucion-bar{display:flex;align-items:center;gap:8px;padding:7px 10px;background:var(--bg2);',
        'border-bottom:1px solid var(--border);cursor:move;user-select:none;font-size:12px;flex-shrink:0;}',
        '#locucion-bar > i{color:var(--accent);}',
        '#locucion-titulo{color:var(--text1);font-weight:600;}',
        '#locucion-cerrar{margin-left:auto;border:0;background:transparent;color:var(--text2);font-size:16px;line-height:1;cursor:pointer;}',
        '#locucion-cuerpo{padding:8px 10px;overflow:auto;flex:1 1 auto;min-height:0;font-size:12px;line-height:1.4;}',
        '.locucion-rotulo{margin:0 0 6px;padding:5px 8px;background:var(--fila);border-left:3px solid var(--aviso);',
        'color:var(--text1);font-size:10.5px;}',
        '.locucion-controles{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;margin:4px 0 2px;}',
        '.locucion-controles .f-btn{width:auto;flex:1 1 auto;margin-top:0;}',
        '#locucion-grabacion{padding:4px 10px;border-bottom:1px solid var(--border);flex-shrink:0;}',
        '#locucion-grabacion [hidden]{display:none;}',
        '#locucion-grabacion[data-estado="grabando"] #locucion-grabacion-estado{color:var(--text0);font-weight:600;}',
        '.locucion-casilla{display:inline-flex;align-items:center;gap:5px;font-size:11px;color:var(--text1);cursor:pointer;}',
        '#locucion-escuchar[aria-pressed="true"]{border-color:var(--accent);box-shadow:inset 0 0 0 1px var(--accent);}',
        '.locucion-sec{margin:8px 0 2px;font-weight:600;color:var(--text1);font-size:11px;}',
        '.locucion-nota{margin:2px 0 4px;color:var(--text2);font-size:10.5px;}',
        '.locucion-aviso{margin:6px 0;padding:6px 8px;background:var(--fila);border-left:3px solid var(--aviso);font-size:11px;color:var(--text1);}',
        '.locucion-lista{list-style:none;margin:0;padding:0;}',
        '.locucion-frase{display:grid;grid-template-columns:auto 1fr;gap:1px 8px;width:100%;text-align:left;border:0;',
        'border-top:1px solid var(--bg3);background:transparent;padding:4px 4px;cursor:pointer;font:inherit;color:var(--text0);}',
        '.locucion-frase:hover{background:var(--bg2);}',
        '.locucion-frase.activa{background:var(--locucion-activa);box-shadow:inset 3px 0 0 var(--accent);}',
        '.locucion-t{font-family:"Cascadia Code","Fira Mono",monospace;font-size:10.5px;color:var(--accent);white-space:nowrap;}',
        '.locucion-pk{font-size:10.5px;color:var(--text1);text-align:right;}',
        '.locucion-pk.sin-pk{color:var(--text2);}',
        '.locucion-texto{grid-column:1 / -1;font-size:11.5px;}',
        '.locucion-fuera-fila{display:grid;grid-template-columns:auto 1fr auto;gap:1px 8px;align-items:baseline;',
        'padding:4px 4px;border-top:1px solid var(--bg3);color:var(--text1);}',
        '.locucion-fuera-fila .locucion-t{color:var(--text2);}',
        '.locucion-fuera-fila .locucion-texto{grid-column:auto;}',
        '.locucion-fuera-fila.activa{background:var(--locucion-activa);}',
        '.locucion-oir{border:1px solid var(--border);border-radius:4px;background:var(--bg1);color:var(--text1);',
        'font:inherit;font-size:10.5px;padding:1px 7px;cursor:pointer;}',
        '.locucion-procedencia{margin-top:8px;font-size:10.5px;color:var(--text1);}',
        '.locucion-procedencia summary{cursor:pointer;font-weight:600;}',
        '.locucion-procedencia ul{margin:4px 0 0;padding-left:16px;}',
        '#vp-subtitle .locucion-sub-texto{display:block;color:var(--locucion-sub-texto);}',
        '#vp-subtitle .locucion-sub-rotulo{display:block;margin-top:2px;font-size:10px;line-height:1.3;color:var(--locucion-sub-rotulo);}',
    ].join('');
    (document.head || document.body).appendChild(style);
}

function locucionPanel() {
    let panel = document.getElementById('locucion-window');
    if (panel) return panel;
    locucionStyleSheet();
    panel = document.createElement('section');
    panel.id = 'locucion-window';
    panel.setAttribute('aria-label', 'Locución del técnico');
    const bar = document.createElement('div');
    bar.id = 'locucion-bar';
    bar.innerHTML = '<i class="fa-solid fa-user-tie"></i><span id="locucion-titulo">Locución del técnico</span>';
    const cuerpo = document.createElement('div');
    cuerpo.id = 'locucion-cuerpo';
    cuerpo.addEventListener('click', locucionClick);
    cuerpo.addEventListener('change', locucionCambio);
    panel.appendChild(bar);
    panel.appendChild(cuerpo);
    if (typeof montarGrabacionLocucion === 'function') montarGrabacionLocucion(panel, cuerpo);
    (document.getElementById('map-wrap') || document.body).appendChild(panel);
    let ventana = false;
    if (typeof makeDraggable === 'function') {
        try { makeDraggable(panel, bar, {onClose:() => cerrarLocucion()}); ventana = true; } catch (_) { ventana = false; }
    }
    if (!ventana) {
        const cerrar = document.createElement('button');
        cerrar.type = 'button';
        cerrar.id = 'locucion-cerrar';
        cerrar.title = 'Cerrar';
        cerrar.textContent = '×';
        cerrar.addEventListener('click', () => cerrarLocucion());
        bar.appendChild(cerrar);
    }
    return panel;
}

function renderLocucion() {
    const panel = document.getElementById('locucion-window');
    const cuerpo = document.getElementById('locucion-cuerpo');
    if (!panel || !cuerpo) return false;
    LOCUCION.frases = locucionFrases(LOCUCION.data, locucionDuracionVideo());
    if (LOCUCION.activa >= LOCUCION.frases.dentro.length) LOCUCION.activa = -1;
    panel.dataset.estado = locucionEstado();
    const scroll = cuerpo.scrollTop || 0;
    cuerpo.innerHTML = locucionPanelHtml();
    cuerpo.scrollTop = scroll;
    return true;
}

// ── Abrir, cargar, cerrar ──
async function abrirLocucion() {
    const nombre = typeof VIDEO !== 'undefined' ? VIDEO.currentName : '';
    if (!nombre) {
        if (typeof showToast === 'function') showToast('Carga primero un vídeo del proyecto.', 3000);
        return false;
    }
    locucionEnlazarVideo();
    const panel = locucionPanel();
    panel.style.display = 'flex';
    LOCUCION.abierta = true;
    if (typeof abrirGrabacionLocucion === 'function') abrirGrabacionLocucion(nombre);
    if (LOCUCION.video !== nombre || !LOCUCION.data) await cargarLocucion(nombre);
    else renderLocucion();
    if (!LOCUCION.abierta || typeof VIDEO === 'undefined' || VIDEO.currentName !== nombre) return false;
    syncLocucion();
    if (typeof colocarPanelesEstudio === 'function') colocarPanelesEstudio();
    return LOCUCION.data?.vinculada === true;
}

async function cargarLocucion(nombre) {
    if (!nombre) return null;
    const peticion = ++LOCUCION.peticion;
    const generacion = typeof VIDEO !== 'undefined' ? VIDEO.loadGeneration : undefined;
    Object.assign(LOCUCION, {video:nombre, data:null, status:null, error:null, cargando:true, activa:-1, errorAudio:''});
    renderLocucion();
    let status = null, data = null, error = null;
    try {
        const respuesta = await fetch('/api/locucion?file=' + encodeURIComponent(nombre), {cache:'no-store'});
        status = respuesta.status;
        try { data = await respuesta.json(); } catch (_) { data = null; }
        if (!respuesta.ok || !data || data.ok === false) {
            error = status === 404 ? (data?.error || 'Sin locución para este vídeo') + '.'
                : 'No se pudo consultar la locución: ' + (data?.error || 'HTTP ' + status) + '.';
            data = null;
        }
    } catch (exc) {
        error = 'No se pudo consultar la locución: ' + (exc?.message || exc) + '.';
        data = null;
    }
    if (peticion !== LOCUCION.peticion || (typeof VIDEO !== 'undefined'
        && (VIDEO.currentName !== nombre || VIDEO.loadGeneration !== generacion))) return null;
    Object.assign(LOCUCION, {status, data, error, cargando:false});
    renderLocucion();
    return data;
}

function cerrarLocucion() {
    if (typeof cerrarGrabacionLocucion === 'function') cerrarGrabacionLocucion();
    detenerLocucionSuelta();
    setLocucionEscucha(false);
    LOCUCION.abierta = false;
    LOCUCION.activa = -1;
    ocultarSubtituloLocucion();
    const panel = document.getElementById('locucion-window');
    if (panel) panel.style.display = 'none';
    return true;
}

// Cambio de vídeo o reinicio del estudio: nada de la locución anterior sigue a la vista ni sonando.
function resetLocucion() {
    if (typeof resetGrabacionLocucion === 'function') resetGrabacionLocucion();
    LOCUCION.peticion++;
    cerrarLocucion();
    Object.assign(LOCUCION, {video:'', data:null, status:null, error:null, cargando:false,
        frases:{dentro:[], fuera:[]}, errorAudio:''});
    const audio = LOCUCION.audio;
    if (audio) {
        try { audio.pause(); } catch (_) {}
        try { audio.removeAttribute('src'); delete audio.dataset.url; if (typeof audio.load === 'function') audio.load(); } catch (_) {}
    }
}

// Cuando llega el eje (o los hitos) el p.k. de las frases ya se puede calcular.
function refrescarPKLocucion() {
    if (!LOCUCION.abierta || LOCUCION.data?.vinculada !== true) return false;
    return renderLocucion();
}

// ── Eventos del panel ──
function locucionClick(event) {
    const objetivo = event?.target?.closest?.('[data-accion]');
    if (!objetivo) return false;
    const accion = objetivo.dataset?.accion, i = Number(objetivo.dataset?.i);
    if (accion === 'frase') return seekLocucionFrase(i);
    if (accion === 'oir') return oirLocucionFrase(i);
    if (accion === 'escuchar') return setLocucionEscucha(!LOCUCION.escuchar);
    return false;
}

function locucionCambio(event) {
    const objetivo = event?.target;
    if (objetivo?.dataset?.accion === 'subtitulos') return setLocucionSubtitulos(Boolean(objetivo.checked));
    return false;
}

function seekLocucionFrase(i) {
    const frase = (LOCUCION.frases?.dentro || []).find(item => item.i === Number(i));
    if (!frase || typeof VIDEO === 'undefined' || !VIDEO.el || LOCUCION.video !== VIDEO.currentName) return false;
    detenerLocucionSuelta();
    if (typeof toggleStudyVideo === 'function') toggleStudyVideo(true);
    const destino = Math.max(0, frase.tv);
    if (typeof seekStudyVideo !== 'function' || !seekStudyVideo(destino)) {
        if (typeof showToast === 'function') showToast('El vídeo aún no está listo para ir a esa frase.', 3000);
        return false;
    }
    syncLocucion(destino);
    return true;
}

function setLocucionSubtitulos(activar) {
    LOCUCION.subtitulos = Boolean(activar);
    if (!LOCUCION.subtitulos) ocultarSubtituloLocucion();
    else syncLocucion();
    return LOCUCION.subtitulos;
}

// ── Sincronía con el vídeo: frase activa, subtítulo y audio ──
function locucionFraseEn(t) {
    const lista = LOCUCION.frases?.dentro || [];
    const tiempo = Number(t);
    if (!Number.isFinite(tiempo)) return -1;
    for (let k = lista.length - 1; k >= 0; k--) {
        if (lista[k].tv <= tiempo) return tiempo < lista[k].tv_fin ? k : -1;
    }
    return -1;
}

function locucionSubtituloActivo() {
    return Boolean(LOCUCION.abierta && LOCUCION.subtitulos && LOCUCION.data?.vinculada === true
        && typeof VIDEO !== 'undefined' && LOCUCION.video && LOCUCION.video === VIDEO.currentName);
}

function syncLocucion(tiempo) {
    if (!LOCUCION.abierta || typeof VIDEO === 'undefined' || !VIDEO.el || LOCUCION.video !== VIDEO.currentName) return -1;
    const t = locucionNum(tiempo) ?? (Number(VIDEO.el.currentTime) || 0);
    const k = LOCUCION.data?.vinculada === true ? locucionFraseEn(t) : -1;
    if (k !== LOCUCION.activa) {
        LOCUCION.activa = k;
        locucionMarcarActiva(k, true);
    }
    pintarSubtituloLocucion(k);
    if (LOCUCION.escuchar && !LOCUCION.suelta && !VIDEO.el.paused && !VIDEO.el.ended) locucionAudioSync(false);
    return k;
}

function locucionMarcarActiva(k, desplazar) {
    const lista = document.getElementById('locucion-frases');
    if (!lista || typeof lista.querySelectorAll !== 'function') return;
    const id = k >= 0 && LOCUCION.frases.dentro[k] ? String(LOCUCION.frases.dentro[k].i) : null;
    lista.querySelectorAll('.locucion-frase').forEach(boton => {
        const activa = boton.dataset.i === id;
        boton.classList.toggle('activa', activa);
        if (activa) {
            boton.setAttribute('aria-current', 'true');
            if (desplazar && typeof boton.scrollIntoView === 'function') boton.scrollIntoView({block:'nearest'});
        } else if (typeof boton.removeAttribute === 'function') boton.removeAttribute('aria-current');
    });
}

function pintarSubtituloLocucion(k) {
    const sub = document.getElementById('vp-subtitle');
    if (!sub) return false;
    const frase = k >= 0 ? LOCUCION.frases.dentro[k] : null;
    if (!frase || !locucionSubtituloActivo()) {
        ocultarSubtituloLocucion();
        return false;
    }
    const clave = String(frase.i);
    if (sub.dataset.fuente !== 'locucion' || sub.dataset.frase !== clave) {
        sub.innerHTML = `<span class="locucion-sub-texto">${locucionEscape(frase.texto)}</span>`
            + `<span class="locucion-sub-rotulo">${locucionEscape(locucionRotulo(LOCUCION.data.locucion))}</span>`;
        sub.dataset.fuente = 'locucion';
        sub.dataset.frase = clave;
    }
    sub.classList.add('show');
    return true;
}

// Solo apaga el subtítulo si es de la locución (no toca el de otra fuente).
function ocultarSubtituloLocucion() {
    const sub = document.getElementById('vp-subtitle');
    if (!sub || sub.dataset.fuente !== 'locucion') return false;
    sub.classList.remove('show');
    sub.innerHTML = '';
    delete sub.dataset.fuente;
    delete sub.dataset.frase;
    return true;
}

function locucionAudio() {
    if (LOCUCION.audio) return LOCUCION.audio;
    const audio = document.createElement('audio');
    audio.id = 'locucion-audio';
    audio.preload = 'auto';
    audio.hidden = true;
    audio.addEventListener('timeupdate', locucionAudioTiempo);
    // El audio puede tardar en comenzar aunque play() ya haya arrancado el vídeo.
    // Se corrige una sola vez por arranque; el evento causado por el propio seek
    // no debe iniciar un bucle de recolocaciones.
    audio.addEventListener('playing', () => {
        if (!audio._locucionArranque) return;
        audio._locucionArranque = false;
        if (LOCUCION.escuchar && !LOCUCION.suelta) locucionAudioSync(true);
    });
    audio.addEventListener('ended', () => detenerLocucionSuelta());
    audio.addEventListener('error', () => {
        if (!audio.getAttribute || !audio.getAttribute('src')) return;
        detenerLocucionSuelta();
        setLocucionEscucha(false);
        LOCUCION.errorAudio = 'No se pudo cargar el audio de la locución.';
        locucionPintarControles();
    });
    (document.body || document.documentElement).appendChild(audio);
    LOCUCION.audio = audio;
    return audio;
}

function locucionAudioPreparado(audio) {
    const url = locucionAudioUrl();
    if (!audio || !url) return false;
    if (audio.dataset.url !== url) {
        audio.src = url;
        audio.dataset.url = url;
    }
    return true;
}

function locucionAudioPlay(audio) {
    try {
        audio._locucionArranque = true;
        const promesa = audio.play();
        if (promesa && typeof promesa.catch === 'function') {
            promesa.catch(error => {
                if (error && error.name === 'AbortError') return;
                LOCUCION.errorAudio = 'El navegador no dejó reproducir el audio de la locución; pulsa de nuevo reproducir.';
                locucionPintarControles();
            });
        }
    } catch (_) {
        LOCUCION.errorAudio = 'El navegador no dejó reproducir el audio de la locución.';
    }
}

// Coloca el audio en t_vídeo + desfase y lo pone en marcha o en pausa como el vídeo.
// forzar: recoloca aunque la diferencia sea menor que LOCUCION_DERIVA_S.
function locucionAudioSync(forzar) {
    const audio = LOCUCION.audio, video = typeof VIDEO !== 'undefined' ? VIDEO.el : null;
    if (!LOCUCION.escuchar || LOCUCION.suelta || !audio || !video) return false;
    const objetivo = (Number(video.currentTime) || 0) + locucionDesfase(LOCUCION.data);
    const propia = Number(audio.duration);
    const duracion = Number.isFinite(propia) && propia > 0 ? propia : locucionNum(LOCUCION.data?.locucion?.duracion_audio_s);
    const ritmo = Number(video.playbackRate) > 0 ? Number(video.playbackRate) : 1;
    if (audio.playbackRate !== ritmo) audio.playbackRate = ritmo;
    const reproduciendo = !video.paused && !video.ended;
    if (objetivo < 0 || (duracion && objetivo >= duracion)) {
        if (!audio.paused) audio.pause();
        return false;
    }
    if (forzar || Math.abs((Number(audio.currentTime) || 0) - objetivo) > LOCUCION_DERIVA_S) {
        try { audio.currentTime = objetivo; } catch (_) {}
    }
    if (reproduciendo && audio.paused) locucionAudioPlay(audio);
    else if (!reproduciendo && !audio.paused) audio.pause();
    return true;
}

function setLocucionEscucha(activar) {
    const video = typeof VIDEO !== 'undefined' ? VIDEO.el : null;
    if (activar) {
        if (typeof locucionCapturando === 'function' && locucionCapturando()) return false;
        if (LOCUCION.data?.vinculada !== true || !locucionAudioUrl() || !video) return false;
        detenerLocucionSuelta();
        const audio = locucionAudio();
        if (!locucionAudioPreparado(audio)) return false;
        LOCUCION.errorAudio = '';
        if (!LOCUCION.escuchar) {
            LOCUCION.mutedPrevio = Boolean(video.muted);
            video.muted = true;           // el sonido de la cámara no se mezcla con la locución
        }
        LOCUCION.escuchar = true;
        locucionAudioSync(true);
    } else {
        if (LOCUCION.escuchar) {
            try { LOCUCION.audio?.pause(); } catch (_) {}
            if (video && LOCUCION.mutedPrevio !== null) video.muted = LOCUCION.mutedPrevio;
        }
        LOCUCION.escuchar = false;
        LOCUCION.mutedPrevio = null;
    }
    locucionPintarControles();
    return LOCUCION.escuchar;
}

// Frase posterior al vídeo: solo audio, de t a t_fin, con el vídeo en pausa.
function oirLocucionFrase(i) {
    if (typeof locucionCapturando === 'function' && locucionCapturando()) return false;
    const frase = (LOCUCION.frases?.fuera || []).find(item => item.i === Number(i));
    if (!frase || LOCUCION.data?.vinculada !== true || !locucionAudioUrl()) return false;
    const video = typeof VIDEO !== 'undefined' ? VIDEO.el : null;
    if (video && !video.paused) video.pause();
    const audio = locucionAudio();
    if (!locucionAudioPreparado(audio)) return false;
    try { audio.pause(); } catch (_) {}
    LOCUCION.suelta = {i:frase.i, fin:frase.t_fin};
    LOCUCION.errorAudio = '';
    audio.playbackRate = 1;
    try { audio.currentTime = frase.t; } catch (_) {}
    locucionAudioPlay(audio);
    locucionMarcarSuelta(frase.i);
    locucionPintarControles();
    syncLocucion();                       // el subtítulo sigue al vídeo (parado), no a esta frase
    return true;
}

function locucionAudioTiempo() {
    const suelta = LOCUCION.suelta, audio = LOCUCION.audio;
    if (suelta && audio && Number(audio.currentTime) >= suelta.fin - 0.02) detenerLocucionSuelta();
}

function detenerLocucionSuelta() {
    if (!LOCUCION.suelta) return false;
    LOCUCION.suelta = null;
    try { LOCUCION.audio?.pause(); } catch (_) {}
    locucionMarcarSuelta(null);
    locucionPintarControles();
    return true;
}

function locucionMarcarSuelta(i) {
    const lista = document.getElementById('locucion-fuera');
    if (!lista || typeof lista.querySelectorAll !== 'function') return;
    lista.querySelectorAll('.locucion-fuera-fila').forEach(fila => fila.classList.toggle('activa', i !== null && fila.dataset.i === String(i)));
}

function locucionPintarControles() {
    const boton = document.getElementById('locucion-escuchar');
    if (boton) {
        boton.setAttribute('aria-pressed', String(LOCUCION.escuchar));
        boton.innerHTML = locucionBotonEscucharHtml();
    }
    const estado = document.getElementById('locucion-estado');
    if (estado) estado.textContent = locucionEstadoTexto();
}

function locucionEnlazarVideo() {
    if (LOCUCION.enlazado || typeof VIDEO === 'undefined' || !VIDEO.el) return false;
    const video = VIDEO.el;
    video.addEventListener('timeupdate', () => syncLocucion());
    for (const tipo of ['seeking', 'seeked']) {
        video.addEventListener(tipo, () => { if (LOCUCION.escuchar) locucionAudioSync(true); syncLocucion(); });
    }
    video.addEventListener('play', () => { detenerLocucionSuelta(); if (LOCUCION.escuchar) locucionAudioSync(true); locucionPintarControles(); });
    video.addEventListener('playing', () => { if (LOCUCION.escuchar) locucionAudioSync(false); locucionPintarControles(); });
    for (const tipo of ['pause', 'waiting', 'ended']) {
        video.addEventListener(tipo, () => {
            if (LOCUCION.escuchar && !LOCUCION.suelta) { try { LOCUCION.audio?.pause(); } catch (_) {} }
            locucionPintarControles();
        });
    }
    video.addEventListener('ratechange', () => {
        if (LOCUCION.audio && LOCUCION.escuchar) LOCUCION.audio.playbackRate = Number(video.playbackRate) > 0 ? Number(video.playbackRate) : 1;
    });
    LOCUCION.enlazado = true;
    return true;
}
document.addEventListener('DOMContentLoaded', locucionEnlazarVideo);

// Los lectores auxiliares comparten una columna y mantienen libre el vídeo.
// Sólo se recolocan al abrir/cerrar o cambiar el tamaño de una ventana, no al
// cambiar de frase/fotograma. El contenido conserva su desplazamiento propio.
function panelEstudioVisible(id) {
    const panel = document.getElementById(id);
    if (!panel || !panel.getBoundingClientRect || getComputedStyle(panel).display === 'none') return null;
    const rect = panel.getBoundingClientRect();
    return rect.width && rect.height ? {panel, rect} : null;
}

function colocarPanelesEstudio() {
    if (typeof programarCuadriculaEstudio === 'function') {
        programarCuadriculaEstudio();
        return true;
    }
    if (typeof window === 'undefined' || !Number.isFinite(window.innerWidth)) return false;
    const mapa = panelEstudioVisible('map-wrap');
    if (!mapa) return false;
    const ids = ['locucion-window', 'transcript-window', 'firme-tramo-viewer', 'cenital-viewer'];
    const lectores = ids.map(panelEstudioVisible).filter(Boolean);
    if (!lectores.length) return false;
    const video = panelEstudioVisible('video-player');
    const margen = 10, hueco = 8;
    const derecha = Math.min(innerWidth, mapa.rect.right) - margen;
    const libreIzquierda = video ? video.rect.right + hueco : mapa.rect.left + margen;
    const ancho = Math.min(600, Math.max(260, derecha - libreIzquierda));
    let arriba = Math.max(0, mapa.rect.top) + margen;
    let abajo = Math.min(innerHeight, mapa.rect.bottom) - margen;
    // Cuando el vídeo ha sido arrastrado a la derecha, usar el espacio superior.
    if (video && derecha - libreIzquierda < 260) abajo = Math.min(abajo, video.rect.top - hueco);
    const pesos = lectores.map(x => x.panel.id === 'cenital-viewer' ? 1.4 : 1);
    const unidad = (abajo-arriba-hueco*(lectores.length-1))/pesos.reduce((a,b)=>a+b,0);
    let top = arriba;
    lectores.forEach(({panel}, i) => {
        const alto = Math.max(120, Math.floor(unidad*pesos[i]));
        const valores = {position:'fixed', left:(derecha-ancho)+'px', right:'auto', top:top+'px',
            bottom:'auto', width:ancho+'px', height:alto+'px', maxHeight:alto+'px', boxSizing:'border-box'};
        for (const [clave, valor] of Object.entries(valores)) if (panel.style[clave] !== valor) panel.style[clave] = valor;
        top += alto+hueco;
    });
    return true;
}

function espacioLibreMapaEstudio() {
    const mapa = panelEstudioVisible('map-wrap');
    if (!mapa) return [40,40,40,40];
    const lectores = ['locucion-window','transcript-window','firme-tramo-viewer','cenital-viewer'].map(panelEstudioVisible).filter(Boolean);
    const derecha = lectores.length ? Math.max(...lectores.map(x => mapa.rect.right-x.rect.left))+20 : 40;
    const video = panelEstudioVisible('video-player');
    const abajo = video ? mapa.rect.bottom-video.rect.top+20 : 40;
    return [40,Math.min(derecha,mapa.rect.width*.6),Math.min(abajo,mapa.rect.height*.65),40];
}

function observarPanelesEstudio() {
    if (typeof iniciarCuadriculaEstudio === 'function') return;
    if (typeof MutationObserver === 'undefined') return;
    let pendiente = false;
    const colocar = () => {
        if (pendiente) return;
        pendiente = true;
        requestAnimationFrame(() => { pendiente = false; colocarPanelesEstudio(); });
    };
    const externos = new Set(['video-player','transcript-window','locucion-window']);
    const observador = new MutationObserver(cambios => {
        if (cambios.some(c => c.type === 'childList' && (c.target.id === 'map-wrap' || c.target === document.body)
            || c.type === 'attributes' && externos.has(c.target.id) &&
            (c.target.id === 'video-player' || /display\s*:\s*none/.test(c.oldValue || '') !== (c.target.style.display === 'none')))) colocar();
    });
    observador.observe(document.body, {subtree:true, childList:true, attributes:true, attributeFilter:['style'], attributeOldValue:true});
    window.addEventListener('resize', colocar);
}
document.addEventListener('DOMContentLoaded', observarPanelesEstudio);
