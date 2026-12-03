'use strict';

const LOCUCION_TOMA_MAXIMO_BYTES = 64 * 1024 * 1024;
const LOCUCION_TOMA_MAXIMO_SEGUNDOS = 7200;
const LOCUCION_TOMA_MARGEN_S = 0.30;

function crearCapturaLocucion(video, {
    obtenerMicrofono = () => navigator.mediaDevices.getUserMedia({audio:{channelCount:{ideal:1}, echoCancellation:true}, video:false}),
    alCambiar = () => {}, alTerminar = () => {}, Recorder = globalThis.MediaRecorder,
    ahora = () => performance.now() / 1000,
} = {}) {
    let sesion = null;
    const estado = (toma, nombre, mensaje) => {
        toma.estado = nombre;
        alCambiar(nombre, mensaje);
    };

    function soltar(toma) {
        for (const [tipo, fn] of Object.entries(toma.eventos || {})) video.removeEventListener(tipo, fn);
        for (const pista of toma.stream?.getTracks() || []) pista.stop();
        if (toma.mutedOriginal !== undefined) video.muted = toma.mutedOriginal;
        toma.eventos = null;
        toma.stream = null;
        toma.mutedOriginal = undefined;
    }

    function cancelar(mensaje = '') {
        const toma = sesion;
        if (!toma) return false;
        sesion = null;
        if (toma.recorder?.state !== undefined && toma.recorder.state !== 'inactive') {
            try { toma.recorder.stop(); } catch (_) { /* las pistas se liberan abajo */ }
        }
        soltar(toma);
        alCambiar('inactiva', mensaje);
        return true;
    }

    function usarReloj(toma) {
        const t = video.currentTime;
        if (video.seeking || video.playbackRate !== 1 || !Number.isFinite(t) || t < toma.fin
            || Math.abs((t - toma.anclaVideo) - (ahora() - toma.anclaReal)) > LOCUCION_TOMA_MARGEN_S) return false;
        toma.fin = t;
        return true;
    }

    function detener(mensaje = '', leerReloj = true) {
        const toma = sesion;
        if (!toma || toma.estado === 'cerrando') return false;
        if (toma.inicio === undefined) return cancelar(mensaje || 'Grabación cancelada.');
        if (toma.estado === 'grabando' && leerReloj) usarReloj(toma);
        toma.mensaje = mensaje;
        estado(toma, 'cerrando', 'Cerrando la toma…');
        try { toma.recorder.stop(); }
        catch (_) { return cancelar('No se pudo cerrar la grabación.'); }
        soltar(toma);
        return true;
    }

    function reproducir(toma) {
        if (sesion !== toma || video.paused || video.seeking || video.readyState < 3) return;
        if (video.playbackRate !== 1) {
            detener('Toma detenida al cambiar la velocidad.', false);
            return;
        }
        const t = video.currentTime;
        if (!Number.isFinite(t)) return cancelar('El vídeo todavía no tiene un tiempo válido.');
        try {
            if (toma.recorder.state === 'inactive' && toma.inicio === undefined) {
                toma.inicio = t;
                toma.fin = t;
                toma.recorder.start(1000);
            } else if (toma.recorder.state === 'paused') {
                toma.derivaPausas += Math.abs(t - toma.fin);
                if (toma.derivaPausas > LOCUCION_TOMA_MARGEN_S) {
                    detener('Toma detenida al cambiar el tiempo del vídeo durante la pausa.', false);
                    return;
                }
                toma.recorder.resume();
            } else return;
        } catch (_) { return cancelar('No se pudo iniciar la captura de audio.'); }
        toma.anclaVideo = t;
        toma.anclaReal = ahora();
        estado(toma, 'grabando', 'Grabando mientras se reproduce el vídeo.');
    }

    function pausar(toma) {
        if (sesion !== toma || toma.estado !== 'grabando') return;
        if (!usarReloj(toma)) {
            detener('Toma detenida al perder el tiempo de reproducción.', false);
            return;
        }
        try { toma.recorder.pause(); }
        catch (_) { return cancelar('No se pudo pausar la captura de audio.'); }
        estado(toma, 'pausada', 'Grabación en pausa. Se reanuda al reproducir el vídeo.');
    }

    async function iniciar() {
        if (sesion) return false;
        if (!Recorder) { alCambiar('inactiva', 'Este navegador no admite grabar audio.'); return false; }
        if (video.readyState < 1 || !video.currentSrc || !Number.isFinite(video.duration) || video.seeking || video.ended) {
            alCambiar('inactiva', 'Sitúa el vídeo en el punto donde quieres empezar a grabar.');
            return false;
        }
        if (video.playbackRate !== 1) {
            alCambiar('inactiva', 'Ajusta la velocidad del vídeo a 1× para grabar.');
            return false;
        }
        const toma = {source:video.currentSrc, partes:[], bytes:0, derivaPausas:0};
        sesion = toma;
        estado(toma, 'permiso', 'Esperando el permiso de micrófono.');
        try {
            const stream = await obtenerMicrofono();
            if (sesion !== toma) {
                stream.getTracks().forEach(pista => pista.stop());
                return false;
            }
            toma.stream = stream;
            if (video.currentSrc !== toma.source || video.seeking || video.playbackRate !== 1 || video.ended) {
                return cancelar('El vídeo cambió antes de que empezara la grabación.');
            }
            const audio = stream.getAudioTracks();
            if (!audio.length || audio.every(pista => pista.readyState === 'ended')) {
                return cancelar('El micrófono no proporciona una pista activa.');
            }
            const tipo = ['audio/webm;codecs=opus','audio/mp4'].find(formato => Recorder.isTypeSupported(formato));
            if (!tipo) return cancelar('Este navegador no admite un formato de grabación compatible.');
            toma.recorder = new Recorder(stream, {mimeType:tipo, audioBitsPerSecond:64000});
            for (const pista of audio) pista.addEventListener('ended', () => {
                if (sesion === toma && toma.estado !== 'cerrando') cancelar('Se perdió el acceso al micrófono.');
            }, {once:true});
            toma.recorder.addEventListener('dataavailable', event => {
                if (sesion !== toma || !event.data?.size) return;
                toma.partes.push(event.data);
                toma.bytes += event.data.size;
                if (toma.bytes > LOCUCION_TOMA_MAXIMO_BYTES) cancelar('La toma supera el tamaño máximo admitido.');
                else if (toma.bytes > LOCUCION_TOMA_MAXIMO_BYTES - 1024 * 1024) detener('Toma detenida al llegar al límite de tamaño.');
            });
            toma.recorder.addEventListener('error', () => {
                if (sesion === toma) cancelar('El navegador interrumpió la grabación.');
            });
            toma.recorder.addEventListener('stop', () => {
                if (sesion !== toma) return;
                sesion = null;
                soltar(toma);
                if (toma.estado !== 'cerrando' || toma.fin - toma.inicio < 0.4 || !toma.bytes) {
                    alCambiar('inactiva', 'No se obtuvo una toma de audio utilizable.');
                    return;
                }
                const blob = new Blob(toma.partes, {type:toma.recorder.mimeType || tipo});
                alCambiar('inactiva', toma.mensaje);
                alTerminar({blob, inicio_s:toma.inicio, fin_s:toma.fin});
            });
            toma.eventos = {
                playing: () => reproducir(toma),
                pause: () => { if (!video.ended) pausar(toma); },
                waiting: () => pausar(toma),
                stalled: () => { if (video.readyState < 3) pausar(toma); },
                seeking: () => detener('Toma detenida por un salto en el vídeo.', false),
                ratechange: () => { if (video.playbackRate !== 1) detener('Toma detenida al cambiar la velocidad.', false); },
                timeupdate: () => {
                    if (toma.estado !== 'grabando' || video.seeking) return;
                    if (!usarReloj(toma)) detener('Toma detenida al perder el tiempo de reproducción.', false);
                    else if (toma.fin - toma.inicio >= LOCUCION_TOMA_MAXIMO_SEGUNDOS) detener('Toma detenida al llegar al límite de duración.');
                },
                ended: () => detener('Toma detenida al terminar el vídeo.'),
                emptied: () => cancelar('El vídeo cambió durante la grabación.'),
                error: () => cancelar('El vídeo dejó de estar disponible.'),
                volumechange: () => {if (!video.muted) video.muted = true;},
            };
            for (const [evento, fn] of Object.entries(toma.eventos)) video.addEventListener(evento, fn);
            toma.mutedOriginal = video.muted;
            video.muted = true;
            estado(toma, 'esperando', 'Esperando a que se reproduzca el vídeo.');
            if (!video.paused) reproducir(toma);
            else await video.play();
            return sesion === toma;
        } catch (error) {
            if (sesion === toma) cancelar(error?.name === 'NotAllowedError'
                ? 'No hay permiso para usar el micrófono o iniciar la reproducción.'
                : 'No se pudo acceder al micrófono o reproducir el vídeo.');
            return false;
        }
    }

    return {iniciar, detener, cancelar};
}

