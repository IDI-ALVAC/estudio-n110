/* Prepared views are driven by the presented frame of the study video. */
'use strict';

let studyReconstructionClock = null;
let studyUnrealRequest = null;

function bindStudyReconstructionPlayback(name, generation, playback, proxy, video, url) {
    studyReconstructionClock?.events.abort();
    const events = new AbortController();
    studyReconstructionClock = {
        name, generation, playback, proxy, video, events, url: new URL(url, document.baseURI).href
    };
    for (const event of ['pause', 'waiting', 'ended']) {
        video.addEventListener(event, () => {
            document.getElementById('study-unreal-video')?.pause();
            refreshStudyReconstruction();
        }, {signal:events.signal});
    }
    video.addEventListener('seeking', () => syncStudyReconstruction(null), {signal:events.signal});
}

function resetStudyReconstruction() {
    if (typeof cerrarComparacionVistas === 'function') cerrarComparacionVistas();
    studyReconstructionClock?.events.abort();
    studyReconstructionClock = null;
    studyUnrealRequest?.abort();
    studyUnrealRequest = null;
    document.getElementById('study-unreal-window')?._onClose();
    document.getElementById('pnoa-reference-window')?._closePnoa();
    const cloud = document.getElementById('nube-window');
    if (cloud && !cloud._closed && cloud._studyVideoName) closeWindow(cloud);
    for (const id of ['study-unreal-status', 'study-cloud-clock']) {
        const node = document.getElementById(id);
        if (node) node.textContent = '';
    }
}

function studyReconstructionTime(time, binding) {
    if (!binding || !Number.isFinite(time) || binding.video !== VIDEO.el ||
        binding.name !== VIDEO.currentName || binding.generation !== VIDEO.loadGeneration ||
        binding.video.currentSrc !== binding.url || binding.video.seeking) return null;
    if (binding.proxy) {
        const playback = binding.playback, clock = playback?.temporal_transform;
        if (!clock || clock.schema_version !== 1 || clock.kind !== 'identity_relative_frame_pts' ||
            clock.recipe !== 'ffmpeg_passthrough_relative_pts_v2' || clock.proxy_first_pts_s !== 0 ||
            !Number.isFinite(clock.source_first_pts_s) || !Number.isSafeInteger(clock.frame_count) || clock.frame_count < 1 ||
            !/^[a-f0-9]{64}$/.test(clock.relative_pts_sha256) || !/^[a-f0-9]{64}$/.test(playback.source_sha256) ||
            !/^[a-f0-9]{64}$/.test(playback.proxy_sha256) || clock.source_sha256 !== playback.source_sha256 ||
            clock.proxy_sha256 !== playback.proxy_sha256) return null;
    }
    return time;
}

function refreshStudyReconstruction() {
    syncStudyReconstruction(videoOverlayTime());
}

function syncStudyReconstruction(mediaTime) {
    const binding = studyReconstructionClock;
    const time = studyReconstructionTime(mediaTime, binding);
    const gpsTime = time === null ? null : time + (VIDEO.offset || 0);
    const cloud = document.getElementById('nube-window');
    if (cloud && !cloud._closed && cloud._studyVideoName === VIDEO.currentName &&
        cloud._studyVideoGeneration === VIDEO.loadGeneration) {
        const body = cloud.querySelector('#nw-body'), view = body?._cloudView;
        const metrics = cloud._metrics;
        const follow = cloud._followVehicle !== false;
        const linked = metrics?.source_association === 'verified' && metrics.source_video === VIDEO.currentName;
        const positioned = linked && view?.followTime(gpsTime, follow);
        if (positioned) cloud.dataset.frameTime = String(time);
        else delete cloud.dataset.frameTime;
        const recenter = document.getElementById('nw-follow-vehicle');
        if (recenter) {
            recenter.disabled = !positioned;
            const pressed = String(Boolean(positioned && follow));
            if (recenter.getAttribute('aria-pressed') !== pressed) recenter.setAttribute('aria-pressed', pressed);
        }
        const label = document.getElementById('study-cloud-clock');
        let message = '';
        if (follow) {
            if (cloud.dataset.frameTime !== undefined) message = 'La cámara sigue el vídeo.';
            else if (body?._cloudAbort || cloud._metricsPending) message = 'Cargando la nube y la trayectoria de la cámara…';
            else message = 'Sin posición de cámara vinculada a este instante.';
        } else if (positioned) message = 'Cámara libre.';
        if (label && label.textContent !== message) label.textContent = message;
    }
    const terrain = document.getElementById('pnoa-reference-window');
    if (terrain && terrain._pnoaVideo === VIDEO.currentName && terrain._pnoaGeneration === VIDEO.loadGeneration)
        terrain._syncStudyTime?.(gpsTime, binding?.playback?.source_sha256);
    const unreal = document.getElementById('study-unreal-window');
    if (unreal) syncStudyUnreal(unreal, binding, time);
}

