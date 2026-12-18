/* Adaptador del catálogo de Murcia para el reproductor de Estudio de carretera. */
(() => {
    'use strict';
    const el = id => document.getElementById(id);
    const fmt = t => t.toLocaleString('es-ES',{minimumFractionDigits:2,maximumFractionDigits:2});
    const urlFicha = '/estudio-n110/murcia/estudio/catalogo.json';
    let catalogo = [], ficha = null, reloj = 0, base = 0, indiceFoto = -1;
    let ruta = '', pendiente = null, reproducirAlCargar = false, solicitud = 0, lista, iniciada=false;
    let clipActivo=null, sinImagen=false;
    const video = () => el('vp-video');
    const identidad = f => f.anexo ? f.id : f.nombre;
    const modulos = () => [window.MurciaMapaNativo,window.MurciaPanelesNativos,window.MurciaVisionNativa];

    function mensaje(id,texto) {
        const n=el(id);
        if(n && n.textContent!==texto) n.textContent=texto;
    }

    function campos() {
        if (!ficha) return;
        const dato=window.MurciaMapaNativo?.lectura?.(reloj);
        const tiempo=el('vp-seek-time'), pk=el('vp-pk-input');
        for(const [input,valor] of [[tiempo,fmt(reloj)], [pk,String(dato?.pk ?? '')]]) {
            if(!input)continue;
            input.dataset.actual=valor;
            if(!input.dataset.editando && input.value!==valor)input.value=valor;
        }
        mensaje('vp-speed-value',Number.isFinite(dato?.velocidadKmh) ? String(Math.round(dato.velocidadKmh)) : '—');
        if(pk)pk.title=dato?.fuentePk ? 'PK · '+dato.fuentePk : 'PK actual. Escribe un PK y pulsa Ir.';
        mensaje('vp-readout',fmt(reloj)+' s · f'+Math.round(reloj*ficha.fps));
    }

    function situar(t,forzar=false) {
        if(!ficha || !Number.isFinite(t))return;
        const nuevo=Math.max(0,Math.min(ficha.duracionOriginal-1/ficha.fps,Math.max(0,Math.round(t*ficha.fps)/ficha.fps)));
        if(!forzar && Math.abs(reloj-nuevo)<.00001)return;
        reloj=nuevo;
        for(const m of modulos())m?.situar?.(reloj);
        campos();
    }

    function validaFuente() {
        return ficha && ruta && new URL(ruta,document.baseURI).href===video().currentSrc;
    }

    function mostrar(visible) {
        if(!ficha)return;
        const panel=el('video-player');
        if(visible && typeof restoreMinimizedWindow==='function')restoreMinimizedWindow(panel);
        panel.style.display=visible?'flex':'none';
        el('study-show-video').textContent=visible?'Ocultar vídeo':'Mostrar vídeo';
        el('study-show-video').setAttribute('aria-expanded',String(visible));
        if(!visible){video().pause();reproducirAlCargar=false;}
        else if(ficha.video && (!ficha.porSegmentos || clipActivo) && indiceFoto<0 && !sinImagen)video().preload='auto';
    }

    function modoFoto(indice) {
        if(!ficha || !ficha.fotos[indice])return false;
        indiceFoto=indice; pendiente=null; reproducirAlCargar=false;sinImagen=false;
        delete el('murcia-superficie').dataset.sinImagen;
        el('murcia-tramo-publico').value='';
        video().pause();video().hidden=true;
        const foto=el('murcia-foto'),p=ficha.fotos[indice];
        foto.src=p.url;foto.alt=p.leyenda;foto.hidden=false;
        el('murcia-fotograma').value=String(indice);
        mensaje('vp-seek-feedback',p.leyenda || '');
        situar(p.t,true);
        return true;
    }

    function cargarTramo(t,play) {
        const n=Math.floor(t/8), nueva='/api/murcia/segmento?video='+encodeURIComponent(ficha.id)+'&n='+n;
        return asignar(nueva,n*8,t,play);
    }

    function asignar(nueva,inicio,t,play) {
        const v=video(), local=t-inicio;
        sinImagen=false;delete el('murcia-superficie').dataset.sinImagen;
        indiceFoto=-1;el('murcia-fotograma').value='';el('murcia-foto').hidden=true;v.hidden=false;
        VIDEO.offset=inicio;
        pendiente=local>0 ? local+.002 : 0;
        reproducirAlCargar=play;
        v.preload='auto';
        if(nueva!==ruta || v.error || !v.hasAttribute('src')){
            v.pause();base=inicio;ruta=nueva;v.src=nueva;v.load();
        }else if(v.readyState>=1 && validaFuente())aplicarPendiente();
        else v.load();
        situar(t,true);
        return true;
    }

    function abrirClip(clip,t,reproducir){
        const tasa=clip.fps || ficha.fps;
        const local=Math.floor(Math.max(0,t-clip.inicio)*tasa+1e-6)/tasa;
        clipActivo=clip;
        el('murcia-tramo-publico').value=String(ficha.tramosPublicos.indexOf(clip));
        mensaje('vp-seek-feedback','');
        return asignar(clip.url,clip.inicio,Math.min(clip.fin-Number.EPSILON,clip.inicio+local),reproducir);
    }

    function hueco(t){
        const v=video();v.pause();ruta='';pendiente=null;reproducirAlCargar=false;clipActivo=null;indiceFoto=-1;sinImagen=true;
        v.removeAttribute('src');v.removeAttribute('poster');v.load();v.hidden=true;
        el('murcia-foto').hidden=true;el('murcia-fotograma').value='';el('murcia-tramo-publico').value='';
        el('murcia-superficie').dataset.sinImagen='true';
        situar(t,true);mensaje('vp-seek-feedback','Sin imagen publicada para '+fmt(t)+' s. Selecciona un tramo o una fotografía disponibles.');
        return false;
    }

    function aplicarPendiente() {
        if(!validaFuente() || pendiente===null || indiceFoto!==-1)return;
        const v=video();
        const t=pendiente;
        pendiente=null;
        v.currentTime=t;
        if(reproducirAlCargar) {
            reproducirAlCargar=false;
            v.play().catch(e=>{if(e.name!=='AbortError')mensaje('vp-seek-feedback',e.message);});
        }
    }

    function saltar(t) {
        if(!ficha || !Number.isFinite(t) || t<0 || t>=ficha.duracionOriginal){
            mensaje('vp-seek-feedback','Introduce un segundo dentro del capítulo original.');return false;
        }
        const v=video();v.pause();
        if(Array.isArray(ficha.tramosPublicos)){
            const clip=ficha.tramosPublicos.find(p=>t>=p.inicio && t<p.fin);
            if(clip)return abrirClip(clip,t,false);
            const frame=Math.floor(t*ficha.fps+1e-6);
            const foto=ficha.fotos.findIndex(p=>p.frame===frame);
            return foto>=0?modoFoto(foto):hueco(t);
        }
        if(ficha.video && t>=ficha.inicio && t<ficha.fin) {
            const destino=Math.min(ficha.fin-1/ficha.fps,Math.round(t*ficha.fps)/ficha.fps);
            mensaje('vp-seek-feedback','');
            return ficha.porSegmentos ? cargarTramo(destino,false) : asignar(ficha.video,ficha.inicio,destino,false);
        }
        const i=ficha.fotos.findIndex(p=>Math.abs(p.t-t)<=.5/ficha.fps);
        if(i>=0)return modoFoto(i);
        mensaje('vp-seek-feedback','Sin imagen disponible en '+fmt(t)+' s del original.');return false;
    }

    function cerrar() {
        window.MurciaGlorieta?.cancelar();
        solicitud++;pendiente=null;reproducirAlCargar=false;ruta='';indiceFoto=-1;reloj=0;base=0;clipActivo=null;sinImagen=false;
        for(const id of ['vp-seek-time','vp-pk-input'])delete el(id).dataset.editando;
        window.MurciaAnexo?.cerrar();
        if(!ficha)return;
        ficha=null;
        VIDEO.currentName=null;VIDEO.sourceSha=null;VIDEO.offset=0;VIDEO.duration=0;
        VIDEO.loadGeneration=(VIDEO.loadGeneration||0)+1;
        VIDEO.pendingMapSeek=null;invalidateVideoPresentedFrame();
        for(const m of modulos())m?.cerrar?.();
        window.MurciaAnalisis?.cerrar();
        const v=video();v.pause();v.removeAttribute('src');v.removeAttribute('poster');v.load();
        el('murcia-foto').hidden=true;el('murcia-foto').removeAttribute('src');v.hidden=false;
        delete el('murcia-superficie').dataset.sinImagen;
        el('study-show-video').hidden=true;el('video-player').style.display='none';
        el('murcia-foto-fila').hidden=true;
        el('video-status').style.display='none';
        el('murcia-herramientas-capitulo').close();
        el('murcia-detalles-capitulo').open=false;
        delete el('study-road-body').dataset.murciaListo;
    }

    function capitulos(id) {
        const selector=el('media-video-select');
        selector.replaceChildren(...catalogo.map(f=>{
            const name=identidad(f),label=APP_STATE.studyVideos.get(name).label;
            const opt=new Option(label,name);opt.dataset.capitulo=f.id;opt.title=label;
            return opt;
        }));
        const f=catalogo.find(f=>f.id===id || identidad(f)===id);
        selector.value=f?identidad(f):'';
        selector.title=selector.selectedOptions[0]?.textContent || 'Carretera y puntos kilométricos';
    }

    async function leerCatalogo(){
        const [res,lista,anexos]=await Promise.all([fetch(urlFicha,{cache:'no-store'}),
            fetchJson('/api/study-videos?summary=1'),MurciaAnexo.listar()]);
        if(!res.ok || !Array.isArray(lista.videos))throw Error('No se pudo abrir el catálogo de carreteras de Murcia.');
        const porId=new Map((await res.json()).map(f=>[f.id,f]));
        APP_STATE.studyVideos=new Map();
        catalogo=lista.videos.map(item=>{
            const f=porId.get(item.capitulo);
            if(!f || f.nombre!==item.name || !item.label)throw Error('Identidad del recorrido sin cotejar.');
            APP_STATE.studyVideos.set(item.name,item);return f;
        });
        for(const f of anexos)registrarAnexo(f);
    }

    function registrarAnexo(f){
        const i=catalogo.findIndex(v=>v.id===f.id);
        if(i<0)catalogo.push(f);else catalogo[i]=f;
        APP_STATE.studyVideos.set(f.id,{name:f.id,capitulo:f.id,label:f.nombre+' · '+f.sha256.slice(0,12),
            sha256:f.sha256,apto_estudio:true});
    }

    function incorporar(f){
        registrarAnexo(f);
        capitulos(el('media-video-select').value);
    }

    function estadoRecorrido(f){
        const posicion=f.anexo?!f.mapa?.sin_posicion && f.mapa?.puntos:!!f.track;
        const resumen=el('murcia-estado-gps');
        const icono=document.createElement('i');icono.className=posicion?'fa-solid fa-circle-check':'fa-solid fa-circle-info';
        icono.style.color=posicion?'var(--success)':'var(--text2)';icono.setAttribute('aria-hidden','true');
        const texto=posicion?(f.video?'Recorrido GPS del vídeo cargado':'Posición GPS de la fotografía cargada'):
            (f.anexo && f.estado==='recibido'?'Archivo incorporado · GPS pendiente de análisis':'Sin posición GPS acreditada');
        resumen.replaceChildren(icono,document.createTextNode(' '+texto));
        mensaje('murcia-alcance',f.alcance || '');
        el('video-status').style.display='block';
    }

    async function actualizarAnexo(f){
        incorporar(f);
        if(ficha?.id!==f.id)return;
        const gen=solicitud;
        ficha=f;
        await window.MurciaMapaNativo?.abrir(f);
        if(gen!==solicitud)return;
        estadoRecorrido(f);mensaje('study-readiness','');
        situar(reloj,true);
    }

    async function abrir(id) {
        const elegida=catalogo.find(f=>f.id===id || f.nombre===id);
        if(!elegida)return false;
        cerrar();ficha=elegida;const gen=solicitud;
        const selectorCap=el('media-video-select');
        selectorCap.value=identidad(ficha);
        selectorCap.title=selectorCap.selectedOptions[0]?.textContent||ficha.nombre;
        setStudyVideoName(identidad(ficha));
        VIDEO.sourceSha=ficha.sha256||null;VIDEO.duration=ficha.duracionOriginal;
        VIDEO.offset=ficha.inicio;
        document.dispatchEvent(new CustomEvent('study-video-changed',{detail:{video:identidad(ficha),rotulo:selectorCap.title}}));
        const selector=el('murcia-fotograma');
        el('murcia-foto-fila').firstChild.textContent=ficha.anexo?'Imagen del archivo':'Fotogramas revisados';
        selector.replaceChildren(new Option(ficha.video?'Vídeo del capítulo':'Selecciona una foto',''),
            ...ficha.fotos.map((p,i)=>new Option(fmt(p.t)+' s · f'+p.frame+' · '+p.leyenda,i)));
        el('murcia-foto-fila').hidden=!ficha.fotos.length;
        const clips=ficha.tramosPublicos || [];
        const selectorTramos=el('murcia-tramo-publico');
        selectorTramos.parentElement.hidden=!clips.length;
        selectorTramos.replaceChildren(new Option('Selecciona un tramo',''),...clips.map((p,i)=>
            new Option(fmt(p.inicio)+' – '+fmt(p.fin)+' s',String(i))));
        const v=video();v.crossOrigin='anonymous';v.pause();
        reloj=ficha.inicio;base=ficha.inicio;v.preload=ficha.porSegmentos?'none':'metadata';
        if(clips.length){
            clipActivo=clips[0];base=reloj=clipActivo.inicio;ruta=clipActivo.url;v.src=ruta;v.preload='auto';v.hidden=false;
            selectorTramos.value='0';
        }else if(ficha.video && !Array.isArray(ficha.tramosPublicos)){
            ruta=ficha.video;v.src=ruta;
            if(ficha.porSegmentos && ficha.fotos.length)v.poster=ficha.fotos[0].url;
            v.hidden=false;
        }else if(ficha.fotos.length)modoFoto(0);
        el('study-show-video').hidden=false;mostrar(true);
        mensaje('vp-title',selectorCap.title);document.title=selectorCap.title+' · Murcia';
        mensaje('study-readiness','');estadoRecorrido(ficha);
        mensaje('vp-seek-feedback','');mensaje('vp-pk-feedback','');
        try {
            await Promise.all([window.MurciaMapaNativo?.abrir?.(elegida),elegida.anexo?
                MurciaAnexo.abrir(elegida,actualizarAnexo):window.MurciaPanelesNativos?.abrir?.(elegida,el('murcia-superficie'),()=>reloj)]);
            if(gen!==solicitud || ficha!==elegida)return false;
            if(!elegida.anexo)await window.MurciaVisionNativa?.abrir(elegida,el('murcia-superficie'),()=>reloj);
            if(gen!==solicitud || ficha!==elegida)return false;
            if(!elegida.anexo)window.MurciaAnalisis?.abrir(elegida);
            situar(reloj,true);el('study-road-body').dataset.murciaListo=ficha.id;
            document.dispatchEvent(new CustomEvent('murcia-preparada',{detail:ficha}));
            return true;
        }catch(e){if(gen===solicitud)mensaje('study-readiness',e.message);return false;}
    }

    function saltoFotograma(paso) {
        if(!ficha)return;
        if(indiceFoto>=0)modoFoto(Math.min(ficha.fotos.length-1,Math.max(0,indiceFoto+paso)));
        else saltar((Math.round(reloj*ficha.fps)+paso)/ficha.fps);
    }

    function rotulo(t,control,ref) {
        const etiqueta=document.createElement('label');
        etiqueta.className='murcia-selector';etiqueta.append(document.createTextNode(t),control);
        ref.before(etiqueta);return etiqueta;
    }

    function montar() {
        if(iniciada)return;
        iniciada=true;
        const cap=el('media-video-select');
        cap.setAttribute('aria-label','Carretera y puntos kilométricos');
        const detalle=document.createElement('details'),resumen=document.createElement('summary'),alcance=document.createElement('p');
        const ventana=document.createElement('dialog'),titulo=document.createElement('strong'),cerrarDatos=document.createElement('button');
        ventana.id='murcia-herramientas-capitulo';ventana.setAttribute('aria-labelledby','murcia-titulo-datos');
        titulo.id='murcia-titulo-datos';titulo.textContent='Datos del capítulo';
        cerrarDatos.type='button';cerrarDatos.textContent='Cerrar';cerrarDatos.className='f-btn secondary';cerrarDatos.onclick=()=>ventana.close();
        const cabecera=document.createElement('header');cabecera.className='study-vision-details-heading';cabecera.append(titulo,cerrarDatos);
        detalle.id='murcia-detalles-capitulo';resumen.textContent='Medios y análisis';alcance.id='murcia-alcance';alcance.className='sec-hint';
        detalle.append(resumen,alcance);ventana.append(cabecera,detalle);document.body.append(ventana);
        ventana.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();ventana.close();}});
        const gps=document.createElement('span');gps.id='murcia-estado-gps';el('video-status').replaceChildren(gps);
        const fotos=document.createElement('select');fotos.id='murcia-fotograma';
        const linea=rotulo('Fotogramas revisados',fotos,alcance);
        linea.id='murcia-foto-fila';linea.hidden=true;
        const pasos=document.createElement('div');pasos.className='murcia-pasos';linea.after(pasos);
        const tramos=document.createElement('select');tramos.id='murcia-tramo-publico';
        rotulo('Tramos de vídeo publicados',tramos,linea).hidden=true;
        tramos.addEventListener('change',()=>{
            const clip=tramos.value!=='' && ficha?.tramosPublicos?.[Number(tramos.value)];
            if(clip){abrirClip(clip,clip.inicio,false);mostrar(true);}
        });
        detalle.append(el('study-open-inventory'),el('study-open-review-points'),el('study-analysis'));
        const v=video(),superficie=document.createElement('div'),foto=document.createElement('img');
        superficie.id='murcia-superficie';foto.id='murcia-foto';foto.hidden=true;
        v.before(superficie);superficie.append(v,foto);
        if(!el('vp-readout')){const n=document.createElement('span');n.id='vp-readout';el('vp-title').after(n);}
        for(const [paso,titulo,icono] of [[-1,'Anterior','fa-backward-step'],[1,'Siguiente','fa-forward-step']]){
            const b=document.createElement('button');b.type='button';b.className='f-btn secondary murcia-paso';
            b.title=titulo+' fotograma o foto';b.setAttribute('aria-label',b.title);
            const i=document.createElement('i');i.className='fa-solid '+icono;i.setAttribute('aria-hidden','true');
            b.append(i,document.createTextNode(' '+titulo));pasos.append(b);b.addEventListener('click',()=>saltoFotograma(paso));
        }
        const entrada=el('video-file');
        el('study-import-media').title='Abrir un archivo catalogado o incorporar un vídeo MP4/MOV o una fotografía JPEG.';
        entrada.multiple=false;
        entrada.accept='.mp4,.mov,.jpg,.jpeg,video/mp4,video/quicktime,image/jpeg';
        entrada.onchange=async()=>{
            const archivo=entrada.files[0];
            entrada.value='';
            if(!archivo)return;
            const sesion=MurciaAnexo.nuevaSeleccion();
            const gen=solicitud;
            const admitir=(colision)=>MurciaAnexo.admitir(archivo,colision,sesion,async f=>{
                incorporar(f);
                return gen===solicitud && await abrir(f.id);
            });
            if(!/\.(mp4|mov|jpe?g)$/i.test(archivo.name)){
                mensaje('study-readiness','Selecciona un vídeo MP4/MOV o una fotografía JPEG.');return;
            }
            if(/\.jpe?g$/i.test(archivo.name)){
                const nombre=archivo.name.toLowerCase();
                const coincidencias=catalogo.filter(f=>!f.anexo).flatMap(f=>f.fotos
                    .filter(p=>decodeURIComponent(p.url.split('/').pop()).toLowerCase()===nombre)
                    .map(p=>({f,p})));
                try {
                    for(const {f,p} of coincidencias){
                        const res=await fetch(p.url);
                        if(!res.ok)continue;
                        const referencia=await res.blob();
                        if(referencia.size!==archivo.size)continue;
                        const digerir=async b=>new Uint8Array(await crypto.subtle.digest('SHA-256',await b.arrayBuffer()));
                        const [a,b]=await Promise.all([digerir(archivo),digerir(referencia)]);
                        if(!MurciaAnexo.seleccionActual(sesion))return;
                        if(a.every((v,i)=>v===b[i]) && await abrir(f.id)){
                            document.dispatchEvent(new CustomEvent('murcia-foto',{detail:p}));
                            mensaje('study-readiness','Fotografía cotejada por SHA-256 completo · '+f.nombre+' · f'+p.frame+'.');
                            return;
                        }
                    }
                    await admitir(coincidencias.length>0);
                } catch(error) { mensaje('study-readiness',error.message); }
                return;
            }
            const original=catalogo.find(f=>!f.anexo && f.nombre.toLowerCase()===archivo.name.toLowerCase());
            const conocida=original?.bytesOriginal===archivo.size?original:null;
            if(!conocida){
                try {
                    const res=await fetch('/api/murcia/copias');
                    if(!res.ok)throw Error('No se pudo consultar el índice de copias del proyecto.');
                    const copias=await res.json();
                    const nombre=Object.keys(copias).find(n=>n.toLowerCase()===archivo.name.toLowerCase());
                    const c=copias[nombre];
                    if(c && c.bytes===archivo.size){
                        const bytes=await new Blob(c.offsets.map(n=>archivo.slice(n,n+4096))).arrayBuffer();
                        const digest=await crypto.subtle.digest('SHA-256',bytes);
                        const huella=Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('');
                        if(!MurciaAnexo.seleccionActual(sesion))return;
                        if(huella===c.sha256_muestras && await abrir(c.id)){
                            saltar(c.inicio);
                            mensaje('study-readiness','Copia catalogada localizada por tamaño y tres muestras SHA-256. '+nombre+' · '+fmt(c.inicio)+' s del original.');
                            return;
                        }
                    }
                    await admitir(!!original || !!c);
                } catch(error) { mensaje('study-readiness',error.message); }
                return;
            }
            // La selección sólo localiza la ficha. La reproducción usa siempre el medio ya cotejado.
            if(await abrir(conocida.id)){
                mensaje('study-readiness','Ficha localizada por nombre y tamaño. Se reproduce la fuente catalogada de '+conocida.nombre+'.');
            }
        };
        cap.parentElement.querySelector('button').onclick=async()=>{
            try{
                await leerCatalogo();
                capitulos(cap.value);
                mensaje('study-readiness',ficha?.alcance || 'Catálogo de Murcia actualizado.');
            }catch(error){mensaje('study-readiness',error.message);}
        };
        cap.addEventListener('change',async()=>{
            const clave=cap.value;
            if(!clave || !await abrir(clave) || cap.value!==clave)return;
            const url=new URL(location.href);url.searchParams.set('video',clave);url.searchParams.delete('carriles');
            history.replaceState(null,'',url);
            if(ficha.video && !sinImagen && indiceFoto<0)saltar(clipActivo?.inicio??ficha.inicio);
            mostrar(true);
        });
        fotos.addEventListener('change',()=>{
            if(!ficha)return;
            if(fotos.value==='')saltar(Math.min(ficha.fin-1/ficha.fps,Math.max(ficha.inicio,reloj)));
            else modoFoto(Number(fotos.value));
            mostrar(true);
        });
        for(const id of ['vp-seek-time','vp-pk-input']){
            const input=el(id);
            input.addEventListener('input',()=>{input.dataset.editando='1';});
            input.addEventListener('keydown',e=>{
                if(e.key==='Escape'){delete input.dataset.editando;input.value=input.dataset.actual || '';}
            });
        }
        el('vp-seek-form').addEventListener('submit',e=>{
            e.preventDefault();e.stopImmediatePropagation();
            const input=el('vp-seek-time'),raw=input.value.trim().replace(',','.');
            delete input.dataset.editando;
            const bueno=raw!=='' && saltar(Number(raw));if(bueno)input.value=fmt(reloj);
            input.setAttribute('aria-invalid',String(!bueno));
        },true);
        el('vp-pk-form').addEventListener('submit',async e=>{
            e.preventDefault();e.stopImmediatePropagation();
            const input=el('vp-pk-input');const respuesta=await window.MurciaMapaNativo?.buscarPK?.(input.value);
            delete input.dataset.editando;
            if(Number.isFinite(respuesta))saltar(respuesta);
            else if(!respuesta?.emitido && Number.isFinite(respuesta?.t))saltar(respuesta.t);
            const ok=Number.isFinite(respuesta)||!!respuesta?.emitido||Number.isFinite(respuesta?.t);
            input.setAttribute('aria-invalid',String(!ok));
            mensaje('vp-pk-feedback',respuesta?.nota || respuesta?.mensaje || (ok?'':'Sin referencia de PK acreditada para esta consulta.'));
        },true);
        document.addEventListener('murcia-tiempo',e=>{if(saltar(e.detail))mostrar(true);});
        document.addEventListener('murcia-foto',e=>{
            if(!ficha || !e.detail)return;
            const i=ficha.fotos.findIndex(p=>p.frame===e.detail.frame && p.url===e.detail.url && Math.abs(p.t-e.detail.t)<.002);
            if(i>=0){modoFoto(i);mostrar(true);}
        });
        v.addEventListener('loadedmetadata',aplicarPendiente);
        v.addEventListener('loadedmetadata',()=>{if(ficha && validaFuente())VIDEO.duration=ficha.duracionOriginal;});
        const finImagen=()=>clipActivo?Math.max(clipActivo.inicio,clipActivo.fin-1/(clipActivo.fps||ficha.fps)):ficha.fin-1/ficha.fps;
        const sincronizar=()=>{
            if(validaFuente() && indiceFoto<0 && !v.seeking && pendiente===null && v.readyState>=2)
                situar(Math.min(finImagen(),Math.floor(v.currentTime*ficha.fps+.001)/ficha.fps+base));
        };
        v.addEventListener('seeked',sincronizar);
        v.addEventListener('timeupdate',sincronizar);for(const n of ['loadeddata','seeked','emptied'])v.addEventListener(n,()=>{if(ficha)requestAnimationFrame(campos)});
        if(v.requestVideoFrameCallback){
            const presentar=(ahora,meta)=>{
                if(validaFuente() && indiceFoto<0 && !v.seeking && pendiente===null &&
                    (!v.paused || Math.abs(v.currentTime-meta.mediaTime)<1/(clipActivo?.fps||ficha.fps)))
                    situar(Math.min(finImagen(),meta.mediaTime+base));
                v.requestVideoFrameCallback(presentar);
            };
            v.requestVideoFrameCallback(presentar);
        }
        v.addEventListener('ended',()=>{
            if(!validaFuente() || indiceFoto>=0)return;
            if(Array.isArray(ficha.tramosPublicos)){
                if(!clipActivo)return;
                const siguiente=ficha.tramosPublicos.find(p=>Math.abs(p.inicio-clipActivo.fin)<1e-6);
                if(siguiente)abrirClip(siguiente,siguiente.inicio,true);
                else mensaje('vp-seek-feedback','Fin del tramo publicado en '+fmt(clipActivo.fin)+' s.');
            }else if(ficha.porSegmentos && base+8<ficha.fin)cargarTramo(base+8,true);
        });
        v.addEventListener('error',()=>{if(ficha && v.error)mensaje('vp-seek-feedback','No se pudo abrir el vídeo en este instante.');});
    }

    async function preparar(){
        montar();
        await leerCatalogo();
        const buscado=new URLSearchParams(location.search).get('video') || 'GX010016.MP4';
        const inicial=catalogo.find(f=>f.nombre===buscado || f.id===buscado || f.video==='/media/videos/'+buscado)||catalogo[0];
        capitulos(inicial.id);
        document.querySelector('.stab[data-tab="video"]')?.click();
        await abrir(inicial.id);
        return catalogo;
    }
    // initVideoModule conserva la ventana, sus herramientas y el mapa nativos.
    // Al llegar DOMContentLoaded debe cargar la lista de Murcia en esa misma ventana.
    window.loadMediaVideos=()=>lista || (lista=preparar().catch(e=>{lista=null;mensaje('study-readiness',e.message);throw e;}));
    window.loadSelectedStudyVideo=()=>{
        const value=el('media-video-select').value;
        if(ficha && identidad(ficha)===value)return;
        return abrir(value);
    };
    window.toggleStudyVideo=visible=>mostrar(typeof visible==='boolean'?visible:el('video-player').style.display==='none');
    const cerrarVideoNativo=window.closeVideoPlayer;
    window.closeVideoPlayer=(...args)=>{
        cerrar();
        const capitulos=el('media-video-select');
        if(capitulos)capitulos.selectedIndex=-1;
        mensaje('study-readiness','Selecciona una carretera del recorrido.');
        return cerrarVideoNativo?.(...args);
    };
    const sincronizarNativo=window.syncVideoFrame;
    window.syncVideoFrame=()=>{if(ficha)campos();else sincronizarNativo?.();};
    function herramientas(analisis=true){
        if(!ficha)return;
        const d=el('murcia-herramientas-capitulo');
        if(!d.open)d.show();el('murcia-detalles-capitulo').open=true;
        if(analisis)el('study-analysis').open=true;
    }
    window.MurciaVideoNativo={abrir,saltar,herramientas,actual:()=>reloj,cerrar,foto:modoFoto,
        estado:()=>({id:ficha?.id || null,t:reloj,frame:ficha?Math.round(reloj*ficha.fps):null,
            modo:sinImagen?'sin-imagen':indiceFoto>=0?'foto':'video',indiceFoto,base,ruta,listo:el('study-road-body')?.dataset.murciaListo || null})};
    if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',()=>window.loadMediaVideos(),{once:true});
    else window.loadMediaVideos();
})();
