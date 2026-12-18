/* Revisión de detecciones en Resultados. Los recortes usan el reloj del capítulo y las cajas xyxy de Murcia. */
(() => {
    'use strict';
    const el = id => document.getElementById(id);
    const panel = el('results-panel'), lista = el('results-list');
    const categorias = ['Firmes','Señal','Marcas Viales','Contención'];
    const claves = ['firmes','senales','marcas_viales','contencion_balizamiento'];
    const visible = g => el('vision-layer-'+claves[g])?.checked;
    let capitulo, abierta=false, seleccion=null, secundaria, principal, detalle;
    let pendiente=0, boton, video, trabajo=null, generacion=0, esperaFicha;
    const cola=new Set();
    function nodo(clase='',texto='',tipo='div'){
        const d=document.createElement(tipo);
        d.className=clase;
        if(texto)d.textContent=texto;
        return d;
    }
    function activa(){return abierta && !!lista.querySelector(':scope > .revision-lateral')}
    function titulo(texto){panel.querySelector('.rp-hdr span').textContent=texto}
    function limpiarMedios(){
        esperaFicha?.disconnect();esperaFicha=null;
        generacion++;cola.clear();trabajo?.abort();trabajo=null;
        if(video){video.removeAttribute('src');video.load();video=null}
    }
    function recortar(lienzo,origen,caja){
        const W=origen.videoWidth||origen.naturalWidth,H=origen.videoHeight||origen.naturalHeight;
        if(!W||!H)throw Error('Imagen vacía');
        const definida=Array.isArray(caja) && caja.length===4 && caja.every(Number.isFinite)
            && caja[2]>caja[0] && caja[3]>caja[1];
        const [l,t,r,b]=definida?caja:[0,0,1,1];
        const w=(r-l)*W,h=(b-t)*H;
        const contexto=definida&&(Math.max(w,h)<24||Math.min(w,h)<10);
        const entorno=Math.max(48,w*1.36,h*1.36*4/3);
        const ancho=Math.min(W,contexto?entorno:w*1.36),alto=Math.min(H,contexto?entorno*.75:h*1.36);
        const x=Math.max(0,Math.min(W-ancho,((l+r)*W-ancho)/2));
        const y=Math.max(0,Math.min(H-alto,((t+b)*H-alto)/2));
        const k=Math.min(lienzo.width/ancho,lienzo.height/alto);
        const g=lienzo.getContext('2d'),dx=(lienzo.width-ancho*k)/2,dy=(lienzo.height-alto*k)/2;
        g.drawImage(origen,x,y,ancho,alto,dx,dy,ancho*k,alto*k);
        if(contexto){
            // Conservar los píxeles de alrededor y marcar la caja original, sin alterar su tamaño.
            const rect=[dx+(l*W-x)*k,dy+(t*H-y)*k,w*k,h*k];
            g.lineWidth=3.5;g.strokeStyle='rgba(0,0,0,.7)';g.strokeRect(...rect);
            g.lineWidth=1.75;g.strokeStyle='#ffdc44';g.strokeRect(...rect);
            lienzo.dataset.contexto=[ancho,alto].map(v=>Math.round(v)).join('x');
        }
        lienzo.dataset.encuadre=definida?'caja':'completo';
    }
    function esperar(medio,evento,signal,accion){
        return new Promise((ok,fallo)=>{
            const control=new AbortController();
            const fin=error=>{
                control.abort();clearTimeout(timeout);
                if(error)fallo(error);else ok();
            };
            const timeout=setTimeout(()=>fin(Error('Imagen pendiente')),12000);
            signal.addEventListener('abort',()=>fin(Error('Cambio de selección')),{signal:control.signal});
            medio.addEventListener('error',()=>fin(Error('Sin imagen')),{signal:control.signal});
            medio.addEventListener(evento,()=>fin(),{signal:control.signal});
            try{accion()}catch(e){fin(e)}
        });
    }
    async function imagen(c,signal){
        const {item,t}=c.fila,f=capitulo;
        const foto=f.fotos?.find(x=>x.frame===item.frame);
        if(foto){
            const img=new Image();
            try{
                await esperar(img,'load',signal,()=>{img.src=foto.url});
                if(signal.aborted||!c.isConnected)return;
                recortar(c,img,item.caja);
                c.dataset.medio='foto';return;
            }catch(e){if(signal.aborted)throw e}
        }
        const clip=f.tramosPublicos?.find(x=>t>=x.inicio && t<x.fin);
        if(!clip)throw Error('Sin imagen acreditada');
        const url=new URL(clip.url,document.baseURI).href;
        if(!video)video=Object.assign(document.createElement('video'),{crossOrigin:'anonymous',preload:'metadata',muted:true,playsInline:true});
        const v=video;
        if(v.src!==url || v.error || v.readyState<1){
            await esperar(v,'loadedmetadata',signal,()=>{v.src=url;v.load()});
        }
        if(signal.aborted||!c.isConnected)return;
        // En el centro del fotograma, para evitar que el redondeo devuelva la imagen anterior.
        const local=t-clip.inicio+.5/f.fps;
        if(v.readyState<2||v.seeking||Math.abs(v.currentTime-local)>.001){
            await esperar(v,'seeked',signal,()=>{v.currentTime=local});
        }
        if(signal.aborted||!c.isConnected)return;
        if(v.currentSrc!==url || v.readyState<2 || Math.floor((clip.inicio+v.currentTime)*f.fps)!==item.frame)
            throw Error('Reloj pendiente');
        recortar(c,v,item.caja);
        c.dataset.medio='video';
    }
    async function procesar(){
        if(trabajo)return;
        const epoca=generacion;
        while(cola.size && generacion===epoca){
            const c=cola.values().next().value;
            cola.delete(c);
            if(!c.isConnected)continue;
            const tarea=trabajo=new AbortController();
            try{await imagen(c,tarea.signal)}
            catch(e){
                if(c.isConnected&&!tarea.signal.aborted){
                    c.replaceWith(nodo('revision-lateral-foto sin-imagen','Sin imagen'));
                }
            }finally{if(trabajo===tarea)trabajo=null}
        }
    }
    function fila(item,tipo){
        const t=item.frame/capitulo.fps;
        const pos=MurciaMapaNativo.lectura(t);
        const zona=Number.isFinite(pos.lat)&&Number.isFinite(pos.lon);
        const gps=zona?pos.lat.toFixed(5)+', '+pos.lon.toFixed(5):'';
        const pk=pos.pk!=null&&pos.fuentePk&&Number.isFinite(Number(pos.pk))?
            'p.k. '+Number(pos.pk).toFixed(3).replace('.','+'):(gps?'p.k. sin asignar':'Sin posición GPS');
        return {item,t,tipo,gps,pk,coord:zona?[pos.lon,pos.lat]:null};
    }
    function ir(f){
        if(!capitulo||MurciaVideoNativo.estado().id!==capitulo.id)return;
        marcar(f.item.id);
        toggleStudyVideo(true);
        el('vp-video').pause();
        MurciaVideoNativo.saltar(f.t);
        if(f.coord){
            const vista=map.getView();
            vista.cancelAnimations();
            vista.animate({center:ol.proj.fromLonLat(f.coord),zoom:Math.max(18,vista.getZoom()),duration:400});
        }
        MurciaFichas.seleccionar(f.item);
    }
    function dibujarFila(f,i,tabla){
        const row=nodo('revision-lateral-fila');
        const {item}=f;
        row.dataset.ref=item.id;row.dataset.frame=String(item.frame);
        row.setAttribute('role','button');row.tabIndex=0;
        const instante=f.t.toFixed(2).replace('.',',')+' s · f'+item.frame;
        row.title=[item.texto,item.procedencia,instante,item.id].filter(Boolean).join(' · ');
        row.setAttribute('aria-label',[f.tipo,row.title,f.pk,f.gps].filter(Boolean).join(' · '));
        row.classList.toggle('selected',seleccion===item.id);
        const foto=nodo('revision-lateral-foto','','canvas');
        foto.width=128;foto.height=96;foto.fila=f;
        foto.setAttribute('role','img');foto.setAttribute('aria-label',item.texto);
        const datos=nodo('revision-lateral-datos');
        // El estado de la etiqueta no acredita el estado de conservación del elemento.
        const tipo=nodo('tipo',f.tipo);
        tipo.append(nodo('instante',instante,'span'));
        datos.append(tipo,nodo('','Estado sin evaluar'),nodo('pk',f.pk));
        if(f.gps)datos.append(nodo('gps',f.gps));
        row.append(foto,datos);
        row.addEventListener('click',()=>ir(f));
        row.addEventListener('keydown',e=>{
            if(e.key===' '||e.key==='Enter'){e.preventDefault();row.click()}
            if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)){
                e.preventDefault();
                const j=e.key==='Home'?0:e.key==='End'?tabla.filas.length-1:i+(e.key==='ArrowDown'?1:-1);
                tabla.enfocar(j,true);
            }
        });
        cola.add(foto);
        return row;
    }
    // La señalización óptica tiene miles de apariciones. Mantener el alto de la lista
    // con dos espaciadores permite decodificar solo las fotos que entran en pantalla.
    function montar(contenedor,scroll,filas){
        const top=nodo(),bottom=nodo(),vivas=new Map(),offset=[0];
        const indices=new Map(filas.map((f,i)=>[f.item.id,i]));
        contenedor.append(top,bottom);
        for(const f of filas)offset.push(offset.at(-1)+(f.gps?74.5625:61));
        function buscar(y){
            let l=0,h=filas.length;
            while(l<h){const mid=(l+h)>>1;if(offset[mid+1]<=y)l=mid+1;else h=mid}
            return l;
        }
        let tick=0,altoPrevio=0;
        function refrescar(){
            tick=0;
            if(!contenedor.isConnected||!scroll.clientHeight)return;
            const y=scroll.scrollTop,alto=scroll.clientHeight;
            const inicio=buscar(y-150),fin=Math.min(filas.length,buscar(y+alto+150)+1);
            for(const [i,row] of vivas){
                if(i<inicio||i>=fin){
                    cola.delete(row.querySelector('canvas'));
                    row.remove();vivas.delete(i);
                }
            }
            top.style.height=offset[inicio]+'px';
            bottom.style.height=(offset.at(-1)-offset[fin])+'px';
            let previa=top;
            for(let i=inicio;i<fin;i++){
                let row=vivas.get(i);
                if(!row){
                    row=dibujarFila(filas[i],i,tabla);
                    vivas.set(i,row);
                    row.style.height=(offset[i+1]-offset[i])+'px';
                    previa.after(row);
                }
                row.classList.toggle('selected',filas[i].item.id===seleccion);
                previa=row;
            }
            procesar();
        }
        const programar=()=>{if(!tick)tick=requestAnimationFrame(refrescar)};
        const ro=new ResizeObserver(()=>{
            const alto=scroll.clientHeight,i=indices.get(seleccion);
            // Una ficha recién abierta reduce la lista. Mantener la fila elegida a la vista
            // sin deshacer el desplazamiento del técnico mientras recorre otras observaciones.
            if(alto>0&&alto<altoPrevio&&i!=null&&offset[i]>=scroll.scrollTop-1&&offset[i]<=scroll.scrollTop+altoPrevio){
                tabla.enfocar(i);
            }
            altoPrevio=alto;
            programar();
        });ro.observe(scroll);
        scroll.addEventListener('scroll',programar,{passive:true});
        const tabla={filas,indices,refrescar,
            enfocar(i,foco=false){
                if(!(i>=0 && i<filas.length))return;
                const y=scroll.scrollTop,alto=scroll.clientHeight;
                if(offset[i]<y)scroll.scrollTop=offset[i];
                else if(offset[i+1]+16>y+alto)scroll.scrollTop=offset[i+1]-alto+16;
                refrescar();
                if(foco)vivas.get(i)?.focus({preventScroll:true});
            },
            cerrar(){
                if(tick)cancelAnimationFrame(tick);
                scroll.removeEventListener('scroll',programar);ro.disconnect();vivas.clear();
            }
        };
        bottom.style.height=offset.at(-1)+'px';
        programar();
        return tabla;
    }
    function marcar(id){
        if(!activa())return;
        seleccion=id;
        const i=principal?.indices.get(id),j=secundaria?.indices.get(id);
        if(j!=null)detalle.open=true;
        principal?.refrescar();secundaria?.refrescar();
        if(i!=null)principal.enfocar(i);
        if(j!=null)secundaria.enfocar(j);
        // Al cambiar de coincidencia, la foto se carga después de haber elegido la fila.
        // Aunque ambas fichas midan lo mismo, mientras tanto el listado puede haber crecido.
        esperaFicha?.disconnect();
        const foto=el('murcia-ficha-foto');
        if(foto&&foto.closest('#planta-ficha')?.dataset.id===id){
            esperaFicha=new ResizeObserver((_,observer)=>{
                if(!foto.offsetHeight)return;
                observer.disconnect();
                if(!activa()||seleccion!==id||!foto.isConnected)return;
                if(i!=null)principal?.enfocar(i);
                if(j!=null)secundaria?.enfocar(j);
            });
            esperaFicha.observe(foto);
        }
    }
    function desmontar(){
        principal?.cerrar();secundaria?.cerrar();detalle?.remove();
        secundaria=principal=detalle=null;
        limpiarMedios();
    }
    function render(){
        clearTimeout(pendiente);pendiente=0;
        const y=lista.scrollTop,expandida=detalle?.open;
        const items=capitulo?MurciaFichas.lista():[];
        const senales=[],balizas=[],otras=[];
        for(const item of items){
            if(item.g===1)senales.push(fila(item,'Señal'));
            else if(item.g===3&&MurciaFichas.baliza(item))balizas.push(fila(item,'Balizamiento'));
            else if(item.g>=0&&item.g<4)otras.push(fila(item,categorias[item.g]));
        }
        const ordenar=(a,b)=>a.t-b.t;
        const filas=senales.sort(ordenar).concat(balizas.sort(ordenar));
        desmontar();
        const cont=nodo('revision-lateral');
        const vacio=el('rp-empty')||nodo();vacio.id='rp-empty';vacio.style.display='none';
        lista.replaceChildren(vacio,cont);
        if(!filas.length){
            const mensaje=!capitulo?'Cargando…':otras.length?'Firme, marcas viales y contención en el mapa.':
                claves.some((_,i)=>visible(i))?'Sin señales ni balizamiento en las capas activas.':'Sin categorías activas.';
            cont.append(nodo('revision-lateral-vacio',mensaje));
        }else principal=montar(cont,lista,filas);
        if(otras.length){
            detalle=nodo(filas.length?'':'solo-planta','','details');detalle.id='murcia-planta-revision';
            const scroller=nodo('otras-filas'),filasPlanta=nodo();
            scroller.append(filasPlanta);
            detalle.append(nodo('','Otras observaciones de las capas activas · '+otras.length,'summary'),scroller);
            detalle.open=!filas.length||!!expandida;
            lista.after(detalle);
            secundaria=montar(filasPlanta,scroller,otras.sort(ordenar));
        }
        lista.scrollTop=y;
        if(!principal?.indices.has(seleccion)&&!secundaria?.indices.has(seleccion))seleccion=null;
        el('rp-stats').style.display='none';
        el('results-count').style.display='none';
        titulo('Detecciones');
    }
    function refrescar(){
        if(activa()&&!pendiente)pendiente=setTimeout(()=>{pendiente=0;if(activa())render()},100);
    }
    function cerrar(){
        if(!abierta)return;
        abierta=false;seleccion=null;clearTimeout(pendiente);pendiente=0;
        desmontar();
        if(lista.querySelector(':scope > .revision-lateral'))clearResults();
        boton?.setAttribute('aria-expanded','false');
        titulo('Resultados');
    }
    function alternar(){
        const cambiar=typeof alternarPanelDeFicha==='function'?alternarPanelDeFicha:toggleResults;
        if(activa()&&panel.classList.contains('open')){
            cerrar();cambiar();return;
        }
        if(typeof closePopup==='function')closePopup();
        abierta=true;
        render();
        if(!panel.classList.contains('open'))cambiar();
        boton.setAttribute('aria-expanded','true');
    }
    function iniciar(){
        boton=el('m-revisar');if(!boton)return;
        boton.setAttribute('aria-controls','results-panel');
        boton.setAttribute('aria-expanded','false');
        boton.addEventListener('click',e=>{e.preventDefault();e.stopImmediatePropagation();alternar()},{capture:true});
        new MutationObserver(()=>{
            if(abierta&&(!activa()||!panel.classList.contains('open')))cerrar();
        }).observe(panel,{attributes:true,attributeFilter:['class']});
        new MutationObserver(()=>{if(abierta&&!activa())cerrar()}).observe(lista,{childList:true});
    }
    document.addEventListener('study-video-changed',()=>{capitulo=null;cerrar()});
    document.addEventListener('murcia-preparada',e=>{capitulo=e.detail;refrescar()});
    document.addEventListener('murcia-fichas',refrescar);
    if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',iniciar,{once:true});
    else iniciar();
    window.MurciaLateral={marcar,refrescar,cerrar};
    window.revisionLateralActiva=activa;
    window.refrescarRevisionLateral=refrescar;
    window.cerrarRevisionLateral=cerrar;
    window.revisarDeteccionesLateral=alternar;
})();
