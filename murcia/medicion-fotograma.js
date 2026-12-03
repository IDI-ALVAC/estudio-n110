'use strict';

let medicionFotogramaActiva = null;

function cerrarMedicionFotograma() {
    const sesion = medicionFotogramaActiva;
    medicionFotogramaActiva = null;
    if (!sesion) return;
    sesion.peticion?.abort();
    sesion.observadorTamano?.disconnect();
    sesion.dialogo.close();
    sesion.dialogo.remove();
}

function medicionFotogramaVigente(sesion) {
    return medicionFotogramaActiva === sesion && VIDEO.currentName === sesion.video
        && VIDEO.loadGeneration === sesion.generacion;
}

function verticesMedicion(mesh) {
    const bytes = value => Uint8Array.from(atob(value), c => c.charCodeAt(0)).buffer;
    const pos = new Float32Array(bytes(mesh.positionsBase64));
    const uv = new Float32Array(bytes(mesh.uvBase64));
    const caras = mesh.indexType === 'uint16' ? new Uint16Array(bytes(mesh.indicesBase64))
        : new Uint32Array(bytes(mesh.indicesBase64));
    const puntos = new Map();
    const m = mesh.c2w;
    for (const id of caras) {
        if (puntos.has(id)) continue;
        const xyz = Array.from(pos.subarray(3*id, 3*id+3));
        const profundidad = (xyz[0]-m[3])*m[2] + (xyz[1]-m[7])*m[6] + (xyz[2]-m[11])*m[10];
        // El JPEG muestra píxeles completos. UV identifica los centros de las muestras de profundidad.
        const x = (uv[2*id]*(mesh.depthWidth-1)+0.5)/mesh.depthWidth;
        const y = ((1-uv[2*id+1])*(mesh.depthHeight-1)+0.5)/mesh.depthHeight;
        puntos.set(id, {id, xy:[x,y], xyz, profundidad});
    }
    return {puntos, caras};
}

function verticeCercanoMedicion(modelo, xy, ancho, alto, radio=10) {
    // Radio en píxeles del JPEG original, independiente del zoom del navegador.
    let distancia = radio, seleccionado = null;
    for (const p of modelo.puntos.values()) {
        const d = Math.hypot((p.xy[0]-xy[0])*ancho, (p.xy[1]-xy[1])*alto);
        if (d < distancia || (d === distancia && seleccionado && p.profundidad < seleccionado.profundidad)) {
            distancia = d;
            seleccionado = p;
        }
    }
    return seleccionado;
}

function producto2D(a, b, c) {
    return (b[0]-a[0])*(c[1]-a[1]) - (b[1]-a[1])*(c[0]-a[0]);
}

function areaFirmadaMedicion(poligono) {
    let doble = 0;
    for (let i=1; i+1<poligono.length; i++) doble += producto2D(poligono[0],poligono[i],poligono[i+1]);
    return doble/2;
}

function bordeMedicionSimple(puntos) {
    const enSegmento = (a,b,c) => Math.abs(producto2D(a,b,c)) < 1e-12
        && (c[0]-a[0])*(c[0]-b[0])+(c[1]-a[1])*(c[1]-b[1]) <= 1e-12;
    const n = puntos.length;
    for (let i=0; i<n; i++) {
        const a=puntos[i], b=puntos[(i+1)%n];
        for (let j=i+2; j<n; j++) {
            if (i===0 && j===n-1) continue;
            const c=puntos[j], d=puntos[(j+1)%n];
            if (enSegmento(a,b,c) || enSegmento(a,b,d) || enSegmento(c,d,a) || enSegmento(c,d,b)
                || (producto2D(a,b,c)*producto2D(a,b,d)<0 && producto2D(c,d,a)*producto2D(c,d,b)<0)) return false;
        }
    }
    return Math.abs(areaFirmadaMedicion(puntos)) > 1e-12;
}