function syncStudyUnreal(win, binding, time) {
    const movie = win._movie, reference = win._reference;
    if (win._generation !== VIDEO.loadGeneration || reference.video !== VIDEO.currentName) {
        win._onClose(); return;
    }
    const clock = binding?.playback?.temporal_transform;
    const validSource = !binding?.playback?.source_sha256 || binding.playback.source_sha256 === reference.video_sha256;
    const validClock = !binding?.proxy || clock?.source_first_pts_s === reference.source_first_pts_s &&
        clock?.frame_count === reference.frames;
    const movieTime = time === null ? NaN : time - (binding?.proxy ? 0 : reference.source_first_pts_s);
    const frame = Math.round(movieTime * reference.fps);
    if (!validSource || !validClock || !Number.isInteger(frame) || frame < 0 || frame >= reference.frames ||
        Math.abs(movieTime - frame / reference.fps) > .001) {
        movie.pause(); movie.style.visibility = 'hidden';
        delete win.dataset.frameIndex; delete win.dataset.targetTime;
        win._status.textContent = 'Sin fotograma vinculado a este instante.'; return;
    }
    const target = frame / reference.fps + reference.movie_first_pts_s;
    win.dataset.frameIndex = String(frame); win.dataset.targetTime = String(target);
    if (movie.readyState < 1) return;
    movie.style.visibility = 'visible';
    const master = binding.video;
    const moving = !master.paused && !master.ended && master.readyState >= 3 && master.playbackRate > 0;
    const difference = Math.abs(movie.currentTime - target);
    if (!moving) movie.pause();
    if (!movie.seeking && difference > (moving ? 1 / reference.fps : .001)) movie.currentTime = target;
    movie.playbackRate = master.playbackRate > 0 ? master.playbackRate : 1;
    if (moving && movie.paused && !win._starting) {
        win._starting = true;
        movie.play().catch(() => { win._status.textContent = 'No se pudo reproducir la simulación.'; })
            .finally(() => { win._starting = false; });
    }
    const caption = 'Simulación visual del recorrido · fotograma ' + frame;
    if (win._status.textContent !== caption) win._status.textContent = caption;
}

async function openStudyUnreal() {
    const name = VIDEO.currentName, generation = VIDEO.loadGeneration;
    const status = document.getElementById('study-unreal-status');
    if (!name) { status.textContent = 'Carga primero un vídeo.'; return; }
    const existing = document.getElementById('study-unreal-window');
    if (existing) { existing.focus(); return; }
    studyUnrealRequest?.abort();
    const controller = studyUnrealRequest = new AbortController();
    const current = () => !controller.signal.aborted && VIDEO.currentName === name && VIDEO.loadGeneration === generation;
    status.textContent = 'Consultando la simulación…';
    try {
        const query = '?file=' + encodeURIComponent(name);
        const response = await apiFetch('/api/study-unreal' + query, {signal:controller.signal});
        const reference = await response.json();
        if (!current()) return;
        if (!response.ok || reference.ok !== true || reference.video !== name) {
            status.textContent = reference.message || 'Sin simulación vinculada a este vídeo.'; return;
        }
        const win = document.createElement('section');
        win.id = 'study-unreal-window'; win.tabIndex = -1;
        win.setAttribute('role', 'dialog'); win.setAttribute('aria-label', 'Simulación 3D del recorrido');
        win.style.cssText = 'position:fixed;left:12px;bottom:12px;width:min(400px,46vw);height:min(280px,35vh);display:flex;flex-direction:column;z-index:1252;background:var(--bg1);border:1px solid var(--accent);border-radius:6px;overflow:hidden';
        const bar = document.createElement('header'), label = document.createElement('strong');
        bar.style.cssText = 'display:flex;align-items:center;gap:6px;padding:6px;background:var(--bg2);cursor:move';
        label.textContent = 'Simulación 3D · ' + name.replace(/\.[^.]+$/, '');
        bar.append(label);
        const movie = document.createElement('video');
        movie.id = 'study-unreal-video'; movie.muted = true; movie.playsInline = true; movie.preload = 'auto';
        movie.style.cssText = 'width:100%;min-height:0;flex:1;object-fit:contain;visibility:hidden';
        movie.src = '/api/study-unreal-media' + query;
        const caption = document.createElement('small');
        caption.style.padding = '4px 8px'; caption.textContent = 'Cargando la simulación…';
        caption.className = 'unreal-statusbar';
        win.append(bar, caption, movie); document.body.append(win);
        win._movie = movie; win._reference = reference; win._generation = generation; win._status = caption;
        makeDraggable(win, bar, {onClose: () => {
            movie.pause(); movie.removeAttribute('src'); movie.load(); win.remove();
            status.textContent = '';
        }});
        movie.addEventListener('loadedmetadata', refreshStudyReconstruction);
        movie.addEventListener('seeked', () => { if (win.isConnected && VIDEO.el?.paused) refreshStudyReconstruction(); });
        movie.addEventListener('error', () => {
            if (win.isConnected) caption.textContent = 'No se pudo leer la película de la simulación.';
        });
        status.textContent = 'Simulación abierta.';
        refreshStudyReconstruction();
    } catch (error) {
        if (current()) status.textContent = 'No se pudo consultar la simulación.';
    } finally {
        if (studyUnrealRequest === controller) studyUnrealRequest = null;
    }
}
