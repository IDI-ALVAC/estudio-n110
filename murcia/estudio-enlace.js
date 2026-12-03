/* Enlace de consulta: usa el catálogo, la carga de Estudio y el clic habitual. */
(function (root) {
    'use strict';
    function parameters(search) {
        const p = new URLSearchParams(search);
        if (!p.has('estudio') && !p.has('accidente')) return null;
        const names = p.getAll('estudio'), ids = p.getAll('accidente');
        if (names.length !== 1 || ids.length !== 1 || !names[0] || !/^[1-9]\d*$/.test(ids[0])) throw new Error('El enlace de estudio no es válido.');
        return {name:names[0], id:ids[0]};
    }
    async function execute(request, api) {
        const alive = () => !api.cancelled();
        await api.ready(); if (!alive()) return;
        if (!api.enabled(request.name)) throw new Error('El vídeo no figura como apto en el catálogo de Estudio.');
        const matches = api.accidents(request.id);
        if (matches.length !== 1 || !api.point(matches[0])) throw new Error('El accidente no tiene una posición única disponible.');
        const feature = matches[0];
        await api.load(request.name); if (!alive() || !api.current(request.name)) return;
        api.showLayer();
        await api.frame(feature); if (!alive() || !api.current(request.name)) return;
        if (!api.open(feature)) throw new Error('No se pudo seleccionar inequívocamente el accidente en el mapa.');
    }
    function anchor(size) { return size[0] < 900 ? [size[0] * 0.45, size[1] * 0.33] : [size[0] * 0.5, size[1] * 0.5]; }
    async function waitForAnimation(view, cancelled, nextFrame, now = Date.now) {
        const start = now();
        while (view.getAnimating()) {
            if (cancelled()) return false;
            if (now() - start > 5000) throw new Error('No terminó el encuadre del recorrido.');
            await nextFrame();
        }
        return !cancelled();
    }
    if (typeof module !== 'undefined' && module.exports) module.exports = {parameters,execute,anchor,waitForAnimation};
    if (!root.document) return;
    root.document.addEventListener('DOMContentLoaded', () => {
        let request;
        try { request = parameters(root.location.search); } catch (error) { showToast(error.message, 5000); return; }
        if (!request) return;
        const selector = document.getElementById('media-video-select');
        let cancelled = false, expectedGeneration = null;
        const initialGeneration = VIDEO.loadGeneration;
        const cancel = () => { cancelled = true; };
        selector.addEventListener('change', cancel, {once:true});
        selector.addEventListener('input', cancel, {once:true});
        document.getElementById('video-file')?.addEventListener('change', cancel, {once:true});
        const wait = test => new Promise((resolve, reject) => {
            const start = Date.now();
            const poll = () => {
                if (cancelled || test()) return resolve();
                if (Date.now() - start > 30000) return reject(new Error('No se pudo cargar el catálogo o la capa de accidentes.'));
                setTimeout(poll, 100);
            }; poll();
        });
        const api = {
            cancelled: () => cancelled || (expectedGeneration === null && VIDEO.loadGeneration !== initialGeneration),
            ready: () => wait(() => APP_STATE.studyVideos instanceof Map && !!layers.accidentes?._rawSource),
            enabled: name => APP_STATE.studyVideos.get(name)?.apto_estudio === true && [...selector.options].some(o => o.value === encodeURIComponent(name)),
            accidents: id => layers.accidentes._rawSource.getFeatures().filter(f => String(f.get('id')) === id),
            point: feature => { const g=feature.getGeometry(); return g?.getType() === 'Point' && g.getCoordinates().slice(0,2).every(Number.isFinite); },
            load: async name => {
                document.querySelector('.stab[data-tab="video"]')?.click();
                selector.value = encodeURIComponent(name);
                const promise = loadSelectedStudyVideo();
                expectedGeneration = VIDEO.loadGeneration;
                await promise;
            },
            current: name => VIDEO.currentName === name && VIDEO.loadGeneration === expectedGeneration && selector.value === encodeURIComponent(name) && VIDEO.points?.length > 1,
            showLayer: () => { document.getElementById('chk-accidentes').checked = true; toggleLayer('accidentes', true); activateTool('identify'); },
            frame: async feature => {
                const view = map.getView();
                const active = () => api.cancelled() || !api.current(request.name);
                if (!await waitForAnimation(view, active, () => new Promise(resolve => requestAnimationFrame(resolve)))) return;
                const size = map.getSize();
                if (!size || size[0] <= 0 || size[1] <= 0) throw new Error('El mapa no tiene un tamaño visible.');
                view.setZoom(18.4);
                view.centerOn(feature.getGeometry().getCoordinates(), size, anchor(size));
                await new Promise(resolve => { map.once('postrender', resolve); map.render(); });
            },
            open: feature => {
                const coord = feature.getGeometry().getCoordinates(), pixel = map.getPixelFromCoordinate(coord), hits=[];
                map.forEachFeatureAtPixel(pixel, (f,l) => {
                    if ([layers.notas, measureLayer, VIDEO.layers.full, VIDEO.layers.done, VIDEO.layers.car, GEM_MAP_LAYER, GEM_SELECTION_LAYER].includes(l)) return;
                    const members=f.get('features') || [f];
                    members.filter(m=>!m.get('_hidden')).forEach(m=>hits.push({feature:m,layer:l,count:members.length}));
                }, {hitTolerance:8});
                if (hits.length !== 1 || hits[0].feature !== feature || hits[0].layer !== layers.accidentes || hits[0].count !== 1) return false;
                onMapClick({coordinate:coord,pixel}); return APP_STATE.selectedFeature === feature;
            }
        };
        execute(request, api).catch(error => { if (!cancelled) showToast(error.message, 5000); });
    });
})(typeof window === 'undefined' ? globalThis : window);