// Recorta el contorno dibujado a cada cara existente, levanta los cortes a
// su plano con corrección de perspectiva y suma las áreas de la malla.
function superficieMedicion(modelo, puntos) {
    const contorno = puntos.map(p => p.xy);
    if (!bordeMedicionSimple(contorno)) return {error:'El contorno se cruza o carece de superficie.'};
    const xs=contorno.map(p=>p[0]), ys=contorno.map(p=>p[1]);
    const xmin=Math.min(...xs), xmax=Math.max(...xs), ymin=Math.min(...ys), ymax=Math.max(...ys);
    let cubierta=0, superficie=0;
    for (let i=0; i<modelo.caras.length; i+=3) {
        const trio = Array.from(modelo.caras.subarray(i,i+3), id => modelo.puntos.get(id));
        const [a,b,c]=trio.map(p=>p.xy);
        if (Math.max(a[0],b[0],c[0])<=xmin || Math.min(a[0],b[0],c[0])>=xmax ||
                Math.max(a[1],b[1],c[1])<=ymin || Math.min(a[1],b[1],c[1])>=ymax) continue;
        const det=producto2D(a,b,c);
        if (Math.abs(det)<1e-14) continue;
        let recorte=contorno;
        for (const [p,q] of [[a,b],[b,c],[c,a]]) {
            if (!recorte.length) break;
            const entrada=recorte; recorte=[];
            let previo=entrada.at(-1), previoD=producto2D(p,q,previo)*Math.sign(det);
            for (const actual of entrada) {
                const d=producto2D(p,q,actual)*Math.sign(det);
                if ((d>=0)!==(previoD>=0)) {
                    const t=previoD/(previoD-d);
                    recorte.push(previo.map((v,k)=>v+t*(actual[k]-v)));
                }
                if (d>=0) recorte.push(actual);
                previo=actual; previoD=d;
            }
        }
        const parte=Math.abs(areaFirmadaMedicion(recorte));
        if (parte<=1e-16) continue;
        cubierta+=parte;
        const proporcion = recorte.map(p=>{
            const pesos=[producto2D(b,c,p),producto2D(c,a,p),producto2D(a,b,p)]
                .map((v,k)=>v/(det*trio[k].profundidad));
            const suma=pesos[0]+pesos[1]+pesos[2];
            return [pesos[1]/suma,pesos[2]/suma];
        });
        const u=trio[1].xyz.map((v,k)=>v-trio[0].xyz[k]), v=trio[2].xyz.map((x,k)=>x-trio[0].xyz[k]);
        superficie+=Math.abs(areaFirmadaMedicion(proporcion))*Math.hypot(
            u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]);
    }
    const cobertura=cubierta/Math.abs(areaFirmadaMedicion(contorno));
    return Math.abs(cobertura-1)<1e-7 ? {superficie} : {cobertura};
}

const formatoMedicion = n => n.toLocaleString('es-ES', {maximumFractionDigits:2});

async function consultarMedicionFotograma(sesion, params) {
    sesion.peticion?.abort();
    const controlador = new AbortController();
    sesion.peticion = controlador;
    const query = new URLSearchParams({file: sesion.video, ...params});
    try {
        const respuesta = await apiFetch('/api/medicion-fotograma?' + query, {signal: controlador.signal});
        const datos = await respuesta.json();
        if (!medicionFotogramaVigente(sesion) || sesion.peticion !== controlador) return null;
        if (!respuesta.ok && datos?.status !== 'unavailable') throw new Error('Consulta no disponible');
        return datos;
    } catch (error) {
        if (controlador.signal.aborted || !medicionFotogramaVigente(sesion)) return null;
        return {status: 'unavailable', message: 'No se pudo consultar la superficie 3D.'};
    }
}

