/* Gemelo de traza WGS84. Canvas 2D; cada tramo mantiene sus propias estaciones. */
(() => {
    'use strict';
    const instancias = new WeakMap();
    const finito = Number.isFinite;
    const rad = Math.PI / 180;
    const formato = (n, dec = 0) => n.toLocaleString('es-ES', {maximumFractionDigits:dec});
    const limitar = (n, min, max) => Math.min(max, Math.max(min, n));
    const deltaLon = grados => ((grados + 540) % 360) - 180;
    // Radios de curvatura del elipsoide WGS84 para diferencias geográficas locales.
    function escala(lat) {
        const k = 1 - 0.0066943799901413165 * Math.sin(lat * rad) ** 2;
        return [111319.49079327358 * Math.cos(lat * rad) / Math.sqrt(k),
            110574.27582159436 / k ** 1.5];
    }
    function inferior(lista, valor, clave) {
        let a = 0, b = lista.length;
        while (a < b) {
            const m = (a + b) >>> 1;
            if (lista[m][clave] < valor) a = m + 1;
            else b = m;
        }
        return a;
    }
    // Cuadrícula geográfica de centros de muestra, ordenada desde el noroeste.
    // La suma acumulada de ausencias impide tapar huecos al reducir el detalle.
    function prepararSuperficie(datos, origen) {
        if (datos?.version !== 1 || !datos.fuente || !Array.isArray(datos.teselas)) throw Error('Formato de terreno desconocido');
        const [mx,my] = escala(origen.lat);
        const teselas = datos.teselas.map(t => {
            const {filas:n,columnas:m} = t;
            if (!Number.isInteger(n) || !Number.isInteger(m) || n<2 || m<2 || t.z?.length!==m*n ||
                ![t.oeste,t.este,t.norte,t.sur].every(finito) || !(t.este>t.oeste && t.norte>t.sur)) throw Error('Cuadrícula de terreno inválida');
            const dx=(t.este-t.oeste)*mx/(m-1), dy=(t.norte-t.sur)*my/(n-1);
            const x0=deltaLon(t.oeste-origen.lon)*mx, y0=(t.norte-origen.lat)*my;
            let minZ=Infinity,maxZ=-Infinity;
            const huecos=new Uint32Array((m+1)*(n+1));
            for(let f=0;f<n;f++){
                let faltan=0;
                for(let c=0;c<m;c++){
                    const h=t.z[f*m+c];
                    if(finito(h)){minZ=Math.min(minZ,h);maxZ=Math.max(maxZ,h);}else faltan++;
                    huecos[(f+1)*(m+1)+c+1]=huecos[f*(m+1)+c+1]+faltan;
                }
            }
            const completa=(f,c,F,C)=>huecos[(F+1)*(m+1)+C+1]-huecos[f*(m+1)+C+1]-
                huecos[(F+1)*(m+1)+c]+huecos[f*(m+1)+c]===0;
            const jpeg=t.fuenteOrto && typeof t.textura==='string' && t.textura.startsWith('data:image/jpeg;base64,')?t.textura:null;
            return {n,m,dx,dy,x0,y0,minZ,maxZ,h:t.z,color:t.fuenteOrto && t.rgb?.length===n*m?t.rgb:null,jpeg,completa};
        }).filter(t=>finito(t.minZ));
        if(!teselas.length) throw Error('Sin muestras de elevación');
        return {fuente:datos.fuente,teselas};
    }

    async function leerSuperficie(url, urlTexturas, signal) {
        const respuesta=await fetch(url,{signal});
        if(!respuesta.ok)throw Error('HTTP '+respuesta.status);
        if(!urlTexturas)return respuesta.json();
        const bytes=await respuesta.arrayBuffer();
        const datos=JSON.parse(new TextDecoder().decode(bytes));
        try {
            const r=await fetch(urlTexturas,{signal});
            if(!r.ok)throw Error('ortofoto detallada no disponible');
            const atlas=await r.json();
            const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
            const firma=Array.from(digest,b=>b.toString(16).padStart(2,'0')).join('');
            if(atlas.version!==1 || !atlas.fuenteOrto || firma!==atlas.terreno_sha256 ||
               !Array.isArray(atlas.teselas) || atlas.teselas.length!==datos.teselas.length)throw Error('la ortofoto detallada corresponde a otra versión del terreno');
            for(const [i,t] of datos.teselas.entries()){
                const bbox=atlas.teselas[i]?.bbox;
                if(!Array.isArray(bbox)||bbox.length!==4||[t.oeste,t.sur,t.este,t.norte].some((v,j)=>v!==bbox[j]))
                    throw Error('las extensiones del terreno y la ortofoto detallada difieren');
            }
            datos.teselas.forEach((t,i)=>{
                t.textura=atlas.teselas[i].textura;
                if(t.textura)t.fuenteOrto=atlas.fuenteOrto;
            });
        } catch(error) {
            if(signal.aborted)throw error;
            datos.avisoTextura=error.message;
        }
        return datos;
    }

    function pintarSuperficie(ctx, superficie, proyectar, camara) {
        const {ancho,alto,escalaPx,si,co,sv,cv} = camara;
        const caras=[];
        for(const t of superficie.teselas){
            const {m,n,dx,dy,x0,y0,h}=t;
            const esquinas=[];
            for(const px of [x0,x0+dx*(m-1)])for(const py of [y0,y0-dy*(n-1)]){
                for(const z of [t.minZ,t.maxZ])esquinas.push(proyectar(px,py,z));
            }
            if(esquinas.every(p=>p[0]<0)||esquinas.every(p=>p[0]>ancho)||
               esquinas.every(p=>p[1]<0)||esquinas.every(p=>p[1]>alto))continue;
            if(t.jpeg && !t.imagen && Math.max(n*dy,m*dx)*escalaPx>75){
                t.imagen=new Image();t.imagen.onload=camara.repintar;t.imagen.src=t.jpeg;
            }
            const imagen=t.imagen?.complete && t.imagen.naturalWidth?t.imagen:null;
            const objetivo=imagen?32:9;
            const paso=2**Math.max(0,Math.floor(Math.log2(Math.min(objetivo/(Math.max(dx,dy)*escalaPx),Math.min(n,m)/4))));
            for(let f=0;f<n-1;f+=paso){
                const F=Math.min(f+paso,n-1);
                for(let c=0;c<m-1;c+=paso){
                    const C=Math.min(c+paso,m-1);
                    if(!t.completa(f,c,F,C))continue;
                    const i=f*m+c,j=f*m+C,k=F*m+C,l=F*m+c;
                    const X=x0+dx*c,Y=y0-dy*f,X1=x0+dx*C,Y1=y0-dy*F;
                    const puntos=[proyectar(X,Y,h[i]),proyectar(X1,Y,h[j]),proyectar(X1,Y1,h[k]),proyectar(X,Y1,h[l])];
                    if(puntos.every(p=>p[0]<0)||puntos.every(p=>p[0]>ancho)||
                       puntos.every(p=>p[1]<0)||puntos.every(p=>p[1]>alto))continue;
                    const zx=(h[j]+h[k]-h[i]-h[l])/(2*(X1-X));
                    const zy=(h[i]+h[j]-h[l]-h[k])/(2*(Y-Y1));
                    const luz=limitar((.78+.48*zx-.32*zy)/Math.hypot(1,zx,zy),.30,1);
                    const media=(h[i]+h[j]+h[k]+h[l])/4;
                    const rgb=t.color?.[Math.floor((F+f)/2)*m+Math.floor((C+c)/2)];
                    let r,g,b;
                    if(Number.isInteger(rgb)){
                        const sombra=.7+.3*luz;
                        r=(rgb>>16&255)*sombra;g=(rgb>>8&255)*sombra;b=(rgb&255)*sombra;
                    }else{
                        const cota=limitar((media-t.minZ)/Math.max(40,t.maxZ-t.minZ),0,1);
                        r=(105+72*cota)*luz;g=(148+29*cota)*luz;b=(120+15*cota)*luz;
                    }
                    const profundidad=-(si*(X+X1)/2+co*(Y+Y1)/2)*sv+media*cv;
                    const uv=imagen?[c/(m-1),f/(n-1),C/(m-1),F/(n-1)]:null;
                    caras.push({puntos,profundidad,imagen,uv,sombra:(1-luz)*.24,
                        color:'rgb('+Math.round(r)+','+Math.round(g)+','+Math.round(b)+')'});
                }
            }
        }
        caras.sort((a,b)=>a.profundidad-b.profundidad);
        ctx.lineWidth=.55;
        for(const cara of caras){
            ctx.fillStyle=ctx.strokeStyle=cara.color;ctx.beginPath();
            ctx.moveTo(...cara.puntos[0]);
            for(let i=1;i<4;i++)ctx.lineTo(...cara.puntos[i]);
            ctx.closePath();ctx.fill();ctx.stroke();
            if(cara.imagen){
                const img=cara.imagen, [u,v,U,V]=cara.uv;
                const sx=.5+u*(img.width-1),sy=.5+v*(img.height-1);
                const sw=(U-u)*(img.width-1),sh=(V-v)*(img.height-1);
                const [p,q,r,s]=cara.puntos;
                // Cada triángulo proyecta la ortofoto sobre los cuatro vértices del MDT.
                function texturar(a,b,c,d,segundo,tercero){
                    ctx.save();ctx.beginPath();ctx.moveTo(...p);ctx.lineTo(...segundo);
                    ctx.lineTo(...tercero);ctx.closePath();ctx.clip();
                    ctx.transform(a,b,c,d,p[0]-sx*a-sy*c,p[1]-sx*b-sy*d);
                    ctx.drawImage(img,sx,sy,sw,sh,sx,sy,sw,sh);ctx.restore();
                }
                texturar((q[0]-p[0])/sw,(q[1]-p[1])/sw,(r[0]-q[0])/sh,(r[1]-q[1])/sh,q,r);
                texturar((r[0]-s[0])/sw,(r[1]-s[1])/sw,(s[0]-p[0])/sh,(s[1]-p[1])/sh,r,s);
                ctx.fillStyle='rgba(0,0,0,'+cara.sombra+')';ctx.beginPath();ctx.moveTo(...p);
                ctx.lineTo(...q);ctx.lineTo(...r);ctx.lineTo(...s);ctx.closePath();ctx.fill();
            }
        }
        return {total:caras.length,texturadas:caras.reduce((acc,c)=>acc+Number(!!c.imagen),0)};
    }
    function preparar(o) {
        const filas = [], grupos = [], tiempos = [], trazos = [], alturas = [];
        let origen, unidad, longitud = 0;
        const salto = finito(o.maxSaltoS) && o.maxSaltoS > 0 ? o.maxSaltoS : 2;
        for (const [tramo, lista] of (o.tramos || []).entries()) {
            let g, anterior, zserie;
            for (const [indice, punto] of (Array.isArray(lista) ? lista : []).entries()) {
                if (!punto || !finito(punto.lat) || Math.abs(punto.lat) > 90 ||
                    !finito(punto.lon) || Math.abs(punto.lon) > 180) {
                    anterior = null; continue;
                }
                if (!origen) { origen = punto; unidad = escala(punto.lat); }
                const t = finito(punto.t) ? punto.t : null;
                const fz = String(punto.fuenteZ || o.fuenteZ || '').trim();
                const z = fz && finito(punto.z) ? punto.z : null;
                const partir = !anterior || (anterior.t === null) !== (t === null) ||
                    (t !== null && (t <= anterior.t || t - anterior.t > salto));
                if (partir) {
                    g = {filas:[], tramo, longitud:0}; grupos.push(g);
                    trazos.push(g.filas); zserie = null;
                } else {
                    const [este, norte] = escala((anterior.punto.lat + punto.lat) / 2);
                    const d = Math.hypot(deltaLon(punto.lon - anterior.punto.lon) * este,
                        (punto.lat - anterior.punto.lat) * norte);
                    longitud += d; g.longitud += d;
                }
                const f = {x:deltaLon(punto.lon - origen.lon) * unidad[0], y:(punto.lat - origen.lat) * unidad[1],
                    z, fz, t, s:g.longitud, g, local:g.filas.length, id:filas.length, tramo, indice, punto};
                filas.push(f); g.filas.push(f);
                if (z !== null) {
                    if (!zserie || anterior?.fz !== fz) { zserie = []; alturas.push(zserie); }
                    f.zserie = zserie; zserie.push(f);
                } else zserie = null;
                anterior = f;
            }
        }
        for (const g of grupos) {
            const f = g.filas;
            if (f[0].t !== null) tiempos.push({inicio:f[0].t, fin:f.at(-1).t, filas:f});
        }
        tiempos.sort((a,b) => a.inicio-b.inicio);
        let fin = -Infinity;
        for (const intervalo of tiempos) intervalo.maxFin = fin = Math.max(fin, intervalo.fin);
        function asociada(t) {
            if (!finito(t)) return null;
            let encontrada;
            let i = inferior(tiempos, t, 'inicio');
            while (i < tiempos.length && tiempos[i].inicio === t) i++;
            while (--i >= 0 && tiempos[i].maxFin >= t) {
                const r = tiempos[i];
                if (r.fin < t) continue;
                if (encontrada) return null;
                const j = inferior(r.filas,t,'t'), q = r.filas[j], p = r.filas[j-1];
                encontrada = p && t-p.t < q.t-t ? p : q;
            }
            return encontrada || null;
        }
        return {filas, grupos, longitud, trazos, alturas, asociada, hayTiempo:!!tiempos.length};
    }
    // Niveles de detalle: dibujar una cuerda sólo cuando toda la caja de sus muestras
    // ocupa como máximo dos píxeles. La navegación siempre usa las muestras completas.
    function arbol(lista, a = 0, b = lista.length - 1) {
        const p = lista[a];
        const caja = {a,b,x0:p.x,x1:p.x,y0:p.y,y1:p.y,z0:p.z ?? 0,z1:p.z ?? 0,baja:a,alta:a};
        const ampliar = (x0,x1,y0,y1,z0,z1) => {
            caja.x0=Math.min(caja.x0,x0); caja.x1=Math.max(caja.x1,x1);
            caja.y0=Math.min(caja.y0,y0); caja.y1=Math.max(caja.y1,y1);
            caja.z0=Math.min(caja.z0,z0); caja.z1=Math.max(caja.z1,z1);
        };
        if (b-a <= 12) {
            for (let i=a+1;i<=b;i++) {
                const q=lista[i]; ampliar(q.x,q.x,q.y,q.y,q.z ?? 0,q.z ?? 0);
                if(q.z<lista[caja.baja].z)caja.baja=i;
                if(q.z>lista[caja.alta].z)caja.alta=i;
            }
        } else {
            const medio=(a+b)>>>1;
            caja.hijos=[arbol(lista,a,medio),arbol(lista,medio+1,b)];
            for (const h of caja.hijos) {
                ampliar(h.x0,h.x1,h.y0,h.y1,h.z0,h.z1);
                if(lista[h.baja].z<lista[caja.baja].z)caja.baja=h.baja;
                if(lista[h.alta].z>lista[caja.alta].z)caja.alta=h.alta;
            }
        }
        return caja;
    }
    function medidas(f, precision) {
        const lista=f.g.filas, base=50;
        if (f.s < base || f.g.longitud-f.s < base) return {};
        const a=inferior(lista,f.s-base,'s'), b=inferior(lista,f.s+base,'s');
        if (b-a<4 || !(a<f.local && f.local<b)) return {};
        const p=lista[a], q=lista[b], apoyo=q.s-p.s;
        if (apoyo<80 || apoyo>125) return {};
        const u=[f.x-p.x,f.y-p.y],v=[q.x-f.x,q.y-f.y];
        const cuerda=Math.hypot(q.x-p.x,q.y-p.y), cruz=u[0]*v[1]-u[1]*v[0];
        const m={apoyo};
        if (p.zserie && p.zserie===q.zserie) m.pendiente=100*(q.z-p.z)/apoyo;
        if (cuerda<1 || Math.abs(cruz)/cuerda < Math.max(2,2*precision)) return m;
        // Tres estaciones definen el círculo; otros cuatro puntos comprueban el ajuste.
        const dx=q.x-p.x, dy=q.y-p.y, u2=u[0]**2+u[1]**2, d2=cuerda**2;
        const cx=p.x+(u2*dy-d2*u[1])/(2*cruz), cy=p.y+(u[0]*d2-dx*u2)/(2*cruz);
        const radio=Math.hypot(cx-p.x,cy-p.y);
        for (const k of [1,3,5,7]) {
            const test=lista[inferior(lista,p.s+k*apoyo/8,'s')];
            if (Math.abs(Math.hypot(test.x-cx,test.y-cy)-radio)>Math.max(1,precision,0.015*radio)) return m;
        }
        m.radio=radio;
        return m;
    }
    function abrir(o) {
        const c=o.contenedor; desmontar(c);
        const d=preparar(o), escenas = [d.trazos,d.alturas].map(series=>series.map(lista=>({lista,raiz:arbol(lista)})));
        const perfiles=new Map(escenas[1].map(s=>[s.lista,s.raiz]));
        const raiz=document.createElement('section');
        raiz.className='gemelo-recorrido-ligero';
        raiz.innerHTML='<header><strong></strong></header><div class="grl-mandos"></div><canvas tabindex="0" aria-label="Recorrido. Arrastre para girar, Mayús y arrastre para desplazar."></canvas><div class="grl-estacion"><label>Estación <input type="range" min="0" step="1"></label></div><output></output><div class="grl-acciones"></div>';
        const estilo=document.createElement('style');
        estilo.textContent=`
        .gemelo-recorrido-ligero{box-sizing:border-box;width:100%;min-width:0;color:#e3eaf0;background:#172331;border:1px solid #495a69;padding:10px;font:14px/1.45 system-ui,sans-serif;text-align:left}
        .gemelo-recorrido-ligero header{margin-bottom:6px}.gemelo-recorrido-ligero button{cursor:pointer;border:1px solid #627584;border-radius:4px;padding:4px 8px;color:inherit;background:#263a49;font:inherit}
        .gemelo-recorrido-ligero button:disabled{opacity:.55;cursor:default}.gemelo-recorrido-ligero button[aria-pressed=true]{background:#266548}
        .grl-mandos,.grl-estacion,.grl-acciones{display:flex;align-items:center;gap:5px;flex-wrap:wrap;margin:5px 0}
        .grl-estacion label{display:flex;align-items:center;gap:6px;flex:1}.grl-estacion input{min-width:72px;width:100%}
        .gemelo-recorrido-ligero canvas{display:block;width:100%;height:clamp(170px,34vh,410px);background:#101a24;touch-action:none;cursor:grab}
        .gemelo-recorrido-ligero output{display:block;white-space:pre-line;font-variant-numeric:tabular-nums}`;
        raiz.prepend(estilo); c.append(raiz);
        const $=selector=>raiz.querySelector(selector);
        $('strong').textContent=o.titulo || 'Gemelo del recorrido';
        const lienzo=$('canvas'), ctx=lienzo.getContext('2d'), rango=$('input'), salida=$('output');
        const signal=new AbortController(), listen=(n,t,fn,opts={})=>n.addEventListener(t,fn,{...opts,signal:signal.signal});
        let superficie=null;
        const terreno=document.createElement('small');lienzo.after(terreno);
        terreno.textContent=o.terrenoUrl?'Cargando terreno…':(o.motivoSinTerreno || 'Sin superficie de terreno vinculada a este recorrido.');
        let elegido=d.filas[0], video=null, modo=0, seguir=d.hayTiempo, raf=0, gesto, reloj=o.tiempo;
        let x=0,y=0,z=0,giro=0,inclinacion=Math.PI/4,zoom=1, libre=false;
        let escalaPx=1, ancho=0,alto=0, encuadre=1;
        const limites=escenas[0].reduce((r,s)=>[Math.min(r[0],s.raiz.x0),Math.max(r[1],s.raiz.x1),
            Math.min(r[2],s.raiz.y0),Math.max(r[3],s.raiz.y1)],[Infinity,-Infinity,Infinity,-Infinity]);
        const altura=escenas[1].reduce((r,s)=>[Math.min(r[0],s.raiz.z0),Math.max(r[1],s.raiz.z1)],[Infinity,-Infinity]);
        const centro=()=>{x=(limites[0]+limites[1])/2||0; y=(limites[2]+limites[3])/2||0;
            z=escenas[1].length?(altura[0]+altura[1])/2:(superficie?.teselas[0]?.minZ ?? 0);};
        centro();
        function boton(texto, accion,padre=$('.grl-mandos')) {
            const b=document.createElement('button'); b.type='button'; b.textContent=texto;
            listen(b,'click',accion); padre.append(b); return b;
        }
        function encuadrarEstacion(){
            if(!elegido || !superficie)return;
            const t=superficie.teselas.find(q=>elegido.x>=q.x0 && elegido.x<=q.x0+(q.m-1)*q.dx &&
                elegido.y<=q.y0 && elegido.y>=q.y0-(q.n-1)*q.dy);
            if(!t)return;
            x=elegido.x;y=elegido.y;
            const f=Math.round((t.y0-y)/t.dy),col=Math.round((x-t.x0)/t.dx);
            z=t.h[f*t.m+col] ?? elegido.z ?? z;
            zoom=limitar(Math.hypot(limites[1]-limites[0],limites[3]-limites[2])/550,1,2000);
            libre=false;
        }
        const vistas=['Planta','3D','Perfil'].map((nombre,i)=>boton(nombre,()=>{
            modo=i; zoom=1; centro(); libre=false;if(i===1)encuadrarEstacion();actualizar();
        }));
        vistas[1].disabled=vistas[2].disabled=!escenas[1].length;
        function ampliar(factor){zoom=limitar(zoom*factor,0.25,2000);pintar();}
        boton('−',()=>ampliar(1/1.5)).ariaLabel='Alejar'; boton('+',()=>ampliar(1.5)).ariaLabel='Acercar';
        boton('Girar',()=>{giro+=Math.PI/12; pintar();});
        boton('Recentrar',()=>{zoom=1;giro=0;libre=false;centro();pintar();});
        const acercarEstacion=boton('Acercar a la estación',()=>{encuadrarEstacion();pintar();});
        acercarEstacion.hidden=true;
        const seguirBtn=boton('Seguir vídeo',()=>{seguir=!seguir;libre=false;sincronizar(reloj);});
        seguirBtn.disabled=!d.hayTiempo;
        const ir=boton('Ir al vídeo',()=>{if(puedeIr())o.irA(elegido.t);},$('.grl-estacion'));
        const puedeIr=()=>typeof o.irA==='function' && elegido?.t!=null && d.asociada(elegido.t)===elegido;
        rango.max=Math.max(0,d.filas.length-1); rango.disabled=!d.filas.length;
        const seleccion=f=>({tramo:f.tramo,indice:f.indice,punto:f.punto});
        for(const a of o.acciones || []) {
            if (a?.nombre && a.fuente && typeof a.ejecutar==='function') {
                const b=boton(a.nombre,()=>{if(elegido)a.ejecutar(seleccion(elegido));},$('.grl-acciones'));
                b.title=String(a.fuente); b.disabled=!d.filas.length;
            }
        }
        function manual(f) {
            if (!f) return;
            seguir=false; elegido=f; libre=false; actualizar();
            if (typeof o.alSeleccionar==='function') o.alSeleccionar(seleccion(f));
        }
        listen(rango,'input',()=>manual(d.filas[rango.valueAsNumber]));
        function sincronizar(t) {
            reloj=t; video=d.asociada(t); if(seguir)elegido=video;
            actualizar();
        }
        function actualizar() {
            seguirBtn.setAttribute('aria-pressed',String(seguir));
            vistas.forEach((b,i)=>b.setAttribute('aria-pressed',String(i===modo)));
            if(elegido)rango.value=elegido.id;
            ir.disabled=!puedeIr();
            const texto=['Longitud horizontal de los tramos: '+formato(d.longitud)+' m'+(o.fuente?' · '+o.fuente:'')];
            if(elegido) {
                const f=elegido, m=medidas(f,finito(o.precisionM)?Math.max(0,o.precisionM):0);
                texto.push('Tramo '+(f.tramo+1)+' · muestra '+(f.indice+1)+' · estación local '+formato(f.s)+' m · '+
                    (f.t===null?'posición independiente del vídeo':formato(f.t,3)+' s'));
                texto.push('Lat. '+formato(f.punto.lat,6)+'° · lon. '+formato(f.punto.lon,6)+'°'+
                    (f.z===null?' · Sin cota con fuente':' · '+formato(f.z,1)+' m ('+f.fz+')'));
                const calculos=['radio en planta '+(finito(m.radio)?'≈ '+formato(m.radio)+' m':'sin estimación')];
                if(escenas[1].length)calculos.push('pendiente '+(finito(m.pendiente)?'≈ '+formato(m.pendiente,1)+' %':'sin estimación'));
                texto.push('Sobre la traza'+(m.apoyo?' ('+formato(m.apoyo)+' m)':'')+': '+calculos.join(' · '));
                if(finito(o.precisionM))texto.push('Incertidumbre horizontal declarada: '+formato(o.precisionM,1)+' m.');
                else texto.push('Precisión horizontal sin cuantificar.');
                for(const v of f.punto.medidas || []) {
                    if(v?.nombre && v.fuente && (finito(v.valor) || typeof v.valor==='string')) {
                        texto.push(v.nombre+': '+v.valor+' '+(v.unidad||'')+' ('+v.fuente+')');
                    }
                }
            } else texto.push(d.filas.length?'Tiempo sin posición unívoca. Seleccione una estación para consultarla.':'Sin posiciones disponibles.');
            if(!d.hayTiempo && d.filas.length)texto.push('La planta se consulta por estaciones.');
            if(seguir && elegido && zoom>1 && !libre) { x=elegido.x;y=elegido.y;z=elegido.z ?? z; }
            salida.textContent=texto.join('\n');pintar();
        }
        function pintar(){if(!raf)raf=requestAnimationFrame(dibujar);}
        function dibujar(){
            raf=0;
            ancho=lienzo.clientWidth;alto=lienzo.clientHeight;
            if(!ancho || !alto || !ctx)return;
            const densidad=Math.min(2,window.devicePixelRatio || 1);
            if(lienzo.width!==Math.round(ancho*densidad)||lienzo.height!==Math.round(alto*densidad)){
                lienzo.width=Math.round(ancho*densidad);lienzo.height=Math.round(alto*densidad);
            }
            ctx.setTransform(densidad,0,0,densidad,0,0);ctx.clearRect(0,0,ancho,alto);
            if(!d.filas.length)return;
            if(modo===2){perfil();return;}
            const extension=Math.max(superficie?180:10, Math.hypot(limites[1]-limites[0],limites[3]-limites[2],
                modo===1&&escenas[1].length?altura[1]-altura[0]:0));
            encuadre=Math.max(1,Math.min(ancho-40,alto-35))/extension;escalaPx=encuadre*zoom;
            const co=Math.cos(giro),si=Math.sin(giro),cv=modo?Math.cos(inclinacion):1,sv=modo?Math.sin(inclinacion):0;
            const proyectar=(px,py,pz)=>[ancho/2+((px-x)*co-(py-y)*si)*escalaPx,
                alto/2-(((px-x)*si+(py-y)*co)*cv+((pz??0)-z)*sv)*escalaPx];
            if(superficie){
                const caras=pintarSuperficie(ctx,superficie,proyectar,{ancho,alto,escalaPx,si,co,sv,cv,
                    repintar:()=>{if(!signal.signal.aborted)pintar();}});
                lienzo.dataset.celdasTerreno=String(caras.total);
                lienzo.dataset.celdasTexturadas=String(caras.texturadas);
                const leyenda=superficie.leyenda+(caras.total?'':' · Sin recorte de terreno en este encuadre.');
                if(terreno.textContent!==leyenda)terreno.textContent=leyenda;
            }
            for(const {lista,raiz:arbolSerie} of escenas[modo]){
                let pluma=false;
                ctx.beginPath();ctx.strokeStyle='#69c1de';ctx.lineWidth=2;
                function punto(f){const [a,b]=proyectar(f.x,f.y,f.z); if(pluma)ctx.lineTo(a,b);else ctx.moveTo(a,b);pluma=true;}
                function rama(n){
                    const [cx,cy]=proyectar((n.x0+n.x1)/2,(n.y0+n.y1)/2,(n.z0+n.z1)/2);
                    const radio=escalaPx*Math.hypot(n.x1-n.x0,n.y1-n.y0,modo?n.z1-n.z0:0)/2;
                    if(cx+radio<0 || cy+radio<0 || cx-radio>ancho || cy-radio>alto){
                        // Los segmentos de entrada y salida también pueden cruzar el encuadre.
                        punto(lista[n.a]);pluma=false;punto(lista[n.b]);return;
                    }
                    if(radio<1){punto(lista[n.a]);punto(lista[n.b]);}
                    else if(n.hijos)n.hijos.forEach(rama);
                    else for(let j=n.a;j<=n.b;j++)punto(lista[j]);
                }
                rama(arbolSerie);ctx.stroke();
                if(lista.length===1){const [a,b]=proyectar(lista[0].x,lista[0].y,lista[0].z);marca(a,b,'#69c1de',2);}
            }
            for(const [f,color,r] of [[elegido,'#ffd174',5],[video,'#ff836d',3]]) {
                if(f && (!modo || f.z!==null))marca(...proyectar(f.x,f.y,f.z),color,r);
            }
            const max=Math.min(100,ancho/3)/escalaPx, pot=10**Math.floor(Math.log10(max));
            const metros=([5,2,1].find(n=>n*pot<=max)||1)*pot;
            ctx.strokeStyle='#fff';ctx.beginPath();ctx.moveTo(12,alto-11);ctx.lineTo(12+metros*escalaPx,alto-11);ctx.stroke();
            texto(formato(metros,2)+' m',12,alto-16);texto('Giro '+formato(giro/rad%360)+'°'+(modo?' · inclinación '+formato(inclinacion/rad)+'°':''),10,16);
        }
        function marca(a,b,color,r){ctx.beginPath();ctx.arc(a,b,r,0,2*Math.PI);ctx.fillStyle=color;ctx.fill();}
        function texto(s,a,b){ctx.fillStyle='#e2ebf1';ctx.font='12px system-ui';ctx.fillText(s,a,b);}
        function perfil(){
            if(!elegido?.zserie){texto('Seleccione una estación con cota acreditada.',12,24);return;}
            const serie=elegido.zserie, ini=serie[0].s, fin=serie.at(-1).s, w=Math.max(1,ancho-55),h=Math.max(1,alto-60);
            const span=Math.max(1,fin-ini)/zoom, mitad=zoom>1?elegido.s:(ini+fin)/2;
            const inicio=Math.max(ini,Math.min(mitad-span/2,fin-span));
            let a=Math.max(0,inferior(serie,inicio,'s')-1),b=Math.min(serie.length-1,inferior(serie,inicio+span,'s'));
            // Conservar los extremos de altitud en cada columna, incluso si miles de muestras coinciden.
            const columnas=new Map();let min=Infinity,max=-Infinity;
            const columna=f=>Math.floor(35+(f.s-inicio)*w/span);
            function incluir(f){
                const k=columna(f);
                let col=columnas.get(k); if(!col){col={prim:f,ult:f,baja:f,alta:f};columnas.set(k,col);}
                col.ult=f; if(f.z<col.baja.z)col.baja=f;if(f.z>col.alta.z)col.alta=f;
                min=Math.min(min,f.z);max=Math.max(max,f.z);
            }
            function muestrear(n){
                if(n.b<a || n.a>b)return;
                if(n.a>=a && n.b<=b && columna(serie[n.a])===columna(serie[n.b])){
                    for(const j of [n.a,n.baja,n.alta,n.b].sort((u,v)=>u-v))incluir(serie[j]);
                }else if(n.hijos)n.hijos.forEach(muestrear);
                else for(let j=Math.max(a,n.a);j<=Math.min(b,n.b);j++)incluir(serie[j]);
            }
            muestrear(perfiles.get(serie));
            const sy=v=>alto-32-(v-min)*h/Math.max(1,max-min);
            ctx.beginPath();ctx.strokeStyle='#69c1de';ctx.lineWidth=2;
            for(const [k,col] of columnas){
                for(const p of [col.prim,col.baja,col.alta,col.ult].sort((a,b)=>a.id-b.id))ctx.lineTo(k,sy(p.z));
            }
            ctx.stroke();marca(35+(elegido.s-inicio)*w/span,sy(elegido.z),'#ffd174',4);
            texto('Cota '+formato(min,1)+'–'+formato(max,1)+' m · '+elegido.fz,10,16);
            texto('Estación '+formato(inicio)+'–'+formato(Math.min(fin,inicio+span))+' m',10,alto-8);
        }
        listen(lienzo,'wheel',e=>{e.preventDefault();ampliar(e.deltaY<0?1.25:0.8);},{passive:false});
        listen(lienzo,'pointerdown',e=>{gesto={id:e.pointerId,x:e.clientX,y:e.clientY};lienzo.setPointerCapture(e.pointerId);});
        listen(lienzo,'pointermove',e=>{
            if(!gesto || e.pointerId!==gesto.id || modo===2)return;
            const dx=e.clientX-gesto.x, dy=e.clientY-gesto.y;gesto.x=e.clientX;gesto.y=e.clientY;
            if(e.shiftKey){
                libre=true;const u=-dx/escalaPx,v=dy/escalaPx/(modo?Math.cos(inclinacion):1);
                x+=u*Math.cos(giro)+v*Math.sin(giro);y-=u*Math.sin(giro)-v*Math.cos(giro);
            } else {giro+=dx*0.012;if(modo)inclinacion=limitar(inclinacion+dy*0.01,0.04,1.48);}
            pintar();
        });
        listen(lienzo,'lostpointercapture',()=>{gesto=null;});
        const obs=new ResizeObserver(pintar);obs.observe(lienzo);
        instancias.set(c,{sincronizar,cerrar(){signal.abort();obs.disconnect();cancelAnimationFrame(raf);raiz.remove();}});
        if(o.terrenoUrl && d.filas.length){
            leerSuperficie(o.terrenoUrl,o.terrenoTexturasUrl,signal.signal).then(datos=>{
                if(signal.signal.aborted)return;
                superficie=prepararSuperficie(datos,d.filas[0].punto);
                superficie.leyenda='Terreno natural · '+superficie.fuente+
                    (superficie.teselas.some(t=>t.color||t.jpeg)?' · Color de ortofoto en las celdas con cobertura.':' · Relieve sombreado.')+
                    (datos.avisoTextura?' · '+datos.avisoTextura+'.':'');
                terreno.textContent=superficie.leyenda;
                acercarEstacion.hidden=false;vistas[1].disabled=false;
                if(modo===1 && !libre)encuadrarEstacion();
                pintar();
            }).catch(error=>{
                if(!signal.signal.aborted)terreno.textContent='Superficie de terreno no disponible · '+error.message;
            });
        }
        if(!finito(o.tiempo) && d.hayTiempo)seguir=false;
        sincronizar(o.tiempo);
    }
    function desmontar(c){instancias.get(c)?.cerrar();instancias.delete(c);}
    window.GemeloRecorridoLigero={abrir,sincronizar:(c,t)=>instancias.get(c)?.sincronizar(t),desmontar};
})();
