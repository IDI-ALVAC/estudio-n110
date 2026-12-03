'use strict';

let grabadoraCampoActual = null;
const controlGrabadora = id => document.getElementById(id);
function relojGrabadora(t) {
    return Math.floor(t/60) + ':' + String(Math.floor(t%60)).padStart(2, '0');
}

function tiempoDeCampoEstimado(data, inicio, fin = inicio) {
    if (data.metodo !== 'traslado_reloj') return false;
    const [primero, ultimo] = data.intervalo_contraste_acustico;
    return inicio < primero || inicio >= ultimo || fin > ultimo;
}

function cargarGrabadoraCampo(data) {
    grabadoraCampoActual = data || null;
    const panel = controlGrabadora('study-grabadora'), audio = controlGrabadora('grabadora-player');
    audio.pause();
    audio.onloadedmetadata = audio.ontimeupdate = audio.onerror = null;
    if (audio.hasAttribute('src')) { audio.removeAttribute('src'); audio.load(); }
    audio.hidden = true;
    panel.hidden = !data;
    const select = controlGrabadora('grabadora-pasaje');
    select.replaceChildren();
    controlGrabadora('grabadora-estado').textContent = '';
    if (!data) return;
    let metodo = 'sincronización acústica. ';
    if (data.metodo === 'traslado_reloj') {
        const [primero, ultimo] = data.intervalo_contraste_acustico;
        const capitulo = String(data.capitulo_ancla).padStart(2, '0');
        metodo = `tiempo trasladado desde el capítulo ${capitulo}. ` +
            `Cotejo acústico de ${relojGrabadora(primero)} a ${relojGrabadora(ultimo)}. Tiempo estimado fuera de ese tramo. `;
    }
    controlGrabadora('grabadora-origen').textContent = data.grabadora + ' · ' + metodo +
        'Transcripción automática. Cobertura en el vídeo de ' + relojGrabadora(data.inicio_video) +
        ' a ' + relojGrabadora(data.fin_video) + '.';
    select.add(new Option('Instante actual del vídeo', ''));
    data.pasajes.forEach((cue, i) => {
        const etiqueta = tiempoDeCampoEstimado(data, cue.inicio, cue.fin) ? ' · tiempo estimado' : '';
        select.add(new Option(relojGrabadora(cue.inicio) + ' · ' + cue.texto + etiqueta, String(i)));
    });
    cambiarPasajeCampo();
}

function pasajeCampo() {
    const data = grabadoraCampoActual;
    if (!data || VIDEO.currentName !== data.video) return null;
    const val = controlGrabadora('grabadora-pasaje').value;
    return val === '' ? null : data.pasajes[Number(val)];
}

function cambiarPasajeCampo() {
    const audio = controlGrabadora('grabadora-player');
    audio.pause();
    audio.onloadedmetadata = audio.ontimeupdate = null;
    audio.hidden = true;
    controlGrabadora('grabadora-estado').textContent = '';
    controlGrabadora('grabadora-ver').disabled = !pasajeCampo();
}

function verPasajeCampo() {
    const cue = pasajeCampo();
    if (!cue) return;
    toggleStudyVideo(true);
    VIDEO.el.pause();
    seekStudyVideo(cue.inicio);
}

function escucharPasajeCampo() {
    const data = grabadoraCampoActual;
    if (!data || data.video !== VIDEO.currentName) return;
    const cue = pasajeCampo(), t = cue ? cue.inicio : VIDEO.el?.currentTime;
    const estado = controlGrabadora('grabadora-estado'), audio = controlGrabadora('grabadora-player');
    if (!Number.isFinite(t) || t < data.inicio_video || t >= data.fin_video) {
        audio.pause();
        estado.textContent = 'Este instante queda fuera de la grabación de campo asociada.';
        return;
    }
    if (cue) verPasajeCampo();
    else VIDEO.el.pause();
    const start = t + data.desfase_s, end = (cue ? cue.fin : data.fin_video) + data.desfase_s;
    const url = '/api/grabadora-audio?' + new URLSearchParams({file:data.video, id:data.audio_sha256});
    const play = () => {
        if (grabadoraCampoActual !== data || VIDEO.currentName !== data.video) return;
        audio.currentTime = start;
        audio.ontimeupdate = () => { if (!audio.paused && audio.currentTime >= end) audio.pause(); };
        audio.play().catch(() => { if (grabadoraCampoActual === data) estado.textContent = 'Pulsa reproducir en el control de audio.'; });
    };
    const estimado = tiempoDeCampoEstimado(data, t, cue?.fin) ? ' Tiempo estimado.' : '';
    estado.textContent = data.grabadora + ' · ' + relojGrabadora(start) + ' de la grabación.' + estimado;
    audio.hidden = false;
    if (audio.getAttribute('src') === url && audio.readyState >= 1) { play(); return; }
    audio.onloadedmetadata = () => { audio.onloadedmetadata = null; play(); };
    audio.onerror = () => { if (grabadoraCampoActual === data) estado.textContent = 'No se pudo abrir la grabación de campo.'; };
    audio.src = url;
    audio.load();
}