function dibujarMedicionFotograma(sesion) {
    const {canvas, marco, puntos, cursor} = sesion;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const {width, height} = canvas;
    const escala = Math.max(1, width / Math.max(1, marco.clientWidth));
    ctx.clearRect(0, 0, width, height);
    if (sesion.verVertices.checked && sesion.capaVertices) ctx.drawImage(sesion.capaVertices,0,0);
    if (puntos.length >= 2) {
        ctx.beginPath();
        puntos.forEach(({xy:[x,y]}, i) => i ? ctx.lineTo(x*width,y*height) : ctx.moveTo(x*width,y*height));
        if (sesion.cerrado) ctx.closePath();
        ctx.lineWidth = 5 * escala;
        ctx.strokeStyle = '#17232e';
        ctx.stroke();
        ctx.lineWidth = 2 * escala;
        ctx.strokeStyle = '#ffce39';
        ctx.stroke();
    }
    puntos.forEach(({xy:[x, y]}, i) => {
        ctx.beginPath();
        ctx.arc(x * width, y * height, 5 * escala, 0, 2 * Math.PI);
        ctx.fillStyle = '#ffce39';
        ctx.fill();
        ctx.lineWidth = 2 * escala;
        ctx.strokeStyle = '#17232e';
        ctx.stroke();
        ctx.font = 'bold ' + 13*escala + 'px sans-serif';
        const label=String(i+1);
        ctx.strokeText(label,x*width+6*escala,y*height-5*escala);
        ctx.fillText(label,x*width+6*escala,y*height-5*escala);
    });
    if (cursor) {
        const x = cursor[0] * width, y = cursor[1] * height;
        ctx.beginPath();
        ctx.moveTo(x - 8 * escala, y);
        ctx.lineTo(x + 8 * escala, y);
        ctx.moveTo(x, y - 8 * escala);
        ctx.lineTo(x, y + 8 * escala);
        ctx.lineWidth = 4 * escala;
        ctx.strokeStyle = '#17232e';
        ctx.stroke();
        ctx.lineWidth = 2 * escala;
        ctx.strokeStyle = '#fff';
        ctx.stroke();
    }
    if (sesion.sugerido) {
        const [x,y]=sesion.sugerido.xy;
        ctx.beginPath();
        ctx.arc(x*width,y*height,7*escala,0,2*Math.PI);
        ctx.lineWidth=2*escala;
        ctx.strokeStyle='#42faff'; ctx.stroke();
    }
}

function puntoEnFotograma(evento, rect) {
    if (!rect.width || !rect.height) return null;
    const xy = [(evento.clientX - rect.left) / rect.width, (evento.clientY - rect.top) / rect.height];
    return xy.every(v => v >= 0 && v <= 1) ? xy : null;
}

function mostrarLupaMedicion(sesion, xy, rect) {
    const {lupa, imagen, canvas} = sesion;
    if (!xy || !rect.width || !rect.height || !sesion.fotograma || sesion.cerrado) {
        lupa.hidden = true;
        return;
    }
    // La retícula señala el mismo vértice que se aceptaría al pulsar en este lugar.
    const vertice = verticeCercanoMedicion(sesion.modelo, xy, canvas.width, canvas.height);
    const [x, y] = vertice?.xy || xy;
    const lado = Math.min(128, rect.width / 2, rect.height / 2);
    const situar = (p, max) => Math.max(0, Math.min(max - lado, p + lado + 12 <= max ? p + 12 : p - lado - 12));
    lupa.style.left = situar(xy[0] * rect.width, rect.width) + 'px';
    lupa.style.top = situar(xy[1] * rect.height, rect.height) + 'px';
    lupa.style.width = lado + 'px';
    lupa.style.height = lado + 'px';
    const resolucion = Math.max(1, Math.round(lado * (window.devicePixelRatio || 1)));
    if (lupa.width !== resolucion || lupa.height !== resolucion) lupa.width = lupa.height = resolucion;
    const ctx = lupa.getContext('2d');
    const mitad = lado / 2;
    ctx.setTransform(resolucion / lado, 0, 0, resolucion / lado, 0, 0);
    ctx.fillStyle = '#17232e';
    ctx.fillRect(0, 0, lado, lado);
    const destino = [mitad - x * rect.width * 3, mitad - y * rect.height * 3, rect.width * 3, rect.height * 3];
    ctx.drawImage(imagen, ...destino);
    if (sesion.verVertices.checked && sesion.capaVertices) ctx.drawImage(sesion.capaVertices, ...destino);
    ctx.beginPath();
    ctx.arc(mitad, mitad, 4, 0, 2 * Math.PI);
    for (const [dx, dy] of [[-1,0],[1,0],[0,-1],[0,1]]) {
        ctx.moveTo(mitad + dx*6, mitad + dy*6);
        ctx.lineTo(mitad + dx*13, mitad + dy*13);
    }
    ctx.strokeStyle = '#17232e'; ctx.lineWidth = 3.5; ctx.stroke();
    ctx.strokeStyle = vertice ? '#65f5ff' : '#fff'; ctx.lineWidth = 1.5; ctx.stroke();
    lupa.hidden = false;
}