let GRABACION_LOCUCION = null;
let BORRADOR_LOCUCION = null;

function grabacionLocucionActual(contexto) {
    return contexto && GRABACION_LOCUCION === contexto && VIDEO.currentName === contexto.nombre
        && VIDEO.loadGeneration === contexto.generacion;
}

function montarGrabacionLocucion(panel, cuerpo) {
    if (typeof isStudyReadOnly === 'function' && isStudyReadOnly()) return;
    const caja = document.createElement('section');
    caja.id = 'locucion-grabacion';
    caja.setAttribute('aria-label', 'Grabar locución');
    caja.innerHTML = '<div class="locucion-controles">'
        + '<button class="f-btn secondary" type="button" data-grabacion="iniciar">Grabar locución</button>'
        + '<button class="f-btn secondary" type="button" data-grabacion="detener" hidden>Detener</button>'
        + '<button class="f-btn secondary" type="button" data-grabacion="guardar" hidden>Guardar toma</button>'
        + '<button class="f-btn secondary" type="button" data-grabacion="descartar" hidden>Descartar toma</button>'
        + '<button class="f-btn secondary" type="button" data-grabacion="procesar" hidden>Procesar y vincular</button>'
        + '<button class="f-btn secondary" type="button" data-grabacion="cancelar-confirmacion" hidden>Cancelar</button></div>'
        + '<p class="locucion-nota" id="locucion-grabacion-estado" role="status" aria-live="polite"></p>';
    caja.addEventListener('click', event => {
        const accion = event.target?.closest?.('button[data-grabacion]')?.dataset.grabacion;
        if (accion) accionGrabacionLocucion(accion);
    });
    panel.insertBefore(caja, cuerpo);
}

