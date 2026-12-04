/* Controles del escritorio de Murcia para el gemelo común y el fotograma local. */
(() => {
    'use strict';
    const el=id=>document.getElementById(id);
    const video=()=>window.MurciaVideoNativo,mapa=()=>window.MurciaMapaNativo;
    const ventanaPNOANativa=window.openPnoaReference;
    const format=(x,n=1)=>x.toLocaleString('es-ES',{maximumFractionDigits:n});
    let ficha=null,panel=null,host=null,visibilityRequest=null,objetivo=null,pendiente=null,terrenoUrl=null;
    const rutaTerreno='/estudio-n110/murcia/estudio/mapa/terreno.json';
    // Los parámetros y la visibilidad de Murcia proceden del recorrido. La carga
    // genérica de una nube los ocultaría cuando el vídeo se sirve por segmentos.
    document.removeEventListener('DOMContentLoaded',window.loadNubeOptions);
    const section=el('murcia-gemelo-grupo');
    const open=section.querySelector('[onclick="generateGemelo()"]');
    open.id='murcia-gemelo-abrir';open.title='Abrir el gemelo ligero de la cámara con sus tramos GPS y el terreno disponible.';
    const params=el('btn-station-map'),measurement=el('study-measure-frame'),info=el('study-station-map'),visibility=el('study-visibility-panel');
    visibility.hidden=false;
    const visibilityDetail=el('study-visibility');
    const cover=el('nube-status');
    window.loadNubeOptions=()=>{
        const data=mapa()?.datosGemelo();
        cover.textContent=data?data.descripcion:'Carga un vídeo para consultar su reconstrucción.';
    };
    const btnCompare=el('study-compare-views');btnCompare.hidden=false;
    const reason='El fotograma permite medir en píxeles. La conversión a metros requiere geometría calibrada en ese mismo fotograma.';
    function decir(s){showToast(s,4400);}
    function abrir(accion='abrir'){
        if(!ficha){
            const selected=objetivo || video()?.estado()?.id || el('media-video-select')?.value || new URLSearchParams(location.search).get('video');
            const id=/(?:GX\d{6}|anexo-[a-f0-9]{64})/.exec(selected||'')?.[0];
            if(!id){decir('Seleccione un capítulo del recorrido en Estudio.');return false;}
            pendiente={id,accion};info.textContent='Cargando el recorrido de '+id+' para abrir el gemelo…';return false;
        }
        const data=mapa()?.datosGemelo();
        if(!data)return false;
        if(!window.GemeloRecorridoLigero){decir('El componente de gemelo del escritorio no está cargado.');return false;}
        if(panel){if(panel.dataset.min==='1')restoreMinimizedWindow(panel);return true;}
        panel=document.createElement('section');panel.id='murcia-gemelo-ventana';
        panel.setAttribute('aria-label','Gemelo del recorrido de Murcia');
        const hdr=document.createElement('header');hdr.className='murcia-gemelo-barra';hdr.textContent='Gemelo digital · '+data.id;
        host=document.createElement('div');host.className='murcia-gemelo-cuerpo';panel.append(hdr,host);el('map-wrap').append(panel);
        makeDraggable(panel,hdr,{onClose:cerrarVentana});
        // El escritorio comparte la cuadrícula entre vídeo y ventanas registradas.
        if(!ventanasCuadricula.includes(panel.id))ventanasCuadricula.push(panel.id);
        const fuente=ficha.anexo?'GPS del archivo · '+(ficha.mapa?.fuente||'fuente sin identificar'):'GoPro GPS9 · posiciones WGS84';
        window.GemeloRecorridoLigero.abrir({contenedor:host,titulo:'Trayectoria de la cámara · '+data.id,
            fuente,fuenteZ:ficha.anexo?'':'altitud GPS9 de la cámara, fijación 3D',maxSaltoS:1.000001,
            tramos:data.tramos,tiempo:data.t,...(terrenoUrl&&data.tramos.length?{
                terrenoUrl,terrenoTexturasUrl:'/estudio-n110/murcia/estudio/mapa/terreno-texturas.json'}:{}),
            motivoSinTerreno:data.tramos.length?'Falta el ráster del corredor en el proyecto.':'Capítulo sin posiciones para situar el terreno.',
            irA:t=>document.dispatchEvent(new CustomEvent('murcia-tiempo',{detail:t})),
            acciones:[{nombre:'Localizar estación en el mapa',fuente,
                ejecutar:({punto})=>{mapa().verEstacion(punto);info.textContent='Estación de la cámara a '+format(punto.t,3)+' s · '+format(punto.lat,6)+'°, '+format(punto.lon,6)+'°.';}}]});
        programarCuadriculaEstudio();return true;
    }
    function cerrarVentana(){
        if(host)window.GemeloRecorridoLigero?.desmontar(host);
        panel?.remove();panel=host=null;
        if(typeof programarCuadriculaEstudio==='function')programarCuadriculaEstudio();
    }
    function cerrar(nextId){
        if(pendiente && (objetivo || ficha) && pendiente.id!==nextId)pendiente=null;
        objetivo=null;
        cerrarVentana();el('pnoa-reference-window')?._closePnoa?.();
        cerrarMedicionFotograma();visibilityRequest?.abort();visibilityRequest=null;ficha=null;
        info.textContent='';cover.textContent='';visibilityDetail.replaceChildren();
    }
    function sincronizar(t){
        if(host)window.GemeloRecorridoLigero.sincronizar(host,t);
        el('pnoa-reference-window')?._syncMurcia?.(t);
    }
    // La lupa, el cursor de teclado y el trazo son los del medidor de la N-110.
    // Murcia mide sobre la imagen presentada, sin vértices 3D calibrados.
    const elegirVertice=window.seleccionarPuntoMedicion;
    window.seleccionarPuntoMedicion=(sesion,xy)=>{
        if(!sesion.murciaOptica)return elegirVertice(sesion,xy);
        if(sesion.puntos.length===2)sesion.puntos=[];
        sesion.puntos.push({xy});sesion.cursor=xy;
        if(sesion.puntos.length===1)sesion.estado.textContent='Marca el segundo punto.';
        else{
            const [x,y]=sesion.puntos[0].xy;
            const distancia=Math.hypot((xy[0]-x)*sesion.canvas.width,(xy[1]-y)*sesion.canvas.height);
            const porcentaje=100*distancia/Math.hypot(sesion.canvas.width,sesion.canvas.height);
            sesion.estado.textContent=format(distancia,2)+' px · '+format(porcentaje,2)+' % de la diagonal de imagen';
        }
        dibujarMedicionFotograma(sesion);
    };
    function medirFoto(){
        const st=video()?.estado();
        if(!ficha || st?.id!==ficha.id){decir('Seleccione un capítulo con imagen.');return;}
        const foto=st.modo==='foto';
        const medio=el(foto?'murcia-foto':'vp-video');
        if(!foto)medio.pause();
        const ancho=foto?medio.naturalWidth:medio.videoWidth,alto=foto?medio.naturalHeight:medio.videoHeight;
        const ruta=foto?ficha.fotos[st.indiceFoto]?.url:st.ruta;
        if(!ruta||!ancho||!alto||medio.currentSrc!==new URL(ruta,document.baseURI).href||
           (!foto&&(medio.seeking||medio.readyState<2))){
            decir('Espera a que se cargue la imagen seleccionada.');return;
        }
        cerrarMedicionFotograma();
        const s=crearDialogoMedicion(VIDEO.currentName,VIDEO.loadGeneration);
        medicionFotogramaActiva=s;s.murciaOptica=true;
        const imagen=document.createElement('canvas');
        imagen.width=s.canvas.width=ancho;imagen.height=s.canvas.height=alto;
        imagen.style.cssText='display:block;width:100%;height:auto;position:static';
        imagen.setAttribute('aria-label','Fotograma seleccionado');
        imagen.getContext('2d').drawImage(medio,0,0);
        s.imagen.replaceWith(imagen);s.imagen=s.fotograma=imagen;s.observadorTamano.observe(imagen);
        s.modelo={puntos:new Map()};
        s.marco.style.setProperty('--medicion-proporcion',String(ancho/alto));s.marco.hidden=false;
        const detalle=el('medicion-fotograma-detalle');detalle.hidden=false;detalle.querySelector('p')?.remove();
        s.estado.textContent='Marca dos puntos sobre el fotograma.';
        s.aviso.textContent=ficha.nombre+' · f'+st.frame+' · '+format(st.t,2)+' s · '+ancho+' × '+alto+' px. '+reason;
        s.dialogo.showModal();s.marco.focus();
    }
    async function consultarVisibilidad(){
        if(!ficha || !visibility.open || visibilityRequest)return;
        const current=ficha,abort=new AbortController();visibilityRequest=abort;
        window.VisibilidadTrazado.mount(visibilityDetail,current.id);
        const field=document.createElement('div');field.className='murcia-visibilidad-campo';visibilityDetail.append(field);
        if(current.anexo){field.textContent='Anexo sin observaciones de ocultación vinculadas.';return;}
        try{
            const response=await fetch('/estudio-n110/murcia/estudio/revision-fuentes/'+current.id+'.json',{signal:abort.signal});
            if(!response.ok)throw Error('No se pudo consultar la fuente de revisión.');
            const data=await response.json();if(ficha!==current)return;
            const selected=new Map();
            for(const row of data.filas){
                if(data.procedencias[row[5]]!=='Contraste de grabadora en imagen' || !/ocult|rama|arbusto/i.test(row[3]))continue;
                if(!selected.has(row[1]))selected.set(row[1],row[3]);
            }
            if(!selected.size){field.textContent='Sin observaciones ópticas de ocultación vinculadas a este capítulo.';return;}
            for(const [frame,text] of selected){
                const b=document.createElement('button');b.type='button';b.className='f-btn secondary';
                b.textContent='Ver f'+frame+' · '+format(frame/current.fps,2)+' s';
                const p=document.createElement('p');p.textContent=text;field.append(b,p);
                b.onclick=()=>document.dispatchEvent(new CustomEvent('murcia-tiempo',{detail:frame/current.fps}));
            }
        }catch(e){if(!abort.signal.aborted && ficha===current)field.textContent=e.message;}
    }
    visibility.addEventListener('toggle',consultarVisibilidad);
    function preparar(id){
        if(pendiente && pendiente.id!==id)pendiente=null;
        objetivo=id;
        if(!terrenoUrl)return fetch(rutaTerreno,{method:'HEAD',cache:'no-cache'}).then(r=>{if(r.ok)terrenoUrl=rutaTerreno;}).catch(()=>{});
    }
    function capitulo(f){
        ficha=f;const data=mapa().datosGemelo(),available=!!data?.tramos.length;
        params.disabled=!available;open.disabled=false;measurement.disabled=false;visibility.hidden=false;
        cover.textContent=(data?.descripcion||'')+(available&&!f.anexo?' El perfil usa altitud GNSS de cámara. Falta contraste independiente de precisión métrica.':'')+
            (terrenoUrl&&available?' El relieve 3D usa el modelo de elevaciones IGN. La diferencia de cotas con el GPS no acredita la altura de la cámara sobre la calzada.':'');
        if(visibility.open)consultarVisibilidad();
        const action=pendiente?.id===f.id?pendiente.accion:null;pendiente=null;
        if(action){info.textContent='';if(action==='comparar')comparar();else if(action==='parametros')parametros();else abrir();}
    }
    function parametros(){if(abrir('parametros')){section.open=true;info.textContent='Seleccione una estación en el gemelo para consultar posición, cota GPS y parámetros de la trayectoria.';}}
    function abrirPNOA(){return ventanaPNOANativa();}
    function comparar(){if(!abrir('comparar'))return;window.toggleStudyVideo(true);abrirPNOA();ordenarVentanasEstudio();}
    open.onclick=()=>abrir();params.onclick=parametros;
    for(const b of [measurement,el('vp-measure-frame')]){b.onclick=medirFoto;b.title=reason;}
    btnCompare.onclick=comparar;
    window.abrirComparacionVistas=comparar;window.abrirMedicionFotograma=medirFoto;
    window.MurciaRecorrido={preparar,capitulo,sincronizar,cerrar,abrirPNOA,terrenoPNOA:window.MurciaPNOA.montar};
})();