function reiniciarPuntosMedicion(sesion) {
    sesion.peticion?.abort();
    sesion.puntos = [];
    sesion.cerrado = false;
    sesion.sugerido = null;
    sesion.aceptar.hidden = true;
    sesion.finalizar.disabled = true;
    sesion.lista.replaceChildren();
    sesion.cursor = null;
    sesion.lupa.hidden = true;
    sesion.borrar.disabled = true;
    dibujarMedicionFotograma(sesion);
}

function registrarTramoMedicion(sesion,p,esCierre) {
    const {puntos,lista}=sesion, previo=puntos.at(-1);
    const li=document.createElement('li');
    let linea=(esCierre?'Cierre en el punto 1':'Punto '+(puntos.length+1))+' · vértice '+p.id;
    if (previo) {
        const tramo=Math.hypot(...p.xyz.map((v,k)=>v-previo.xyz[k]));
        sesion.longitud+=tramo;
        linea+=' · tramo '+formatoMedicion(tramo)+' m · acumulada '+formatoMedicion(sesion.longitud)
            +' m · desnivel '+formatoMedicion(p.xyz[2]-previo.xyz[2])+' m';
    }
    li.textContent=linea+' · ENU (m) '+p.xyz.map(formatoMedicion).join(' / ');
    lista.append(li);
}

function cerrarPoligonoMedicion(sesion) {
    if (!medicionFotogramaVigente(sesion) || sesion.cerrado || sesion.puntos.length<3) return;
    const r=superficieMedicion(sesion.modelo,sesion.puntos);
    if (r.error) { sesion.estado.textContent=r.error; return; }
    registrarTramoMedicion(sesion,sesion.puntos[0],true);
    sesion.cerrado=true; sesion.finalizar.disabled=true;
    sesion.lupa.hidden=true;
    sesion.estado.textContent='Perímetro 3D estimado '+formatoMedicion(sesion.longitud)+' m. '+
        (Number.isFinite(r.superficie) ? 'Superficie de la malla ≈ '+formatoMedicion(r.superficie)+' m².'
        : 'Superficie total sin medir. Cobertura de la malla '+formatoMedicion(100*r.cobertura)+' %.');
    dibujarMedicionFotograma(sesion);
}

function seleccionarPuntoMedicion(sesion, xy) {
    if (!medicionFotogramaVigente(sesion) || !sesion.fotograma || sesion.cerrado) return;
    const p=verticeCercanoMedicion(sesion.modelo,xy,sesion.canvas.width,sesion.canvas.height);
    sesion.sugerido=null;
    sesion.aceptar.hidden=true;
    if (!p) {
        sesion.sugerido=verticeCercanoMedicion(sesion.modelo,xy,sesion.canvas.width,sesion.canvas.height,24);
        sesion.cursor=xy;
        sesion.aceptar.hidden=!sesion.sugerido;
        if (sesion.sugerido) {
            const d=Math.hypot((sesion.sugerido.xy[0]-xy[0])*sesion.canvas.width,(sesion.sugerido.xy[1]-xy[1])*sesion.canvas.height);
            sesion.estado.textContent='El vértice '+sesion.sugerido.id+' está a '+formatoMedicion(d)+' píxeles del clic (círculo azul). Comprueba que sigue sobre el objeto antes de usarlo.';
        } else sesion.estado.textContent='Sin vértice próximo al clic. Activa «Ver puntos disponibles» para localizar el objeto.';
        dibujarMedicionFotograma(sesion);
        return;
    }
    if (sesion.puntos.length>=3 && sesion.puntos[0].id===p.id) { cerrarPoligonoMedicion(sesion); return; }
    if (sesion.puntos.some(q=>q.id===p.id)) { sesion.estado.textContent='Este vértice ya forma parte de la polilínea.'; return; }
    if (!sesion.puntos.length) sesion.longitud=0;
    registrarTramoMedicion(sesion,p,false);
    sesion.puntos.push(p);
    sesion.cursor=p.xy;
    sesion.finalizar.disabled=sesion.puntos.length<3;
    sesion.borrar.disabled=false;
    sesion.estado.textContent=sesion.puntos.length===1 ? 'Marca el siguiente vértice del modelo.'
        : 'Distancia estimada sobre la malla ≈ '+formatoMedicion(sesion.longitud)+' m';
    dibujarMedicionFotograma(sesion);
}

