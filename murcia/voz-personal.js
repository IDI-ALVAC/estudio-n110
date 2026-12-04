(() => {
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


const estudio = 'Murcia';
const baseSitio = new URL('./', document.currentScript.src);
const video = document.getElementById('vp-video');
const panelVoz = document.querySelector('#study-locucion-body .estudio-sec');
const selector = document.getElementById('media-video-select');
let catalogo, conexion;

async function fuenteActual() {
    catalogo ??= fetch(new URL('estudio/catalogo.json', baseSitio)).then(r => {
        if (!r.ok) throw Error('No se pudo consultar el catálogo de Murcia.');
        return r.json();
    }).catch(e => { catalogo=null; throw e; });
    const fichas = await catalogo;
    const estado = window.MurciaVideoNativo?.estado();
    const ficha = fichas.find(f => f.id === estado?.id && f.nombre === selector.value);
    if (!ficha || estado.listo !== ficha.id) throw Error('Espera a que se cargue el capítulo.');
    const tramo = ficha.tramosPublicos.find(t => estado.modo === 'video' && video.readyState >= 1
        && !video.hidden && !video.seeking && new URL(t.url, baseSitio).href === video.currentSrc
        && new URL(estado.ruta, baseSitio).href === video.currentSrc && t.inicio === estado.base);
    return {estudio, nombre:ficha.nombre, recorrido:ficha.fecha, identidad:ficha.id,
        clave:JSON.stringify([estudio,ficha.fecha,ficha.id]), rotulo:selector.selectedOptions[0].textContent,
        tramo:tramo ? video.currentSrc : null, desfase:tramo?.inicio ?? null};
}

function baseDeVoz() {
    if (!conexion) conexion=new Promise((resolve,reject)=>{
        const req=indexedDB.open('plataforma-vial-locucion-personal',1);
        req.onupgradeneeded=()=>req.result.createObjectStore('tomas',{keyPath:'id'}).createIndex('fuente','clave');
        req.onsuccess=()=>{req.result.onversionchange=()=>{req.result.close();conexion=null;};resolve(req.result);};
        req.onerror=()=>reject(req.error);
        req.onblocked=()=>reject(Error('Cierra otras versiones del estudio y vuelve a abrir esta ventana.'));
    }).catch(e=>{conexion=null;throw e;});
    return conexion;
}

async function operar(modo,trabajo) {
    const db=await baseDeVoz();
    return new Promise((resolve,reject)=>{
        const tx=db.transaction('tomas',modo), req=trabajo(tx.objectStore('tomas'));
        tx.oncomplete=()=>resolve(req.result);
        tx.onabort=()=>reject(tx.error || Error('La operación de almacenamiento se interrumpió.'));
        tx.onerror=()=>reject(tx.error || req.error);
    });
}

const original=panelVoz.querySelector('#study-locucion');
const abrir=document.createElement('button');
abrir.type='button'; abrir.id='study-locucion'; abrir.className='f-btn secondary';
abrir.innerHTML='<i class="fa-solid fa-user-tie" aria-hidden="true"></i> Ver o grabar locución';
abrir.setAttribute('aria-haspopup','dialog'); abrir.setAttribute('aria-controls','voz-personal');
if (original) original.replaceWith(abrir); else panelVoz.prepend(abrir);
const ventana=document.createElement('dialog');
ventana.id='voz-personal'; ventana.setAttribute('aria-labelledby','voz-personal-titulo');
ventana.style.cssText='max-width:min(420px,90vw);border:1px solid var(--border,#bbb);border-radius:8px;color:var(--text1,inherit);padding:16px';
ventana.innerHTML='<h3 id="voz-personal-titulo">Locución del técnico</h3>'+
    '<p class="sec-hint">La toma se conserva en este navegador. Puedes descargar el audio para guardarlo aparte.</p>'+
    '<p id="voz-fuente" class="sec-hint"></p><button id="voz-grabar" class="f-btn secondary">Grabar locución</button>'+
    '<button id="voz-detener" class="f-btn secondary" hidden>Detener grabación</button>'+
    '<button id="voz-guardar" class="f-btn secondary" hidden>Guardar toma</button>'+
    '<button id="voz-descartar" class="f-btn secondary" hidden>Descartar borrador</button>'+
    '<label id="voz-etiqueta" for="voz-lista" class="f-label">Locuciones guardadas</label>'+
    '<select id="voz-lista" class="f-input"></select><audio id="voz-escuchar" controls preload="metadata"></audio>'+
    '<a id="voz-descargar" class="f-btn secondary">Descargar audio</a>'+
    '<p id="voz-estado" class="sec-hint" role="status"></p><button id="voz-cerrar" class="f-btn secondary">Cerrar</button>';
document.body.append(ventana);
const estilo=document.createElement('style');
estilo.textContent='#voz-personal[open]{display:flex;flex-direction:column;gap:6px;max-height:80vh;overflow:auto}#voz-personal [hidden]{display:none!important}#voz-personal audio{width:100%;min-height:44px}#voz-personal a.f-btn{display:block;text-align:center}';
document.head.append(estilo);
const item=id=>ventana.querySelector('#voz-'+id);
const indicar=texto=>{item('estado').textContent=texto;};
const segundos=t=>t.toLocaleString('es-ES',{maximumFractionDigits:2})+' s';

let revision=0, cambio=0, contexto=null, origen=null, enlace=null, activa=false, guardando=false;
let tomas=[];
let estadoMotor='inactiva';
const borradores=new Map();
const borrador=()=>contexto && borradores.get(contexto.clave);

function pintar() {
    item('grabar').hidden=activa || Boolean(borrador());
    item('grabar').disabled=!contexto?.tramo || guardando;
    item('detener').hidden=!activa;
    item('guardar').hidden=item('descartar').hidden=!borrador();
    item('guardar').disabled=item('descartar').disabled=guardando;
    for (const id of ['lista','etiqueta','escuchar','descargar']) item(id).hidden=!tomas.length;
}

function seleccionar() {
    const audio=item('escuchar'), a=item('descargar'), toma=tomas.find(t=>t.id===item('lista').value);
    audio.pause();audio.removeAttribute('src');a.removeAttribute('href');
    if(enlace) URL.revokeObjectURL(enlace);
    enlace=toma?URL.createObjectURL(toma.blob):null;
    if(toma) {
        audio.src=a.href=enlace;
        const ext=toma.blob.type.includes('mp4')?'m4a':toma.blob.type.includes('ogg')?'ogg':'webm';
        a.download=[estudio,toma.nombre,Math.round(toma.inicio_s*1000)+'ms',toma.id].join('-')+'.'+ext;
    }
    pintar();
}

async function actualizar(preferida) {
    const turno=++revision;
    try {
        const actual=await fuenteActual();
        const lista=await operar('readonly',s=>s.index('fuente').getAll(actual.clave));
        if(turno!==revision || !ventana.open)return;
        contexto=actual;tomas=lista.sort((a,b)=>a.inicio_s-b.inicio_s || a.fecha.localeCompare(b.fecha));
        item('fuente').textContent=actual.rotulo+' · '+actual.nombre;
        item('lista').replaceChildren(...tomas.map(t=>new Option(segundos(t.inicio_s)+' – '+segundos(t.fin_s)+' · '+new Date(t.fecha).toLocaleString('es-ES'),t.id)));
        if(preferida && tomas.some(t=>t.id===preferida))item('lista').value=preferida;
        if(!actual.tramo) indicar('Elige una muestra de vídeo para grabar en este capítulo.');
        seleccionar();
    } catch(e) {
        if(turno!==revision)return;
        contexto=null;tomas=[];item('lista').replaceChildren();item('fuente').textContent=e.message;seleccionar();
    }
}

const captura=crearCapturaLocucion(video,{
    async obtenerMicrofono(){
        const generacion=cambio, fuente=origen;
        const stream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:{ideal:1},echoCancellation:true},video:false});
        try {
            const actual=await fuenteActual();
            if(generacion!==cambio || !ventana.open || !actual.tramo || actual.tramo!==fuente.tramo || actual.clave!==fuente.clave)
                throw Error('Ha cambiado la fuente mientras se esperaba el permiso.');
            return stream;
        } catch(e){stream.getTracks().forEach(p=>p.stop());throw e;}
    },
    alCambiar(estado,mensaje){estadoMotor=estado;activa=estado!=='inactiva';indicar(mensaje);pintar();},
    alTerminar(toma){
        if(!origen)return;
        const {desfase,tramo,...fuente}=origen;
        const nota={...fuente,id:crypto.randomUUID(),fecha:new Date().toISOString(),blob:toma.blob,
            inicio_s:toma.inicio_s+desfase,fin_s:toma.fin_s+desfase};
        borradores.set(fuente.clave,nota);
        origen=null;indicar('Toma preparada a '+segundos(nota.inicio_s)+'.');pintar();
    }
});

