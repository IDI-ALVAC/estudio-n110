/* Observaciones sobre el GPS de la cámara y el fotograma original publicado. */
(() => {
    'use strict';
    const claves = ['firmes', 'senales', 'marcas_viales', 'contencion_balizamiento'];
    const categorias = ['Firmes', 'Señalización', 'Marcas Viales', 'Contención y balizamiento', 'Fotografía de la cámara'];
    const colores = ['#b64825', '#b88004', '#2278a9', '#427b40', '#684d92'];
    const el = id => document.getElementById(id);
    const estilos = new Map();
    let capitulo, posiciones = [], fotosMapa = [], capa, pendiente = false, dialogo;
    function texto(tag, value) {
        const node = document.createElement(tag);
        node.textContent = value;
        return node;
    }
    function estilo(feature) {
        const fichas = feature.get('fichas'), n = fichas.length;
        const key = n === 1 ? categorias[fichas[0].g] : n;
        if (!estilos.has(key)) estilos.set(key, new ol.style.Style({
            image: new ol.style.Circle({radius:n === 1 ? 7 : n < 100 ? 12 : 16,
                fill:new ol.style.Fill({color:n === 1 ? colores[fichas[0].g] : '#244d65'}),
                stroke:new ol.style.Stroke({color:'white',width:2})}),
            text:n > 1 ? new ol.style.Text({text:String(n),font:'bold 11px sans-serif',
                fill:new ol.style.Fill({color:'white'})}) : undefined
        }));
        return estilos.get(key);
    }
    function actualizar() {
        pendiente = false;
        if (!capa) return;
        const visibles = [...claves.map(k => el('vision-layer-'+k).checked),true];
        const distancia = 36 * map.getView().getResolution();
        const celdas = new Map(), grupos = [];
        for (const [coord, items] of posiciones.concat(fotosMapa)) {
            const fichas = items.filter(i => visibles[i.g]);
            if (!fichas.length) continue;
            const x = Math.floor(coord[0]/distancia), y = Math.floor(coord[1]/distancia);
            let vecino, menor = distancia;
            for (let dx=-1; dx<=1; dx++) for (let dy=-1; dy<=1; dy++) {
                for (const grupo of celdas.get((x+dx)+','+(y+dy)) || []) {
                    const d = Math.hypot(coord[0]-grupo.coord[0],coord[1]-grupo.coord[1]);
                    if (d <= menor) { vecino = grupo; menor = d; }
                }
            }
            if (vecino) { for (const item of fichas) vecino.fichas.push(item); }
            else {
                const grupo = {coord, fichas}, key = x+','+y;
                if (!celdas.has(key)) celdas.set(key, []);
                celdas.get(key).push(grupo);
                grupos.push(grupo);
            }
        }
        const src = capa.getSource();
        src.clear(true);
        src.addFeatures(grupos.map(g => new ol.Feature({
            geometry:new ol.geom.Point(g.coord), fichas:g.fichas, video:capitulo.id
        })));
        if (el('murcia-fichas-grupo')) closePopup();
    }
    function programar() {
        if (!pendiente) { pendiente = true; requestAnimationFrame(actualizar); }
    }
    function mostrarFotos(f, fotos) {
        fotosMapa = fotos.map(({ll,foto})=>[ol.proj.fromLonLat(ll),[{
            id:'foto:'+f.id+':'+foto.frame,frame:foto.frame,g:4,texto:foto.leyenda,
            procedencia:'Fotograma del catálogo'
        }]]);
        programar();
    }
    function cargar(f, items) {
        capitulo = f;
        const porFrame = new Map();
        for (const item of items) {
            if (!porFrame.has(item.frame)) porFrame.set(item.frame, []);
            porFrame.get(item.frame).push(item);
        }
        posiciones = [];
        for (const [frame, fichas] of porFrame) {
            const ll = MurciaMapaNativo.posicionCamara(frame/f.fps);
            if (ll) posiciones.push([ol.proj.fromLonLat(ll), fichas]);
        }
        if (!capa) {
            capa = new ol.layer.Vector({source:new ol.source.Vector(),zIndex:112,style:estilo});
            capa.set('murcia_grupos', true);
            map.addLayer(capa);
            map.getView().on('change:resolution', programar);
            document.addEventListener('change', e => {
                if (claves.some(k => e.target.id === 'vision-layer-'+k)) programar();
            }, true);
        }
        programar();
    }
    function cerrarFicha() {
        if (!dialogo) return;
        const video = dialogo.querySelector('video');
        if (video) { video.onloadedmetadata = video.onseeked = video.onerror = null; video.removeAttribute('src'); video.load(); }
        dialogo.close();
        dialogo.remove();
        dialogo = null;
    }
    function soporte(f, item) {
        if (f.fotos.some(p=>p.frame===item.frame)) return 'Foto';
        const t = item.frame/f.fps;
        if (f.tramosPublicos?.some(p=>t>=p.inicio && t<p.fin)) return 'Fotograma';
        return 'Sin imagen';
    }
    function abrirFicha(f, item) {
        cerrarFicha();
        const t = item.frame/f.fps, foto = f.fotos.find(p=>p.frame===item.frame);
        const clip = f.tramosPublicos?.find(p=>t>=p.inicio && t<p.fin);
        const d = dialogo = document.createElement('dialog');
        d.id = 'murcia-ficha-observacion'; d.dataset.id = item.id;
        d.setAttribute('aria-labelledby','murcia-ficha-titulo');
        d.style.cssText = 'max-width:min(650px,92vw);max-height:90vh;overflow:auto;padding:16px;border:1px solid #718795;border-radius:8px;color:#213b48';
        const title = texto('h3',item.texto); title.id='murcia-ficha-titulo';
        const stamp = f.nombre+' · f'+item.frame+' · '+t.toLocaleString('es-ES',{minimumFractionDigits:2})+' s';
        const status = texto('p', ''), actions = document.createElement('div');
        status.setAttribute('role','status');
        d.append(title, texto('p',stamp),texto('p',[categorias[item.g],item.procedencia,item.cotejo,item.estado].filter(Boolean).join(' · ')),
            texto('small',item.id),status,actions);
        const v3=window.contrasteV3[f.id]?.[item.id];if(v3)d.insertBefore(texto('p','VA · '+v3.estado),status);
        const button = (label, fn) => {const b=texto('button',label);b.type='button';b.className='f-btn secondary';b.onclick=fn;actions.append(b);};
        const imageStyle = 'display:block;width:100%;max-height:48vh;object-fit:contain;background:#17262e';
        if (foto) {
            const img = document.createElement('img'); img.id='murcia-ficha-foto';img.alt=foto.leyenda || stamp;
            img.style.cssText=imageStyle;
            img.onload=()=>{status.textContent='Fotografía del fotograma '+item.frame+'.';};
            img.onerror=()=>{status.textContent='No se ha podido cargar la fotografía de este fotograma.';};
            img.src=foto.url;d.insertBefore(img,status);
        } else if (clip) {
            const video = document.createElement('video');video.crossOrigin='anonymous';video.muted=true;video.preload='auto';video.playsInline=true;video.hidden=true;
            const img=document.createElement('canvas');img.id='murcia-ficha-foto';img.style.cssText=imageStyle;img.style.display='none';
            img.setAttribute('role','img');img.setAttribute('aria-label',stamp);
            status.textContent='Cargando el fotograma '+item.frame+'…';
            video.onloadedmetadata=()=>{
                const localFrame = item.frame - Math.round(clip.inicio*f.fps);
                video.currentTime = (localFrame+.5)/f.fps;
            };
            video.onseeked=()=>{
                if (dialogo!==d) return;
                img.width=video.videoWidth;img.height=video.videoHeight;
                img.getContext('2d').drawImage(video,0,0);
                img.style.display='block';img.dataset.frame=String(item.frame);
                status.textContent='Fotograma '+item.frame+' del vídeo publicado.';
            };
            video.onerror=()=>{status.textContent='No se ha podido cargar el vídeo de este fotograma.';};
            d.insertBefore(video,status);d.insertBefore(img,status);video.src=clip.url;
        } else status.textContent='Este fotograma no dispone de fotografía ni de vídeo en el estudio público.';
        if (foto || clip) button(clip?'Ver instante en el vídeo':'Ver fotografía en el estudio',()=>{
            cerrarFicha(); closePopup();
            if (clip) MurciaVideoNativo.saltar(t);
            else document.dispatchEvent(new CustomEvent('murcia-foto',{detail:foto}));
        });
        button('Cerrar',cerrarFicha);
        d.addEventListener('cancel',e=>{e.preventDefault();cerrarFicha();});
        document.body.append(d);d.showModal();
        document.dispatchEvent(new CustomEvent('murcia-ficha',{detail:{f,item,d}}));
    }
    function identificar(pixel) {
        if (!capitulo || !capa) return false;
        const grupo = map.forEachFeatureAtPixel(pixel, f=>f,{layerFilter:l=>l===capa,hitTolerance:4});
        if (!grupo) return false;
        const fichas = grupo.get('fichas');
        if (fichas.length===1) { closePopup(); abrirFicha(capitulo,fichas[0]); return true; }
        const medios = new Map(fichas.map(i=>[i.id,soporte(capitulo,i)]));
        const conImagen = fichas.filter(i=>medios.get(i.id)!=='Sin imagen').length;
        const lista = [...fichas].sort((a,b)=>Number(medios.get(a.id)==='Sin imagen')-Number(medios.get(b.id)==='Sin imagen') ||
            a.frame-b.frame || a.id.localeCompare(b.id));
        showPopup(grupo.getGeometry().getCoordinates(),fichas.length+' fichas de cámara',
            '<p>Observaciones en esta posición o en posiciones cercanas a esta escala.</p><p>'+conImagen+' con imagen · '+
            (fichas.length-conImagen)+' sin imagen</p><label for="murcia-fichas-grupo">Observación</label><select id="murcia-fichas-grupo" style="width:100%"></select>',
            '<button type="button" class="f-btn" id="murcia-abrir-ficha">Abrir ficha</button>');
        const select=el('murcia-fichas-grupo'), opciones=document.createDocumentFragment();
        for (const item of lista) opciones.append(new Option((item.g===4?'Foto del catálogo':medios.get(item.id))+
            ' · f'+item.frame+' · '+item.texto+' · '+item.id,item.id));
        select.append(opciones);el('murcia-abrir-ficha').onclick=()=>abrirFicha(capitulo,lista[select.selectedIndex]);
        return true;
    }
    function cerrar() {
        cerrarFicha(); capitulo=null;posiciones=[];fotosMapa=[];
        capa?.getSource().clear(true);
        if (el('murcia-fichas-grupo')) closePopup();
    }
    window.MurciaFichas={cargar,identificar,abrirFicha,soporte,mostrarFotos,cerrar};
})();