async function cargarImagenMedicion(sesion) {
    const frame = Number(sesion.instante.value);
    sesion.fotograma = null;
    sesion.marco.hidden = true;
    reiniciarPuntosMedicion(sesion);
    sesion.estado.textContent = 'Cargando fotograma…';
    const r = await consultarMedicionFotograma(sesion, {frame});
    if (!r) return;
    const imagen = r.frame;
    if (r.status !== 'available' || r.asset_sha256 !== sesion.sha || imagen?.source_frame !== frame
            || !imagen.image?.startsWith('data:image/jpeg;base64,')) {
        sesion.estado.textContent = r.message || 'No se encontró la imagen vinculada a este instante.';
        return;
    }
    const peticion = sesion.peticion;
    sesion.imagen.src = imagen.image;
    try {
        await sesion.imagen.decode();
    } catch {
        if (medicionFotogramaVigente(sesion) && sesion.peticion === peticion) {
            sesion.estado.textContent = 'No se pudo mostrar la imagen del fotograma.';
        }
        return;
    }
    if (!medicionFotogramaVigente(sesion) || sesion.peticion !== peticion) return;
    if (sesion.imagen.naturalWidth !== imagen.width || sesion.imagen.naturalHeight !== imagen.height) {
        sesion.estado.textContent = 'La imagen no coincide con el encuadre de la medición.';
        return;
    }
    sesion.canvas.width = imagen.width;
    sesion.canvas.height = imagen.height;
    try {
        sesion.modelo=verticesMedicion(imagen.mesh);
        const capa=document.createElement('canvas');
        capa.width=imagen.width; capa.height=imagen.height;
        const ctx=capa.getContext('2d');
        ctx.fillStyle='#50f8ff';
        for (const {xy:[x,y]} of sesion.modelo.puntos.values()) ctx.fillRect(x*capa.width-1,y*capa.height-1,2,2);
        sesion.capaVertices=capa;
    } catch {
        sesion.estado.textContent='Los vértices de este fotograma no están disponibles.';
        return;
    }
    sesion.marco.style.setProperty('--medicion-proporcion', imagen.width / imagen.height);
    sesion.marco.hidden = false;
    sesion.fotograma = imagen;
    sesion.estado.textContent = 'Marca el primer punto sobre la imagen.';
    dibujarMedicionFotograma(sesion);
}

