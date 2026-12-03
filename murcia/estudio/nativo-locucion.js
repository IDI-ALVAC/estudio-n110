/* Locución posterior y audio de campo en los mandos nativos del estudio de Murcia. */
(() => {
    'use strict';
    const el=id=>document.getElementById(id);
    const segundos=t=>Number(t).toLocaleString('es-ES',{maximumFractionDigits:2})+' s';
    const borradores=new Map();
    let sesion=null;

    function url(s,op,extra={}) {
        return '/api/murcia/'+op+'?'+new URLSearchParams({video:s.f.id,...extra});
    }

    async function peticion(s,op,extra,blob) {
        const opt={signal:s.cancel.signal,cache:'no-store'};
        if(blob!==undefined){
            const a=await (await fetch('/api/session',{signal:opt.signal})).json();
            opt.method='POST';opt.headers={'X-Geocoex-Token':a.token};
            if(blob){opt.body=blob;opt.headers['Content-Type']=blob.type;}
        }
        const res=await fetch(url(s,op,extra),opt);
        const data=await res.json();
        if(!res.ok)throw Error(data.error||'No se pudo leer el audio de Murcia.');
        return data;
    }

    function fuentes(s) {
        const sel=el('study-audio-source'),antes=sel.value,opts=[];
        if(s.datos.camara){
            const cam=new Option('Del vídeo','camara');
            cam.title=s.f.porSegmentos?'Tramo de cámara actual de hasta 8 s.':'Cámara · '+segundos(s.f.inicio)+' a '+segundos(s.f.fin);
            opts.push(cam);
        }
        s.datos.grabadoras.forEach((g,i)=>opts.push(new Option(g.nombre+' · '+segundos(g.inicio)+' a '+segundos(g.fin),'campo-'+i)));
        s.datos.tomas.forEach(t=>opts.push(new Option('Locución · '+segundos(t.inicio)+' a '+segundos(t.fin),'locucion-'+t.id)));
        if(s.datos.camara&&!s.datos.tomas.length){
            const loc=new Option('Locución','');loc.disabled=true;opts.push(loc);
        }
        sel.replaceChildren(...opts);
        if(antes && opts.some(o=>o.value===antes&&!o.disabled))sel.value=antes;
        sel.disabled=!opts.length;
        if(!opts.length)sel.add(new Option('Sin fuente de audio local para exportar',''));
        disponibilidad(s);
    }

    function disponibilidad(s){
        const boton=el('study-export-audio'),sel=el('study-audio-source');
        let tramoListo=true;
        if(s.f.porSegmentos && sel.value==='camara'){
            const v=el('vp-video'),ruta=v.currentSrc?new URL(v.currentSrc):null;
            tramoListo=v.readyState>=1 && ruta?.searchParams.get('video')===s.f.id &&
                Number(ruta.searchParams.get('n'))===Math.floor(s.tiempo()/8);
        }
        boton.disabled=!sel.value || !tramoListo || !!s.exportando;
        boton.title=tramoListo?'Guardar el MP3 de la fuente seleccionada en este capítulo.':
            'Reproduce el tramo de cámara o salta a un segundo para preparar su audio.';
    }

    function estado(s,mensaje) {
        s.nota=mensaje;
        const nota=el('locucion-grabacion-estado');
        if(nota)nota.textContent=mensaje;
    }

    async function refrescar(s) {
        if(!window.MurciaDatosPages && s.f.id.endsWith('0016') && s.f.id!=='GX030016'){
            const [datos,grabadoras]=await Promise.all([peticion(s,'locucion',{solo:'tomas'}),
                fetch('/estudio-n110/murcia/estudio/grabadoras.json',{signal:s.cancel.signal}).then(r=>r.json())]);
            s.datos={...datos,camara:true,grabadoras:grabadoras[s.f.id]||[]};
        }else s.datos=await peticion(s,'locucion',{});
        if(s!==sesion)return;
        fuentes(s);
        const status=el('study-audio-status');
        status.textContent=s.datos.camara?'':s.f.audioResumen+' La pieza local carece de pista de cámara exportable.';
        if(s.abierta)pintar(s);
    }

    async function exportar() {
        const s=sesion;if(!s?.datos || s.exportando)return;
        const sel=el('study-audio-source').value;
        if(!sel || el('study-export-audio').disabled)return;
        const [fuente,id]=sel.split('-');
        const extra={fuente};
        if(fuente==='campo')extra.indice=id;
        if(fuente==='locucion')extra.toma=id;
        if(fuente==='camara' && s.f.porSegmentos)extra.n=Math.floor(s.tiempo()/8);
        const status=el('study-audio-status');s.exportando=true;fuentes(s);
        status.textContent='Preparando el MP3 de la fuente seleccionada…';
        try {
            const r=await peticion(s,'audio-mp3',extra,null);
            if(s===sesion)status.textContent=segundos(r.inicio)+' a '+segundos(r.fin)+' del original · MP3 guardado en '+r.ruta;
        }catch(e){if(s===sesion)status.textContent=e.message;}
        finally{if(s===sesion){s.exportando=false;fuentes(s);}}
    }

    function pintar(s) {
        const panel=locucionPanel(),cuerpo=el('locucion-cuerpo'),caja=el('locucion-grabacion');
        const tomas=s.datos?.tomas||[],borrador=borradores.get(s.f.id);
        const titulo=el('locucion-titulo');
        titulo.textContent='Locución del técnico';
        panel.dataset.estado=tomas.length?'guardada':'sin_locucion';
        if(caja){
            const control=k=>caja.querySelector('[data-grabacion="'+k+'"]');
            for(const b of caja.querySelectorAll('button[data-grabacion]'))b.hidden=true;
            const grabar=control('iniciar');
            grabar.hidden=!!borrador||s.capturando;
            grabar.disabled=!s.f.video || !s.datos || s.guardando;
            grabar.title=s.f.video?'Se pedirá permiso para el micrófono al pulsar.':'Solo hay fotografías en esta pieza.';
            control('detener').hidden=!s.capturando;
            for(const k of ['guardar','descartar']){control(k).hidden=!borrador;control(k).disabled=s.guardando;}
            el('locucion-grabacion-estado').textContent=s.nota;
        }
        // Conserva los reproductores al repintar el estado de grabación.
        const clave=s.f.id+':'+tomas.map(t=>t.id).join(',');
        if(cuerpo.dataset.locuciones===clave)return;
        cuerpo.dataset.locuciones=clave;
        cuerpo.replaceChildren();
        const nota=document.createElement('p');nota.className='locucion-nota';
        nota.textContent=tomas.length?'Tomas guardadas después de la salida, con el tiempo del capítulo original.':
            'Este capítulo todavía no tiene una locución técnica guardada.';
        cuerpo.append(nota);
        for(const t of tomas){
            const fila=document.createElement('div'),b=document.createElement('button'),a=document.createElement('audio');
            b.type='button';b.className='f-btn secondary';b.textContent='Ver '+segundos(t.inicio)+' a '+segundos(t.fin);
            b.addEventListener('click',()=>document.dispatchEvent(new CustomEvent('murcia-tiempo',{detail:t.inicio})));
            a.controls=true;a.preload='none';a.src=url(s,'locucion',{toma:t.id});a.setAttribute('aria-label','Escuchar la locución');
            fila.append(b,a);cuerpo.append(fila);
        }
    }

    async function accion(s,e) {
        const b=e.target.closest('button[data-grabacion]');
        if(!b || s!==sesion)return;
        e.preventDefault();e.stopImmediatePropagation();
        const k=b.dataset.grabacion,v=el('vp-video');
        if(k==='iniciar'){
            if(!e.isTrusted || !navigator.userActivation?.isActive || !s.f.video || !s.datos || s.capturando)return;
            const vp=MurciaVideoNativo.estado();
            if(vp.modo==='foto' || !v.currentSrc || v.readyState<1){estado(s,'Abre el vídeo y sitúalo en el instante que quieres comentar.');return;}
            s.base=vp.base;
            s.capturando=true;pintar(s);
            if(!await s.captura.iniciar() && sesion===s){s.capturando=false;pintar(s);}
        }else if(k==='detener')s.captura.detener();
        else if(k==='descartar'){borradores.delete(s.f.id);estado(s,'Toma descartada.');pintar(s);}
        else if(k==='guardar' && !s.guardando){
            const d=borradores.get(s.f.id);if(!d)return;
            s.guardando=true;pintar(s);
            try{
                await peticion(s,'locucion',{inicio:d.inicio,fin:d.fin,id:d.id},d.blob);
                borradores.delete(s.f.id);
                if(s===sesion){estado(s,'Toma guardada en el proyecto.');await refrescar(s);
                    document.dispatchEvent(new CustomEvent('murcia-locucion-guardada',{detail:s.f.id}));}
            }catch(err){if(s===sesion)estado(s,err.message);}
            finally{if(s===sesion){s.guardando=false;pintar(s);}}
        }
    }

    function ventana() {
        const s=sesion;if(!s)return;
        const panel=locucionPanel();
        if(!s.enlazada){
            panel.addEventListener('click',e=>accion(s,e),{capture:true,signal:s.cancel.signal});
            s.enlazada=true;
        }
        s.abierta=true;panel.style.display='flex';pintar(s);
        if(typeof colocarPanelesEstudio==='function')colocarPanelesEstudio();
    }

    function ocultar() {
        const s=sesion;
        if(s){s.abierta=false;s.captura.cancelar('Grabación cancelada al cerrar la ventana.');}
        el('locucion-cuerpo')?.querySelectorAll('audio').forEach(a=>a.pause());
        const p=el('locucion-window');if(p)p.style.display='none';
    }

    function cerrar(){
        const s=sesion;if(!s)return;
        ocultar();s.cancel.abort();sesion=null;
        const c=el('locucion-cuerpo');if(c){c.replaceChildren();delete c.dataset.locuciones;}
        for(const id of ['study-locucion','study-audio-source','study-export-audio'])el(id).disabled=true;
        el('study-audio-source').replaceChildren();el('study-audio-status').textContent='';
    }

    function abrir(f,tiempo){
        cerrar();const s=sesion={f,tiempo,cancel:new AbortController(),nota:f.video?
            'Graba mientras se reproduce el vídeo. La toma se guardará en este capítulo al pulsar Guardar toma.':
            'Este capítulo sólo dispone de fotografías. La grabación necesita un vídeo reproducible.'};
        const v=el('vp-video');
        if(f.porSegmentos){
            for(const ev of ['loadedmetadata','canplay','emptied','timeupdate'])
                v.addEventListener(ev,()=>{if(s===sesion && s.datos)disponibilidad(s);},{signal:s.cancel.signal});
        }
        s.captura=crearCapturaLocucion(v,{alCambiar:(estadoCaptura,texto)=>{
            if(s!==sesion)return;s.capturando=estadoCaptura!=='inactiva';estado(s,texto);if(s.abierta)pintar(s);
        },alTerminar:t=>{
            if(s!==sesion)return;
            borradores.set(f.id,{id:crypto.randomUUID().replaceAll('-',''),blob:t.blob,inicio:s.base+t.inicio_s,fin:s.base+t.fin_s});
            s.capturando=false;estado(s,'Toma lista para guardar.');pintar(s);
        }});
        // Antes de que el reproductor cambie a la URL del siguiente tramo.
        v.addEventListener('ended',()=>{if(s.capturando)s.captura.detener();},{capture:true,signal:s.cancel.signal});
        el('study-locucion').disabled=false;el('study-locucion').title='Ver las tomas de este capítulo o grabar un comentario posterior.';
        el('study-export-audio').disabled=true;el('study-audio-source').disabled=true;
        if(!window.MurciaDatosPages && f.id.endsWith('0016') && f.id!=='GX030016'){
            s.datos={camara:true,grabadoras:[],tomas:[]};fuentes(s);
        }
        return refrescar(s).catch(e=>{if(s===sesion)el('study-audio-status').textContent=e.message;});
    }
    window.refreshStudyAudioControl=()=>{if(sesion?.datos)fuentes(sesion);};
    window.abrirLocucion=ventana;
    window.cerrarLocucion=ocultar;
    window.exportStudyAudio=exportar;
    window.MurciaLocucion={abrir,cerrar};
})();
