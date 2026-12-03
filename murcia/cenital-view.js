'use strict';
// Vista cenital del tramo grabado: imágenes del firme proyectadas, vinculadas al
// GPS de la cámara. Dos variantes servidas por /api/cenital: `frames` (una
// planta por segundo) y `mosaic` (bloques ortogonales georreferenciados). Nunca mide.
//
// La casilla «Vista cenital» está dentro de Análisis (#study-cenital).
// Al activarla, se acerca el mapa a una escala en la
// que se ve la imagen y abre el visor del bloque del instante actual, que sigue
// al vídeo mientras se reproduce. Con orden-mapa.js, el recorrido y el firme
// pasan bajo el mosaico y el resto de capas se aparta de él.
const CENITAL = {generation:0, frames:[], layer:null, raster:null, images:new Map(), index:0, video:'', kind:'frames', time:0, lane:null,
    seguimiento:null, loader:null, renderer:null, renderMode:'', renderReason:'', statusText:'', statusTitle:'', follow:true,
    gapTime:null, imageGeneration:0};
// Identificadores del control de la vista y de su estado.
const CENITAL_CASILLAS = ['study-cenital'];
const CENITAL_ESTADOS = ['cenital-status'];
// Zoom al que se lee el carril de la imagen (≈ 17 px de ancho a 40° de latitud).
const CENITAL_ZOOM_LECTURA = 19;
function cenitalMarcarCasillas(valor) {
    for (const id of CENITAL_CASILLAS) { const casilla=document.getElementById(id); if (casilla) casilla.checked=Boolean(valor); }
}
function cenitalEstado(texto, titulo) {
    for (const id of CENITAL_ESTADOS) {
        const status=document.getElementById(id);
        if (status) { status.textContent=(texto || '')+(texto && CENITAL.renderMode==='cpu'?' · modo CPU':'');
            status.title=(titulo || '')+(CENITAL.renderReason?' '+CENITAL.renderReason:''); }
    }
}
function resetCenital() {
    CENITAL.generation++;
    CENITAL.imageGeneration++; CENITAL.gapTime=null;
    CENITAL.loader?.dispose(); CENITAL.loader=null;
    CENITAL.renderer?.dispose(); CENITAL.renderer=null; CENITAL.renderMode=''; CENITAL.renderReason='';
    if (CENITAL.layer) map.removeLayer(CENITAL.layer);
    if (CENITAL.raster) map.removeLayer(CENITAL.raster);
    CENITAL.raster=null; CENITAL.images.clear();
    CENITAL.layer=null; CENITAL.frames=[]; CENITAL.video=''; CENITAL.lane=null;
    CENITAL.index=0; CENITAL.time=0;
    document.getElementById('cenital-viewer')?.remove();
    cenitalMarcarCasillas(false);
    cenitalEstado('');
    if (typeof ordenMapaAjustarCapas === 'function') ordenMapaAjustarCapas();
}
function cenitalStatusText(data) {
    return '';
}
function cenitalLaneFeatures(lane) {
    const features=[];
    for (const side of ['left','right']) {
        const key=side+'_segments';
        // La respuesta segmentada manda incluso si está vacía. No unirla ni
        // volver a una línea antigua que pudiera atravesar el hueco.
        const parts=lane && Object.prototype.hasOwnProperty.call(lane,key)
            ? lane[key] : lane?.[side] ? [lane[side]] : [];
        if (!Array.isArray(parts)) continue;
        for (const coords of parts) {
            if (!Array.isArray(coords) || coords.length<2 || !coords.every(p=>
                Array.isArray(p) && p.length>=2 && Number.isFinite(p[0]) && Number.isFinite(p[1])
                && Math.abs(p[0])<=180 && Math.abs(p[1])<=90)) continue;
            features.push(new ol.Feature({geometry:new ol.geom.LineString(coords.map(p=>ol.proj.fromLonLat(p.slice(0,2)))),cenital_lane:side}));
        }
    }
    return features;
}
// Sólo evidencia que cubre el instante: no atribuirle una imagen vecina.
function cenitalIndiceEn(t) {
    const tiempo=Number(t);
    if (!CENITAL.frames.length || !Number.isFinite(tiempo)) return -1;
    return CENITAL.frames.findIndex(row=>{
        if (Object.prototype.hasOwnProperty.call(row,'temporal_support')) {
            const support=row.temporal_support;
            return support?.kind==='validated_frame_periods' && support.end_exclusive===true &&
                Array.isArray(support.intervals) && support.intervals.some(interval=>Array.isArray(interval) && interval.length===2 &&
                    interval.every(Number.isFinite) && interval[0]<interval[1] && tiempo>=interval[0] && tiempo<interval[1]);
        }
        // Legacy: sólo su intervalo declarado; una foto aislada tiene un PTS.
        const t0=Number(row.t), t1=Number(row.t_end ?? row.t);
        return Number.isFinite(t0) && Number.isFinite(t1) && t1>=t0 && tiempo>=t0 && tiempo<=t1;
    });
}
function cenitalIndiceManual(direction) {
    if (CENITAL.gapTime===null) return CENITAL.index+direction;
    if (direction<0) {
        for (let i=CENITAL.frames.length-1;i>=0;i--) if (Number(CENITAL.frames[i].t)<=CENITAL.gapTime) return i;
        return -1;
    }
    return CENITAL.frames.findIndex(row=>Number(row.t_end ?? row.t)>=CENITAL.gapTime);
}
function cenitalMostrarHueco(t) {
    if (!Number.isFinite(Number(t)) || !CENITAL.frames.length || CENITAL.video!==VIDEO.currentName) return;
    showCenitalFrame(0, {gapTime:Number(t)});
}
function cenitalIndiceDelVideo(video) {
    const index=cenitalIndiceEn(video.currentTime);
    if (index>=0) return index;
    // Al terminar, el reproductor conserva su último cuadro. Sólo admitir ese
    // punto exacto si coincide con el extremo final de periodos acreditados.
    if (!video.ended || !Number.isFinite(video.duration) || video.currentTime!==video.duration) return -1;
    let final=-Infinity, last=-1;
    CENITAL.frames.forEach((row,i)=>{
        const support=row.temporal_support;
        if (support?.kind!=='validated_frame_periods' || support.end_exclusive!==true || !Array.isArray(support.intervals)) return;
        for (const interval of support.intervals) {
            if (Array.isArray(interval) && interval.length===2 && interval.every(Number.isFinite) && interval[0]<interval[1] && interval[1]>final) {
                final=interval[1];last=i;
            }
        }
    });
    return video.currentTime===final?last:-1;
}
// Acerca el mapa a la posición actual del vehículo a una escala en la que se ve
// la imagen (solo si ahora está más lejos).
function cenitalEncuadrar() {
    if (typeof map==='undefined' || !map) return false;
    const vista=map.getView();
    if (Number(vista.getResolution())<=1.5) return false;
    const coche=VIDEO.carFeat?.getGeometry?.()?.getCoordinates?.();
    if (!coche) return false;
    // El vehículo queda en el hueco libre del mapa (entre leyendas, vídeo, visor
    // y ventana de señales), no debajo de ellos.
    const res=vista.getResolutionForZoom ? vista.getResolutionForZoom(CENITAL_ZOOM_LECTURA) : 156543.03392804097/2**CENITAL_ZOOM_LECTURA;
    const hueco=cenitalHuecoLibre(), size=map.getSize?.();
    const centro=hueco && size ? [coche[0]+(size[0]/2-hueco[0])*res, coche[1]-(size[1]/2-hueco[1])*res] : coche;
    vista.animate({center:centro, zoom:CENITAL_ZOOM_LECTURA, duration:600});
    return true;
}
// Centro (píxel del mapa) de la zona que no tapan el vídeo, el visor cenital,
// la ventana de señales ni las leyendas; null sin maquetación.
function cenitalHuecoLibre() {
    const objetivo=map.getTargetElement?.();
    if (!objetivo || typeof objetivo.getBoundingClientRect!=='function') return null;
    const m=objetivo.getBoundingClientRect();
    if (!(m.width>0 && m.height>0)) return null;
    const caja=id=>{
        const el=document.getElementById(id);
        if (!el || typeof el.getBoundingClientRect!=='function' || (typeof getComputedStyle==='function' && getComputedStyle(el).display==='none')) return null;
        const r=el.getBoundingClientRect();
        return r.width>0 && r.height>0 ? r : null;
    };
    let izquierda=m.left, derecha=m.right, abajo=m.bottom;
    const leyendas=caja('map-legends'), senales=caja('signs-window');
    if (leyendas) izquierda=Math.max(izquierda, leyendas.right);
    if (senales && senales.left>izquierda+200) derecha=Math.min(derecha, senales.left);
    for (const id of ['locucion-window','firme-tramo-viewer','transcript-window','cenital-viewer']) {
        const r=caja(id); if (r && r.left>izquierda+160) derecha=Math.min(derecha,r.left);
    }
    for (const id of ['video-player']) { const r=caja(id); if (r && r.top>m.top+120) abajo=Math.min(abajo, r.top); }
    return [(izquierda+derecha)/2-m.left, (m.top+abajo)/2-m.top];
}
// Lo invoca el bucle normal del vídeo sólo con «Seguir vehículo» activado y
// tras dejar de arrastrar el mapa. No cambia escala, orientación ni datos GPS.
function cenitalSeguirVehiculo(coordenada) {
    if (!CENITAL.raster || CENITAL.video !== VIDEO.currentName || !Array.isArray(coordenada)) return false;
    const hueco=cenitalHuecoLibre(), vista=map.getView();
    if (!hueco || !map.getCoordinateFromPixel || vista.getAnimating?.() || vista.getInteracting?.()) return false;
    const bajoHueco=map.getCoordinateFromPixel(hueco), centro=vista.getCenter();
    if (!bajoHueco || !centro) return false;
    const destino=[centro[0]+coordenada[0]-bajoHueco[0],centro[1]+coordenada[1]-bajoHueco[1]];
    if (Math.hypot(destino[0]-centro[0],destino[1]-centro[1]) > vista.getResolution()*.25) vista.setCenter(destino);
    return true;
}
// El visor sigue el reloj también al buscar en pausa desde el mapa. La
// navegación manual cambia ese mismo reloj; no mantiene una selección aparte.
function cenitalSeguirVideo() {
    const video=VIDEO.el;
    if (!video || CENITAL.kind!=='mosaic' || CENITAL.video!==VIDEO.currentName) return;
    if (!document.getElementById('cenital-viewer')) return;
    const indice=cenitalIndiceDelVideo(video);
    if (indice<0) { cenitalMostrarHueco(video.currentTime); return; }
    if (indice!==CENITAL.index || CENITAL.gapTime!==null) showCenitalFrame(indice);
    CENITAL.time=video.currentTime;
}
function cenitalEnlazarVideo() {
    const video=VIDEO.el;
    if (!video || CENITAL.seguimiento===video) return;
    CENITAL.seguimiento=video;
    video.addEventListener('timeupdate', cenitalSeguirVideo);
    video.addEventListener('seeked', cenitalSeguirVideo);
    video.addEventListener('ended', cenitalSeguirVideo);
}
async function toggleCenital(enabled, opciones) {
    resetCenital();
    if (!enabled || !VIDEO.currentName) return;
    cenitalMarcarCasillas(true);
    const generation=CENITAL.generation, video=VIDEO.currentName;
    cenitalEstado('Cargando la vista cenital…');
    try {
        const response=await fetch('/api/cenital?file='+encodeURIComponent(video));
        const data=await response.json();
        if (generation!==CENITAL.generation || video!==VIDEO.currentName) return;
        if (!response.ok) throw new Error(data.error || 'Vista cenital no disponible');
        if (!data.frames?.length) throw new Error('Sin imágenes de planta para este vídeo');
        CENITAL.frames=data.frames; CENITAL.video=video; CENITAL.kind=data.kind || 'frames'; CENITAL.lane=data.lane || null;
        const features=data.frames.map((row,index)=>new ol.Feature({
            geometry:row.mesh?.length ? new ol.geom.MultiPolygon(row.mesh.map(s=>[[...s.quad,s.quad[0]].map(p=>ol.proj.fromLonLat(p))]))
                :row.quad ? new ol.geom.Polygon([[...row.quad,row.quad[0]].map(p=>ol.proj.fromLonLat(p))])
                :new ol.geom.Point(ol.proj.fromLonLat([row.lon,row.lat])), cenital_frame:index
        }));
        // Límites de carril observados en la planta (marcas de pintura), si los hay.
        features.push(...cenitalLaneFeatures(CENITAL.lane));
        // Simbología del mapa (ol.style): colores literales permitidos aquí.
        const outline=new ol.style.Style({image:new ol.style.Circle({radius:5,
                fill:new ol.style.Fill({color:'#8b5cf6'}),stroke:new ol.style.Stroke({color:'#fff',width:1.5})}),
                stroke:new ol.style.Stroke({color:'rgba(139,92,246,0.3)',width:.5}),fill:new ol.style.Fill({color:'rgba(139,92,246,0.01)'})});
        const hitOnly=new ol.style.Style({fill:new ol.style.Fill({color:'rgba(0,0,0,0)'})});
        const laneStyle=new ol.style.Style({stroke:new ol.style.Stroke({color:'rgba(255,214,0,0.9)',width:2,lineDash:[6,4]})});
        CENITAL.layer=new ol.layer.Vector({source:new ol.source.Vector({features}),
            style:(feature,resolution)=>feature.get('cenital_lane')?(resolution<=1.5?laneStyle:null)
                :(CENITAL.kind==='mosaic'?hitOnly:outline)});
        CENITAL.layer.setZIndex(90); map.addLayer(CENITAL.layer);
        CENITAL.statusText=cenitalStatusText(data);
        CENITAL.statusTitle='Vista aproximada compuesta con fotogramas del vídeo: posición del vehículo; '
            + 'medidas sin contraste topográfico en campo.';
        cenitalEstado(CENITAL.statusText, CENITAL.statusTitle);
        if (CENITAL.kind==='mosaic') addCenitalRaster(generation);
        cenitalEnlazarVideo();
        if (typeof ordenMapaAjustarCapas === 'function') { ordenMapaAjustarCapas(); ordenMapaProgramar?.(); }
        // Desde la casilla: abrir el bloque del instante actual y acercar el mapa
        // (en ese orden, para dejar el vehículo en el hueco que deja el visor).
        if (opciones?.abrir) {
            const reloj=VIDEO.el || {currentTime:0};
            const indice=cenitalIndiceDelVideo(reloj);
            if (indice>=0) {
                showCenitalFrame(indice);
                CENITAL.time=reloj.currentTime;
            } else cenitalMostrarHueco(reloj.currentTime);
        }
        if (opciones?.encuadrar) cenitalEncuadrar();
    } catch(error) {
        if (generation!==CENITAL.generation) return;
        cenitalMarcarCasillas(false); cenitalEstado(error.message);
    }
}
// El navegador y el servidor comparten recursos con vídeo, fotos y cartografía.
// Mantener una cola pequeña y retirar peticiones de zonas abandonadas evita
// ráfagas por todos los bloques del recorrido. Un fallo nunca queda en bucle.
function cenitalCrearCargaImagenes(generation, changed) {
    const entries=CENITAL.images, maxParallel=4, maxAttempts=3, timeoutMs=15000;
    let disposed=false;
    const vigente=()=>!disposed && generation===CENITAL.generation;
    const vigenteEntry=entry=>vigente() && entries.get(entry.id)===entry && !entry.cancelled;
    function limpiarCarga(entry, release) {
        clearTimeout(entry.deadline); entry.deadline=null;
        if (entry.img) {
            entry.img.onload=null; entry.img.onerror=null;
            if (release) entry.img.removeAttribute('src');
        }
        entry.loading=false;
    }
    function cancelar(entry) {
        entry.cancelled=true;
        entry.releaseTexture?.(); entry.releaseTexture=null;
        clearTimeout(entry.retry); entry.retry=null;
        limpiarCarga(entry, true);
    }
    function estado() {
        if (!vigente()) return;
        const failed=[...entries.values()].filter(e=>e.error).length;
        const pending=[...entries.values()].some(e=>!e.loaded && !e.error);
        const text=failed ? 'No se '+(failed===1?'ha podido cargar 1 imagen':'han podido cargar '+failed+' imágenes')
            +' de la vista cenital. Desactive y active la capa para reintentar.'
            : pending ? 'Cargando la vista cenital…' : CENITAL.statusText;
        cenitalEstado(text, CENITAL.statusTitle);
    }
    function iniciar(entry) {
        entry.loading=true; entry.attempts++;
        const img=new Image(); entry.img=img;
        const terminar=ok=>{
            if (!vigenteEntry(entry) || entry.img!==img || !entry.loading) return;
            limpiarCarga(entry, !ok);
            entry.loaded=ok; entry.error=!ok && entry.attempts>=maxAttempts;
            if (!ok && !entry.error) {
                entry.waiting=true;
                entry.retry=setTimeout(()=>{
                    entry.retry=null; entry.waiting=false;
                    if (vigenteEntry(entry)) bombear();
                }, 300*entry.attempts);
            }
            bombear(); estado(); changed();
        };
        img.onload=()=>terminar(img.naturalWidth>0 && img.naturalHeight>0);
        img.onerror=()=>terminar(false);
        entry.deadline=setTimeout(()=>terminar(false), timeoutMs);
        img.src=entry.url;
    }
    function bombear() {
        if (!vigente()) return;
        let active=[...entries.values()].filter(e=>e.loading).length;
        for (const entry of entries.values()) {
            if (active>=maxParallel) break;
            if (!entry.loaded && !entry.loading && !entry.error && !entry.waiting) {
                active++; iniciar(entry);
            }
        }
    }
    return {
        sync(rows) {
            if (!vigente()) return;
            const visible=new Map(rows.map(row=>[row.id,row]));
            for (const [id, entry] of entries) {
                if (!visible.has(id) || visible.get(id).url!==entry.url) { cancelar(entry); entries.delete(id); }
            }
            for (const row of rows) if (!entries.has(row.id)) {
                entries.set(row.id, {id:row.id, url:row.url, img:null, loaded:false, error:false,
                    loading:false, waiting:false, cancelled:false, attempts:0, deadline:null, retry:null});
            }
            bombear(); estado();
        },
        dispose() {
            disposed=true;
            for (const entry of entries.values()) cancelar(entry);
            entries.clear();
        }
    };
}
// Una malla comparte bordes. Recortar cada triángulo con Canvas aplica alfa
// parcial dos veces sobre el mismo borde y deja ver el fondo entre franjas.
// Aquí el centro de cada píxel se asigna a uno de los dos triángulos exactos.
// No se ensanchan polígonos ni se rellenan huecos de geometría/transparencia.
function cenitalPintarFranja(destino, ancho, alto, origen, puntos, x0, x1) {
    const [a,b,c,d]=puntos, sw=x1-x0, sh=origen.height;
    if (!(sw>0 && sh>0) || !puntos.every(p=>p.every(Number.isFinite))) return;
    const triangulo=(p,q,r)=>{
        const ux=q[0]-p[0],uy=q[1]-p[1],vx=r[0]-p[0],vy=r[1]-p[1],det=ux*vy-uy*vx;
        if (Math.abs(det)<1e-12) return null;
        const borde=(a,b)=>{
            const dx=(b[0]-a[0])*Math.sign(det),dy=(b[1]-a[1])*Math.sign(det);
            return dy<0 || (dy===0 && dx>0);
        };
        return {p,ux,uy,vx,vy,det,edges:[borde(r,p),borde(p,q),borde(q,r)]};
    };
    const primero=triangulo(a,b,d),segundo=triangulo(b,c,d);
    if (!primero || !segundo) return;
    let pesoU=0,pesoV=0;
    const acepta=(peso,incluido)=>peso>1e-10 || (peso>=-1e-10 && incluido);
    const dentro=(tri,x,y)=>{
        const dx=x-tri.p[0],dy=y-tri.p[1];
        const u=(dx*tri.vy-dy*tri.vx)/tri.det,v=(tri.ux*dy-tri.uy*dx)/tri.det;
        // Regla de borde superior/izquierdo: el centro situado exactamente
        // entre dos triángulos/franjas se pinta una sola vez, también con alfa.
        if(!acepta(u,tri.edges[0]) || !acepta(v,tri.edges[1]) || !acepta(1-u-v,tri.edges[2])) return false;
        pesoU=u;pesoV=v;return true;
    };
    const xmin=Math.max(0,Math.ceil(Math.min(...puntos.map(p=>p[0]))-.5));
    const xmax=Math.min(ancho-1,Math.floor(Math.max(...puntos.map(p=>p[0]))-.5));
    const ymin=Math.max(0,Math.ceil(Math.min(...puntos.map(p=>p[1]))-.5));
    const ymax=Math.min(alto-1,Math.floor(Math.max(...puntos.map(p=>p[1]))-.5));
    const src=origen.data, clamp=(v,min,max)=>Math.max(min,Math.min(max,v));
    // Buffers por franja, reutilizados: no crear arrays ni funciones por píxel.
    const indices=[0,0,0,0],pesos=[0,0,0,0];
    for(let y=ymin;y<=ymax;y++) for(let x=xmin;x<=xmax;x++) {
        let u,v;
        if(dentro(primero,x+.5,y+.5)) { u=pesoU;v=pesoV; }
        else {
            if(!dentro(segundo,x+.5,y+.5)) continue;
            u=1-pesoV;v=pesoU+pesoV;
        }
        // Interpolación de la textura original, equivalente al filtrado de
        // drawImage; alfa premultiplicado para conservar recortes transparentes.
        const sx=clamp(x0+u*sw-.5,x0,x1-1),sy=clamp(v*sh-.5,0,sh-1);
        const ix=Math.floor(sx),iy=Math.floor(sy),fx=sx-ix,fy=sy-iy;
        const ix1=Math.min(ix+1,x1-1),iy1=Math.min(iy+1,sh-1);
        indices[0]=(iy*origen.width+ix)*4;pesos[0]=(1-fx)*(1-fy);
        indices[1]=(iy*origen.width+ix1)*4;pesos[1]=fx*(1-fy);
        indices[2]=(iy1*origen.width+ix)*4;pesos[2]=(1-fx)*fy;
        indices[3]=(iy1*origen.width+ix1)*4;pesos[3]=fx*fy;
        let alpha=0,r=0,g=0,blue=0;
        for(let sample=0;sample<4;sample++) {
            const i=indices[sample],weight=pesos[sample];
            const coverage=src[i+3]/255*weight;
            alpha+=coverage;r+=src[i]*coverage;g+=src[i+1]*coverage;blue+=src[i+2]*coverage;
        }
        if(!alpha) continue;
        const i=(y*ancho+x)*4,previous=destino[i+3]/255*(1-alpha),total=alpha+previous;
        destino[i]=(r+destino[i]*previous)/total;
        destino[i+1]=(g+destino[i+1]*previous)/total;
        destino[i+2]=(blue+destino[i+2]*previous)/total;
        destino[i+3]=total*255;
    }
}
function cenitalPixelesImagen(entry) {
    if(!entry.pixels) {
        const canvas=document.createElement('canvas');
        canvas.width=entry.img.naturalWidth;canvas.height=entry.img.naturalHeight;
        const ctx=canvas.getContext('2d',{willReadFrequently:true});
        ctx.drawImage(entry.img,0,0);
        entry.pixels=ctx.getImageData(0,0,canvas.width,canvas.height);
    }
    return entry.pixels;
}
// Un contexto por capa, texturas sólo para las entradas visibles. La cobertura
// nativa asigna el borde compartido una vez; nunca expande la geometría.
function cenitalPlanoUV(points,uv) {
    const [p,q,r]=points,ux=q[0]-p[0],uy=q[1]-p[1],vx=r[0]-p[0],vy=r[1]-p[1],det=ux*vy-uy*vx;
    if(!Number.isFinite(det) || Math.abs(det)<1e-12) return null;
    return [0,1].map(axis=>{
        const du=uv[1][axis]-uv[0][axis],dv=uv[2][axis]-uv[0][axis];
        const a=(du*vy-dv*uy)/det,b=(ux*dv-vx*du)/det;
        return [a,b,uv[0][axis]-a*p[0]-b*p[1]];
    });
}
function cenitalCrearWebGL(onFailure) {
    const canvas=document.createElement('canvas');
    let gl=null,program=null,buffer=null,disposed=false,failed=false;
    const shaders=[],textures=new Map();
    const lost=event=>{ event.preventDefault(); fallo('WebGL perdió el contexto; se usa el modo CPU.'); };
    function release(entry) {
        const cached=textures.get(entry);
        if(cached) { gl.deleteTexture(cached.texture);textures.delete(entry); }
        entry.releaseTexture=null;
    }
    function dispose() {
        if(disposed) return;
        disposed=true;
        canvas.removeEventListener?.('webglcontextlost',lost);
        for(const entry of textures.keys()) release(entry);
        if(gl) {
            if(buffer) gl.deleteBuffer(buffer);
            if(program) gl.deleteProgram(program);
            for(const shader of shaders) gl.deleteShader(shader);
            gl.getExtension('WEBGL_lose_context')?.loseContext();
        }
        canvas.width=canvas.height=1;
    }
    function fallo(reason) {
        if(failed || disposed) return;
        failed=true;dispose();onFailure(reason);
    }
    try {
        gl=canvas.getContext('webgl',{alpha:true,premultipliedAlpha:true,antialias:false,
            depth:false,stencil:false,preserveDrawingBuffer:true});
        if(!gl) throw new Error('WebGL no está disponible; se usa el modo CPU.');
        if(!gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER,gl.HIGH_FLOAT)?.precision)
            throw new Error('WebGL no ofrece precisión suficiente; se usa el modo CPU.');
        const compile=(type,source)=>{
            const shader=gl.createShader(type);shaders.push(shader);
            gl.shaderSource(shader,source);gl.compileShader(shader);
            if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS)) throw new Error('No se pudo preparar WebGL; se usa el modo CPU.');
            return shader;
        };
        const vertex=compile(gl.VERTEX_SHADER,`attribute vec2 a_position;
            attribute vec3 a_source_x;attribute vec3 a_source_y;attribute vec2 a_crop;uniform vec2 u_size;
            varying highp vec3 v_source_x;varying highp vec3 v_source_y;varying highp vec2 v_crop;
            void main(){gl_Position=vec4(a_position.x/u_size.x*2.0-1.0,
                1.0-a_position.y/u_size.y*2.0,0.0,1.0);v_source_x=a_source_x;v_source_y=a_source_y;v_crop=a_crop;}`);
        const fragment=compile(gl.FRAGMENT_SHADER,`precision highp float;
            varying highp vec3 v_source_x;varying highp vec3 v_source_y;varying highp vec2 v_crop;
            uniform sampler2D u_image;uniform float u_half_y;uniform vec2 u_size;
            void main(){vec3 pixel=vec3(gl_FragCoord.x,u_size.y-gl_FragCoord.y,1.0);
                vec2 originalUV=vec2(dot(v_source_x,pixel),dot(v_source_y,pixel));
                vec2 uv=clamp(originalUV,vec2(v_crop.x,u_half_y),vec2(v_crop.y,1.0-u_half_y));
                gl_FragColor=texture2D(u_image,uv);}`);
        program=gl.createProgram();gl.attachShader(program,vertex);gl.attachShader(program,fragment);gl.linkProgram(program);
        if(!gl.getProgramParameter(program,gl.LINK_STATUS)) throw new Error('No se pudo enlazar WebGL; se usa el modo CPU.');
        buffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.useProgram(program);
        for(const [name,length,offset] of [['a_position',2,0],['a_source_x',3,8],['a_source_y',3,20],['a_crop',2,32]]) {
            const attr=gl.getAttribLocation(program,name);gl.enableVertexAttribArray(attr);
            gl.vertexAttribPointer(attr,length,gl.FLOAT,false,40,offset);
        }
        const sizeUniform=gl.getUniformLocation(program,'u_size'),halfY=gl.getUniformLocation(program,'u_half_y');
        gl.uniform1i(gl.getUniformLocation(program,'u_image'),0);
        gl.disable(gl.DEPTH_TEST);gl.disable(gl.CULL_FACE);gl.disable(gl.DITHER);
        gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,true);
        gl.activeTexture(gl.TEXTURE0);
        const maxTexture=gl.getParameter(gl.MAX_TEXTURE_SIZE),maxCanvas=gl.getParameter(gl.MAX_RENDERBUFFER_SIZE);
        canvas.addEventListener('webglcontextlost',lost);
        return {
            canvas,gl,
            get textureCount(){return textures.size;},
            get disposed(){return disposed;},
            begin(width,height) {
                if(disposed) return false;
                if(!(width>0 && height>0 && width<=maxCanvas && height<=maxCanvas)) {
                    fallo('El tamaño del mapa supera el límite WebGL; se usa el modo CPU.');return false;
                }
                if(canvas.width!==width) canvas.width=width;
                if(canvas.height!==height) canvas.height=height;
                gl.viewport(0,0,width,height);gl.uniform2f(sizeUniform,width,height);
                gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);return true;
            },
            draw(entry,strips,extent,size) {
                if(disposed) return false;
                try {
                    let cached=textures.get(entry);
                    const width=entry.img.naturalWidth,height=entry.img.naturalHeight;
                    if(!cached) {
                        if(!(width>0 && height>0 && width<=maxTexture && height<=maxTexture)) throw new Error('textura');
                        const texture=gl.createTexture();
                        cached={texture,vertices:new Float32Array(strips.length*60)};textures.set(entry,cached);
                        entry.releaseTexture=()=>release(entry);
                        gl.bindTexture(gl.TEXTURE_2D,texture);
                        // NPOT admitidas sin mipmaps, con borde y filtro explícitos.
                        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
                        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
                        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
                        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
                        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,entry.img);
                        if(gl.getError()!==gl.NO_ERROR) throw new Error('carga');
                    } else gl.bindTexture(gl.TEXTURE_2D,cached.texture);
                    if(cached.vertices.length!==strips.length*60) cached.vertices=new Float32Array(strips.length*60);
                    const data=cached.vertices;let cursor=0;
                    for(const strip of strips) {
                        const u0=strip.x0/width,u1=strip.x1/width;
                        const left=(strip.x0+.5)/width,right=(strip.x1-.5)/width;
                        const pixels=strip.points.map(p=>[(p[0]-extent[0])*size[0]/(extent[2]-extent[0]),(extent[3]-p[1])*size[1]/(extent[3]-extent[1])]);
                        const uv=[[u0,0],[u1,0],[u1,1],[u0,1]];
                        for(const indices of [[0,1,3],[1,2,3]]) {
                            // El rasterizador puede cuantizar vértices a1/16px.
                            // La UV se evalúa desde el plano afín original en
                            // gl_FragCoord, sin desplazar la textura con esa rejilla.
                            const plane=cenitalPlanoUV(indices.map(i=>pixels[i]),indices.map(i=>uv[i]));
                            if(!plane) continue;
                            for(const index of indices) {
                                data[cursor++]=pixels[index][0];data[cursor++]=pixels[index][1];
                                for(const coefficients of plane)for(const value of coefficients)data[cursor++]=value;
                                data[cursor++]=left;data[cursor++]=right;
                            }
                        }
                    }
                    gl.uniform1f(halfY,.5/height);
                    gl.bufferData(gl.ARRAY_BUFFER,data,gl.STREAM_DRAW);
                    gl.drawArrays(gl.TRIANGLES,0,cursor/10);return true;
                } catch(_) { fallo('No se pudo dibujar con WebGL; se usa el modo CPU.');return false; }
            },
            dispose
        };
    } catch(error) { dispose();onFailure(error.message || 'WebGL no disponible; se usa el modo CPU.');return null; }
}
function addCenitalRaster(generation) {
    let loader,attemptedWebGL=false;
    // Las coordenadas dependen de los datos, no del movimiento del mapa.
    const geometry=CENITAL.frames.map(row=>{
        const mesh=row.mesh?.length?row.mesh:[{quad:row.quad,x0:0,x1:row.width}];
        const projected=mesh.map(s=>({...s,points:s.quad.map(p=>ol.proj.fromLonLat(p))}));
        return {row,projected,bounds:ol.extent.boundingExtent(projected.flatMap(s=>s.points))};
    });
    const source=new ol.source.ImageCanvas({projection:'EPSG:3857',ratio:1,canvasFunction(extent,resolution,pixelRatio,size){
        const empty=()=>{const canvas=document.createElement('canvas');canvas.width=size[0];canvas.height=size[1];return canvas;};
        if (generation!==CENITAL.generation) return empty();
        if (resolution>1.5) { loader.sync([]); return empty(); }
        const visible=geometry.filter(item=>ol.extent.intersects(extent,item.bounds));
        loader.sync(visible.map(item=>item.row));
        const malla=visible.length>0 && visible.every(({row})=>row.mesh?.length);
        if(malla && !attemptedWebGL) {
            attemptedWebGL=true;
            CENITAL.renderer=cenitalCrearWebGL(reason=>{
                CENITAL.renderMode='cpu';CENITAL.renderReason=reason;
                cenitalEstado(CENITAL.statusText,CENITAL.statusTitle);source.changed();
            });
            if(CENITAL.renderer) CENITAL.renderMode='webgl';
        }
        if(malla && CENITAL.renderer?.begin(size[0],size[1])) {
            let success=true;
            for(const {row,projected} of visible) {
                const entry=CENITAL.images.get(row.id);
                if(entry.loaded && !CENITAL.renderer.draw(entry,projected,extent,size)) {success=false;break;}
            }
            if(success) return CENITAL.renderer.canvas;
        }
        const canvas=empty(),ctx=canvas.getContext('2d');
        const raster=malla?ctx.createImageData(canvas.width,canvas.height):null;
        for (const {row,projected} of visible) {
            const entry=CENITAL.images.get(row.id);
            if (!entry.loaded) continue;
            for(const strip of projected) {
            const pixels=strip.points.map(p=>[(p[0]-extent[0])*size[0]/(extent[2]-extent[0]),(extent[3]-p[1])*size[1]/(extent[3]-extent[1])]);
            if(malla) {
                cenitalPintarFranja(raster.data,canvas.width,canvas.height,cenitalPixelesImagen(entry),pixels,strip.x0,strip.x1);
                continue;
            }
            const [a,b,c,d]=pixels, w=strip.x1-strip.x0,h=entry.img.naturalHeight;
            if(!(w>0)) continue;
            // Dos triángulos respetan los cuatro vértices incluso en una curva.
            const draw=(corners,transform)=>{
                ctx.save();ctx.beginPath();ctx.moveTo(...corners[0]);ctx.lineTo(...corners[1]);ctx.lineTo(...corners[2]);ctx.closePath();ctx.clip();
                ctx.transform(...transform);ctx.drawImage(entry.img,strip.x0,0,w,h,0,0,w,h);ctx.restore();
            };
            draw([a,b,d],[(b[0]-a[0])/w,(b[1]-a[1])/w,(d[0]-a[0])/h,(d[1]-a[1])/h,a[0],a[1]]);
            draw([b,c,d],[(c[0]-d[0])/w,(c[1]-d[1])/w,(c[0]-b[0])/h,(c[1]-b[1])/h,b[0]-c[0]+d[0],b[1]-c[1]+d[1]]);
            }
        }
        if(raster) ctx.putImageData(raster,0,0);
        return canvas;
    }});
    loader=cenitalCrearCargaImagenes(generation, ()=>source.changed()); CENITAL.loader=loader;
    CENITAL.raster=new ol.layer.Image({source});CENITAL.raster.setZIndex(89);map.addLayer(CENITAL.raster);
}
// Visor del mosaico entre el vídeo (izquierda) y la ventana de señales
// (derecha), para no taparlos. Sin maquetación (pruebas), no toca nada.
function cenitalColocarVisor(panel) {
    if (typeof colocarPanelesEstudio === 'function') return colocarPanelesEstudio();
    if (!panel || typeof window === 'undefined' || !Number.isFinite(window.innerWidth)) return false;
    const caja = id => {
        const el = document.getElementById(id);
        if (!el || typeof el.getBoundingClientRect !== 'function') return null;
        if (typeof getComputedStyle === 'function' && getComputedStyle(el).display === 'none') return null;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 ? r : null;
    };
    const video = caja('video-player'), senales = caja('signs-window');
    let derecha = 24;
    // La ventana de señales (arriba a la derecha) baja hasta donde cae el visor.
    if (senales && senales.bottom > window.innerHeight - 32 - 440) derecha = Math.max(derecha, window.innerWidth - senales.left + 12);
    const izquierda = video ? video.right + 12 : 360;
    const ancho = Math.max(320, Math.min(1000, window.innerWidth - derecha - izquierda));
    panel.style.right = derecha + 'px';
    panel.style.width = ancho + 'px';
    return true;
}
// Selección explícita por el técnico: un único reloj para vídeo, cursor y
// planta. El seguimiento automático sólo pinta, nunca inicia otra búsqueda.
function selectCenitalFrame(index, options) {
    const row=CENITAL.frames[index];
    if (!row || CENITAL.video!==VIDEO.currentName || !Number.isFinite(row.t)) return false;
    showCenitalFrame(index);
    const located=options?.coordinate && typeof seekVideoAtMapCoordinate==='function'
        && seekVideoAtMapCoordinate(options.coordinate, options.pixel);
    const selected=located || seekStudyVideo(row.t);
    // Un PTS ya presentado no inicia otro seek ni emite seeked/timeupdate.
    // Resolver también aquí el bloque real o su hueco, sin abrir el vídeo.
    if (selected) cenitalSeguirVideo();
    return selected;
}