function crearDialogoMedicion(video, generacion) {
    const dialogo = document.createElement('dialog');
    dialogo.id = 'medicion-fotograma';
    dialogo.setAttribute('aria-labelledby', 'medicion-fotograma-titulo');
    dialogo.innerHTML = `
        <style>
            #medicion-fotograma { box-sizing:border-box; width:min(960px, calc(100vw - 24px));
                max-height:calc(100dvh - 24px); padding:16px 20px; background:var(--bg1,#fff);
                color:var(--text0,#1a2733); border:1px solid var(--bg3,#c9d2db); border-radius:10px;
                box-shadow:0 10px 40px rgb(0 0 0 / 24%); overflow:auto; }
            #medicion-fotograma::backdrop { background:rgb(12 21 29 / 64%); }
            #medicion-fotograma [hidden] { display:none !important; }
            #medicion-fotograma header, #medicion-fotograma .medicion-controles { display:flex;
                align-items:center; gap:12px; justify-content:space-between; flex-wrap:wrap; }
            #medicion-fotograma h2 { font-size:18px; margin:0; }
            #medicion-fotograma button, #medicion-fotograma select { padding:6px 9px;
                font:inherit; color:inherit; background:var(--bg2,#f0f5fa);
                border:1px solid var(--bg3,#c9d2db); border-radius:5px; }
            #medicion-fotograma button:enabled { cursor:pointer; }
            #medicion-fotograma button:disabled { opacity:.5; }
            #medicion-fotograma-instante { margin-left:6px; }
            #medicion-fotograma .medicion-controles { margin:10px 0; }
            #medicion-fotograma-marco { position:relative;
                width:min(100%, calc(62dvh * var(--medicion-proporcion,1.7778)));
                margin:0 auto; cursor:crosshair; }
            #medicion-fotograma-marco:focus-visible { outline:3px solid var(--accent,#1995dc); }
            #medicion-fotograma-marco img { display:block; width:100%; height:auto; user-select:none; }
            #medicion-fotograma-marco canvas { position:absolute; pointer-events:none; }
            #medicion-fotograma-trazo { inset:0; width:100%; height:100%; }
            #medicion-fotograma-lupa { border-radius:50%; outline:2px solid white;
                box-shadow:0 2px 8px #15273db3; }
            #medicion-fotograma-estado { display:block; font-weight:650; margin:12px 0 6px; }
            #medicion-fotograma-aviso { display:block; color:var(--text1,#3a4f63); }
            #medicion-fotograma details { font-size:12px; }
            #medicion-fotograma summary { cursor:pointer; }
            #medicion-fotograma-detalle:not([open]) > :not(summary) { display:none; }
        </style>
        <header>
            <h2 id="medicion-fotograma-titulo">Medir sobre un fotograma</h2>
            <button type="button" id="medicion-fotograma-cerrar">Cerrar</button>
        </header>
        <div class="medicion-controles" hidden>
            <label>Instante nominal del fotograma<select id="medicion-fotograma-instante"></select></label>
            <label><input type="checkbox" id="medicion-fotograma-vertices"> Ver puntos disponibles</label>
            <button type="button" id="medicion-fotograma-aceptar" hidden>Usar vértice indicado</button>
            <button type="button" id="medicion-fotograma-finalizar" disabled>Cerrar polígono</button>
            <button type="button" id="medicion-fotograma-limpiar" disabled>Borrar puntos</button>
        </div>
        <div id="medicion-fotograma-marco" tabindex="0" role="group" aria-label="Superficie de medición"
                aria-describedby="medicion-fotograma-teclado" hidden>
            <img alt="Fotograma del vídeo con superficie 3D preparada" draggable="false">
            <canvas id="medicion-fotograma-trazo" aria-hidden="true"></canvas>
            <canvas id="medicion-fotograma-lupa" aria-hidden="true" hidden></canvas>
        </div>
        <span id="medicion-fotograma-teclado" hidden>Usa las flechas para mover el cursor e Intro o Espacio para marcar un punto.</span>
        <output id="medicion-fotograma-estado" aria-live="polite">Consultando los fotogramas disponibles…</output>
        <details id="medicion-fotograma-detalle" hidden><summary>Detalles de la medición</summary>
            <ol id="medicion-fotograma-tramos"></ol>
            <small id="medicion-fotograma-aviso"></small>
            <p>La distancia une los vértices elegidos. El ancho de carril requiere una sección perpendicular a la traza.
                Para estimar una altura, consulta el desnivel entre la base y el extremo.</p>
        </details>`;
    document.body.append(dialogo);
    const coger = id => dialogo.querySelector('#medicion-fotograma-' + id);
    const sesion = {video, generacion, dialogo, instante: coger('instante'), marco: coger('marco'),
        imagen: dialogo.querySelector('img'), canvas: coger('trazo'), lupa: coger('lupa'),
        estado: coger('estado'), aviso: coger('aviso'), borrar: coger('limpiar'), finalizar: coger('finalizar'),
        aceptar:coger('aceptar'), verVertices:coger('vertices'), lista:coger('tramos'), puntos: [], cursor: null};
    sesion.aceptar.addEventListener('click',()=>{
        if (sesion.sugerido) seleccionarPuntoMedicion(sesion,sesion.sugerido.xy);
    });
    sesion.verVertices.addEventListener('change',()=>dibujarMedicionFotograma(sesion));
    sesion.finalizar.addEventListener('click',()=>cerrarPoligonoMedicion(sesion));
    coger('cerrar').addEventListener('click', cerrarMedicionFotograma);
    dialogo.addEventListener('cancel', event => {
        event.preventDefault();
        cerrarMedicionFotograma();
    });
    sesion.instante.addEventListener('change', () => cargarImagenMedicion(sesion));
    sesion.borrar.addEventListener('click', () => {
        reiniciarPuntosMedicion(sesion);
        sesion.estado.textContent = 'Elige el primer vértice sobre el objeto.';
    });
    sesion.marco.addEventListener('click', event => {
        const rect = sesion.imagen.getBoundingClientRect();
        const punto = puntoEnFotograma(event, rect);
        if (punto) seleccionarPuntoMedicion(sesion, punto);
    });
    sesion.marco.addEventListener('pointermove', event => {
        if (event.pointerType === 'touch') return;
        const rect = sesion.imagen.getBoundingClientRect();
        mostrarLupaMedicion(sesion, puntoEnFotograma(event, rect), rect);
    });
    sesion.marco.addEventListener('pointerleave', () => { sesion.lupa.hidden = true; });
    dialogo.addEventListener('scroll', () => { sesion.lupa.hidden = true; });
    sesion.observadorTamano = new ResizeObserver(() => { sesion.lupa.hidden = true; });
    sesion.observadorTamano.observe(sesion.imagen);
    sesion.marco.addEventListener('keydown', event => {
        const direccion = {ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1]};
        if (direccion[event.key]) {
            event.preventDefault();
            const avance = event.shiftKey ? 0.05 : 0.005;
            const origen = sesion.cursor || [0.5, 0.5];
            sesion.cursor = origen.map((v, i) => Math.max(0, Math.min(1, v + direccion[event.key][i] * avance)));
            dibujarMedicionFotograma(sesion);
            mostrarLupaMedicion(sesion, sesion.cursor, sesion.imagen.getBoundingClientRect());
        } else if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            seleccionarPuntoMedicion(sesion, sesion.cursor || [0.5, 0.5]);
        }
    });
    sesion.marco.addEventListener('blur', () => { sesion.lupa.hidden = true; });
    return sesion;
}

