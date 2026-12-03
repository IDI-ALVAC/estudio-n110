/* Mapa local del viaje. El tiempo de la cámara se expresa en el reloj del grupo. */
(() => {
    'use strict';
    const prefijo=new URL('.',document.currentScript.src);
    let mapa, traza, vehiculo, marcas, ejes, fondo, capaTraza, vehiculoFeature;
    let version=0, grupo=null, tramos=[], reloj=0, seguirVehiculo=false, proximoCentro=0, listo=Promise.resolve();
    let referencias, catalogo, ejesGeo, baseCargada=false, datosListos=false;
    let prepararFondo, prepararIndices, originalesHitos;
    const cache=new Map();
    const leer=async p=>{
        const r=await fetch(new URL(p,prefijo));
        if(!r.ok)throw Error('No se pudo cargar '+p+' (HTTP '+r.status+').');
        if(p.endsWith('.gz') && !r.headers.get('Content-Encoding')) {
            const bytes=await r.arrayBuffer();
            if(new Uint8Array(bytes)[0]===31)return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).json();
            return JSON.parse(new TextDecoder().decode(bytes));
        }
        return r.json();
    };
    async function fondoExistente() {
        const s=await leer('superficie.json'), teselas=s.teselas.filter(q=>q.fuenteOrto && q.rgb?.length === q.filas*q.columnas);
        if(!teselas.length)return null;
        const w=Math.min(...teselas.map(t=>t.oeste)),e=Math.max(...teselas.map(t=>t.este)),sud=Math.min(...teselas.map(t=>t.sur)),n=Math.max(...teselas.map(t=>t.norte));
        const canvas=document.createElement('canvas');canvas.width=2800;canvas.height=Math.round(canvas.width*(n-sud)/((e-w)*Math.cos((sud+n)*Math.PI/360)));
        const ctx=canvas.getContext('2d');ctx.imageSmoothingEnabled=false;
        for(const t of teselas) {
            const celda=document.createElement('canvas');celda.width=t.columnas;celda.height=t.filas;
            const source=celda.getContext('2d'),im=source.createImageData(celda.width,celda.height);
            t.rgb.forEach((v,i)=>{if(!Number.isInteger(v))return;im.data.set([v>>>16&255,v>>>8&255,v&255,255],i*4);});source.putImageData(im,0,0);
            const left=Math.round(canvas.width*(t.oeste-w)/(e-w)),top=Math.round(canvas.height*(n-t.norte)/(n-sud));
            const right=Math.round(canvas.width*(t.este-w)/(e-w)),bottom=Math.round(canvas.height*(n-t.sur)/(n-sud));
            ctx.drawImage(celda,left,top,right-left,bottom-top);
        }
        return {url:canvas.toDataURL(),extension:[w,sud,e,n],fuente:'Color de ortofoto PNOA · IGN/CNIG · muestras del corredor'};
    }
    function referenciaGrupo(g) {
        const partes=new Map();
        for(const p of g.partes){
            if(!partes.has(p.video))partes.set(p.video,[]);
            partes.get(p.video).push(p);
        }
        // La matrícula sólo se atribuye en las partes del tramo identificadas en el catálogo.
        const atribuciones=new Map();
        for(const tramo of catalogo.grupos.filter(r=>r.tipo==='tramo' && /^tramo-gr-\d+$/.test(r.id))){
            const road=tramo.id.slice(6).toUpperCase(), intervalos=[];
            for(const r of tramo.partes)for(const p of partes.get(r.video)||[]){
                const inicio=Math.max(r.inicio_s,p.inicio_s),fin=Math.min(r.fin_s,p.fin_s);
                if(inicio<fin)intervalos.push({video:r.video,inicio,fin,shift:p.inicio_continuo_s-p.inicio_s});
            }
            if(intervalos.length)atribuciones.set(road,intervalos);
        }
        const hitos=[];
        for(const f of originalesHitos.hitos.features){
            const road=f.properties.matricula, intervals=atribuciones.get(road);
            if(!intervals)continue;
            for(const paso of f.properties.pasos){
                if(catalogo.capitulos[paso.video]?.sha256!==paso.video_sha256)continue;
                for(const r of intervals){
                    if(paso.video!==r.video || paso.t_s<r.inicio || paso.t_s>=r.fin)continue;
                    hitos.push({etiqueta:road+' PK '+f.properties.pk,t:r.shift+paso.t_s,
                        desde:r.shift+Math.max(r.inicio,paso.inicio_s),hasta:r.shift+Math.min(r.fin,paso.fin_s),
                        finExclusivo:paso.fin_s>=r.fin,
                        coord:f.geometry.coordinates});
                }
            }
        }
        hitos.sort((a,b)=>a.t-b.t);
        return {ejes:[...atribuciones.keys()],hitos};
    }
    function instalar() {
        if(mapa)return;
        traza=new ol.source.Vector();marcas=new ol.source.Vector();ejes=new ol.source.Vector(); vehiculo=new ol.source.Vector();
        vehiculoFeature=new ol.Feature();vehiculo.addFeature(vehiculoFeature);
        const linea=(source,color,width,zIndex)=>new ol.layer.Vector({source,zIndex,style:new ol.style.Style({
            stroke:new ol.style.Stroke({color,width}), image:new ol.style.Circle({radius:3,fill:new ol.style.Fill({color})})})});
        capaTraza=linea(traza,'#0084c5',3,4);
        const oficiales=linea(ejes,'#a6712f',2,2);
        const hitos=new ol.layer.Vector({source:marcas,zIndex:3,declutter:true,style:new ol.style.Style({
            image:new ol.style.Circle({radius:3.5,fill:new ol.style.Fill({color:'white'}),stroke:new ol.style.Stroke({color:'#695587',width:1.5})})})});
        const coche=new ol.layer.Vector({source:vehiculo,zIndex:5,style:new ol.style.Style({
            image:new ol.style.Circle({radius:6,fill:new ol.style.Fill({color:'#ffbe39'}),stroke:new ol.style.Stroke({color:'#394652',width:2})})})});
        mapa=new ol.Map({target:'map',layers:[oficiales,hitos,capaTraza,coche],view:new ol.View({
            center:ol.proj.fromLonLat([-3.8,37.22]),zoom:10,maxZoom:20})});
    }
    function muestrasClip(linea,desde,hasta,shift) {
        const res=[];
        function push(t,lon,lat,z){
            res.push({t:t+shift,lon,lat,...(Number.isFinite(z)?{z,fuenteZ:referencias.fuente_z}:{})});
        }
        let ultimo=null;
        for(const p of linea) {
            if(ultimo && p[0]>ultimo[0]){
                for(const corte of [desde,hasta]) {
                    if(ultimo[0]<corte && corte<p[0]){
                        const f=(corte-ultimo[0])/(p[0]-ultimo[0]);
                        const lerp=i=>ultimo[i]+(p[i]-ultimo[i])*f;
                        push(corte,lerp(1),lerp(2),Number.isFinite(ultimo[3])&&Number.isFinite(p[3])?lerp(3):null);
                    }
                }
            }
            if(p[0]>=desde && p[0]<=hasta)push(p[0],p[1],p[2],p[3]);
            if(p[0]>hasta)break;
            ultimo=p;
        }
        return res;
    }
    function posicion(t) {
        for(const l of tramos) {
            if(t<l[0].t || t>l.at(-1).t || t>=l.finParte)continue;
            let a=0,b=l.length-1;
            while(a<b){const m=(a+b)>>>1;if(l[m].t<t)a=m+1;else b=m;}
            const p=l[a];if(t===p.t)return p;
            const prev=l[a-1],r=(t-prev.t)/(p.t-prev.t);
            return {t,lon:prev.lon+(p.lon-prev.lon)*r,lat:prev.lat+(p.lat-prev.lat)*r};
        }
        return null;
    }
    function sincronizar(t) {
        if(!Number.isFinite(t))return null;
        reloj=t;
        if(!mapa)return null;
        const p=posicion(t);
        const xy=p&&ol.proj.fromLonLat([p.lon,p.lat]);
        vehiculoFeature.setGeometry(xy?new ol.geom.Point(xy):undefined);
        if(xy && seguirVehiculo && performance.now()>=proximoCentro){mapa.getView().setCenter(xy);proximoCentro=performance.now()+200;}
        window.granadaGemeloPages?.sincronizar(t);
        return p;
    }
    function encuadrar(accionUsuario=true) {
        if(!mapa || !traza.getFeatures().length)return;
        if(accionUsuario) {
            seguirVehiculo=false;
            const control=document.getElementById('seguir');
            if(control)control.checked=false;
        }
        mapa.updateSize();mapa.getView().fit(traza.getExtent(),{padding:[35,35,35,35],maxZoom:17});
    }
    function hitos(seleccion=grupo) {
        const key=typeof seleccion==='string'?seleccion:seleccion?.id;
        const g=catalogo?.grupos.find(r=>r.id===key);
        if(!g || !referencias)return [];
        const info=referencias.grupos[key]??=referenciaGrupo(g);
        return info.hitos.map(h=>({etiqueta:h.etiqueta,t:h.t}));
    }
    function pk(t) {
        if(!grupo || !Number.isFinite(t) || !posicion(t))return null;
        const candidatas=(referencias?.grupos[grupo.id]?.hitos||[]).filter(h=>h.desde<=t && (h.finExclusivo?t<h.hasta:t<=h.hasta));
        const etiquetas=new Set(candidatas.map(h=>h.etiqueta)); return etiquetas.size===1?[...etiquetas][0]:null;
    }
    async function cargar(seleccion,turno) {
        instalar();
        if(!prepararIndices)prepararIndices=Promise.all([leer('datos/catalogo.json'),leer('referencia-dera.json'),leer('ejes-ign.geojson')])
            .then(([catalog,markers,axes])=>{
                catalogo=catalog;originalesHitos=markers;ejesGeo=axes;
                referencias={grupos:{},fuente_z:catalogo.fuente_z};
            }).catch(error=>{prepararIndices=null;throw error;});
        await prepararIndices;
        if(turno!==version)return;
        grupo=catalogo.grupos.find(g=>g.id===(typeof seleccion==='string'?seleccion:seleccion.id));
        if(!grupo)throw Error('Recorrido desconocido.');
        const g=grupo; const info=referencias.grupos[g.id]??=referenciaGrupo(g);
        const nombres=[...new Set(g.partes.map(p=>p.video))];
        await Promise.all(nombres.map(async nombre=>{
            if(!cache.has(nombre)) {
                if(!Object.hasOwn(catalogo.capitulos,nombre) || !/^GX[0-9]{6}\.MP4$/.test(nombre))throw Error('Toma ajena al viaje.');
                const entrada=catalogo.capitulos[nombre];
                const ruta=entrada.datos||('datos/'+nombre.slice(0,-4)+'.json.gz');
                cache.set(nombre,leer(ruta).then(doc=>{
                    {
                        // Los tiempos de corte se conservan junto con sus dos muestras contiguas.
                        const cortes=new Set(catalogo.grupos.flatMap(g=>g.partes.filter(p=>p.video===nombre).flatMap(p=>[p.inicio_s,p.fin_s])));
                        const limites=[...cortes].sort((a,b)=>a-b);
                        doc.tramos=doc.tramos.map(l=>{
                            let ant=-Infinity,i=0;
                            return l.filter((p,j)=>{
                                while(i<limites.length && limites[i]<(l[j-1]?.t??p.t))i++;
                                const borde=i<limites.length && limites[i]<=(l[j+1]?.t??p.t);
                                if(j===0 || j===l.length-1 || p.t-ant>=1 || borde){ant=p.t;return true;}return false;
                            }).map(p=>[p.t,p.lon,p.lat,p.z]);
                        });
                    }
                    if(doc.video!==nombre || doc.sha256!==catalogo.capitulos[nombre].sha256)throw Error('La traza corresponde a otra toma.');return {video:doc.video,sha256:doc.sha256,tramos:doc.tramos};
                }).catch(e=>{cache.delete(nombre);throw e;}));
            }
            await cache.get(nombre);
        }));
        if(turno!==version)return;
        const fuentes=new Map(await Promise.all(nombres.map(async n=>[n,await cache.get(n)])));
        if(turno!==version)return;
        for(const p of g.partes){
            for(const l of fuentes.get(p.video).tramos){
                const clip=muestrasClip(l,p.inicio_s,p.fin_s,p.inicio_continuo_s-p.inicio_s);
                if(clip.length){clip.finParte=p.fin_continuo_s;tramos.push(clip);}
            }
        }
        const fmt=new ol.format.GeoJSON(),roads=new Set(info.ejes);
        ejes.addFeatures(fmt.readFeatures({type:'FeatureCollection',features:ejesGeo.features.filter(f=>roads.has(f.properties.matricula))},{featureProjection:'EPSG:3857'}));
        const pintadas=new Set();
        for(const h of info.hitos){const key=h.etiqueta+'|'+h.coord.join(',');if(pintadas.has(key))continue;pintadas.add(key);marcas.addFeature(new ol.Feature({geometry:new ol.geom.Point(ol.proj.fromLonLat(h.coord)),nombre:h.etiqueta}));}
        for(const l of tramos){const xy=l.map(p=>ol.proj.fromLonLat([p.lon,p.lat]));traza.addFeature(new ol.Feature(xy.length===1?new ol.geom.Point(xy[0]):new ol.geom.LineString(xy)));}
        if(!baseCargada){
            if(!prepararFondo)prepararFondo=fondoExistente().catch(e=>{prepararFondo=null;throw e;});
            const r=await prepararFondo;
            if(turno!==version)return;
            if(r && !baseCargada){
                fondo=new ol.layer.Image({className:'granada-pnoa',source:new ol.source.ImageStatic({url:r.url,projection:'EPSG:4326',imageExtent:r.extension,
                    attributions:r.fuente+' · Ejes IGN/CNIG · Hitos DERA (IECA)'}),zIndex:0});
                mapa.addLayer(fondo);baseCargada=true;
            }
        }
        datosListos=true;
        encuadrar(false);sincronizar(reloj);
    }
    function abrir(seleccion) {
        const turno=++version;
        window.granadaGemeloPages?.cerrar();tramos=[];grupo=null;datosListos=false;reloj=0;
        traza?.clear();marcas?.clear();ejes?.clear();vehiculoFeature?.setGeometry(undefined);
        listo=cargar(seleccion,turno);
        return listo;
    }
    async function gemelo(t,irA) {
        const turno=version;await listo;if(!grupo || turno!==version || !datosListos)return;
        return window.granadaGemeloPages.abrir({titulo:grupo.nombre,tramos,tiempo:t,irA});
    }
    function seguir(valor) {seguirVehiculo=!!valor;proximoCentro=0;if(seguirVehiculo)sincronizar(reloj);}
    function mostrarTraza(valor) {capaTraza?.setVisible(!!valor);}
    window.mapaGranada={abrir,sincronizar,gemelo,encuadrar,seguir,mostrarTraza,hitos,pk};
})();