function pintarGrabacionLocucion(contexto) {
    const caja = document.getElementById('locucion-grabacion');
    if (!caja || !grabacionLocucionActual(contexto)) return;
    const capturando = contexto.estado !== 'inactiva';
    const procesando = contexto.datos?.toma?.estado === 'procesando';
    const guardada = contexto.datos?.toma && ['guardada','error'].includes(contexto.datos.toma.estado);
    const borrador = contexto.borrador;
    const boton = selector => caja.querySelector(`[data-grabacion="${selector}"]`);
    boton('iniciar').hidden = capturando || Boolean(borrador);
    boton('iniciar').disabled = !contexto.datos || contexto.ocupada || procesando;
    boton('iniciar').textContent = contexto.confirmacion?.accion === 'iniciar' ? 'Descartar y grabar' : 'Grabar locución';
    boton('detener').hidden = !capturando;
    boton('detener').disabled = contexto.estado === 'cerrando';
    boton('guardar').hidden = !borrador;
    boton('guardar').disabled = contexto.ocupada || !contexto.datos;
    boton('descartar').hidden = !borrador;
    boton('descartar').disabled = contexto.ocupada;
    boton('descartar').textContent = contexto.confirmacion?.accion === 'descartar' ? 'Confirmar descarte' : 'Descartar toma';
    boton('procesar').hidden = !guardada || capturando || Boolean(borrador);
    boton('procesar').disabled = contexto.ocupada;
    boton('procesar').textContent = contexto.confirmacion?.accion === 'procesar' ? 'Confirmar y procesar' : 'Procesar y vincular';
    boton('cancelar-confirmacion').hidden = !contexto.confirmacion;
    if (caja.dataset.estado !== contexto.estado) caja.dataset.estado = contexto.estado;
    const estado = document.getElementById('locucion-grabacion-estado');
    const texto = contexto.mensaje || (procesando ? 'Procesando la toma en este equipo…' : 'El audio se graba con el vídeo a 1×.');
    if (estado.textContent !== texto) estado.textContent = texto;
}

async function peticionGrabacionLocucion(contexto, ruta, parametros = {}, opciones = {}) {
    const query = new URLSearchParams({file:contexto.nombre, ...parametros});
    const response = await apiFetch(ruta + '?' + query, opciones);
    const data = await response.json();
    if (!response.ok || !data.ok) throw new Error(data.error || 'No se pudo completar la operación de locución.');
    if (contexto.datos && data.video_sha256 !== contexto.datos.video_sha256) {
        contexto.datos = null;
        throw new Error('El vídeo ha cambiado. Vuelve a cargarlo antes de grabar o procesar una toma.');
    }
    return data;
}