async function abrirMedicionFotograma() {
    const video = VIDEO.currentName;
    if (!video) return;
    const actual = Number.isFinite(VIDEO.el?.currentTime) ? VIDEO.el.currentTime : 0;
    VIDEO.el?.pause();
    cerrarMedicionFotograma();
    const sesion = crearDialogoMedicion(video, VIDEO.loadGeneration);
    medicionFotogramaActiva = sesion;
    sesion.dialogo.showModal();
    const r = await consultarMedicionFotograma(sesion, {});
    if (!r) return;
    if (r.status !== 'available' || !Array.isArray(r.frames) || !r.frames.length) {
        sesion.estado.textContent = r.message || 'El vídeo no tiene fotogramas con superficie 3D disponible.';
        return;
    }
    sesion.sha = r.asset_sha256;
    sesion.aviso.textContent = r.warning;
    sesion.dialogo.querySelector('#medicion-fotograma-detalle').hidden = false;
    const ns = new Intl.NumberFormat('es-ES', {maximumFractionDigits: 2});
    let cercano = r.frames[0];
    for (const frame of r.frames) {
        const opcion = document.createElement('option');
        opcion.value = String(frame.source_frame);
        opcion.textContent = `${ns.format(frame.time_s)} s · fotograma ${frame.source_frame}`;
        sesion.instante.append(opcion);
        if (Math.abs(frame.time_s - actual) < Math.abs(cercano.time_s - actual)) cercano = frame;
    }
    sesion.instante.value = String(cercano.source_frame);
    sesion.dialogo.querySelector('.medicion-controles').hidden = false;
    await cargarImagenMedicion(sesion);
}
