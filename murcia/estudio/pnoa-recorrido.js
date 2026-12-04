/* Ortofoto de Murcia en la ventana nativa de terreno. Mantiene el reloj original del capítulo. */
(() => {
    'use strict';
    const raiz='/estudio-n110/murcia/estudio/mapa/';
    let atlas;
    async function leerAtlas(){
        const [relieve,texturas]=await Promise.all([fetch(raiz+'terreno.json'),fetch(raiz+'terreno-texturas.json')]);
        if(!relieve.ok||!texturas.ok)throw Error('Falta el terreno o su ortofoto PNOA.');
        const bytes=await relieve.arrayBuffer(), doc=await texturas.json();
        const hex=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),
            x=>x.toString(16).padStart(2,'0')).join('');
        const dtm=JSON.parse(new TextDecoder().decode(bytes));
        if(hex!==doc.terreno_sha256 || !doc.fuenteOrto || doc.teselas.length!==dtm.teselas.length)
            throw Error('Las ortofotos y el terreno no pertenecen a la misma versión.');
        const teselas=doc.teselas.map((tile,i)=>{
            const r=dtm.teselas[i];
            if([r.oeste,r.sur,r.este,r.norte].some((v,j)=>v!==tile.bbox[j]))
                throw Error('Extensión de ortofoto incompatible.');
            return {...tile,relieve:r};
        }).filter(t=>t.textura?.startsWith('data:image/jpeg;base64,'));
        if(!teselas.length)throw Error('El corredor carece de teselas de ortofoto.');
        return {teselas,fuente:doc.fuenteOrto,fuenteZ:dtm.fuente};
    }

    async function montar({win,view,info,footer,signal}){
        const ficha=MurciaVideoNativo.estado().id;
        const vigente=()=>!signal.aborted && MurciaVideoNativo.estado().id===ficha;
        win.dataset.capitulo=ficha;win.dataset.cobertura='cargando';
        footer.textContent='Ortofoto del IGN/CNIG. El indicador sitúa la cámara cuando el recorrido tiene GPS.';
        if(!VIDEO.points.length){
            win.dataset.cobertura='sin-posicion';info.textContent='Este capítulo carece de posición GPS acreditada.';return;
        }
        atlas??=leerAtlas().catch(e=>{atlas=null;throw e;});
        const datos=await atlas;
        if(!vigente())return;
        const lienzo=document.createElement('canvas'),g=lienzo.getContext('2d');
        lienzo.style.cssText='display:block;width:100%;height:100%';
        lienzo.setAttribute('aria-label','Ortofoto PNOA del entorno de la cámara');
        view.append(lienzo);
        const imagenes=new Map();
        let t=MurciaVideoNativo.actual();
        function imagen(tesela){
            if(!imagenes.has(tesela)){
                const img=new Image();
                img.onload=pintar;img.src=tesela.textura;imagenes.set(tesela,img);
            }
            return imagenes.get(tesela);
        }
        function pintar(){
            if(!vigente())return;
            const ancho=Math.max(1,view.clientWidth),alto=Math.max(1,view.clientHeight);
            if(lienzo.width!==ancho||lienzo.height!==alto){lienzo.width=ancho;lienzo.height=alto;}
            g.fillStyle='#e6eaed';g.fillRect(0,0,ancho,alto);
            const pos=MurciaMapaNativo.lectura(t);
            win.dataset.tiempo=String(t);
            delete win.dataset.frameTime;
            if(!Number.isFinite(pos?.lon)||!Number.isFinite(pos?.lat)){
                win.dataset.cobertura='sin-posicion';info.textContent='Sin posición GPS a '+t.toLocaleString('es-ES')+' s.';return;
            }
            const {lon,lat}=pos;
            const tile=datos.teselas.find(({bbox:[o,s,e,n]})=>o<=lon&&lon<=e&&s<=lat&&lat<=n);
            if(!tile){win.dataset.cobertura='sin-ortofoto';info.textContent='La posición queda fuera de las ortofotos del corredor.';return;}
            const [o,s,e,n]=tile.bbox;
            const xPorGrado=Math.min(ancho/(e-o),alto/(n-s)*Math.cos(lat*Math.PI/180));
            const yPorGrado=xPorGrado/Math.cos(lat*Math.PI/180);
            let visible=false;
            for(const tesela of datos.teselas){
                const [oeste,sur,este,norte]=tesela.bbox,x=ancho/2+(oeste-lon)*xPorGrado,y=alto/2-(norte-lat)*yPorGrado;
                const w=(este-oeste)*xPorGrado,h=(norte-sur)*yPorGrado;
                if(x>=ancho||y>=alto||x+w<=0||y+h<=0)continue;
                const img=imagen(tesela);
                if(img.complete&&img.naturalWidth){g.drawImage(img,x,y,w+.2,h+.2);if(tesela===tile)visible=true;}
            }
            if(!visible){win.dataset.cobertura='cargando';info.textContent='Cargando ortofoto del recorrido…';return;}
            const r=tile.relieve;
            const col=Math.round((lon-o)/(e-o)*(r.columnas-1)),fila=Math.round((n-lat)/(n-s)*(r.filas-1));
            const z=r.z[fila*r.columnas+col];
            g.beginPath();g.arc(ancho/2,alto/2,5,0,2*Math.PI);
            g.fillStyle='#ffdc42';g.fill();g.strokeStyle='#253449';g.lineWidth=2;g.stroke();
            win.dataset.cobertura='ortofoto';win.dataset.frameTime=String(t);
            info.textContent=datos.fuente+' · '+t.toLocaleString('es-ES')+' s · '+lat.toFixed(5)+'°, '+lon.toFixed(5)+'°'+
                (Number.isFinite(z)?' · Cota del terreno '+z.toLocaleString('es-ES')+' m ('+datos.fuenteZ+')':'');
        }
        win._syncMurcia=tNuevo=>{t=tNuevo;pintar();};
        const tamano=new ResizeObserver(pintar);tamano.observe(view);
        signal.addEventListener('abort',()=>{tamano.disconnect();imagenes.clear();},{once:true});
        pintar();
    }
    window.MurciaPNOA={montar};
})();
