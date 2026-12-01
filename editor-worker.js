/* API local del etiquetador y de la locución para GitHub Pages. */
(() => {
    'use strict';
    const estudio = 'N-110.mp4';
    const audioMaximo = 64 * 1024 * 1024;
    const scope = self.registration.scope;
    let apertura, configuracion, fuente;

    class ErrorLocal extends Error {
        constructor(status, message) {
            super(message);
            this.status = status;
        }
    }

    function json(body, status = 200, headers = {}) {
        return new Response(JSON.stringify(body), {status, headers: {
            'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers}});
    }

    async function leerJSON(resource, ruta) {
        const response = await resource(ruta);
        if (!response?.ok) throw new ErrorLocal(503, 'No se encontró un recurso preparado de la demo.');
        return response.json();
    }

    function config(resource) {
        return configuracion ??= leerJSON(resource, 'editor-datos/identidad.json').catch(error => {
            configuracion = null;
            throw error;
        });
    }

    function base(resource) {
        return fuente ??= leerJSON(resource, 'editor-datos/base.json').then(documento => {
            const semillas = new Map(documento.frames.flatMap((items, frame) =>
                items.map(item => [item.id, {frame, item}])));
            return {documento, semillas, clases: new Set(documento.classes.map(clase => clase.id))};
        }).catch(error => {
            fuente = null;
            throw error;
        });
    }

    function abrirBD() {
        return apertura ??= new Promise((resolve, reject) => {
            const solicitud = indexedDB.open('plataforma-vial-pages:' + scope, 1);
            solicitud.onupgradeneeded = () => solicitud.result.createObjectStore('estado');
            solicitud.onerror = () => reject(solicitud.error);
            solicitud.onsuccess = () => {
                const db = solicitud.result;
                db.onversionchange = () => {
                    db.close();
                    apertura = null;
                };
                resolve(db);
            };
        }).catch(error => {
            apertura = null;
            throw error;
        });
    }

    async function registro(clave, modificar) {
        const db = await abrirBD();
        return new Promise((resolve, reject) => {
            const tx = db.transaction('estado', modificar ? 'readwrite' : 'readonly');
            const store = tx.objectStore('estado');
            const consulta = store.get(clave);
            let resultado, fallo;
            consulta.onsuccess = () => {
                try {
                    resultado = modificar ? modificar(consulta.result) : consulta.result;
                    if (resultado?.guardar) store.put(resultado.guardar, clave);
                } catch (error) {
                    fallo = error;
                    tx.abort();
                }
            };
            tx.oncomplete = () => resolve(resultado);
            tx.onabort = () => reject(fallo || tx.error);
        });
    }

    const igual = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const coordenadas = (value, n) => Array.isArray(value) && value.length === n &&
        value.every(x => Number.isFinite(x) && 0 <= x && x <= 1);

    function geometria(geom) {
        if (geom?.type === 'point' && coordenadas(geom.point, 2)) return {type: 'point', point: geom.point};
        if (geom?.type === 'box' && coordenadas(geom.box, 4)) {
            const [x, y, w, h] = geom.box;
            if (w > 0 && h > 0 && x + w <= 1.000001 && y + h <= 1.000001) return {type: 'box', box: geom.box};
        }
        if (geom?.type === 'polygon' && Array.isArray(geom.points) && geom.points.length <= 8192 &&
            geom.points.every(p => coordenadas(p, 2)) && new Set(geom.points.map(p => p.join(','))).size >= 3) {
            return {type: 'polygon', points: geom.points};
        }
        throw new ErrorLocal(400, 'La figura debe tener tamaño y quedar dentro de la imagen.');
    }

    function editar(preparada, data, anterior, original, historial) {
        const envio = data.item;
        if (envio === null) return null;
        if (envio?.id !== data.id || !preparada.clases.has(envio.cls)) {
            throw new ErrorLocal(400, 'La etiqueta o su clase no son válidas.');
        }
        const item = original ? {...original} : {id: data.id, source: 'Manual'};
        item.cls = envio.cls;
        if (envio.geom && (igual(envio.geom, original?.geom) || igual(envio.geom, anterior?.geom))) {
            item.geom = envio.geom;
        } else if (envio.geom?.type === 'path') {
            if (!historial.some(geom => igual(geom, envio.geom))) {
                throw new ErrorLocal(400, 'El contorno no pertenece al historial de este elemento.');
            }
            item.geom = envio.geom;
        } else {
            item.geom = geometria(envio.geom);
        }
        const note = Object.hasOwn(envio, 'note') ? envio.note : '';
        const reviewed = Object.hasOwn(envio, 'reviewed') ? envio.reviewed : false;
        if (typeof note !== 'string' || note.length > 4000 || typeof reviewed !== 'boolean') {
            throw new ErrorLocal(400, 'La nota o la confirmación no son válidas.');
        }
        if (note || Object.hasOwn(item, 'note')) item.note = note;
        if (reviewed || Object.hasOwn(item, 'reviewed')) item.reviewed = reviewed;
        return item;
    }

    function estado(identidad, dato) {
        return {video_sha256: identidad.video.sha256, base_sha256: identidad.base_sha256,
            revision: dato?.revision || 0, changes: dato?.changes || {}};
    }

    async function cambio(request, identidad, preparada, recorte) {
        if (!/^application\/json(?:;|$)/i.test(request.headers.get('Content-Type') || '')) {
            throw new ErrorLocal(400, 'La petición de guardado no es válida.');
        }
        const texto = await request.text();
        if (new TextEncoder().encode(texto).length > 2_000_000) {
            throw new ErrorLocal(413, 'La petición de guardado supera el tamaño admitido.');
        }
        const data = JSON.parse(texto);
        if (data?.video_sha256 !== identidad.video.sha256 || !Number.isInteger(data.revision)) {
            throw new ErrorLocal(400, 'El vídeo o la revisión no coinciden.');
        }
        const frame = data.frame, id = data.id, seed = preparada.semillas.get(id);
        if (typeof id !== 'string' || !Number.isInteger(frame) || frame < 0 || frame >= identidad.video.frames ||
            (seed ? seed.frame !== frame : !/^manual-[a-zA-Z0-9-]{8,80}$/.test(id))) {
            throw new ErrorLocal(400, 'El identificador no pertenece a este fotograma.');
        }
        const signature = recorte ? JSON.stringify([frame, data.operacion, data.puntos]) : null;
        const result = await registro('edicion:' + identidad.base_sha256, value => {
            const saved = value || {revision: 0, changes: {}, historial: {}, recortes: {}, frames: {}};
            const conocido = saved.frames[id];
            if (conocido !== undefined && conocido !== frame) {
                throw new ErrorLocal(400, 'El elemento pertenece a otro fotograma.');
            }
            if (saved.revision !== data.revision) {
                const previo = saved.recortes[id];
                const duplicado = recorte && previo?.rev === data.revision + 1 && previo.signature === signature;
                return {status: duplicado ? 200 : 409, value: saved};
            }
            const original = seed?.item ?? null;
            const anterior = Object.hasOwn(saved.changes, id) ? saved.changes[id].item : original;
            let item;
            if (recorte) {
                if (!anterior) throw new ErrorLocal(422, 'El elemento ya está quitado.');
                try {
                    item = {...anterior, geom: self.PVRecorte(anterior.geom, data.operacion, data.puntos)};
                } catch (error) {
                    throw new ErrorLocal(422, error.message);
                }
            } else {
                item = editar(preparada, data, anterior, original, saved.historial[id] || []);
            }
            if (igual(item, anterior)) return {status: 200, value: saved};
            saved.revision++;
            saved.frames[id] = frame;
            if (igual(item, original)) delete saved.changes[id];
            else saved.changes[id] = {frame, item};
            if (item?.geom?.type === 'path') {
                const historial = saved.historial[id] ??= [];
                if (!historial.some(geom => igual(geom, item.geom))) historial.push(item.geom);
            }
            if (recorte) saved.recortes[id] = {rev: saved.revision, signature};
            else delete saved.recortes[id];
            return {status: 200, value: saved, guardar: saved};
        });
        return json(estado(identidad, result.value), result.status);
    }

    function exportar(preparada, state) {
        const {documento, semillas} = preparada;
        const frames = documento.frames.map(items => items.map(item =>
            Object.hasOwn(state.changes, item.id) ? state.changes[item.id].item : item).filter(Boolean));
        const originales = {};
        for (const [id, {frame, item}] of Object.entries(state.changes)) {
            if (semillas.has(id)) originales[id] = semillas.get(id).item;
            else if (item) frames[frame].push(item);
        }
        return json({...documento, ...state, frames, originales_editados: originales}, 200,
            {'Content-Disposition': 'attachment; filename="N110-revision-' + state.revision + '.json"'});
    }

    function nombreToma(id, audio) {
        return 'N110-toma-' + id + (audio.type.startsWith('audio/mp4') ? '.m4a' : '.webm');
    }

    function devolverAudio(toma, request, descargar) {
        const audio = toma.audio;
        const headers = {'Content-Type': audio.type, 'Cache-Control': 'no-store', 'Accept-Ranges': 'bytes'};
        if (descargar) headers['Content-Disposition'] = 'attachment; filename="' + nombreToma(toma.id, audio) + '"';
        const range = request.headers.get('Range');
        if (!range) return new Response(request.method === 'HEAD' ? null : audio, {
            headers: {...headers, 'Content-Length': String(audio.size)}});
        const match = /^bytes=(\d*)-(\d*)$/.exec(range);
        const start = match?.[1] ? Number(match[1]) : Math.max(0, audio.size - Number(match?.[2]));
        const end = match?.[1] && match?.[2] ? Math.min(Number(match[2]), audio.size - 1) : audio.size - 1;
        if (!match || (!match[1] && !match[2]) || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end) {
            return new Response(null, {status: 416, headers: {...headers, 'Content-Range': 'bytes */' + audio.size}});
        }
        return new Response(request.method === 'HEAD' ? null : audio.slice(start, end + 1), {status: 206, headers: {
            ...headers, 'Content-Length': String(end - start + 1),
            'Content-Range': 'bytes ' + start + '-' + end + '/' + audio.size}});
    }

    async function grabaciones(url, request, identidad, resource) {
        const path = url.pathname, id = url.searchParams.get('id');
        const clave = 'voz:' + identidad.video.sha256;
        const voz = await leerJSON(resource, 'editor-datos/locucion.json');
        const activa = voz.source_sha256 || voz.comprobacion?.audio_sha256?.actual || '';
        if (path === '/api/locucion-procesar') {
            throw new ErrorLocal(405, 'La demo guarda tomas locales. El procesamiento requiere la aplicación de Windows.');
        }
        const lectura = request.method === 'GET' || request.method === 'HEAD';
        if (lectura) {
            const saved = await registro(clave);
            const solicitado = id || saved?.ultima;
            const toma = solicitado && Object.hasOwn(saved?.tomas || {}, solicitado) ? saved.tomas[solicitado] : undefined;
            if ((id || path === '/api/locucion-toma') && !toma) throw new ErrorLocal(404, 'La toma ya no está disponible.');
            if (path === '/api/locucion-toma') return devolverAudio(toma, request, url.searchParams.get('descargar') === '1');
            return json({ok: true, video_sha256: identidad.video.sha256, activa, toma: toma ? datosToma(toma) : null});
        }
        if (request.method !== 'POST' || path !== '/api/locucion-grabacion') throw new ErrorLocal(405, 'Operación no disponible.');
        const inicio = Number(url.searchParams.get('inicio_s')), fin = Number(url.searchParams.get('fin_s'));
        if (!/^[0-9a-f]{32}$/i.test(id || '') || url.searchParams.get('video_sha256') !== identidad.video.sha256 ||
            !url.searchParams.has('inicio_s') || !url.searchParams.has('fin_s') ||
            !Number.isFinite(inicio) || !Number.isFinite(fin) || inicio < 0 || fin - inicio < 0.39 ||
            fin > identidad.video.frames / identidad.video.fps + 0.1) {
            throw new ErrorLocal(400, 'La toma no corresponde al vídeo o carece de un intervalo válido.');
        }
        const mime = request.headers.get('Content-Type') || '';
        if (!/^audio\/(webm|mp4)(?:;|$)/i.test(mime)) throw new ErrorLocal(415, 'Formato de grabación no admitido.');
        const audio = await request.blob();
        if (!audio.size || audio.size > audioMaximo) throw new ErrorLocal(413, 'La toma supera el tamaño admitido.');
        const buffer = await audio.arrayBuffer();
        const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', buffer)),
            byte => byte.toString(16).padStart(2, '0')).join('');
        const toma = {id, audio, inicio, fin, sha256};
        const result = await registro(clave, saved => {
            const actual = saved || {tomas: {}, ultima: null};
            if (Object.hasOwn(actual.tomas, id)) {
                if (actual.tomas[id].sha256 !== sha256 || actual.tomas[id].inicio !== inicio || actual.tomas[id].fin !== fin) {
                    throw new ErrorLocal(409, 'El identificador ya corresponde a otra toma.');
                }
                return {toma: actual.tomas[id]};
            }
            actual.tomas[id] = toma;
            actual.ultima = id;
            return {toma, guardar: actual};
        });
        return json({ok: true, video_sha256: identidad.video.sha256, activa, toma: datosToma(result.toma)}, 201);
    }

    function datosToma(toma) {
        return {id: toma.id, estado: 'guardada', inicio_s: toma.inicio, fin_s: toma.fin,
            audio_original_sha256: toma.sha256,
            audio_url: new URL('api/locucion-toma?file=N-110.mp4&id=' + toma.id, scope).href};
    }

    async function etiquetador(url, request, resource) {
        const path = url.pathname;
        if (path === '/etiquetar') return Response.redirect(new URL('etiquetar/', scope), 303);
        const local = {'/etiquetar/': 'etiq/index.html', '/etiquetar/index.html': 'etiq/index.html',
            '/etiquetar/app.js': 'etiq/app.js', '/etiquetar/estilo.css': 'etiq/estilo.css',
            '/etiquetar/base.json': 'editor-datos/base.json'};
        if (Object.hasOwn(local, path)) return resource(local[path], request);
        const identidad = await config(resource);
        if (path === '/etiquetar/video.mp4') return self.PVRuta(identidad.playback_url, request);
        if (path === '/etiquetar/detalle.mp4') return resource('editor-datos/detalle.mp4', request);
        if (request.method === 'POST' && ['/etiquetar/api/cambio', '/etiquetar/api/recortar'].includes(path)) {
            return cambio(request, identidad, await base(resource), path.endsWith('recortar'));
        }
        if (request.method !== 'GET' && request.method !== 'HEAD') throw new ErrorLocal(405, 'Operación no disponible.');
        if (path === '/etiquetar/api/identidad') {
            return json({app: 'etiquetador-n110', base: identidad.base_sha256, instancia: scope, recorte_mascaras: 1});
        }
        if (path === '/etiquetar/api/estado' || path === '/etiquetar/api/exportar') {
            const state = estado(identidad, await registro('edicion:' + identidad.base_sha256));
            return path.endsWith('estado') ? json(state) : exportar(await base(resource), state);
        }
        throw new ErrorLocal(404, 'Ruta desconocida.');
    }

    self.PVEditor = async (url, request, resource) => {
        const path = url.pathname;
        try {
            if (path === '/etiquetar' || path.startsWith('/etiquetar/')) return await etiquetador(url, request, resource);
            const voz = ['/api/locucion', '/api/locucion-audio', '/api/locucion-grabacion',
                '/api/locucion-procesar', '/api/locucion-toma', '/api/audio-export'];
            if (!voz.includes(path)) return null;
            const file = url.searchParams.get('file');
            if (file !== estudio) throw new ErrorLocal(404, 'Sin locución vinculada al vídeo.');
            if (path === '/api/locucion') return await resource('editor-datos/locucion.json', request);
            if (path === '/api/locucion-audio') {
                const sha = url.searchParams.get('audio_sha256');
                if (sha) {
                    const data = await leerJSON(resource, 'editor-datos/locucion.json');
                    if (sha !== data.comprobacion?.audio_sha256?.actual && sha !== data.locucion?.audio_sha256) {
                        throw new ErrorLocal(409, 'La locución ha cambiado. Vuelve a abrirla.');
                    }
                }
                return await resource('editor-datos/locucion.m4a', request);
            }
            if (path === '/api/audio-export') {
                const source = url.searchParams.get('source');
                if (!['video', 'locucion'].includes(source) || url.searchParams.get('format') !== 'mp3') {
                    throw new ErrorLocal(400, 'Formato de audio no disponible.');
                }
                const response = await resource('editor-datos/audio-' + source + '.mp3', request);
                if (!response?.ok) return response;
                const headers = new Headers(response.headers);
                headers.set('Content-Disposition', 'attachment; filename="N-110-' + source + '.mp3"');
                return new Response(response.body, {status: response.status, headers});
            }
            return await grabaciones(url, request, await config(resource), resource);
        } catch (error) {
            if (error instanceof ErrorLocal) return json({error: error.message}, error.status);
            if (error instanceof SyntaxError) return json({error: 'La petición no es válida.'}, 400);
            return json({error: 'No se pudo acceder al almacenamiento de este navegador.'}, 503);
        }
    };
})();
