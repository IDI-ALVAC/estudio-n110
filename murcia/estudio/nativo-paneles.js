/* Adaptación del contenido de Murcia a los controles del Estudio de carretera. */
(() => {
    'use strict';
    const claves=['firmes','senales','marcas_viales','contencion_balizamiento'];
    const nombres=['Firmes','Señalización','Marcas Viales','Contención y balizamiento'];
    const el=id=>document.getElementById(id);
    const segundos=t=>Number(t).toLocaleString('es-ES',{maximumFractionDigits:2});
    let actual=null;

    function al(s,n,tipo,fn){
        if(!n)return;
        n.addEventListener(tipo,e=>{e.preventDefault();e.stopImmediatePropagation();fn(e)},
            {capture:true,signal:s.cancel.signal});
    }
    function caja(padre,id){
        const n=document.createElement('div');n.id=id;padre.append(n);return n;
    }
    function emitir(tipo,detail){document.dispatchEvent(new CustomEvent(tipo,{detail}))}
    function abrirDetalle(id){
        const dialog=el('study-vision-details');
        if(typeof openStudyVisionDetails==='function')openStudyVisionDetails();
        else{document.body.append(dialog);if(!dialog.open)dialog.show()}
        const panel=el(id);panel.hidden=false;panel.open=true;panel.scrollIntoView({block:'nearest'});
    }
    function fotoEn(s,frame){return s.f.fotos.find(p=>p.frame===frame)}
    function fotografia(s,fila,imagen,enlace){
        const img=el(imagen),a=el(enlace),p=fila && fotoEn(s,fila[1]);
        img.hidden=a.hidden=!p;
        if(!p){img.removeAttribute('src');a.removeAttribute('href');delete img.dataset.id;return;}
        img.dataset.id=fila[0];img.alt=fila[3]+' · '+s.f.nombre+' · f'+fila[1];
        if(img.getAttribute('src')!==p.url)img.src=p.url;
        a.href=p.url;
    }
    function prepararFotos(s){
        const select=el('study-review-point'),foto=el('study-review-img'),enlace=el('study-review-full');
        select.replaceChildren(...s.f.fotos.map((p,i)=>new Option(`${segundos(p.t)} s · f${p.frame}`,String(i))));
        const elegida=()=>s.f.fotos[Number(select.value)];
        function detalle(){
            const p=elegida();if(!p)return;
            el('study-review-note').textContent=p.leyenda;foto.src=p.url;foto.alt=p.leyenda;
            enlace.href=p.url;enlace.hidden=false;el('study-review-feedback').textContent='';
            const tiene=(s.indices?.get(p.frame)||[]).some(r=>r[5]===2||r[5]===3);
            el('study-review-marks-row').hidden=!tiene;
            el('study-review-marks').checked=false;window.RevisionMurcia.referenciaOptica(false);
        }
        s.fotoDetalle=detalle;al(s,select,'change',detalle);
        el('study-open-review-points').hidden=!s.f.fotos.length;el('study-review').hidden=!s.f.fotos.length;
        al(s,el('study-open-review-points'),'click',()=>{abrirDetalle('study-review');detalle()});
        al(s,el('study-review-show'),'click',()=>{const p=elegida();if(p)emitir('murcia-foto',{frame:p.frame,t:p.t,url:p.url})});
        al(s,el('study-review-marks'),'change',e=>window.RevisionMurcia.referenciaOptica(e.target.checked));
        detalle();
    }
    function mostrarInventario(s){
        const select=el('inventario-activo');
        const fila=s.inventario[Number(select.value)];if(!fila)return;
        const v3=window.contrasteV3[s.f.id]?.[fila[0]];el('inventario-ficha').textContent=fila[3]+(v3?' · VA · '+v3.estado:'');el('inventario-posicion').textContent=fila[4]?'Recuadro en el fotograma.':'Observación visual sin recuadro.';
        el('inventario-muestra').replaceChildren(new Option(`${segundos(fila[1]/s.f.fps)} s · f${fila[1]}`,String(fila[1])));
        fotografia(s,fila,'murcia-inventario-imagen','inventario-foto');
    }
    function prepararInventario(s){
        al(s,el('inventario-activo'),'change',()=>mostrarInventario(s));
        al(s,el('inventario-muestra'),'change',()=>mostrarInventario(s));
        al(s,el('inventario-ir'),'click',()=>emitir('murcia-tiempo',Number(el('inventario-muestra').value)/s.f.fps));
        al(s,el('study-open-inventory'),'click',()=>{abrirDetalle('inventario-contrastado');mostrarInventario(s)});
        al(s,el('inventario-contrastado'),'toggle',()=>{if(el('inventario-contrastado').open)mostrarInventario(s)});
    }
    function marcas(s,reset=true){
        const origen=el('study-mark-origin').value;const rows=(s.marcas||[]).filter(r=>origen==='modelo'?r[5]<2:r[5]>=2);
        const clases=el('study-mark-class'),obs=el('study-mark-observation');
        if(reset)clases.replaceChildren(new Option('Todas',''),...[...new Set(rows.map(r=>r[3]))].sort().map(v=>new Option(v,v)));
        const visibles=rows.filter(r=>!clases.value||r[3]===clases.value);
        obs.replaceChildren(...visibles.map(r=>new Option(`f${r[1]} · ${r[3]}`,r[0])));s.marcasVisibles=visibles;
        el('study-mark-counts').textContent=`${visibles.length} observaciones del origen seleccionado.`;detalleMarca(s);
    }
    function detalleMarca(s){const r=s.marcasVisibles?.find(x=>x[0]===el('study-mark-observation').value);
        el('study-mark-detail').textContent=r?`${r[3]} · ${segundos(r[1]/s.f.fps)} s`:'';el('study-mark-seek').disabled=!r;
        fotografia(s,r,'murcia-marca-imagen','study-mark-photo');
    }
    function recibir(s,indices,doc,origenes){
        InformeMurcia.revisar(doc);
        s.indices=indices;s.doc=doc;const rows=[...indices.values()].flat();
        const counts=nombres.map(()=>0);const revisadas=new Map(doc.etiquetas.filter(e=>e.referencia).map(e=>[e.referencia,e]));
        for(const row of rows){const edit=revisadas.get(row[0]);counts[edit?nombres.indexOf(edit.grupo):row[2]]++}
        for(const e of doc.etiquetas)if(!e.referencia)counts[nombres.indexOf(e.grupo)]++;
        s.counts=counts;
        for(const [i,k] of claves.entries()){
            const n=counts[i];
            const contador=el('vision-count-'+k);
            contador.textContent=k==='senales'?n+' observaciones de señales':
                k==='contencion_balizamiento'?n+' observaciones':String(n);
            if(k==='senales'){
                const visual=rows.filter(r=>r[2]===i && r[5]>=2).length;
                contador.title=visual+' observaciones de inventario visual; '+rows.filter(r=>r[2]===i && r[5]<2).length+' propuestas automáticas de origen.';
            }
            actualizarDescarga(s,i);
        }
        el('vision-status').textContent=`${rows.length} observaciones de origen · ${doc.etiquetas.length} etiquetas guardadas · versión ${doc.version}.`;
        s.inventario=rows.filter(r=>r[5]>=2);s.marcas=rows.filter(r=>r[2]===2);
        const inv=el('inventario-activo');const ultimo=inv.value;inv.replaceChildren(...s.inventario.map((r,i)=>new Option(`f${r[1]} · ${r[3]}`,String(i))));
        if([...inv.options].some(o=>o.value===ultimo))inv.value=ultimo;
        el('study-open-inventory').hidden=!s.inventario.length;el('inventario-contrastado').hidden=!s.inventario.length;mostrarInventario(s);
        if(el('study-mark-register').open)marcas(s);
        s.fotoDetalle?.();
    }
    async function guardarCapa(s,categoria,formato){
        const status=el('study-download-ready');status.textContent='Preparando archivo…';
        try{
            const auth=await (await fetch('/api/session',{signal:s.cancel.signal})).json();
            const res=await fetch('/api/murcia/capa',{method:'POST',signal:s.cancel.signal,
                headers:{'Content-Type':'application/json','X-Murcia-Exportar':'1','X-Geocoex-Token':auth.token},
                body:JSON.stringify({video:s.f.id,categoria,formato})});
            const data=await res.json();if(!res.ok)throw Error(data.error||'No se pudo exportar la capa.');
            if(actual===s)status.textContent=`${data.registros} observaciones guardadas en ${data.ruta}`;
        }catch(e){if(actual===s)status.textContent=e.message}
    }
    function actualizarDescarga(s,i){
        const k=claves[i],b=el('vision-export-'+k);
        b.disabled=!el('vision-layer-'+k).checked || !s.counts?.[i];
        b.title=b.disabled?'Active '+nombres[i]+' con resultados para exportar':'Exportar '+nombres[i];
    }
    function prepararCapas(s){
        const picker=el('study-export-picker');
        for(const [i,k] of claves.entries()){
            const ctl=el('vision-layer-'+k),descarga=el('vision-export-'+k);ctl.checked=false;
            actualizarDescarga(s,i);
            al(s,ctl,'change',()=>{window.RevisionMurcia.capa(nombres[i],ctl.checked);actualizarDescarga(s,i)});
            al(s,descarga,'click',()=>{s.categoria=k;el('study-export-title').textContent='Guardar '+nombres[i];if(!picker.open)picker.showModal()});
        }
        al(s,picker.querySelector('form'),'submit',()=>{picker.close();guardarCapa(s,s.categoria,el('study-gis-format').value)});
        el('video-inventory-option').hidden=false;el('video-inventory').checked=true;
        al(s,el('video-inventory'),'change',e=>RevisionMurcia.superponer(e.target.checked));
        al(s,el('study-mark-register'),'toggle',()=>{if(el('study-mark-register').open)marcas(s)});
        al(s,el('study-mark-origin'),'change',()=>marcas(s));al(s,el('study-mark-class'),'change',()=>marcas(s,false));
        al(s,el('study-mark-observation'),'change',()=>detalleMarca(s));
        al(s,el('study-mark-seek'),'click',()=>{const r=s.marcasVisibles?.find(x=>x[0]===el('study-mark-observation').value);if(r)emitir('murcia-tiempo',r[1]/s.f.fps)});
        al(s,el('study-mark-excel'),'click',()=>guardarCapa(s,'marcas_viales','xlsx'));
        el('study-download-ready').textContent='';
    }
    function informe(s,tiempo){
        const cont=el('study-report-body').querySelector('.estudio-sec'),voz=el('transcript-box');
        s.informe=caja(el('map-wrap'),'murcia-informe-nativo');
        s.informe.hidden=true;
        const ui={panel:el('study-grabadora'),opciones:el('grabadora-pasaje'),ver:el('grabadora-ver'),
            escuchar:el('study-grabadora').querySelector('button[onclick*="escucharPasajeCampo"]'),
            origen:el('grabadora-origen'),audio:el('grabadora-player'),estado:el('grabadora-estado'),
            verTexto:voz.querySelector('button[onclick*="cargarTranscripcionGuardada"]'),transcripcion:el('transcript-status'),
            generar:cont.querySelector('button[onclick*="generateReport"]'),variante:el('report-variant'),instrucciones:el('report-instructions')};
        const camaraCompleta=s.f.id.endsWith('0016') && s.f.id!=='GX030016';
        ui.transcripcion.style.display='block';
        ui.transcripcion.textContent=camaraCompleta?
            'Transcripción automática ya guardada. El reconocedor no identificó voz en el audio de cámara de la pieza de carretera. La ausencia de texto no acredita ausencia física de voz.':s.f.audioResumen;
        ui.panel.hidden=true;
        const transcribir=voz.querySelector('button[onclick*="transcribeNow"]');
        if(transcribir){
            transcribir.disabled=!camaraCompleta;
            transcribir.title=camaraCompleta?'Consultar el resultado ya preparado para el audio de este vídeo.':
                'La cobertura del audio preparado para esta pieza se consulta en Transcripción.';
            if(camaraCompleta)al(s,transcribir,'click',()=>ui.verTexto.click());
        }
        InformeMurcia.abrir(s.informe,s.f,tiempo,ui);
        window.MurciaLocucion?.abrir(s.f,tiempo);
    }
    function cerrar(){
        if(!actual)return;const s=actual;actual=null;s.cancel.abort();
        window.MurciaLocucion?.cerrar();RevisionMurcia.cerrar();InformeMurcia.cerrar();s.revision?.remove();s.informe?.remove();
        for(const id of ['study-vision-details','study-export-picker'])if(el(id)?.open)el(id).close();
        for(const id of ['study-review','inventario-contrastado','study-mark-register','vision-advanced','study-review-photo'])el(id).open=false;
    }
    async function abrir(f,surface,tiempo){
        cerrar();const s=actual={f,cancel:new AbortController(),inventario:[]};
        const error=el('vision-catalog-error');error.textContent='';
        prepararCapas(s);prepararFotos(s);prepararInventario(s);
        s.revision=caja(el('study-review'),'murcia-revision-nativa');
        informe(s,tiempo);
        s.catalogo=RevisionMurcia.abrir(s.revision,f,surface,tiempo,{soloConsulta:true,alRecibir:(indices,doc,origenes)=>recibir(s,indices,doc,origenes)});
        try{await s.catalogo;}
        catch(e){if(actual===s)error.textContent='No se pudo consultar la visión de '+f.nombre+'. '+e.message;throw e;}
    }
    // El catálogo de la edición Murcia se carga para el archivo elegido junto con sus revisiones.
    window.loadVisionCapabilities=()=>actual?.catalogo?.catch(()=>{});
    window.MurciaPanelesNativos={abrir,situar:t=>{if(actual)RevisionMurcia.situar(t)},cerrar};
})();

