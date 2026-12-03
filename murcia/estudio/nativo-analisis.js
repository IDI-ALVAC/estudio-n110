/* Acciones de consulta sobre los materiales del capítulo cargado. */
(() => {
    'use strict';
    const el = id => document.getElementById(id);
    const tiempo = t => t.toLocaleString('es-ES', {maximumFractionDigits: 2}) + ' s';
    const panel = el('study-analysis');
    const recursos=el('plugins-list');
    recursos.id='murcia-complementos';
    const pestana=document.querySelector('.stab[data-tab=plugins]');
    pestana.removeEventListener('click',window.loadPluginsTab);
    pestana.addEventListener('click',()=>window.loadPluginsTab());
    el('plugins-refresh').onclick=()=>window.loadPluginsTab();
    const paseo = el('photo-controls').querySelector('[onclick="playPhotoTour()"]');
    const comparar = el('study-compare-points');
    let ficha, posiciones = [], puntosFoto, temporizador, indice = 0;
    const instantes = new Map();

    function parar() {
        clearTimeout(temporizador);
        temporizador = null;
        paseo.textContent = 'Reproducir fotos';
    }

    function cerrar() {
        parar();
        if (puntosFoto) map.removeLayer(puntosFoto);
        puntosFoto = null;
        posiciones = [];
        ficha = null;
        instantes.clear();
        panel.hidden = true;
        panel.open = false;
        comparar.hidden = true;
        comparar.open = false;
        if (el('tab-plugins').classList.contains('active')) complementos();
    }

    function presentar() {
        const foto = ficha?.fotos[indice++];
        if (!foto) { parar(); return; }
        document.dispatchEvent(new CustomEvent('murcia-foto', {detail:foto}));
        if (indice < ficha.fotos.length) temporizador = setTimeout(presentar, 2200);
        else parar();
    }

    function fotosEnMapa() {
        if (!puntosFoto) {
            const puntos = posiciones.map(p => new ol.Feature({
                geometry:new ol.geom.Point(ol.proj.fromLonLat(p.ll)),
                nombre:p.foto.leyenda, segundo:p.foto.t,
                fuente:'Fotograma del capítulo y posición GPS de la cámara'
            }));
            puntosFoto = new ol.layer.Vector({source:new ol.source.Vector({features:puntos}),
                style:new ol.style.Style({image:new ol.style.Circle({radius:5,
                    fill:new ol.style.Fill({color:'#fff'}),stroke:new ol.style.Stroke({color:'#175a91',width:2})})})});
            map.addLayer(puntosFoto);
        }
        map.getView().fit(puntosFoto.getSource().getExtent(), {padding:[40,45,50,45],maxZoom:17});
    }

    function prepararInstantes() {
        el('study-compare-status').textContent = '';
        for (const letra of ['a','b']) {
            const ver = el('study-go-' + letra);
            const nombre = letra.toUpperCase();
            ver.disabled = true;
            ver.textContent = 'Ver ' + nombre;
            el('study-set-' + letra).onclick = () => {
                const v = el('vp-video'), foto = el('murcia-foto');
                const e = MurciaVideoNativo.estado();
                if (e.modo === 'video' ? (v.seeking || v.readyState < 2) : !foto.naturalWidth) {
                    el('study-compare-status').textContent = 'Espera a que se cargue la imagen.';
                    return;
                }
                v.pause();
                instantes.set(letra, e);
                ver.textContent = 'Ver ' + nombre + ' · ' + tiempo(e.t);
                ver.disabled = false;
                el('study-compare-status').textContent = instantes.size === 2 ?
                    'Separación entre A y B · ' + tiempo(Math.abs(instantes.get('b').t - instantes.get('a').t)) :
                    'Punto ' + nombre + ' fijado en ' + ficha.nombre + '.';
            };
            ver.onclick = () => {
                const e = instantes.get(letra);
                if (!e || e.id !== ficha?.id) return;
                if (e.modo === 'foto') {
                    document.dispatchEvent(new CustomEvent('murcia-foto', {detail:ficha.fotos[e.indiceFoto]}));
                } else document.dispatchEvent(new CustomEvent('murcia-tiempo', {detail:e.t}));
            };
        }
    }

    function abrir(f) {
        cerrar();
        ficha = f;
        el('murcia-detalles-capitulo').append(panel);
        panel.hidden = false;
        const analisis = el('study-analysis-start');
        analisis.textContent = 'Consultar análisis preparado';
        analisis.title = 'Reunir los resultados disponibles de este capítulo';
        analisis.disabled = false;
        const progreso = el('study-analysis-progress');
        progreso.textContent = '';
        analisis.onclick = () => {
            const categorias = ['firmes','senales','marcas_viales','contencion_balizamiento']
                .map(k => el('vision-layer-'+k).parentElement.textContent.trim());
            progreso.textContent = [ficha.nombre, ficha.alcance, categorias.join(' · '),
                ficha.fotos.length + (ficha.fotos.length===1 ? ' fotograma de consulta.' : ' fotogramas de consulta.'),
                ficha.audioResumen].filter(Boolean).join('\n');
            progreso.style.display = 'block';
        };
        el('video-track-info').style.display = 'block';
        el('trayecto-empty').hidden = true;
        posiciones = ficha.fotos.flatMap(foto => {
            const p = MurciaMapaNativo.lectura(foto.t);
            return Number.isFinite(p?.lat) && Number.isFinite(p?.lon) ? [{foto,ll:[p.lon,p.lat]}] : [];
        });
        el('ph-count').textContent = posiciones.length + ' de ' + ficha.fotos.length;
        el('ph-length').parentElement.hidden = true;
        el('photo-controls').style.display = ficha.fotos.length ? 'block' : 'none';
        paseo.onclick = () => {
            if (temporizador) { parar(); return; }
            indice = 0;
            paseo.textContent = 'Detener pase';
            presentar();
        };
        const encuadrar = el('photo-controls').querySelector('[onclick="fitPhotos()"]');
        encuadrar.disabled = !posiciones.length;
        encuadrar.onclick = fotosEnMapa;
        const quitar = el('photo-controls').querySelector('[onclick="clearPhotos()"]');
        quitar.textContent = 'Quitar fotos del mapa';
        quitar.onclick = () => { parar(); if (puntosFoto) map.removeLayer(puntosFoto); puntosFoto = null; };
        comparar.hidden = false;
        prepararInstantes();
        if (el('tab-plugins').classList.contains('active')) complementos();
    }
    function complementos() {
        const lista=recursos;
        el('plugins-refresh').previousElementSibling.textContent=ficha ?
            'Materiales de '+ficha.nombre : 'Selecciona un capítulo de Murcia.';
        lista.replaceChildren();
        if (!ficha) return;
        const opciones=[
            ['Informe del capítulo','study-report-body',null],
            ['Fotogramas revisados','study-road-body','study-open-review-points'],
            ['Elementos contrastados','study-road-body','study-open-inventory'],
            ['Análisis del capítulo','study-road-body','study-analysis'],
            ['Comparar dos instantes','study-vision-body','study-compare-points'],
            ['Gemelo del recorrido','study-3d-body','murcia-gemelo-abrir']
        ];
        for(const [nombre,grupo,control] of opciones){
            const b=document.createElement('button');
            b.type='button'; b.className='f-btn secondary'; b.textContent=nombre;
            if(control==='study-open-review-points' && !ficha.fotos.length)b.disabled=true;
            if(control==='study-open-inventory' && el(control).hidden)b.disabled=true;
            b.onclick=()=>{
                document.querySelector('.stab[data-tab="video"]').click();
                const cabecera=document.querySelector('[aria-controls="'+grupo+'"].lgroup-hdr');
                if(cabecera.getAttribute('aria-expanded')==='false') cabecera.click();
                const destino=control && el(control);
                if(destino){
                    const detalle=destino.closest('details');
                    if(detalle)detalle.open=true;
                    if(destino===comparar){window.openStudyVisionDetails();comparar.open=true;comparar.scrollIntoView({block:'nearest'});}
                    else if(destino.matches('details'))window.MurciaVideoNativo.herramientas();
                    else destino.click();
                }
            };
            lista.append(b);
        }
    }
    window.loadPluginsTab=complementos;
    window.MurciaAnalisis = {abrir,cerrar};
})();
