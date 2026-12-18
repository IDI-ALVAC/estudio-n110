/* Controles de inventario y planta del escritorio N-110 sobre el capítulo original de Murcia. */
(() => {
    'use strict';
    const el=id=>document.getElementById(id);
    const grupos=['Firmes','Señalización','Marcas Viales','Contención y balizamiento'];
    const claves=['firmes','senales','marcas_viales','contencion_balizamiento'];
    const fmt=t=>Number(t).toLocaleString('es-ES',{maximumFractionDigits:2});
    const enlaces=new Map();let activa=null;
    function datos(url){if(!enlaces.has(url))enlaces.set(url,fetch(url).then(r=>{if(!r.ok)throw Error('Falta '+url);return r.json()}).catch(e=>{enlaces.delete(url);throw e}));return enlaces.get(url)}
    function evento(tipo,detail){document.dispatchEvent(new CustomEvent(tipo,{detail}))}
    function enlazar(s,n,tipo,fn){if(n)n.addEventListener(tipo,e=>{e.preventDefault();e.stopImmediatePropagation();fn(e)},{capture:true,signal:s.cancel.signal})}
    function boton(t,fn){const b=document.createElement('button');b.type='button';b.className='f-btn secondary';b.textContent=t;b.onclick=fn;return b}
    function opcion(k,v){return new Option(v,k)}
    function foto(s,frame){return s.f.fotos.find(p=>p.frame===frame)}
    function ir(s,item){
        const check=el('vision-layer-'+claves[item.g]);if(!check.checked)check.click();
        if(!el('video-inventory').checked)el('video-inventory').click();
        s.seleccion=item;const p=foto(s,item.frame);
        if(p)evento('murcia-foto',{frame:p.frame,t:p.t,url:p.url});else evento('murcia-tiempo',item.frame/s.f.fps);
        window.MurciaFichas.abrirFicha(s.f,item);
    }
    function registros(s){
        const raw=window.RevisionMurcia?.datos?.();if(!raw||raw.video!==s.f.id)return;
        const corregidas=new Map(raw.etiquetas.filter(e=>e.referencia).map(e=>[e.referencia,e]));s.items=[];
        for(const [frame,filas] of raw.fuentes)for(const r of filas){
            const e=corregidas.get(r[0]);s.items.push({id:r[0],frame,g:e?grupos.indexOf(e.grupo):r[2],texto:e?.descripcion||r[3],origen:r[5]<2?'auto':'visual',procedencia:raw.origenes[r[5]],cotejo:r[6]||'',estado:e?.estado||'',caja:e?e.bbox:r[4]});
        }
        for(const e of raw.etiquetas)if(!e.referencia)s.items.push({id:e.id,frame:e.frame,g:grupos.indexOf(e.grupo),texto:e.descripcion,origen:'propia',procedencia:'Etiqueta propia',estado:e.estado,cotejo:'',caja:e.bbox});
        for(const i of s.items)i.soporte=window.MurciaFichas.soporte(s.f,i);
        s.items.sort((a,b)=>Number(a.soporte==='Sin imagen')-Number(b.soporte==='Sin imagen') || a.frame-b.frame);
        window.MurciaFichas.cargar(s.f,s.items.filter(i=>i.estado!=='rechazada' && (i.cotejo!=='falso' || i.estado==='aceptada')));
        const sen=s.items.filter(i=>i.g===1);s.senales=sen;
        const a=sen.filter(i=>i.origen==='auto').length,v=sen.filter(i=>i.origen==='visual').length;
        el('signs-provenance').textContent=`${v} observaciones del inventario visual · ${a} propuestas automáticas de Señalización. Un mismo objeto puede aparecer en varios fotogramas.`;
        s.btnSen.disabled=!sen.length;s.btnDetectar.disabled=!a;
        el('ia-total').textContent=String(a);
        const motivo=a?'El seguimiento óptico no guarda una confianza de detección por caja. Las probabilidades de lectura y la correlación de plantilla describen otros pasos.':'Este capítulo no tiene propuestas automáticas de señalización con puntuación.';
        el('ia-umbral').disabled=true;el('ia-umbral').title=motivo;el('ia-umbral-val').textContent='Sin puntuación de detección';el('ia-status').textContent=motivo;
        if(s.panelSen?.isConnected && s.panelSen.style.display!=='none')renderSenales(s);
        if(el('vision-advanced').open)renderAvanzado(s,true);
    }
    function paginar(s,dest,items,pagina,irPagina){
        const total=items.length,start=Math.max(0,Math.min(pagina,Math.max(0,Math.ceil(total/24)-1)))*24;dest.replaceChildren();
        if(!total){dest.textContent='Sin observaciones para esta selección.';return}
        const nav=document.createElement('div');nav.className='vision-action-row';
        const ant=boton('Anterior',()=>irPagina(start/24-1)),sig=boton('Siguiente',()=>irPagina(start/24+1));ant.disabled=!start;sig.disabled=start+24>=total;
        const ubic=document.createElement('small');ubic.textContent=`${start+1} a ${Math.min(start+24,total)} de ${total}`;nav.append(ant,ubic,sig);dest.append(nav);
        for(const i of items.slice(start,start+24)){
            const b=boton(`${i.soporte} · ${fmt(i.frame/s.f.fps)} s · f${i.frame} · ${i.texto}`,()=>ir(s,i));b.title=[i.procedencia,i.cotejo,i.estado].filter(Boolean).join(' · ');
            b.dataset.observacion=i.id;b.dataset.origen=i.origen;b.style.cssText='display:block;width:100%;text-align:left;white-space:normal;margin-block:3px';dest.append(b);
        }
    }
    function renderSenales(s){const origen=s.origenSen.value,items=s.senales.filter(i=>i.origen===origen);
        el('sv-status').textContent=(origen==='auto'?'Propuestas automáticas. La ficha conserva los cotejos previos disponibles. ':origen==='visual'?'Observaciones contrastadas sobre la imagen del capítulo. ':'Anotaciones guardadas en Murcia. ')+items.length+' observaciones.';
        paginar(s,s.listaSen,items,s.pagSen,p=>{s.pagSen=p;renderSenales(s)});
    }
    function abrirSenales(s,automaticas=false){
        showSignsPanel(true,true);const panel=s.panelSen=el('signs-window');const list=el('sv-list');
        s.origenSen=document.createElement('select');s.origenSen.className='f-input';s.origenSen.setAttribute('aria-label','Origen de la observación de señalización');
        for(const [k,v] of [['visual','Inventario visual contrastado'],['auto','Propuestas automáticas'],['propia','Etiquetas propias']])s.origenSen.add(opcion(k,v));
        s.origenSen.value=automaticas?'auto':s.senales.some(i=>i.origen==='visual')?'visual':s.senales.some(i=>i.origen==='auto')?'auto':'propia';
        s.pagSen=0;s.origenSen.onchange=()=>{s.pagSen=0;renderSenales(s)};s.listaSen=document.createElement('div');list.replaceChildren(s.origenSen,s.listaSen);
        let cerrar=el('murcia-cerrar-senales');if(!cerrar){cerrar=boton('Cerrar',()=>showSignsPanel(false));cerrar.id='murcia-cerrar-senales';el('sv-bar').append(cerrar)}
        renderSenales(s);
    }
    function renderAvanzado(s,clases){
        const dominio=el('vision-domain'),clase=el('vision-class'),origen=el('vision-dataset');let items=s.items.filter(i=>i.estado!=='rechazada' && (i.cotejo!=='falso'||i.estado==='aceptada') && (!dominio.value||String(i.g)===dominio.value)&&(!origen.value||i.origen===origen.value));
        if(clases){const old=clase.value;clase.replaceChildren(opcion('','Todos'),...[...new Set(items.map(i=>i.texto))].sort().map(v=>opcion(v,v)));if([...clase.options].some(o=>o.value===old))clase.value=old;s.pag=0}
        if(clase.value)items=items.filter(i=>i.texto===clase.value);
        window.MurciaFiltro?.actualizar();
        const conImagen=items.filter(i=>i.soporte!=='Sin imagen').length;
        el('vision-models').textContent=`${items.length} observaciones · ${conImagen} con imagen · ${items.length-conImagen} sin imagen.`;
        paginar(s,el('vision-observations'),items,s.pag,p=>{s.pag=p;renderAvanzado(s,false)});
    }
    function opcionesDelCapitulo(){
        el('vision-class').replaceChildren(opcion('','Todos'));
        const dominio=el('vision-domain'),origen=el('vision-dataset');dominio.replaceChildren(opcion('','Todas'),...grupos.map((v,i)=>opcion(String(i),v)));
        origen.replaceChildren(opcion('','Todos los orígenes de este capítulo'),opcion('visual','Inventario visual contrastado'),opcion('auto','Propuestas automáticas'),opcion('propia','Etiquetas propias'));
    }
    // El núcleo llama aquí al resolver su catálogo. Esta edición aplica los filtros
    // sobre los resultados del capítulo activo y conserva las cuatro categorías locales.
    window.selectVisionDomain=()=>{
        opcionesDelCapitulo();
        if(activa)renderAvanzado(activa,true);
    };
    function conectarAvanzado(s){
        const d=el('vision-advanced'),q=sel=>d.querySelector(sel);
        opcionesDelCapitulo();
        const dominio=el('vision-domain'),origen=el('vision-dataset');
        for(const n of [dominio,origen])enlazar(s,n,'change',()=>renderAvanzado(s,true));enlazar(s,el('vision-class'),'change',()=>{s.pag=0;renderAvanzado(s,false)});
        enlazar(s,d,'toggle',()=>{if(d.open)renderAvanzado(s,true)});enlazar(s,q('button[onclick*="loadVisionResults"]'),'click',()=>renderAvanzado(s,true));
        const fit=q('button[onclick*="fitVisionLayers"]');enlazar(s,fit,'click',()=>{
            const t=s.seleccion?s.seleccion.frame/s.f.fps:s.reloj(),p=window.MurciaMapaNativo?.lectura?.(t);
            if(!Number.isFinite(p?.lon)||!Number.isFinite(p?.lat)){el('vision-models').textContent='Sin posición de cámara acreditada en este instante.';return}
            map.getView().setCenter(ol.proj.fromLonLat([p.lon,p.lat]));map.getView().setZoom(18);el('vision-models').textContent='Mapa centrado en la posición de la cámara del fotograma.';
        });
        const informe=el('vision-report');informe.disabled=false;enlazar(s,informe,'click',()=>{el('study-vision-details').close();const b=document.querySelector('[aria-controls="study-report-body"]');if(b.getAttribute('aria-expanded')==='false')b.click();el('study-report-body').querySelector('button[onclick*="generateReport"]').click()});
        s.btnSen=q('button[onclick*="openSignsInventory"]');s.btnDetectar=q('button[onclick*="detectSignsVideo"]');s.btnDetectar.title='Consultar las detecciones ya calculadas para este capítulo.';
        enlazar(s,s.btnSen,'click',()=>abrirSenales(s));enlazar(s,s.btnDetectar,'click',()=>abrirSenales(s,true));
        for(const n of [q('button[onclick*="launchPlugin"]'),q('button[onclick*="rehacerDeteccionSenales"]'),el('ia-siempre')]){n.disabled=true;n.title='La consulta de Murcia utiliza las detecciones preparadas. Esta acción requiere otro análisis.'}
        const estadistica=el('ia-results');estadistica.style.display='block';estadistica.querySelector('.rc-row span').textContent='Propuestas automáticas';
        el('ia-status').style.display='block';el('ia-status').setAttribute('role','note');el('ia-umbral').setAttribute('aria-describedby','ia-status');
        enlazar(s,q('button[onclick*="fitSignLayer"]'),'click',()=>fit.click());
        enlazar(s,q('button[onclick*="clearSignLayer"]'),'click',()=>{const check=el('vision-layer-senales');if(check.checked)check.click();if(s.panelSen)s.panelSen.style.display='none';el('ia-status').textContent='Capa de Señalización apagada. La fuente óptica carece de puntuación de detección.'});
    }
    function dentro(s,p){if(!Number.isFinite(p?.lon)||!Number.isFinite(p?.lat))return false;const [w,b,e,n]=s.raster.bbox;return p.lon>=w&&p.lon<=e&&p.lat>=b&&p.lat<=n}
    function orto(s,t,canvas){
        const p=window.MurciaMapaNativo?.lectura?.(t),ctx=canvas.getContext('2d');ctx.clearRect(0,0,320,160);
        if(!dentro(s,p))return 'Sin posición de cámara dentro del recorte PNOA para este instante.';
        if(!s.pnoa){s.pnoa=new Image();s.pnoa.onload=()=>{if(activa===s&&s.panel?.isConnected)renderPlanta(s,true)};s.pnoa.onerror=()=>{s.errorPnoa=true;if(activa===s&&s.panel?.isConnected)renderPlanta(s,true)};s.pnoa.src='/estudio-n110/murcia/estudio/mapa/pnoa.jpg'}
        if(s.errorPnoa)return 'No se pudo leer el recorte PNOA del proyecto.';if(!s.pnoa.naturalWidth)return 'Cargando ortofoto local del IGN/CNIG…';
        const [w,b,e,n]=s.raster.bbox;const u=(p.lon-w)/(e-w)*s.pnoa.naturalWidth,v=(n-p.lat)/(n-b)*s.pnoa.naturalHeight;
        ctx.drawImage(s.pnoa,160-u,80-v);ctx.beginPath();ctx.arc(160,80,5,0,2*Math.PI);ctx.fillStyle='#ff3030';ctx.fill();ctx.strokeStyle='white';ctx.lineWidth=2;ctx.stroke();
        return `Ortofoto IGN/CNIG · cámara · ${fmt(t)} s · norte arriba · unos 3 m/píxel.`;
    }
    function renderPlanta(s,force=false){
        if(!s.panel?.isConnected)return;
        const t=s.follow?s.reloj():s.anclaje,frame=Math.round(t*s.f.fps),i=s.muestras.findIndex(m=>m.frame===frame),r=s.muestras[i],opt=s.modo.value==='firme';
        const key=opt?'f'+(r?r.frame:'hueco')+':'+frame:'p'+frame;if(!force&&key===s.clave)return;s.clave=key;s.tVista=t;
        const img=el('cenital-image'),canvas=s.canvas;canvas.hidden=opt;
        if(opt){img.hidden=!r;img.style.display=r?'block':'none';if(r&&img.getAttribute('src')!==r.url)img.src=r.url;
            if(!r)img.removeAttribute('src');el('cenital-time').textContent=r?`Paño del carril de ${s.f.nombre} · f${r.frame} · ${fmt(r.t)} s · sentido de marcha hacia arriba. Rectificación visual sin escala métrica.`:`${fmt(t)} s · Sin paño rectificado para este fotograma. ${s.limite}`;
        }else{img.hidden=true;img.style.display='none';el('cenital-time').textContent=orto(s,t,canvas)}
        const prev=s.muestras.filter(m=>m.frame<frame).at(-1),next=s.muestras.find(m=>m.frame>frame);
        el('cenital-prev').disabled=!opt||!prev;el('cenital-next').disabled=!opt||!next;el('cenital-video').disabled=opt?!r:!dentro(s,window.MurciaMapaNativo?.lectura?.(t));
    }
    function moverPlanta(s,dir){const t=s.tVista,items=dir<0?s.muestras.slice().reverse():s.muestras;const m=items.find(r=>(r.t-t)*dir>.001);if(!m)return;
        s.anclaje=m.t;const p=foto(s,m.frame);if(p)evento('murcia-foto',p);renderPlanta(s,true);
    }
    function cerrarPlanta(s){s.panel?.remove();s.panel=null;s.clave='';resetCenital();el('study-cenital').checked=false;el('cenital-status').textContent=s.nota||''}
    function abrirPlanta(s){
        if(s.panel?.isConnected)return;
        el('murcia-herramientas-capitulo')?.close();
        // El propio módulo N-110 monta el visor, sus controles y la colocación compartida.
        CENITAL.video=VIDEO.currentName;CENITAL.frames=s.muestras.length?s.muestras:[{t:s.reloj()}];CENITAL.kind='frames';CENITAL.follow=true;
        showCenitalFrame(0,{gapTime:s.reloj()});const panel=s.panel=el('cenital-viewer');if(!panel)return;
        s.modo=document.createElement('select');s.modo.className='f-input';s.modo.setAttribute('aria-label','Origen de la vista cenital');
        if(s.muestras.length)s.modo.add(opcion('firme','Paños rectificados del vídeo'));
        if(s.enPNOA)s.modo.add(opcion('pnoa','Ortofoto PNOA del corredor'));el('cenital-time').before(s.modo);
        s.canvas=document.createElement('canvas');s.canvas.width=320;s.canvas.height=160;s.canvas.style.cssText='width:100%;height:100%;object-fit:contain';s.canvas.setAttribute('aria-label','Ortofoto local con la posición de la cámara');el('cenital-image-area').append(s.canvas);
        s.follow=true;s.anclaje=s.reloj();s.modo.onchange=()=>renderPlanta(s,true);el('vt-follow').checked=true;
        el('vt-follow').onchange=e=>{s.follow=e.target.checked;s.anclaje=s.tVista;renderPlanta(s,true)};
        el('cenital-prev').onclick=()=>moverPlanta(s,-1);el('cenital-next').onclick=()=>moverPlanta(s,1);
        el('cenital-video').onclick=()=>evento('murcia-tiempo',s.tVista);el('cenital-close').onclick=()=>cerrarPlanta(s);
        renderPlanta(s,true);
    }
    function cerrar(){window.MurciaFichas.cerrar();if(!activa)return;const s=activa;activa=null;s.cancel.abort();if(s.panelSen){s.panelSen.style.display='none';el('sv-list').replaceChildren();el('sv-status').textContent=''}if(s.panel)cerrarPlanta(s)}
    async function abrir(f,surface,reloj){
        cerrar();const s=activa={f,reloj,cancel:new AbortController(),items:[],senales:[],pag:0,pagSen:0};
        conectarAvanzado(s);enlazar(s,document,'murcia-revision-cargada',()=>registros(s));registros(s);
        const [cen,mapa]=await Promise.all([datos('/estudio-n110/murcia/estudio/revision-fuentes/cenital/indice.json'),datos('/estudio-n110/murcia/estudio/mapa/indice.json')]);if(s!==activa)return;
        const grupo=cen.videos[f.id];s.raster=mapa.raster;s.muestras=grupo.muestras;s.limite=grupo.limite;s.enPNOA=Boolean(mapa.videos[f.id]?.puntos_raster);
        s.nota=`${s.muestras.length} paños rectificados del capítulo. ${s.muestras.length?'Consulta visual sin escala métrica.':s.limite}${s.enPNOA?' Ortofoto local disponible en la parte cubierta.':''}`;
        const ctl=el('study-cenital');ctl.checked=false;ctl.disabled=!s.muestras.length&&!s.enPNOA;el('video-track-info').style.display='block';el('cenital-status').textContent=s.nota;
        enlazar(s,ctl,'change',()=>ctl.checked?abrirPlanta(s):cerrarPlanta(s));
    }
    window.MurciaVisionNativa={abrir,cerrar,pano:frame=>activa?.muestras?.find(m=>m.frame===frame),situar:()=>{if(activa?.panel&&activa.follow)renderPlanta(activa)}};
})();
