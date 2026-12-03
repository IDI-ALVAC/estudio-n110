/* Reference terrain prepared by Gemelo Digital. Opening this view never processes video. */
'use strict';

function pnoaFindMarker(markers, selection) {
    if (!selection || typeof selection.id !== 'string' || !Number.isFinite(selection.lon) || !Number.isFinite(selection.lat) ||
        !Array.isArray(markers?.ids) || !Array.isArray(markers?.route?.samples)) return null;
    const index = markers.ids.indexOf(selection.id), sample = markers.route.samples[index];
    if (index < 0 || !sample || sample.covered !== true || !Number.isFinite(sample.lon) || !Number.isFinite(sample.lat) || Math.abs(sample.lon - selection.lon) > 1e-7 ||
        Math.abs(sample.lat - selection.lat) > 1e-7 || !Array.isArray(sample.position) ||
        sample.position.length !== 3 || !sample.position.every(Number.isFinite)) return null;
    return {id: selection.id, position: sample.position};
}

async function openPnoaReference(selection = null) {
    const name = VIDEO.currentName;
    const videoGeneration = VIDEO.loadGeneration;
    if (!name) { showToast('Carga primero el vídeo del estudio.'); return; }
    const existing = document.getElementById('pnoa-reference-window');
    if (existing?._setPnoaSelection && existing._pnoaVideo === name && existing._pnoaGeneration === videoGeneration) {
        existing._setPnoaSelection(selection); return;
    }
    existing?._closePnoa?.();
    const win = document.createElement('section');
    const previousFocus = document.activeElement;
    win.id = 'pnoa-reference-window';
    win.setAttribute('role', 'dialog');
    win.setAttribute('aria-label', 'Terreno PNOA del recorrido');
    win.style.cssText = 'position:fixed;right:10px;bottom:10px;width:min(820px,calc(100vw - 20px));height:min(70vh,700px);display:flex;flex-direction:column;background:var(--bg1);color:var(--text0);border:1px solid var(--accent);border-radius:8px;z-index:1260;overflow:hidden;box-shadow:0 8px 30px #0004';
    if (innerWidth <= 760) win.style.height = '46vh';
    const bar = document.createElement('header');
    bar.style.cssText = 'display:flex;align-items:center;gap:10px;padding:10px;background:var(--bg2);cursor:move';
    const title = document.createElement('strong');
    title.textContent = 'Terreno PNOA · ' + name.replace(/\.[^.]+$/, '');
    bar.append(title);
    const toolbar = document.createElement('div');
    toolbar.className = 'pnoa-tools';
    const info = document.createElement('div');
    info.style.cssText = 'padding:7px 10px;font-size:12px;border-bottom:1px solid var(--border)';
    info.textContent = 'Consultando el terreno preparado…'; info.setAttribute('role', 'status');
    const view = document.createElement('div');
    view.id = 'pnoa-reference-view'; view.style.cssText = 'flex:1;min-height:0;position:relative;overflow:hidden';
    const footer = document.createElement('div');
    footer.style.cssText = 'padding:7px 10px;font-size:11px;background:var(--bg2)';
    win.append(bar, toolbar, view, info, footer); document.body.append(win);
    const controller = new AbortController();
    let closed = false, currentGuard = null, markerData = null, pendingSelection = selection;
    win._pnoaVideo = name; win._pnoaGeneration = videoGeneration;
    win._setPnoaSelection = selected => {
        pendingSelection = selected;
        if (!markerData) return;
        const marker = pnoaFindMarker(markerData, selected);
        view._setPnoaMarker?.(marker);
        if (selected) info.textContent = marker ? 'Accidente ' + marker.id + ' · posición sobre el terreno de referencia.' : 'El accidente seleccionado no tiene posición preparada y cubierta en este terreno.';
    };
    win._closePnoa = () => {
        if (closed) return;
        closed = true; clearInterval(currentGuard); controller.abort(); view._disposePnoa?.();
        win.remove();
        if (previousFocus?.isConnected && !previousFocus.disabled) previousFocus.focus();
    };
    makeDraggable(win, bar, {onClose: win._closePnoa, signal: controller.signal});
    win.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); win._closePnoa(); } });
    win.tabIndex = -1;
    win.focus();
    const obsolete = () => closed || VIDEO.currentName !== name || VIDEO.loadGeneration !== videoGeneration;
    currentGuard = setInterval(() => { if (obsolete()) win._closePnoa(); }, 500);
    let failureMessage = 'No se pudo abrir el terreno preparado. Vuelve a intentarlo.';
    try {
        const response = await apiFetch('/api/pnoa-reference?file=' + encodeURIComponent(name), {signal: controller.signal});
        const data = await response.json();
        if (obsolete()) { win._closePnoa(); return; }
        if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Invalid terrain response');
        if (!response.ok || data.ok !== true) {
            const messages = {
                missing: 'Terreno PNOA aún no preparado para este vídeo.',
                missing_track: 'Falta el recorrido GPS de este vídeo.',
                invalid: 'La referencia de terreno necesita prepararse de nuevo.',
                unavailable: 'El componente de terreno no está disponible.'
            };
            failureMessage = Object.hasOwn(messages, data.status) ? messages[data.status] : failureMessage;
            throw new Error('Terrain unavailable');
        }
        if (data.video !== name || data.vertical_alignment !== 'NOT_APPLIED' || data.measurement_status !== 'NO_VALIDADO') {
            failureMessage = 'La referencia no corresponde a este estudio.';
            throw new Error('Terrain identity mismatch');
        }
        info.textContent = 'Terreno: malla de ' + data.surface.metadata.resolution_m + ' m, fecha no disponible · Ortofoto: ' + data.texture_metadata.date_label;
        footer.textContent = data.attribution + ' · Línea azul: recorrido GPS. Marca roja: accidente seleccionado. Alturas de cámara sin contraste. ';
        const clockLabel = document.createElement('span');
        footer.append(clockLabel);
        ensureThree(error => {
            if (obsolete()) { win._closePnoa(); return; }
            if (error) { info.textContent = 'No se pudo cargar el visor 3D local.'; return; }
            try {
                renderPnoaReference(view, data, toolbar);
                markerData = data.markers || {};
                win._setPnoaSelection(pendingSelection);
                win._syncStudyTime = (time, digest) => {
                    const position = digest && digest !== data.video_sha256 ? null :
                        pnoaPositionAtTime(data.route, data.route_clock, time);
                    view._setVehiclePosition(position);
                    if (position) win.dataset.frameTime = String(time);
                    else delete win.dataset.frameTime;
                    const message = position ? 'Marca amarilla: posición del vehículo.' :
                        'Sin posición vinculada a este instante.';
                    if (clockLabel.textContent !== message) clockLabel.textContent = message;
                };
                if (typeof refreshStudyReconstruction === 'function') refreshStudyReconstruction();
            }
            catch (failure) { view._disposePnoa?.(); info.textContent = 'No se pudo mostrar el terreno. Cierra esta ventana y vuelve a abrirla.'; console.warn('PNOA render failed', failure); }
        });
    } catch (error) {
        if (obsolete() || error.name === 'AbortError') { win._closePnoa(); return; }
        info.textContent = failureMessage;
        console.warn('PNOA request failed', error);
    }
}