function invalidar() {
    ++cambio;++revision;
    if(estadoMotor==='grabando' || estadoMotor==='pausada')captura.detener('Toma terminada al cambiar de fuente.',false);
    if(estadoMotor!=='cerrando'){
        if(activa)captura.cancelar('Grabación cancelada al cambiar de fuente.');
        activa=false;origen=null;
    }
    contexto=null;tomas=[];
    item('lista').replaceChildren();seleccionar();
    if(ventana.open) actualizar();
}

abrir.addEventListener('click',evento=>{
    evento.stopImmediatePropagation();
    if(!ventana.open)ventana.showModal();
    indicar('');actualizar();
},{capture:true});
item('grabar').onclick=async e=>{
    if(!e.isTrusted || activa || borrador() || guardando || !contexto?.tramo)return;
    const turno=cambio;
    activa=true;pintar();item('escuchar').pause();
    try {
        const actual=await fuenteActual();
        if(turno!==cambio || !ventana.open)return;
        if(!actual.tramo || actual.tramo!==contexto.tramo || actual.clave!==contexto.clave)
            throw Error('Vuelve a seleccionar la muestra de vídeo.');
        origen=actual;
        await captura.iniciar();
    } catch(error) {
        if(turno===cambio){activa=false;origen=null;indicar(error.message);pintar();}
    }
};
item('detener').onclick=()=>{captura.detener();video.pause();};
item('guardar').onclick=async()=>{
    const toma=borrador();
    if(!toma || guardando)return;
    guardando=true;pintar();
    try {
        await operar('readwrite',s=>s.put(toma));borradores.delete(toma.clave);
        if(contexto?.clave===toma.clave && ventana.open){await actualizar(toma.id);indicar('Toma guardada en este navegador.');}
    } catch(e){indicar('No se pudo guardar la toma. '+e.message);}
    finally{guardando=false;pintar();}
};
item('descartar').onclick=()=>{if(contexto)borradores.delete(contexto.clave);indicar('Borrador descartado.');pintar();};
item('lista').onchange=seleccionar;
item('cerrar').onclick=()=>ventana.close();
ventana.onclose=()=>{invalidar();abrir.focus();};
selector.addEventListener('change',invalidar,true);
document.addEventListener('study-video-changed',invalidar);
video.addEventListener('emptied',invalidar);
video.addEventListener('ended',()=>{if(activa)captura.detener('Fin de la muestra de vídeo.');},true);
video.addEventListener('seeking',invalidar);
for(const tipo of ['loadeddata','seeked'])video.addEventListener(tipo,()=>{if(ventana.open && !activa)actualizar();});
new MutationObserver(invalidar).observe(video,{attributes:true,attributeFilter:['hidden','src']});
new MutationObserver(()=>{if(ventana.open)actualizar();}).observe(document.getElementById('study-road-body'),
    {attributes:true,attributeFilter:['data-murcia-listo']});
window.addEventListener('pagehide',()=>{++cambio;++revision;captura.cancelar();item('escuchar').pause();if(enlace)URL.revokeObjectURL(enlace);});
pintar();

})();
