/* Admisión de medios con identidad propia en los controles de Estudio. */
(() => {
    'use strict';
    const api='/api/murcia/anexos', el=id=>document.getElementById(id);
    let seleccion=0, sesion=null;

    async function json(url, opciones={}){
        const r=await fetch(url,{cache:'no-store',...opciones});
        if(!r.ok){
            const detalle=await r.json().catch(()=>({}));
            throw Error(detalle.error || 'Error '+r.status+' al consultar el archivo.');
        }
        return r.json();
    }

    async function post(url,archivo){
        const {token}=await json('/api/session');
        const headers={'X-Geocoex-Token':token};
        if(archivo)headers['Content-Type']='application/octet-stream';
        return json(url,{method:'POST',headers,body:archivo});
    }

    function nuevaSeleccion(){
        el('murcia-admitir-distinto')?.remove();
        return ++seleccion;
    }
    async function admitir(archivo,colision,turno,activar){
        if(turno!==seleccion)return;
        const aviso=el('study-readiness');
        async function enviar(){
            if(turno!==seleccion)return;
            el('murcia-admitir-distinto')?.remove();
            aviso.textContent='Incorporando '+archivo.name+' y calculando su SHA-256…';
            try{
                const {ficha,duplicado}=await post(api+'?nombre='+encodeURIComponent(archivo.name),archivo);
                if(turno!==seleccion)return;
                if(await activar(ficha) && duplicado)aviso.textContent='Archivo ya incorporado por SHA-256. '+ficha.alcance;
            }catch(e){if(turno===seleccion)aviso.textContent=e.message;}
        }
        if(!colision)return enviar();
        aviso.textContent='El nombre coincide con un medio catalogado, pero el tamaño o la huella difieren. '+archivo.name+' · '+archivo.size+' bytes.';
        const b=document.createElement('button');
        b.id='murcia-admitir-distinto';b.type='button';b.className='f-btn secondary';
        b.textContent='Incorporar como archivo distinto';b.onclick=enviar;
        aviso.after(b);
    }

    function ocultar(s,n){
        if(!n)return;
        const valor=n.style.display;
        n.style.display='none';
        s.restaurar.push(()=>{n.style.display=valor;});
    }
    function nota(s,id,texto){
        const cuerpo=el(id), n=document.createElement('p');
        for(const hijo of cuerpo.children)ocultar(s,hijo);
        n.className='sec-hint';n.textContent=texto;cuerpo.append(n);
        s.restaurar.push(()=>n.remove());
    }
    function pulsacion(s,boton,accion){
        boton.addEventListener('click',e=>{e.preventDefault();e.stopImmediatePropagation();accion();},
            {capture:true,signal:s.eventos.signal});
    }
    function detalle(s){
        const f=s.ficha;
        return [f.nombre,f.alcance,f.audioResumen,f.mapa?.sin_posicion ||
            (f.mapa?.fuente+' · '+f.mapa.puntos+' posiciones GPS. '+f.mapa.cobertura)].filter(Boolean).join('\n');
    }
    function estado(s){
        const hecho=s.ficha.estado==='analizado';
        s.progreso.textContent=detalle(s);s.progreso.dataset.estado=s.ficha.estado;
        s.analizar.textContent=hecho?'Consultar análisis del archivo':'Analizar archivo';
        s.trayecto.disabled=!!s.ficha.mapa?.sin_posicion || !s.ficha.mapa?.puntos;
        s.trayecto.title=s.trayecto.disabled?(s.ficha.mapa?.sin_posicion||'Sin posición GPS.'):'Encuadrar las posiciones de este archivo';
        s.exportar.disabled=!hecho;
    }
    async function informe(s){
        const f=s.ficha;
        s.caja.hidden=false;
        if(f.estado!=='analizado'){
            s.texto.textContent=f.nombre+'\nSHA-256 · '+f.sha256+'\n'+f.alcance;
            return;
        }
        try{
            const d=await json(f.informeUrl,{signal:s.eventos.signal});
            if(s!==sesion)return;
            if(d.id!==f.id || d.sha256!==f.sha256)throw Error('El informe recibido pertenece a otro archivo.');
            const gps=d.gps, medio=d.medio;
            const lineas=[d.nombre,'SHA-256 · '+d.sha256,d.bytes+' bytes · '+d.estado,
                (medio.video?'Vídeo':'Fotografía')+' · '+medio.width+' × '+medio.height+' px',
                medio.video && medio.duracion+' s · '+medio.fps+' fps',f.audioResumen,
                'GPS · '+gps.fuente+' · '+gps.puntos+' posiciones · '+gps.posiciones_en_ortofoto+' en la ortofoto local.',
                gps.temporizacion,d.alcance];
            s.texto.textContent=lineas.filter(Boolean).join('\n');
            // Una previsualización acotada mantiene manejables los informes de trayectos largos.
            const muestra=(gps.observaciones||[]).slice(0,5);
            s.puntos.textContent=muestra.map(p=>(!f.mapa.sin_posicion && Number.isFinite(p.t)?p.t+' s · ':'')+p.lat+'°, '+p.lon+'°').join('\n');
            s.posiciones.hidden=!muestra.length;
            s.posiciones.firstElementChild.textContent='Posiciones de la fuente ('+muestra.length+' de '+gps.puntos+')';
        }catch(e){if(s===sesion)s.texto.textContent=e.message;}
    }

    async function analizar(s){
        if(s.ficha.estado==='analizado'){estado(s);return;}
        s.analizar.disabled=true;s.progreso.textContent='Leyendo las pistas y la posición GPS del archivo…';
        try{
            const {ficha}=await post(api+'/'+s.ficha.id+'/analizar');
            if(s!==sesion)return;
            s.ficha=ficha;
            await s.actualizar(ficha);
            if(s!==sesion)return;
            estado(s);
            if(!s.caja.hidden)await informe(s);
        }catch(e){if(s===sesion)s.progreso.textContent=e.message;}
        finally{if(s===sesion)s.analizar.disabled=false;}
    }

    async function exportar(s){
        s.exportar.disabled=true;s.ruta.textContent='Guardando informe en el proyecto…';
        try{
            const res=await post(api+'/'+s.ficha.id+'/exportar');
            if(s===sesion)s.ruta.textContent=res.ruta+'\nSHA-256 del informe · '+res.sha256;
        }catch(e){if(s===sesion)s.ruta.textContent=e.message;}
        finally{if(s===sesion)s.exportar.disabled=false;}
    }
    function cerrar(){
        nuevaSeleccion();
        if(!sesion)return;
        const s=sesion;sesion=null;s.eventos.abort();
        for(const restaurar of s.restaurar.reverse())restaurar();
    }
    function abrir(ficha,actualizar){
        const s=sesion={ficha,actualizar,restaurar:[],eventos:new AbortController()};
        const panel=el('study-analysis');
        el('murcia-detalles-capitulo').append(panel);panel.hidden=false;
        s.restaurar.push(()=>{panel.hidden=true;panel.open=false;});
        s.analizar=el('study-analysis-start');s.progreso=el('study-analysis-progress');
        s.trayecto=panel.querySelector('[onclick="fitTrack()"]');
        const titulo=s.trayecto.title,disabled=s.trayecto.disabled;
        s.restaurar.push(()=>{s.trayecto.title=titulo;s.trayecto.disabled=disabled;delete s.progreso.dataset.estado;});
        s.analizar.disabled=false;s.analizar.title='Leer las pistas y los metadatos GPS de este archivo';
        s.progreso.style.display='block';
        for(const id of ['video-track-info','photo-controls','photo-status','trayecto-empty','study-compare-points'])ocultar(s,el(id));
        for(const id of ['study-open-inventory','study-open-review-points'])ocultar(s,el(id));
        pulsacion(s,s.analizar,()=>analizar(s));
        for(const k of ['firmes','senales','marcas_viales','contencion_balizamiento']){
            const capa=el('vision-layer-'+k),descarga=el('vision-export-'+k),contador=el('vision-count-'+k);
            const anterior={disabled:capa.disabled,checked:capa.checked,descarga:descarga.disabled,titulo:contador.title,texto:contador.textContent};
            capa.disabled=true;capa.checked=false;descarga.disabled=true;contador.textContent='0';contador.title='Sin resultados de visión para este archivo.';
            s.restaurar.push(()=>{capa.disabled=anterior.disabled;capa.checked=anterior.checked;descarga.disabled=anterior.descarga;contador.textContent=anterior.texto;contador.title=anterior.titulo;});
        }
        nota(s,'study-locucion-body',ficha.audioResumen+' Las grabaciones de campo y las locuciones de los capítulos tienen otra identidad.');
        const sec=el('study-report-body').querySelector('.estudio-sec'),generar=sec.querySelector('button[onclick*="generateReport"]');
        for(const n of sec.children)if(n!==generar)ocultar(s,n);
        s.caja=document.createElement('div');s.caja.id='murcia-informe-anexo';s.caja.hidden=true;
        s.texto=document.createElement('p');s.texto.style.cssText='white-space:pre-line;overflow-wrap:anywhere';
        s.posiciones=document.createElement('details');s.posiciones.hidden=true;
        s.puntos=document.createElement('pre');s.posiciones.append(document.createElement('summary'),s.puntos);
        s.exportar=document.createElement('button');s.exportar.type='button';s.exportar.id='murcia-exportar-anexo';
        s.exportar.className='f-btn secondary';s.exportar.textContent='Exportar informe JSON';
        s.ruta=document.createElement('p');s.ruta.setAttribute('role','status');
        s.ruta.style.cssText='white-space:pre-line;overflow-wrap:anywhere';
        s.caja.append(s.texto,s.posiciones,s.exportar,s.ruta);sec.append(s.caja);s.restaurar.push(()=>s.caja.remove());
        pulsacion(s,generar,()=>informe(s));pulsacion(s,s.exportar,()=>exportar(s));
        estado(s);
        if(el('tab-plugins').classList.contains('active'))window.loadPluginsTab();
    }
    const normales=window.loadPluginsTab;
    window.loadPluginsTab=(...args)=>{
        if(!sesion)return normales?.(...args);
        const lista=el('murcia-complementos'), b=document.createElement('button');
        el('plugins-refresh').previousElementSibling.textContent='Materiales de '+sesion.ficha.nombre;
        b.id='murcia-complemento-informe-anexo';b.type='button';b.className='f-btn secondary';b.textContent='Informe del capítulo';
        b.onclick=()=>{
            document.querySelector('.stab[data-tab="video"]').click();
            const cabecera=document.querySelector('.lgroup-hdr[aria-controls="study-report-body"]');
            if(cabecera.getAttribute('aria-expanded')==='false')cabecera.click();
            informe(sesion);
        };
        const analisis=document.createElement('button');analisis.id='murcia-complemento-analisis-anexo';
        analisis.type='button';analisis.className='f-btn secondary';analisis.textContent='Análisis del archivo';
        analisis.onclick=()=>{document.querySelector('.stab[data-tab="video"]').click();window.MurciaVideoNativo.herramientas();};
        lista.replaceChildren(b,analisis);
    };
    window.MurciaAnexo={listar:async()=>(await json(api)).fichas,nuevaSeleccion,
        seleccionActual:turno=>seleccion===turno,admitir,abrir,cerrar};
})();
