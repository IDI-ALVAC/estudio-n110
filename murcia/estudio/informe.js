/* Informe y consulta de audio. Los tiempos se expresan desde el original. */
(() => {
    'use strict';
    const fmt = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 3 });
    const segundos = t => fmt.format(t) + ' s';
    const r6 = n => Math.round(n * 1e6) / 1e6;
    let sesion = null;
    let biblioteca = null;

    function preparados(id) {
        biblioteca ??= leer('/estudio-n110/murcia/estudio/informe/preparados.json').catch(e=>{biblioteca=null;throw e;});
        return biblioteca.then(libro=>{
            if(!libro[id])throw Error('Falta el informe preparado del capítulo.');
            return libro[id];
        });
    }

    function versionActual(s,doc){
        if(doc.video!==s.ficha.id || !Array.isArray(doc.etiquetas))throw Error('La revisión no corresponde al capítulo.');
        if(!s.revision || s.revision.version<=doc.version)s.revision=doc;
        return s.revision;
    }

    async function documento(s,revisiones,locuciones){
        const libros=await preparados(s.ficha.id);
        const variante=s.nativos?.variante.value || 'tecnico';
        const preparado=libros[variante];
        const instrucciones=s.nativos?.instrucciones.value.trim() || '';
        const secciones=[...preparado.secciones];
        const rev=revisiones;
        const incluir=variante==='conservacion'?rev.etiquetas.filter(e=>e.estado==='aceptada'):rev.etiquetas;
        const datosRevision=['Versión '+rev.version+' · '+rev.etiquetas.length+' etiquetas guardadas.'];
        if(variante!=='resumen'){
            if(variante==='conservacion' && !incluir.length)datosRevision.push('La revisión carece de etiquetas aceptadas para valorar actuaciones.');
            for(const e of incluir)datosRevision.push('f'+e.frame+' · '+segundos(e.frame/s.ficha.fps)+' · '+e.grupo+' · '+e.estado+' · '+e.descripcion);
        }
        secciones.push({titulo:'Revisión vigente',parrafos:datosRevision});
        if(locuciones.length){
            const tiempos=locuciones.map(t=>segundos(t.inicio)+' a '+segundos(t.fin)+' del original.');
            secciones.push({titulo:'Locución posterior del técnico',parrafos:variante==='resumen'?
                [locuciones.length+' tomas guardadas en el capítulo.']:tiempos});
        }
        if(instrucciones)secciones.push({titulo:'Indicaciones del redactor',parrafos:[instrucciones]});
        return {variante,titulo:preparado.titulo,instrucciones,version_revision:rev.version,secciones};
    }

    function nodo(tipo, texto) {
        const el = document.createElement(tipo);
        if (texto != null) el.textContent = texto;
        return el;
    }

    function boton(texto, accion) {
        const b = nodo('button', texto);
        b.type = 'button';
        b.addEventListener('click', accion);
        return b;
    }

    async function leer(url, signal) {
        const res = await fetch(url, { signal, cache: 'no-store' });
        if (!res.ok) throw Error('No se pudo leer ' + url + ' (HTTP ' + res.status + ').');
        return res.json();
    }

    function metodo(g) {
        if (g.metodo === 'estimacion_sin_imagen')
            return 'Tiempo estimado desde los capítulos vecinos. Falta la imagen de este intervalo.';
        if (g.metodo === 'traslado_reloj')
            return 'Reloj trasladado desde el capítulo 02. Cotejo acústico entre ' +
                segundos(g.cotejo[0]) + ' y ' + segundos(g.cotejo[1]) + ' del original. Fuera de ese tramo el tiempo es estimado.';
        return 'Sincronización acústica con la cámara.';
    }

    function posicion(t, p, zona) {
        if (![t, p.lon, p.lat].every(Number.isFinite)) throw Error('Posición GPS incompleta.');
        return { t_original: r6(t), lon:p.lon, lat:p.lat, altitud_m:p.ele ?? p.alt ?? null,
            fix:p.fix ?? null, dop:p.dop ?? null, segmento:p.segment ?? null, zona };
    }

    async function reunir(s) {
        const f = s.ficha;
        const sig = s.cancel.signal;
        const [doc, track, recinto, locucion] = await Promise.all([
            leer('/api/murcia/revision?video=' + encodeURIComponent(f.id), sig),
            f.track ? leer(f.track, sig) : null,
            ['GX010016','GX060016'].includes(f.id) ? leer('/estudio-n110/murcia/salidas-murcia/recinto.json',sig) : [],
            leer('/api/murcia/locucion?solo=tomas&video='+encodeURIComponent(f.id),sig)
        ]);
        const revisiones=versionActual(s,doc);
        const informe=await documento(s,revisiones,locucion.tomas);
        if (revisiones.video.replace(/\.mp4$/i, '') !== f.id || !Array.isArray(revisiones.etiquetas))
            throw Error('Las revisiones recibidas no corresponden a este original.');
        const teclado=f.id==='GX010017';
        const zona = teclado ? 'paquete GPS de prueba de teclado con reloj propio' : 'vídeo';
        const dt = f.id === 'GX010016' ? 95 : 0;
        const gps = (track?.points || []).map(p => {
            const punto=posicion(p.t + dt,p,zona);
            if(teclado){punto.t_paquete_s=punto.t_original;punto.t_original=null;}
            return punto;
        });
        for (const tramo of recinto.filter(c => c.video === f.nombre))
            gps.push(...tramo.puntos.map(p => posicion(p.t, p, 'recinto')));
        gps.sort((a,b) => a.t_original-b.t_original);
        const grabadoras = await s.grabadoras;
        return { original:f.nombre, id:f.id, fecha:f.fecha, md5_drive:f.md5, fps:f.fps,
            duracion_original_s:f.duracionOriginal, intervalo_reproductor_s:f.video ? [f.inicio,f.fin] : null,
            reloj:'Segundos desde el comienzo del archivo original. Fotogramas en base cero.',
            alcance:f.alcance, audio_camara:f.audioResumen, foto_y_gps:'Las posiciones GPS corresponden a la cámara.',
            fotos:f.fotos || [], inventario:f.inventario || [], gps, grabadoras,locuciones:locucion.tomas,
            variante:informe.variante,instrucciones:informe.instrucciones,informe,
            revision_version:revisiones.version, etiquetas:revisiones.etiquetas, exportado_utc:new Date().toISOString() };
    }

    function tablaCSV(d) {
        const filas = [['tipo','original','t_original_s','fin_s','fotograma','grupo','descripcion','estado',
            'longitud_camara','latitud_camara','id','referencia','bbox','version_revision','t_paquete_s']];
        const fila = (tipo,t,fin,frame,grupo,desc,estado,lon,lat,id,ref,caja,tPaquete) =>
            filas.push([tipo,d.original,t,fin,frame,grupo,desc,estado,lon,lat,id,ref,caja,d.revision_version,tPaquete]);
        fila('ficha',null,null,null,null,d.alcance,null,null,null,d.md5_drive);
        fila('informe',null,null,null,d.variante,d.informe.titulo);
        for(const sec of d.informe.secciones)for(const p of sec.parrafos)fila('texto_informe',null,null,null,sec.titulo,p);
        for(const t of d.locuciones)fila('locucion',t.inicio,t.fin,null,null,t.origen,null,null,null,t.id,t.sha256);
        fila('audio_camara',null,null,null,null,d.audio_camara);
        for (const p of d.fotos) fila('foto',p.t,null,p.frame,null,p.leyenda,null,null,null,null,p.url);
        for (const p of d.inventario)
            fila('inventario',p.segundo,null,Math.round(p.segundo*d.fps),p.grupo,p.observacion,null,null,null,null,p.ruta);
        for (const p of d.etiquetas)
            fila('revision',p.frame/d.fps,null,p.frame,p.grupo,p.descripcion,p.estado,null,null,p.id,p.referencia,
                p.bbox ? JSON.stringify(p.bbox) : null);
        for (const g of d.grabadoras) {
            fila('cobertura_grabadora',g.inicio,g.fin,null,g.nombre,metodo(g),null,null,null,g.sha256);
            for (const p of g.pasajes) fila('pasaje_automatico',p.inicio,p.fin,null,g.nombre,p.texto,
                p.estimado ? 'tiempo estimado' : 'pasaje automático',null,null,null,g.sha256);
        }
        for (const p of d.gps) fila(p.t_paquete_s==null?'GPS_camara':'GPS_paquete',p.t_original,null,null,p.zona,null,null,p.lon,p.lat,null,null,null,p.t_paquete_s);
        function celda(valor) {
            if (valor == null) return '';
            if (typeof valor === 'number') return String(valor);
            let texto = String(valor);
            if (/^\s*[=+@-]|^[\t\r\n]/.test(texto)) texto = "'" + texto;
            return '"' + texto.replaceAll('"','""') + '"';
        }
        return '\ufeff' + filas.map(f => f.map(celda).join(',')).join('\r\n') + '\r\n';
    }

    function geojson(d) {
        const features = d.gps.map(({lon,lat,...p}) => ({type:'Feature',
            properties:{original:d.original,tipo:p.t_paquete_s==null?'GPS_camara':'GPS_paquete',...p},
            geometry:{type:'Point',coordinates:[lon,lat]}}));
        for (const p of d.etiquetas) features.push({type:'Feature', geometry:null,
            properties:{original:d.original,tipo:'revision',t_original:p.frame/d.fps,...p}});
        for (const p of d.inventario) features.push({type:'Feature', geometry:null,
            properties:{original:d.original,tipo:'inventario',t_original:p.segundo,...p}});
        return {type:'FeatureCollection',original:d.original,md5_drive:d.md5_drive,version_revision:d.revision_version,
            informe:d.informe,locuciones:d.locuciones,
            nota:'GPS de la cámara en WGS84. Los objetos con posición sin medir tienen geometría nula.',
            features};
    }

    async function guardar(s,formato,mime,contenido) {
        const signal=s.cancel.signal;
        const sesionLocal=await leer('/api/session',signal);
        const q=new URLSearchParams({video:s.ficha.id,formato});
        const r=await fetch('/api/murcia/exportar?'+q,{
            method:'POST',signal,body:new Blob([contenido],{type:mime}),
            headers:{'Content-Type':mime,'X-Murcia-Exportar':'1','X-Geocoex-Token':sesionLocal.token}
        });
        const respuesta=await r.json();
        if(!r.ok) throw Error(respuesta.error || 'No se pudo guardar la exportación.');
        return respuesta;
    }

    function textoInforme(d) {
        const a=nodo('article'),informe=d.informe;
        a.className='murcia-documento-informe';
        a.dataset.variante=informe.variante;a.dataset.version=String(informe.version_revision);
        a.append(nodo('h2',informe.titulo));
        for(const sec of informe.secciones){
            const bloque=nodo('section');
            bloque.append(nodo('h3',sec.titulo));
            for(const p of sec.parrafos)bloque.append(nodo('p',p));
            a.append(bloque);
        }
        return a;
    }

    async function mostrarPreparado(s){
        const orden=++s.presentacion;
        try{
            const [revisiones,locucion]=await Promise.all([
                s.revision || leer('/api/murcia/revision?video='+encodeURIComponent(s.ficha.id),s.cancel.signal),
                leer('/api/murcia/locucion?solo=tomas&video='+encodeURIComponent(s.ficha.id),s.cancel.signal)
            ]);
            const informe=await documento(s,versionActual(s,revisiones),locucion.tomas);
            if(sesion!==s || orden!==s.presentacion)return;
            s.vista.replaceChildren(textoInforme({informe}));
            if(s.pdf && window.MurciaDatosPages){
                s.pdf.disabled=!window.MurciaDatosPages.pdfDisponible(s.ficha,informe);
                s.pdf.title=s.pdf.disabled?'Para guardar esta versión como PDF, abre Otras exportaciones y elige Imprimir informe.':'Descargar el PDF preparado.';
            }
        }catch(e){if(sesion===s && orden===s.presentacion)s.estado.textContent=e.message;}
    }

    function imprimir(d) {
        document.querySelector('#murcia-impresion-informe')?.remove();
        const articulo=textoInforme(d);
        articulo.id='murcia-impresion-informe';
        const style=nodo('style');
        style.textContent='@media screen{#murcia-impresion-informe{display:none}}'+
            '@media print{body:has(>#murcia-impresion-informe)>:not(#murcia-impresion-informe){display:none!important}'+
            'html,body:has(>#murcia-impresion-informe){height:auto!important;overflow:visible!important}'+
            '#murcia-impresion-informe{display:block!important;position:static;color:#111;background:white;font:11pt/1.45 Arial,sans-serif}'+
            '#murcia-impresion-informe h2,#murcia-impresion-informe h3{break-after:avoid}}';
        articulo.append(style); document.body.append(articulo);
        window.addEventListener('afterprint',()=>articulo.remove(),{once:true});
        window.print();
    }

    async function resultado(s,tipo,b) {
        b.disabled=true;
        try {
            if(tipo==='pdf'){
                const id=encodeURIComponent(s.ficha.id);
                const [revision,voz]=await Promise.all([
                    leer('/api/murcia/revision?video='+id,s.cancel.signal),
                    leer('/api/murcia/locucion?solo=tomas&video='+id,s.cancel.signal)]);
                const informe=await documento(s,versionActual(s,revision),voz.tomas);
                if(sesion!==s)return;
                const recibo=await guardar(s,'pdf','application/json',JSON.stringify(informe));
                if(sesion===s)s.estado.textContent='Guardado · '+recibo.ruta;
                return;
            }
            const datos=await reunir(s);
            if (sesion!==s) return;
            if (tipo==='informe') {
                s.vista.replaceChildren(textoInforme(datos));
            } else if (tipo==='imprimir') {
                imprimir(datos);
            } else {
                const mime={json:'application/json',csv:'text/csv;charset=utf-8',geojson:'application/geo+json'};
                const contenido=tipo==='csv' ? tablaCSV(datos) : JSON.stringify(tipo==='geojson' ? geojson(datos) : datos,null,2);
                const guardado=await guardar(s,tipo,mime[tipo],contenido);
                if(sesion!==s)return;
                s.estado.textContent='Guardado · '+guardado.ruta;
                return;
            }
            s.estado.textContent='Revisión ' + datos.revision_version + ' · ' + datos.etiquetas.length + ' etiquetas.';
        } catch(e) {
            if (sesion===s) s.estado.textContent=e.message;
        } finally { b.disabled=false; }
    }

    function detener(s) {
        s.orden++;
        if (!s.audio) return;
        s.audio.onloadedmetadata=null;
        s.audio.ontimeupdate=null;
        s.audio.pause();
    }

    function reproducir(s,g,t,fin) {
        detener(s);
        const orden=s.orden;
        const audio=s.audio;
        const inicioAudio=Math.max(0,t+g.audio_menos_original);
        const finAudio=fin+g.audio_menos_original;
        const url='/voz-murcia/'+g.sha256+'.m4a';
        const escucha=() => {
            if (sesion!==s || s.orden!==orden) return;
            audio.currentTime=inicioAudio;
            audio.ontimeupdate=()=>{if (audio.currentTime>=finAudio && !audio.paused) audio.pause();};
            audio.play().catch(e=>{if(sesion===s && s.orden===orden) s.audioEstado.textContent='No se pudo reproducir: '+e.message;});
        };
        audio.hidden=false;
        const estima=(!g.imagen || (g.cotejo.length && (t<g.cotejo[0] || fin>g.cotejo[1])));
        s.audioEstado.textContent=g.nombre+' desde '+segundos(inicioAudio)+' de la grabadora.'+
            (estima ? ' Tiempo estimado.' : '')+(!g.imagen ? ' Intervalo sin imagen.' : '');
        audio.onerror=()=>{if (sesion===s && orden===s.orden) s.audioEstado.textContent='La copia local de la grabadora no está disponible.';};
        if (audio.getAttribute('src')===url && audio.readyState>=1) { escucha(); return; }
        audio.onloadedmetadata=()=>{audio.onloadedmetadata=null;escucha();};
        audio.src=url; audio.load();
    }

    async function controlesAudio(s, panel) {
        try {
            const grupos=await s.grabadoras;
            if (sesion!==s) return;
            if (!grupos.length) return;
            const audio=nodo('audio'); s.audio=audio; audio.controls=true; audio.preload='none'; audio.hidden=true;
            const opciones=nodo('select');
            opciones.setAttribute('aria-label','Pasaje de grabadora');
            opciones.append(new Option('Instante actual del original',''));
            const indice=[];
            for (const g of grupos) {
                panel.append(nodo('p',g.nombre+' · '+segundos(g.inicio)+' a '+segundos(g.fin)+' del original. '+metodo(g)));
                for (const p of g.pasajes) {
                    opciones.append(new Option(segundos(p.inicio)+' · '+p.texto+(p.estimado?' · tiempo estimado':''),String(indice.length)));
                    indice.push({g,p});
                }
            }
            const consulta = () => opciones.value==='' ? null : indice[Number(opciones.value)];
            const localizar=boton('Ir al pasaje',()=>{
                const x=consulta();
                if (x?.g.imagen) s.host.dispatchEvent(new CustomEvent('murcia-tiempo',{detail:x.p.inicio,bubbles:true}));
            });
            localizar.disabled=true;
            opciones.addEventListener('change',()=>{
                detener(s); audio.hidden=true; s.audioEstado.textContent='';
                localizar.disabled=!consulta()?.g.imagen;
            });
            const escuchar=boton('Escuchar grabadora',()=>{
                const x=consulta();
                if(x) { reproducir(s,x.g,x.p.inicio,x.p.fin); return; }
                const t=Number(s.tiempo());
                const g=grupos.find(g=>Number.isFinite(t) && t>=g.inicio && t<g.fin);
                if(!g) { detener(s); s.audioEstado.textContent='El instante actual queda fuera de las grabaciones asociadas.'; return; }
                reproducir(s,g,t,g.fin);
            });
            panel.append(nodo('p','Transcripción automática. Cada pasaje conserva el tiempo de la grabadora.'),
                opciones,localizar,escuchar,audio,s.audioEstado);
        } catch(e) { if (sesion===s) panel.append(nodo('p',e.message)); }
    }

    async function controlesAudioNativos(s,ui){
        const grupos=await s.grabadoras;if(sesion!==s)return;
        const {panel,opciones,ver,escuchar,origen,audio,estado}=ui;
        const ancla=document.createComment('grabadora de campo');
        panel.before(ancla);s.restaurarGrabadora=()=>{ancla.replaceWith(panel);panel.hidden=true;};
        const ventana=document.getElementById('transcript-window'),texto=document.getElementById('tw-list');
        panel.hidden=true;s.audio=audio;s.audioEstado=estado;audio.hidden=true;estado.textContent='';
        origen.textContent=grupos.map(g=>g.nombre+' · '+segundos(g.inicio)+' a '+segundos(g.fin)+' del original. '+metodo(g)).join(' ');
        opciones.replaceChildren(new Option('Instante actual del original',''));
        const pasajes=grupos.flatMap(g=>g.pasajes.map(p=>({g,p})));
        pasajes.forEach(({p},i)=>opciones.add(new Option(segundos(p.inicio)+' · '+p.texto+(p.estimado?' · tiempo estimado':''),String(i))));
        const elegido=()=>opciones.value===''?null:pasajes[Number(opciones.value)];
        function enlazar(n,tipo,fn){n.addEventListener(tipo,e=>{e.stopImmediatePropagation();e.preventDefault();fn()},{capture:true,signal:s.cancel.signal})}
        ver.disabled=true;
        enlazar(opciones,'change',()=>{detener(s);audio.hidden=true;estado.textContent='';ver.disabled=!elegido()?.g.imagen});
        enlazar(ver,'click',()=>{const x=elegido();if(x?.g.imagen)s.host.dispatchEvent(new CustomEvent('murcia-tiempo',{detail:x.p.inicio,bubbles:true}))});
        enlazar(escuchar,'click',()=>{const x=elegido();if(x)return reproducir(s,x.g,x.p.inicio,x.p.fin);const t=Number(s.tiempo()),g=grupos.find(g=>t>=g.inicio&&t<g.fin);if(g)reproducir(s,g,t,g.fin);else{detener(s);estado.textContent='El instante actual queda fuera de las grabaciones asociadas.'}});
        enlazar(ui.verTexto,'click',()=>{
            ventana.style.display='flex';ventana._closed=false;
            if(typeof restoreMinimizedWindow==='function')restoreMinimizedWindow(ventana);
            document.getElementById('tw-title').textContent='Transcripción';
            document.getElementById('tw-state').textContent=s.ficha.nombre;
            texto.replaceChildren(nodo('p',s.ficha.audioResumen),panel);panel.hidden=!grupos.length;
            for(const g of grupos){texto.append(nodo('strong',g.nombre));for(const p of g.pasajes)texto.append(nodo('p',segundos(p.inicio)+' · '+p.texto+(p.estimado?' · Tiempo estimado.':'')))}
        });
    }

    function cerrar() {
        if(!sesion) return;
        const s=sesion;
        sesion=null; s.cancel.abort();
        detener(s);
        if(s.nativos){s.restaurarGrabadora?.();document.getElementById('transcript-window').style.display='none';}
        if(s.audio){s.audio.onerror=null;s.audio.removeAttribute('src');s.audio.load();}
        s.host.replaceChildren();
    }

    function abrir(contenedor,ficha,obtenerTiempo,nativos=null) {
        cerrar();
        const s={host:contenedor,ficha,nativos,tiempo:obtenerTiempo,cancel:new AbortController(),orden:0,presentacion:0,
            vista:nodo('div'),estado:nodo('p'),audioEstado:nodo('p'),audio:null};
        sesion=s;
        s.grabadoras=leer('/estudio-n110/murcia/estudio/grabadoras.json',s.cancel.signal).then(data=>data[ficha.id]||[]);
        s.estado.setAttribute('role','status'); s.audioEstado.setAttribute('role','status');
        const audio=nodo('section');
        audio.append(nodo('h3','Audio de cámara y grabadora'),nodo('p',ficha.audioResumen));
        const acciones=nodo('div');
        acciones.className='murcia-informe-acciones';
        for (const [tipo,nombre] of [['informe','Ver informe'],['pdf','Guardar PDF'],['imprimir','Imprimir informe'],['json','Guardar JSON'],
            ['csv','Guardar CSV'],['geojson','Guardar GeoJSON']]) {
            const b=boton(nombre,()=>resultado(s,tipo,b)); acciones.append(b);
        }
        if(nativos){
            acciones.firstElementChild.remove();
            for(const b of acciones.querySelectorAll('button'))b.classList.add('f-btn','secondary');
            const pdf=acciones.firstElementChild;s.pdf=pdf;pdf.textContent='Exportar PDF';
            const cabecera=nodo('header'),titulo=nodo('strong','Informe'),otras=nodo('details');
            const volver=boton('Volver al mapa',()=>{contenedor.hidden=true;nativos.generar.focus();});
            volver.className='f-btn secondary';cabecera.append(titulo,volver);
            otras.append(nodo('summary','Otras exportaciones'),acciones);s.vista.tabIndex=-1;
            nativos.generar.addEventListener('click',e=>{e.preventDefault();e.stopImmediatePropagation();
                contenedor.hidden=false;s.vista.focus();mostrarPreparado(s);
            },{capture:true,signal:s.cancel.signal});
            const refrescar=()=>{if(!contenedor.hidden)mostrarPreparado(s);};
            nativos.variante.addEventListener('change',refrescar,{signal:s.cancel.signal});
            nativos.instrucciones.addEventListener('change',refrescar,{signal:s.cancel.signal});
            document.addEventListener('murcia-locucion-guardada',ev=>{if(ev.detail===ficha.id)refrescar();},{signal:s.cancel.signal});
            s.vista.setAttribute('aria-label','Informe del capítulo');
            contenedor.setAttribute('role','region');contenedor.setAttribute('aria-label','Informe');
            contenedor.replaceChildren(cabecera,pdf,otras,s.estado,s.vista);
            controlesAudioNativos(s,nativos).catch(e=>{
                if(sesion===s)nativos.transcripcion.textContent='No se pudieron consultar los pasajes de grabadora. '+e.message;
            });
            return;
        }
        contenedor.replaceChildren(audio,acciones,s.estado,s.vista);
        if (ficha.urlEstudioAnterior) {
            const link=nodo('a','Abrir este capítulo en Estudio de carretera');
            link.href=ficha.urlEstudioAnterior;
            acciones.append(link);
        }
        controlesAudio(s,audio);
    }
    window.InformeMurcia={abrir,cerrar,revisar(doc){
        const s=sesion;
        if(!s?.nativos || doc.video!==s.ficha.id || doc.version===s.revision?.version)return;
        versionActual(s,doc);if(!s.host.hidden)mostrarPreparado(s);
    }};
})();