function pnoaPositionAtTime(route, clock, time) {
    const times = clock?.times, samples = route?.samples;
    if (!Number.isFinite(time) || !times?.length || samples?.length !== times.length ||
        time < times[0] || time > times[times.length - 1]) return null;
    let lo = 0, hi = times.length - 1;
    while (hi - lo > 1) {
        const mid = (hi + lo) >> 1;
        if (times[mid] <= time) lo = mid; else hi = mid;
    }
    const position = i => samples[i]?.covered === true ? samples[i].position : null;
    if (time === times[lo]) return position(lo);
    if (time === times[hi]) return position(hi);
    if (!position(lo) || !position(hi) || clock.segments[lo] !== clock.segments[hi] ||
        times[hi] - times[lo] > 2) return null;
    const fraction = (time - times[lo]) / (times[hi] - times[lo]);
    return position(lo).map((value, axis) => value + (position(hi)[axis] - value) * fraction);
}

function renderPnoaReference(container, data, toolbar = container) {
    container._disposePnoa?.();
    let disposed = false, ready = false;
    const releases = [];
    const own = resource => { releases.push(() => resource.dispose()); return resource; };
    const listen = (target, type, handler, options) => {
        target.addEventListener(type, handler, options);
        releases.push(() => target.removeEventListener(type, handler, options));
    };
    const dispose = () => {
        if (disposed) return;
        disposed = true; ready = false;
        while (releases.length) {
            try { releases.pop()(); }
            catch (error) { console.warn('PNOA resource release failed', error); }
        }
        container.replaceChildren();
        delete container._pnoaView;
        delete container._setPnoaMarker;
        delete container._setVehiclePosition;
    };
    container._disposePnoa = dispose;
    try {
        const surface = data.surface, origin = surface.frame.origin, bbox = data.texture_bbox;
        if (!Array.isArray(bbox) || bbox.length !== 4 || !bbox.every(Number.isFinite) || bbox[2] <= bbox[0] || bbox[3] <= bbox[1]) throw new Error('Extensión de ortofoto inválida.');
        const vertices = surface.vertices, triangles = surface.triangles;
        const geometry = own(new THREE.BufferGeometry());
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices.flat(), 3));
        geometry.setIndex(triangles.flat()); geometry.computeVertexNormals(); geometry.computeBoundingSphere();
        // The owner supplies image coordinates from the same georeference as the mesh.
        const imageCoordinates = surface.texture_coordinates;
        if (imageCoordinates?.origin !== 'top_left' || imageCoordinates.v_direction !== 'south' || imageCoordinates.uv.length !== vertices.length) throw new Error('Coordenadas de ortofoto inválidas.');
        const uv = imageCoordinates.uv.flatMap(point => [point[0], 1 - point[1]]);
        geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
        const scene = new THREE.Scene();
        scene.background = new THREE.Color(getComputedStyle(document.documentElement).getPropertyValue('--bg1').trim() || '#eef1f5');
        const camera = new THREE.PerspectiveCamera(45, 1, .1, 10000); camera.up.set(0, 0, 1);
        const renderer = new THREE.WebGLRenderer({antialias: true});
        releases.push(() => { try { renderer.dispose(); } finally { renderer.forceContextLoss(); } });
        renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
        container.appendChild(renderer.domElement);
        const texture = own(new THREE.TextureLoader().load(data.texture, () => draw(), undefined, () => {
            queueMicrotask(() => {
                if (!disposed && ready) { const error = document.createElement('p'); error.textContent = 'La ortofoto no se ha podido cargar.'; controls.append(error); }
            });
        }));
        const material = own(new THREE.MeshBasicMaterial({map: texture, side: THREE.DoubleSide}));
        const mesh = new THREE.Mesh(geometry, material); scene.add(mesh);
        const radius = geometry.boundingSphere.radius;
        const center = geometry.boundingSphere.center;
        const routeMaterial = own(new THREE.LineBasicMaterial({color: 0x1897d4}));
        const route = new THREE.Group();
        const routeGeometries = data.route.segments.map(segment => {
            const lineGeometry = own(new THREE.BufferGeometry());
            // Visibility offset only. Missing terrain samples split these segments.
            lineGeometry.setAttribute('position', new THREE.Float32BufferAttribute(segment.flatMap(p => [p[0], p[1], p[2] + .4]), 3));
            route.add(new THREE.Line(lineGeometry, routeMaterial));
            return lineGeometry;
        });
        scene.add(route);
        const markerMaterial = own(new THREE.LineBasicMaterial({color: 0xd52e2e, depthTest: false}));
        const markerGeometry = own(new THREE.BufferGeometry());
        const markerLine = new THREE.Line(markerGeometry, markerMaterial);
        markerLine.visible = false; markerLine.renderOrder = 10; scene.add(markerLine);
        const vehicleMaterial = own(new THREE.LineBasicMaterial({color: 0xffc000, depthTest: false}));
        const vehicleGeometry = own(new THREE.BufferGeometry());
        const size = Math.max(2, radius * .012);
        vehicleGeometry.setAttribute('position', new THREE.Float32BufferAttribute([
            -size, 0, 1, size, 0, 1, 0, 0, 1, 0, -size, 1, 0, size, 1, 0, 0, 1, 0, 0, size * 2
        ], 3));
        const vehicle = new THREE.Line(vehicleGeometry, vehicleMaterial);
        vehicle.visible = false; vehicle.renderOrder = 11; scene.add(vehicle);
        container._setVehiclePosition = position => {
            vehicle.visible = !!position;
            if (position) vehicle.position.set(...position);
            draw();
        };
        let target = center;
        container._setPnoaMarker = marker => {
            markerLine.visible = !!marker;
            if (marker) {
                const [x, y, z] = marker.position, size = Math.max(2, radius * .008);
                markerGeometry.setAttribute('position', new THREE.Float32BufferAttribute([
                    x, y, z + .5, x, y, z + size * 2, x - size, y, z + size * 2,
                    x + size, y, z + size * 2, x, y, z + size * 2, x, y - size, z + size * 2,
                    x, y + size, z + size * 2
                ], 3));
                markerGeometry.computeBoundingSphere();
                target = {x, y, z};
                yaw = 0; pitch = Math.PI / 2 - .001;
                distance = Math.min(radius * 2.6, Math.max(radius * .18, 110));
            }
            draw();
        };
        const controls = document.createElement('div');
        controls.className = 'pnoa-navigation';
        toolbar.appendChild(controls);
        releases.push(() => controls.remove());
        const toggle = document.createElement('input'); toggle.type = 'checkbox'; toggle.checked = true; toggle.id = 'pnoa-route-toggle';
        const label = document.createElement('label'); label.htmlFor = toggle.id; label.append(toggle, ' Recorrido');
        controls.append(label);
        const obliqueDistance = () => {
            const aspect = camera.aspect || 1;
            const scale = aspect < 1 ? 1 / aspect : 1 / Math.sqrt(aspect);
            return radius * Math.max(.74, Math.min(1.65, 1.15 * scale));
        };
        let yaw = -.45, pitch = .8, distance = obliqueDistance();
        const button = (text, title, callback) => {
            const element = document.createElement('button'); element.type = 'button'; element.textContent = text; element.title = title; element.setAttribute('aria-label', title);
            element.style.cssText = 'background:var(--bg2);color:var(--text0);border:1px solid var(--border);border-radius:4px;padding:4px 9px;cursor:pointer';
            listen(element, 'click', callback); controls.append(element); return element;
        };
        button('−', 'Alejar', () => { distance = Math.min(radius * 12, distance * 1.25); draw(); });
        button('+', 'Acercar', () => { distance = Math.max(radius * .06, distance / 1.25); draw(); });
        button('Cenital', 'Ver terreno completo desde arriba', () => { target = center; yaw = 0; pitch = Math.PI / 2 - .001; distance = radius * 2.6; draw(); });
        button('3D', 'Restablecer vista 3D', () => { target = center; yaw = -.45; pitch = .8; distance = obliqueDistance(); draw(); });
        listen(toggle, 'change', () => { route.visible = toggle.checked; draw(); });
        function draw() {
            if (disposed || !ready) return;
            camera.position.set(target.x + distance * Math.cos(pitch) * Math.sin(yaw), target.y - distance * Math.cos(pitch) * Math.cos(yaw), target.z + distance * Math.sin(pitch));
            camera.near = Math.max(.01, distance / 10000); camera.far = distance + radius * 4;
            camera.lookAt(target.x, target.y, target.z); camera.updateProjectionMatrix(); renderer.render(scene, camera);
        }
        function resize() {
            if (disposed || !ready) return;
            const width = Math.max(1, container.clientWidth), height = Math.max(1, container.clientHeight);
            if (width <= 1 || height <= 1) return;
            const defaultView = target === center && pitch === .8 && distance === obliqueDistance();
            renderer.setSize(width, height); camera.aspect = width / height;
            if (defaultView) distance = obliqueDistance();
            draw();
        }
        let pointer = null;
        const canvas = renderer.domElement;
        canvas.style.touchAction = 'none';
        canvas.tabIndex = 0;
        canvas.setAttribute('aria-label', 'Terreno 3D. Flechas para girar; más y menos para acercar o alejar.');
        canvas.style.outlineColor = 'var(--accent)';
        const down = event => { if (event.button !== 0) return; pointer = {id: event.pointerId, x: event.clientX, y: event.clientY}; canvas.setPointerCapture(event.pointerId); };
        const move = event => { if (!pointer || event.pointerId !== pointer.id) return; yaw -= (event.clientX - pointer.x) * .008; pitch = Math.max(.08, Math.min(Math.PI / 2 - .001, pitch + (event.clientY - pointer.y) * .008)); pointer.x = event.clientX; pointer.y = event.clientY; draw(); };
        const up = event => { if (pointer?.id === event.pointerId) pointer = null; };
        const wheel = event => { event.preventDefault(); distance = Math.max(radius * .06, Math.min(radius * 12, distance * Math.exp(Math.max(-2, Math.min(2, event.deltaY * .001))))); draw(); };
        const key = event => {
            if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', '+', '-', '='].includes(event.key)) return;
            event.preventDefault(); event.stopPropagation();
            if (event.key === 'ArrowLeft') yaw -= .12;
            if (event.key === 'ArrowRight') yaw += .12;
            if (event.key === 'ArrowUp') pitch = Math.min(Math.PI / 2 - .001, pitch + .1);
            if (event.key === 'ArrowDown') pitch = Math.max(.08, pitch - .1);
            if (event.key === '+' || event.key === '=') distance = Math.max(radius * .06, distance / 1.2);
            if (event.key === '-') distance = Math.min(radius * 12, distance * 1.2);
            draw();
        };
        listen(canvas, 'pointerdown', down); listen(canvas, 'pointermove', move); listen(canvas, 'pointerup', up); listen(canvas, 'pointercancel', up); listen(canvas, 'wheel', wheel, {passive: false});
        listen(canvas, 'keydown', key);
        const observer = new ResizeObserver(resize);
        releases.push(() => observer.disconnect());
        observer.observe(container);
        container._pnoaView = {state: () => ({vertices: vertices.length, triangles: triangles.length, routePoints: data.route.covered_count, routeSegments: data.route.segments.length, textureReady: !!texture.image?.complete, routeVisible: route.visible, markerVisible: markerLine.visible, target: [target.x, target.y, target.z], yaw, pitch, distance, verticalExaggeration: 1, verticalAlignment: data.vertical_alignment}), render: draw};
        ready = true;
        resize();
    } catch (error) { dispose(); throw error; }
}