function showCenitalFrame(index, options) {
    const row=CENITAL.frames[index];
    if (!row || CENITAL.video!==VIDEO.currentName) return;
    const gap=Number.isFinite(options?.gapTime);
    if (!gap) { CENITAL.index=index; CENITAL.time=row.t; }
    CENITAL.gapTime=gap?options.gapTime:null;
    let panel=document.getElementById('cenital-viewer');
    const nuevo=!panel;
    if (!panel) {
        panel=document.createElement('section'); panel.id='cenital-viewer';
        panel.setAttribute('aria-label','Vista cenital');
        panel.style.cssText='position:fixed;right:24px;top:90px;z-index:1100;width:min(360px,90vw);padding:12px;background:var(--bg2);color:var(--text1);border:1px solid var(--borde);border-radius:8px;box-shadow:0 4px 24px rgba(0,0,0,.3)';
        panel.innerHTML='<div class="cenital-heading"><strong>Vista cenital</strong><button type="button" aria-label="Cerrar la vista cenital" id="cenital-close">×</button></div><div id="cenital-time"></div><img id="cenital-image" alt="Firme visto en planta desde el fotograma del vídeo" style="width:100%;max-height:55vh;object-fit:contain;background:var(--bg3)"><div class="cenital-controls"><button class="f-btn secondary" id="cenital-prev">Anterior</button><button class="f-btn secondary" id="cenital-next">Siguiente</button><button class="f-btn secondary" id="cenital-video">Ver en vídeo</button></div>';
        document.body.appendChild(panel);
        const seguimiento=document.createElement('label');
        seguimiento.className='cenital-follow';
        const casilla=document.createElement('input');casilla.type='checkbox';casilla.id='vt-follow';casilla.checked=CENITAL.follow;
        casilla.addEventListener('change',()=>{CENITAL.follow=casilla.checked;});
        seguimiento.append(casilla,document.createTextNode('Seguir vehículo'));
        panel.appendChild(seguimiento);
        // El área flexible acota la imagen por ambos ejes, incluso al redimensionar.
        // object-fit conserva la fotografía completa, sin scroll ni deformación.
        const image=panel.querySelector('#cenital-image'), area=document.createElement('div');
        area.id='cenital-image-area';
        area.style.cssText='flex:1 1 0;min-height:24px;min-width:0;overflow:hidden;background:var(--bg3)';
        image.before(area);area.appendChild(image);
        image.style.cssText='width:100%;height:100%;max-width:100%;max-height:100%;object-fit:contain;display:block';
        if(CENITAL.kind==='mosaic') {
            // Abajo a la derecha, a la derecha del vídeo; si la ficha de firme ocupa
            // ese sitio, arriba (las dos se leen a la vez).
            panel.style.width='min(1000px,calc(100vw - 360px))';
            if (document.getElementById('firme-tramo-viewer')) { panel.style.top='96px'; panel.style.bottom='auto'; }
            else { panel.style.top='auto'; panel.style.bottom='32px'; }
            cenitalColocarVisor(panel);
            image.style.cursor='crosshair';
            image.title='Pulse sobre el firme para elegir su instante';
            image.onclick=event=>{
                if (CENITAL.gapTime!==null) return;
                const current=CENITAL.frames[CENITAL.index],rect=image.getBoundingClientRect();
                const scale=Math.min(rect.width/image.naturalWidth,rect.height/image.naturalHeight);
                if (!(scale>0) || !Number.isFinite(scale)) return;
                // Descontar las bandas vacías de object-fit antes de buscar la franja.
                const x=(event.clientX-rect.left-(rect.width-image.naturalWidth*scale)/2)/scale;
                const y=(event.clientY-rect.top-(rect.height-image.naturalHeight*scale)/2)/scale;
                if (x<0 || y<0 || x>=image.naturalWidth || y>=image.naturalHeight) return;
                // Franja más cercana al punto pulsado (por su centro de cámara si lo trae; si no, por x).
                let best=null;
                for (const s of current.strips||[]) {
                    const d=Number.isFinite(s.cx)?Math.hypot(x-s.cx,y-(s.cy??y)):(x>=s.x0&&x<s.x1?0:Math.min(Math.abs(x-s.x0),Math.abs(x-s.x1)));
                    if(!best||d<best.d) best={d,s};
                }
                if(best && Number.isFinite(best.s.t)) {
                    CENITAL.time=best.s.t;
                    seekStudyVideo(best.s.t);
                }
            };
        }
        panel.querySelector('#cenital-close').onclick=()=>{CENITAL.imageGeneration++;panel.remove();};
        panel.querySelector('#cenital-prev').onclick=()=>selectCenitalFrame(cenitalIndiceManual(-1));
        panel.querySelector('#cenital-next').onclick=()=>selectCenitalFrame(cenitalIndiceManual(1));
        panel.querySelector('#cenital-video').onclick=()=>{
            const current=CENITAL.frames[CENITAL.index];
            if (CENITAL.gapTime===null && current && CENITAL.video===VIDEO.currentName) {toggleStudyVideo(true);seekStudyVideo(CENITAL.time);}
        };
    }
    // Instante, p.k. del vehículo (eje con p.k., a ≤ 150 m) y posición en la serie.
    let pk='';
    try { if (typeof pkLabel==='function' && Number.isFinite(row.lon) && Number.isFinite(row.lat)) pk=pkLabel(ol.proj.fromLonLat([row.lon,row.lat])) || ''; } catch (_) { pk=''; }
    panel.querySelector('#cenital-time').textContent=(pk?pk+' · ':'')+'Imagen '+(index+1)+' de '+CENITAL.frames.length;
    const img=panel.querySelector('#cenital-image');
    const imageGeneration=++CENITAL.imageGeneration, generation=CENITAL.generation, video=CENITAL.video;
    img.onerror=null; img.onload=null;
    img.removeAttribute('src'); img.hidden=true; img.style.display='none';
    if (gap) {
        panel.querySelector('#cenital-time').textContent='Sin imagen cenital para este instante';
    } else {
        const vigente=()=>imageGeneration===CENITAL.imageGeneration && generation===CENITAL.generation && video===VIDEO.currentName &&
            document.getElementById('cenital-viewer')===panel && CENITAL.gapTime===null;
        img.onload=()=>{if (vigente()) {img.hidden=false;img.style.display='block';}};
        img.onerror=()=>{
            if (!vigente()) return;
            img.hidden=true;img.style.display='none';
            panel.querySelector('#cenital-time').textContent='Imagen no disponible';
        };
        img.src=row.url;
    }
    panel.querySelector('#cenital-video').disabled=gap;
    const previous=cenitalIndiceManual(-1), next=cenitalIndiceManual(1);
    panel.querySelector('#cenital-prev').disabled=previous<0 || previous>=CENITAL.frames.length;
    panel.querySelector('#cenital-next').disabled=next<0 || next>=CENITAL.frames.length;
    // La imagen ocupa el espacio restante; navegación y seguimiento siguen visibles.
    panel.style.display='flex';panel.style.flexDirection='column';panel.style.gap='4px';panel.style.overflow='hidden';
    for (const hijo of panel.children) hijo.style.flexShrink='0';
    const tira=img.parentElement;
    tira.style.flex='1 1 0';tira.style.minHeight='24px';tira.style.minWidth='0';
    if (nuevo) cenitalColocarVisor(panel);
}
