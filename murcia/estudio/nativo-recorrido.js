/* Controles del escritorio de Murcia para el gemelo común y el fotograma local. */
(() => {
    'use strict';
    const el=id=>document.getElementById(id);
    const video=()=>window.MurciaVideoNativo,mapa=()=>window.MurciaMapaNativo;
    const format=(x,n=1)=>x.toLocaleString('es-ES',{maximumFractionDigits:n});
    let ficha=null,panel=null,host=null,dialog=null,visibilityRequest=null,objetivo=null,pendiente=null,terrenoUrl=null;
    const rutaTerreno='/estudio-n110/murcia/estudio/mapa/terreno.json';
    const nube=el('btn-open-nube'),simulacion=el('btn-study-unreal');
    nube.disabled=true;simulacion.disabled=true;
    nube.title=el('study-cloud-clock').textContent='Las nubes de puntos están fuera del alcance de Murcia.';
    simulacion.title=el('study-unreal-status').textContent='La simulación con Unreal está fuera del alcance de Murcia.';
    // Los parámetros y la visibilidad de Murcia proceden del recorrido. La carga
    // genérica de una nube los ocultaría cuando el vídeo se sirve por segmentos.
    document.removeEventListener('DOMContentLoaded',window.loadNubeOptions);
    const section=nube.closest('details');section.id='murcia-gemelo-grupo';
    section.querySelector(':scope > summary').textContent='Gemelo digital';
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
    function cerrarFoto(){
        if(dialog){if(dialog.open)dialog.close();dialog.remove();dialog=null;}
    }
    function cerrar(nextId){
        if(pendiente && (objetivo || ficha) && pendiente.id!==nextId)pendiente=null;
        objetivo=null;
        cerrarVentana();cerrarFoto();visibilityRequest?.abort();visibilityRequest=null;ficha=null;
        info.textContent='';cover.textContent='';visibilityDetail.replaceChildren();
    }
    function sincronizar(t){if(host)window.GemeloRecorridoLigero.sincronizar(host,t);}
    function medirFoto(){
        cerrarFoto();const st=video()?.estado();
        if(!ficha || st?.id!==ficha.id){decir('Seleccione un capítulo con imagen.');return;}
        const photo=st.modo==='foto';
        const media=el(photo?'murcia-foto':'vp-video');
        if(!photo)media.pause();
        const w=photo?media.naturalWidth:media.videoWidth,h=photo?media.naturalHeight:media.videoHeight;
        const photoInfo=photo?ficha.fotos[st.indiceFoto]:null;
        const valid=photo?photoInfo && media.complete && media.currentSrc===new URL(photoInfo.url,location.href).href
            :media.readyState>=2 && !media.seeking && st.ruta && media.currentSrc===new URL(st.ruta,location.href).href;
        if(!w||!h||!valid){decir('Espere a que se cargue la imagen local o seleccione una foto preparada del capítulo.');return;}
        const frame=photo?photoInfo.frame:Math.floor((st.base+media.currentTime)*ficha.fps+.00001);
        const t=photo?photoInfo.t:frame/ficha.fps;
        dialog=document.createElement('dialog');dialog.id='murcia-medicion-imagen';
        const title=document.createElement('strong');title.textContent=ficha.id+' · f'+frame+' · '+format(t,3)+' s · '+w+' × '+h+' px';
        const source=document.createElement('canvas'),ratio=Math.min(1,1280/w);
        source.width=w;source.height=h;
        source.getContext('2d').drawImage(media,0,0,source.width,source.height);
        const canvas=document.createElement('canvas');canvas.width=Math.round(w*ratio);canvas.height=Math.round(h*ratio);
        canvas.setAttribute('aria-label','Fotograma inmovilizado para elegir dos extremos');
        const out=document.createElement('output'),note=document.createElement('p');note.className='sec-hint';note.textContent=reason;
        const buttons=document.createElement('div'),reset=document.createElement('button'),close=document.createElement('button');
        reset.textContent='Borrar medición';close.textContent='Cerrar';for(const b of [reset,close]){b.type='button';b.className='tb-btn';buttons.append(b);}
        const units=document.createElement('select');units.setAttribute('aria-label','Unidad de imagen');
        units.add(new Option('Píxeles de la imagen','px'));units.add(new Option('Porcentaje de la diagonal','porcentaje'));
        const lens=document.createElement('canvas');lens.id='murcia-lupa';lens.width=lens.height=128;lens.hidden=true;
        const lensButton=document.createElement('button');lensButton.type='button';lensButton.className='tb-btn';lensButton.textContent='Lupa ×4';lensButton.setAttribute('aria-pressed','true');
        lensButton.onclick=()=>{const on=lensButton.getAttribute('aria-pressed')!=='true';lensButton.setAttribute('aria-pressed',String(on));lens.hidden=true;};
        const mount=document.createElement('div');mount.className='murcia-medicion-imagen';mount.append(canvas,lens);
        buttons.prepend(units,lensButton);dialog.append(title,mount,out,note,buttons);document.body.append(dialog);
        const pts=[],ctx=canvas.getContext('2d');
        function paint(){
            ctx.drawImage(source,0,0,canvas.width,canvas.height);ctx.lineWidth=2;ctx.strokeStyle='#ffda44';ctx.fillStyle='#ffda44';
            const display=pts.map(([x,y])=>[x*canvas.width/w,y*canvas.height/h]);
            if(display.length===2){ctx.beginPath();ctx.moveTo(...display[0]);ctx.lineTo(...display[1]);ctx.stroke();}
            for(const p of display){ctx.beginPath();ctx.arc(...p,4,0,2*Math.PI);ctx.fill();}
            if(pts.length<2){out.textContent=pts.length?'Seleccione el segundo extremo.':'Seleccione dos extremos sobre el fotograma.';return;}
            const d=Math.hypot(pts[1][0]-pts[0][0],pts[1][1]-pts[0][1]);
            out.textContent=units.value==='px'?format(d,1)+' px en el fotograma':format(100*d/Math.hypot(w,h),2)+' % de la diagonal de imagen';
        }
        units.onchange=paint;
        canvas.onpointermove=e=>{
            if(lensButton.getAttribute('aria-pressed')!=='true')return;
            const r=canvas.getBoundingClientRect(),x=e.clientX-r.left,y=e.clientY-r.top;
            const sx=x*w/r.width,sy=y*h/r.height,g=lens.getContext('2d');
            lens.hidden=false;g.fillStyle='#20262b';g.fillRect(0,0,128,128);g.imageSmoothingEnabled=false;
            g.drawImage(source,sx-16,sy-16,32,32,0,0,128,128);
            g.strokeStyle='#ffda44';g.lineWidth=1;g.beginPath();g.moveTo(64,55);g.lineTo(64,73);g.moveTo(55,64);g.lineTo(73,64);g.stroke();
            lens.style.left=Math.max(0,Math.min(r.width-128,x+140<=r.width?x+12:x-140))+'px';
            lens.style.top=Math.max(0,Math.min(r.height-128,y+12))+'px';
        };
        canvas.onpointerleave=()=>{lens.hidden=true;};
        canvas.onclick=e=>{const r=canvas.getBoundingClientRect();if(pts.length===2)pts.length=0;
            pts.push([(e.clientX-r.left)*w/r.width,(e.clientY-r.top)*h/r.height]);paint();};
        reset.onclick=()=>{pts.length=0;paint();};close.onclick=cerrarFoto;dialog.oncancel=e=>{e.preventDefault();cerrarFoto();};
        dialog.showModal();paint();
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
    function comparar(){if(!abrir('comparar'))return;window.toggleStudyVideo(true);ordenarVentanasEstudio();}
    open.onclick=()=>abrir();params.onclick=parametros;
    for(const b of [measurement,el('vp-measure-frame')]){b.onclick=medirFoto;b.title=reason;}
    btnCompare.onclick=comparar;
    window.abrirComparacionVistas=comparar;window.abrirMedicionFotograma=medirFoto;
    window.MurciaRecorrido={preparar,capitulo,sincronizar,cerrar};
})();