async function actualizarGrabacionLocucion(contexto, identifier) {
    if (!grabacionLocucionActual(contexto)) return;
    clearTimeout(contexto.temporizador);
    const peticion = ++contexto.peticion;
    try {
        const anterior = contexto.datos?.activa;
        const datos = await peticionGrabacionLocucion(contexto, '/api/locucion-grabacion', identifier ? {id:identifier} : {});
        if (!grabacionLocucionActual(contexto) || peticion !== contexto.peticion) return;
        contexto.datos = datos;
        const toma = contexto.datos.toma;
        if (!contexto.borrador && BORRADOR_LOCUCION?.video === contexto.nombre
            && BORRADOR_LOCUCION.video_sha256 === contexto.datos.video_sha256) contexto.borrador = BORRADOR_LOCUCION;
        if (toma?.estado === 'procesando') {
            contexto.mensaje = 'Procesando la toma en este equipo…';
            contexto.temporizador = setTimeout(() => actualizarGrabacionLocucion(contexto, toma.id), 1500);
        } else if (toma?.estado === 'error') contexto.mensaje = toma.error;
        else if (toma?.estado === 'guardada') contexto.mensaje = 'Toma guardada. Puedes procesarla y vincularla al vídeo.';
        else if (toma?.estado === 'publicada') contexto.mensaje = toma.segmentos
            ? 'Locución vinculada y disponible para el informe.'
            : 'Locución vinculada. La transcripción no encontró frases.';
        else contexto.mensaje = '';
        if (contexto.borrador) contexto.mensaje = 'Toma pendiente de guardar.';
        if (toma?.estado === 'publicada' && (anterior !== undefined && anterior !== contexto.datos.activa || identifier)) {
            setLocucionEscucha(false);
            detenerLocucionSuelta();
            if (typeof invalidateStudyReport === 'function') invalidateStudyReport();
            await cargarLocucion(contexto.nombre);
        }
    } catch (error) {
        if (!grabacionLocucionActual(contexto) || peticion !== contexto.peticion) return;
        contexto.mensaje = error.message;
        if (contexto.datos?.toma?.estado === 'procesando') {
            contexto.temporizador = setTimeout(() => actualizarGrabacionLocucion(contexto, identifier), 5000);
        }
    } finally { pintarGrabacionLocucion(contexto); }
}

function abrirGrabacionLocucion(nombre) {
    if (!document.getElementById('locucion-grabacion')) return;
    if (grabacionLocucionActual(GRABACION_LOCUCION)) {
        if (!GRABACION_LOCUCION.ocupada && GRABACION_LOCUCION.estado === 'inactiva') actualizarGrabacionLocucion(GRABACION_LOCUCION);
        return;
    }
    const contexto = {nombre, generacion:VIDEO.loadGeneration, peticion:0, estado:'inactiva', mensaje:'Consultando tomas del vídeo…'};
    GRABACION_LOCUCION = contexto;
    contexto.captura = crearCapturaLocucion(VIDEO.el, {
        alCambiar(estado, mensaje) {
            contexto.estado = estado;
            contexto.mensaje = mensaje || '';
            pintarGrabacionLocucion(contexto);
        },
        alTerminar(toma) {
            if (!contexto.datos || (BORRADOR_LOCUCION && !grabacionLocucionActual(contexto))) return;
            const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), value => value.toString(16).padStart(2, '0')).join('');
            contexto.borrador = {...toma, id, video:contexto.nombre, video_sha256:contexto.datos.video_sha256};
            BORRADOR_LOCUCION = contexto.borrador;
            contexto.mensaje = (contexto.mensaje ? contexto.mensaje + ' ' : '') + 'Toma pendiente de guardar.';
            pintarGrabacionLocucion(contexto);
        },
    });
    pintarGrabacionLocucion(contexto);
    actualizarGrabacionLocucion(contexto);
}

function cerrarGrabacionLocucion() {
    const contexto = GRABACION_LOCUCION;
    if (!contexto) return;
    contexto.confirmacion = null;
    contexto.captura.detener('Toma detenida al cerrar la caja.');
}

function resetGrabacionLocucion() {
    const contexto = GRABACION_LOCUCION;
    GRABACION_LOCUCION = null;
    if (!contexto) return;
    clearTimeout(contexto.temporizador);
    contexto.captura.detener('Toma detenida al cambiar el vídeo.', false);
}

