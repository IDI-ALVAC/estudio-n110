/* Glorieta de GX050018. Máscaras del seguimiento existente sobre el vídeo del estudio. */
(() => {
    'use strict';
    const recurso = new URL('glorieta-3400.bin?v=ff84db24',document.currentScript.src);
    const id = 'GX050018', inicio = 3400, n = 375, fps = 25, w = 960, h = 540;
    const el = key => document.getElementById(key);
    const marcas = () => el('vision-layer-marcas_viales');
    const actual = () => window.MurciaVideoNativo?.estado();
    const consulta = new URLSearchParams(location.search);
    let directo = [id,id+'.MP4'].includes(consulta.get('video')) && consulta.get('carriles')==='138';
    let carga, planos, lienzo, pixels, imagen, clave, boton, turno=0, pasada=false, fallo=false;
    const colores = [[56,219,252],[139,217,151],[255,196,72],[238,123,239],[255,245,210]];
    // Un código por tramo de píxeles. La primera capa lleva relleno o rayado y las tres trazas su halo.
    function componer(codigo,raya) {
        const tipo=codigo&7;
        const estimado=raya ? 0.12+0.49*0.88 : 0.12;
        let a=tipo===0 ? 0 : (tipo%2===0 ? 0.37 : estimado);
        let rgb=colores[tipo>2?1:0].map(c=>c*a);
        for(let k=0;k<3;k++){
            const marca=(codigo>>>(3+2*k))&3;
            if(!marca) continue;
            const op=marca===1 ? 0.34 : 0.66, tono=marca===1?[30,25,18]:colores[2+k];
            rgb=rgb.map((c,i)=>c*(1-op)+tono[i]*op);
            a=a*(1-op)+op;
        }
        if(!a)return 0;
        const [r,g,b]=rgb.map(c=>Math.round(c/a));
        return r | (g<<8) | (b<<16) | (Math.round(a*255)<<24);
    }
    const tabla = raya => Uint32Array.from({length:512},(_,i)=>componer(i,raya));
    async function leer(){
        const respuesta=await fetch(recurso);
        if(!respuesta.ok)throw Error('HTTP '+respuesta.status);
        const comprimido=await respuesta.arrayBuffer();
        if(!window.DecompressionStream)throw Error('Este navegador no admite descompresión gzip');
        const bruto=await new Response(new Blob([comprimido]).stream()
            .pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
        const u=new Uint32Array(bruto), cortes=u.subarray(6,7+n), filas=u.subarray(7+n);
        if([0x314f4c47,w,h,inicio,n,fps].some((x,i)=>u[i]!==x) ||
            cortes[0]!==0 || cortes[n]!==filas.length)throw Error('Formato de carriles incorrecto');
        for(let i=0;i<n;i++){
            let fin=0;
            for(let j=cortes[i];j<cortes[i+1];j++){
                const hasta=filas[j]&0x7ffff;
                if(hasta<=fin || hasta>w*h)throw Error('Máscara de carril incompleta');
                fin=hasta;
            }
            if(fin!==w*h)throw Error('Fotograma de carriles incompleto');
        }
        const rayas=new Uint8Array(w*h);
        for(let j=0;j<w*h;j++)rayas[j]=(j%w+Math.floor(j/w))%18<3;
        return {filas,cortes,rayas,base:tabla(false),raya:tabla(true)};
    }
    function cargar(reintentar=false){
        if(reintentar && fallo){fallo=false;carga=null}
        if(!carga)carga=leer().then(p=>{
            planos=p;
            if(actual()?.id===id)RevisionMurcia.superponer(el('video-inventory').checked);
            return true;
        }).catch(e=>{
            fallo=true;
            if(actual()?.id===id)el('vp-seek-feedback').textContent='No se pudieron cargar los carriles. '+e.message;
            return false;
        });
        return carga;
    }
    function dibujar(i){
        if(!lienzo){
            lienzo=document.createElement('canvas');
            lienzo.width=w;lienzo.height=h;lienzo.id='mu-carriles';
            lienzo.style.cssText='position:absolute;inset:0;width:100%;height:100%;pointer-events:none';
            imagen=new ImageData(w,h);pixels=new Uint32Array(imagen.data.buffer);
            clave=document.createElement('div');clave.id='mu-clave-carriles';
            clave.style.cssText='position:absolute;top:3%;left:50%;transform:translateX(-50%);width:max-content;max-width:96%;padding:4px 8px;box-sizing:border-box;border-radius:4px;text-align:center;background:rgba(9,24,36,.90);color:#eaf6ff;font:600 11px/1.35 system-ui;pointer-events:none';
            clave.innerHTML='<span style="color:#38dbfc">■ Carril del coche</span>　<span style="color:#8bd997"></span>　<span>Rayado = estimación</span>';
        }
        if(lienzo.dataset.frame===String(i+inicio))return;
        const {filas,cortes,rayas,base,raya}=planos;
        let principio=0, contiguo=false;
        for(let j=cortes[i];j<cortes[i+1];j++){
            const dato=filas[j], fin=dato&0x7ffff, codigo=dato>>>19;
            if((codigo&7)>2)contiguo=true;
            const liso=base[codigo], linea=raya[codigo];
            if(liso===linea)pixels.fill(liso,principio,fin);
            else for(let k=principio;k<fin;k++)pixels[k]=rayas[k]?linea:liso;
            principio=fin;
        }
        lienzo.getContext('2d').putImageData(imagen,0,0);
        lienzo.dataset.frame=String(inicio+i);
        const otro=!contiguo?'Sin traza contigua':i<55?'■ Otro del acceso':'■ Carril interior';
        if(clave.children[1].textContent!==otro)clave.children[1].textContent=otro;
    }
    function pintar(overlay,f,frame,visible){
        if(f.id!==id || f.anexo || f.fps!==fps || frame==null || actual()?.id!==id)return;
        const i=frame-inicio;
        if(pasada && (i<0 || i>=n+5 || actual().modo!=='video'))pasada=false;
        if(pasada && i>=n-1){
            pasada=false;
            const t=turno;
            queueMicrotask(()=>{
                if(t!==turno || actual()?.id!==id)return;
                el('vp-video').pause();
                MurciaVideoNativo.saltar((inicio+n-1)/fps);
            });
        }
        if(!visible || i<0 || i>=n)return;
        if(!planos){cargar();return}
        dibujar(i);overlay.append(lienzo,clave);
    }
    function cancelar(){
        turno++;pasada=false;
        boton?.remove();boton=null;
        lienzo?.remove();clave?.remove();
    }
    async function ver(reproducir){
        if(actual()?.id!==id)return;
        const t=++turno;
        pasada=false;
        toggleStudyVideo(true);
        const v=el('vp-video');
        v.pause();
        if(!marcas().checked)marcas().click();
        const mostrar=el('video-inventory');
        if(!mostrar.checked)mostrar.click();
        if(!MurciaVideoNativo.saltar(reproducir?inicio/fps:138))return;
        if(!await cargar(true) || t!==turno || actual()?.id!==id || !marcas().checked || !mostrar.checked)return;
        if(!reproducir || actual().modo!=='video' || actual().base!==inicio/fps)return;
        pasada=true;
        try{await v.play()}catch(e){
            if(t===turno && e.name!=='AbortError'){
                pasada=false;el('vp-seek-feedback').textContent='Pulsa reproducir para ver la glorieta.';
            }
        }
    }
    function control(){
        const b=document.createElement('button');
        b.type='button';b.textContent='▶ Carriles · 15 s';
        b.title='Glorieta · 136 a 151 s. Cian para el coche y verde para el otro carril. Isleta en ámbar, divisoria en violeta y marca derecha en crema. Rayado donde el seguimiento es estimado.';
        b.onclick=()=>ver(true);
        return b;
    }
    function accion(donde,cap,item){
        if(cap.id!==id || cap.anexo || item.frame!==3450)return;
        const b=control();b.id='mu-glorieta-ficha';b.className='popup-action-btn';
        b.style.cssText='flex:0 0 46%;white-space:nowrap;margin:0';
        donde.append(b);
    }
    document.addEventListener('study-video-changed',cancelar);
    document.addEventListener('murcia-preparada',e=>{
        const f=e.detail;
        if(f.id!==id || f.anexo || f.fps!==fps)return;
        boton?.remove();
        boton=control();boton.id='mu-glorieta';
        boton.style.cssText='border:1px solid var(--accent);border-radius:4px;padding:4px 7px;background:var(--panel);color:var(--accent);font:600 11px system-ui;cursor:pointer;white-space:nowrap';
        const fila=document.querySelector('#vp-tools .vp-tools-row') || el('vp-speed-field').parentElement;
        fila.append(boton);
        if(directo){directo=false;ver(false)}
    });
    document.addEventListener('change',e=>{
        if(e.target.id==='vision-layer-marcas_viales' || e.target.id==='video-inventory'){
            if(!e.target.checked)pasada=false;
            else if(actual()?.id===id && marcas().checked)cargar(true);
        }
    });
    window.MurciaGlorieta={pintar,accion,cancelar};
})();