function locucionCapturando() {
    return grabacionLocucionActual(GRABACION_LOCUCION) && GRABACION_LOCUCION.estado !== 'inactiva';
}

function confirmarGrabacionLocucion(contexto, accion, clave, aviso) {
    if (contexto.confirmacion?.accion === accion && contexto.confirmacion.clave === clave) {
        contexto.confirmacion = null;
        return true;
    }
    contexto.confirmacion = {accion, clave};
    contexto.mensaje = aviso;
    pintarGrabacionLocucion(contexto);
    return false;
}

async function accionGrabacionLocucion(accion) {
    const contexto = GRABACION_LOCUCION;
    if (!grabacionLocucionActual(contexto) || contexto.ocupada || !contexto.datos) return;
    if (accion === 'cancelar-confirmacion') {
        contexto.confirmacion = null;
        contexto.mensaje = contexto.borrador ? 'Toma pendiente de guardar.' : '';
        pintarGrabacionLocucion(contexto);
        return;
    }
    if (accion === 'detener') { contexto.captura.detener(); return; }
    if (accion === 'iniciar' && !contexto.borrador && contexto.datos.toma?.estado !== 'procesando') {
        if (BORRADOR_LOCUCION && !confirmarGrabacionLocucion(contexto, accion, BORRADOR_LOCUCION.id,
            'Hay una toma sin guardar de otro vídeo. Para grabar aquí, confirma su descarte.')) return;
        contexto.confirmacion = null;
        BORRADOR_LOCUCION = null;
        const huella = /\/media\/playback\/([a-f0-9]{64})(?:\.|%2E)/i.exec(VIDEO.el.currentSrc)?.[1];
        if (huella && huella !== contexto.datos.video_sha256) {
            contexto.mensaje = 'La copia que se reproduce corresponde a otro vídeo. Vuelve a cargarlo.';
            pintarGrabacionLocucion(contexto);
            return;
        }
        setLocucionEscucha(false);
        detenerLocucionSuelta();
        contexto.captura.iniciar();
        return;
    }
    if (accion === 'descartar' && contexto.borrador) {
        if (!confirmarGrabacionLocucion(contexto, accion, contexto.borrador.id, 'Confirma el descarte de esta toma sin guardar.')) return;
        if (BORRADOR_LOCUCION === contexto.borrador) BORRADOR_LOCUCION = null;
        contexto.borrador = null;
        contexto.mensaje = 'Toma descartada.';
        pintarGrabacionLocucion(contexto);
        return;
    }
    const borrador = contexto.borrador;
    const toma = contexto.datos.toma;
    if (contexto.estado !== 'inactiva') return;
    if (accion === 'guardar' && !borrador || accion === 'procesar' && (!toma || !['guardada','error'].includes(toma.estado))) return;
    if (accion === 'procesar' && contexto.datos.activa && !confirmarGrabacionLocucion(contexto, accion,
        toma.id + ':' + contexto.datos.activa, 'Confirma el uso de esta toma en el informe. Se conservará la locución anterior.')) return;
    contexto.confirmacion = null;
    contexto.ocupada = true;
    contexto.peticion++;
    contexto.mensaje = accion === 'guardar' ? 'Guardando la toma…' : 'Iniciando el procesamiento…';
    pintarGrabacionLocucion(contexto);
    try {
        if (accion === 'guardar') {
            const {id, inicio_s, fin_s, video_sha256, blob} = borrador;
            contexto.datos = await peticionGrabacionLocucion(contexto, '/api/locucion-grabacion', {id,inicio_s,fin_s,video_sha256},
                {method:'POST', body:blob});
            if (BORRADOR_LOCUCION === borrador) BORRADOR_LOCUCION = null;
            contexto.borrador = null;
            contexto.mensaje = 'Toma guardada. Puedes procesarla y vincularla al vídeo.';
        } else if (accion === 'procesar') {
            contexto.datos = await peticionGrabacionLocucion(contexto, '/api/locucion-procesar',
                {id:toma.id, video_sha256:contexto.datos.video_sha256, esperada:contexto.datos.activa || ''}, {method:'POST'});
            if (grabacionLocucionActual(contexto)) await actualizarGrabacionLocucion(contexto, toma.id);
        }
    } catch (error) { contexto.mensaje = error.message; }
    finally {
        contexto.ocupada = false;
        pintarGrabacionLocucion(contexto);
    }
}

if (typeof window !== 'undefined') window.addEventListener('pagehide', resetGrabacionLocucion);
if (typeof module !== 'undefined') module.exports = {crearCapturaLocucion};
