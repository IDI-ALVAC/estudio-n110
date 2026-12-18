(() => {
'use strict';
const grupos=['Firmes','Señalización','Marcas Viales','Contención y balizamiento'];
const colores=['#ff5555','#50dcf1','#fadd44','#7de881'];
const endpoint='/api/murcia/revision';
let sesion=null;
const texto=(tag,value)=>Object.assign(document.createElement(tag),{textContent:value});
function boton(label,fn){const b=texto('button',label);b.type='button';b.onclick=fn;return b}
function cerrar(){if(!sesion)return;sesion.abort.abort();sesion.resize?.disconnect();sesion.overlay.remove();sesion.root.replaceChildren();sesion=null}
function ui(s,id){return s.root.querySelector('[data-rev="'+id+'"]')}
function aviso(s,msg){ui(s,'aviso').textContent=msg}
function asociar(s){
    const img=s.surface.querySelector(':scope > img:not([hidden])');
    if(img){const url=img.currentSrc;const foto=s.f.fotos.find(p=>new URL(p.url,document.baseURI).href===url);
        return foto&&img.src===url&&img.complete&&img.naturalWidth?foto.frame:null}
    const v=s.surface.querySelector('video:not([hidden])');
    if(!v||!v.currentSrc||v.src!==v.currentSrc||v.readyState<2||v.seeking||v.error||!v.videoWidth)return null;
    const src=new URL(v.currentSrc,document.baseURI);
    let base=s.f.inicio;
    if(Array.isArray(s.f.tramosPublicos)){
        const clip=s.f.tramosPublicos.find(p=>new URL(p.url,document.baseURI).href===src.href);
        if(!clip || v.currentTime>=clip.fin-clip.inicio)return null;
        base=clip.inicio;
    }else if(s.f.porSegmentos){
        if(src.searchParams.get('video')!==s.f.id||!/^\d+$/.test(src.searchParams.get('n')||''))return null;
        base=8*Number(src.searchParams.get('n'));
    }else if(src.href!==new URL(s.f.video,document.baseURI).href)return null;
    const frame=Math.floor((base+v.currentTime)*s.f.fps+.001);
    const presentado=Math.round(s.getTime()*s.f.fps);
    if(v.paused)return frame===presentado?frame:null;
    return Math.abs(frame-presentado)<=2?presentado:null;
}
function fuente(s,r){return {id:r[0],frame:r[1],grupo:grupos[r[2]],descripcion:r[3],bbox:r[4],procedencia:s.origenes[r[5]],cotejo:r[6]}}
function ajustarSuperposicion(s,forzar=false){
    const medio=s.surface.querySelector(':scope > img:not([hidden]), :scope > video:not([hidden])');
    const ancho=medio?.naturalWidth||medio?.videoWidth,alto=medio?.naturalHeight||medio?.videoHeight;
    if(!forzar&&medio===s.medio&&ancho===s.anchoMedio&&alto===s.altoMedio)return;
    s.medio=medio;s.anchoMedio=ancho;s.altoMedio=alto;
    if(!medio||!ancho||!alto){s.overlay.style.visibility='hidden';return}
    const imagen=medio.getBoundingClientRect(),contenedor=s.surface.getBoundingClientRect();
    const estilo=getComputedStyle(medio),px=k=>parseFloat(estilo[k])||0;
    const bordeX=px('borderLeftWidth')+px('paddingLeft'),bordeY=px('borderTopWidth')+px('paddingTop');
    const cajaW=imagen.width-bordeX-px('borderRightWidth')-px('paddingRight');
    const cajaH=imagen.height-bordeY-px('borderBottomWidth')-px('paddingBottom');
    const escala=Math.min(cajaW/ancho,cajaH/alto);
    if(!(escala>0)){s.overlay.style.visibility='hidden';return}
    const w=ancho*escala,h=alto*escala;
    Object.assign(s.overlay.style,{visibility:'visible',inset:'auto',left:(imagen.left-contenedor.left+bordeX+(cajaW-w)/2)+'px',
        top:(imagen.top-contenedor.top+bordeY+(cajaH-h)/2)+'px',width:w+'px',height:h+'px'});
}
function pintar(s,elementos){
    s.overlay.replaceChildren();
    window.MurciaGlorieta?.pintar(s.overlay,s.f,s.frame,s.superponer!==false && s.activos.has(grupos[2]));
    for(const e of elementos){
        const referencia=s.optica&&['Inventario contrastado','Contraste de grabadora en imagen'].includes(e.procedencia);
        if(!e.bbox||(!referencia&&(!s.activos.has(e.grupo)||s.superponer===false))||e.estado==='rechazada'||(e.cotejo==='falso'&&e.estado!=='aceptada'))continue;
        const original=e.referencia?(s.fuentes.get(e.frame)||[]).find(r=>r[0]===e.referencia):null;
        const mascara=e.grupo===grupos[2]&&(!original||JSON.stringify(e.bbox)===JSON.stringify(original[4]))&&s.mascaras?.[e.referencia||e.id];
        if(mascara){const img=document.createElement('img');img.className='rev-mascara';img.alt='';img.src='data:image/png;base64,'+mascara;s.overlay.append(img)}
        const [x,y,xx,yy]=e.bbox, d=texto('span','');d.className='rev-caja';
        Object.assign(d.style,{left:x*100+'%',top:y*100+'%',width:(xx-x)*100+'%',height:(yy-y)*100+'%',borderColor:colores[grupos.indexOf(e.grupo)],borderStyle:e.estado==='aceptada'?'solid':'dashed'});
        d.title=e.grupo+' · '+e.descripcion;s.overlay.append(d);d.dataset.observacion=e.referencia||e.id;
    }
    window.MurciaTotal?.pintar(s.overlay,elementos);
}
function indice(s){s.frames=[...new Set([...s.fuentes.keys(),...s.doc.etiquetas.map(e=>e.frame)])].sort((a,b)=>a-b)}
function actualizar(s,force=false){
    if(s!==sesion)return;
    ajustarSuperposicion(s);const frame=asociar(s);
    if(frame===s.frame&&!force)return;
    s.frame=frame;
    const fuentes=(s.fuentes.get(frame)||[]).map(r=>fuente(s,r));
    const guardadas=s.porFrame.get(frame)||[];
    const revisiones=new Map(guardadas.filter(e=>e.referencia).map(e=>[e.referencia,e]));
    const items=[...fuentes.map(e=>revisiones.get(e.id)||e),...guardadas.filter(e=>!e.referencia)];
    pintar(s,items);
    if(s.nativos?.soloConsulta)return;
    ui(s,'guardar').disabled=Boolean(s.draft&&s.draft.frame!==frame);
    const box=ui(s,'lista');box.replaceChildren();
    ui(s,'nuevo').disabled=frame===null||!s.listo;
    ui(s,'ahora').textContent=frame===null?'A la espera de la imagen.':`Fotograma ${frame} · ${(frame/s.f.fps).toLocaleString('es-ES',{minimumFractionDigits:2})} s`;
    for(const e of items){
        const b=boton(e.descripcion,()=>editar(s,e));b.className=s.nativos?'rev-observacion f-btn secondary':'rev-observacion';
        const orig=e.referencia?fuentes.find(f=>f.id===e.referencia):e;
        const meta=[e.grupo,orig?.procedencia||'Etiqueta propia',orig?.cotejo?'Cotejo previo '+orig.cotejo:'',e.estado?'Revisión '+e.estado:''].filter(Boolean).join(' · ');
        b.prepend(texto('small',meta));box.append(b);
    }
    if(!items.length&&frame!==null)box.append(texto('small','Sin observaciones registradas en este fotograma.'));
    if(s.draft&&s.draft.frame===frame)dibujarBorrador(s);
    if(s.draft&&s.draft.frame!==frame){s.dibujando=false;s.overlay.classList.remove('dibujar')}
}
async function cargarMascaras(s){
    if(!s.nMascaras||s.mascaras||s.cargandoMascaras||!s.activos.has(grupos[2]))return;
    s.cargandoMascaras=true;
    try{const r=await fetch('/estudio-n110/murcia/estudio/revision-fuentes/'+encodeURIComponent(s.f.id)+'-mascaras.json',{signal:s.abort.signal});if(!r.ok)throw Error('No se pudieron cargar las máscaras de pintura.');s.mascaras=await r.json();actualizar(s,true)}catch(e){if(s===sesion)aviso(s,e.message)}finally{s.cargandoMascaras=false}
}
function recibir(s,doc){
    s.doc=doc;s.porFrame=new Map();
    for(const e of doc.etiquetas){
        if(!s.porFrame.has(e.frame))s.porFrame.set(e.frame,[]);
        s.porFrame.get(e.frame).push(e);
    }
    indice(s);
    const select=ui(s,'reabrir');
    if(select){
        select.replaceChildren(new Option('Ir a una etiqueta guardada…',''));
        for(const e of doc.etiquetas)select.add(new Option('f'+e.frame+' · '+e.grupo+' · '+e.descripcion,e.id));
        select.hidden=!doc.etiquetas.length;
    }
    actualizar(s,true);s.nativos?.alRecibir?.(s.fuentes,s.doc,s.origenes);
    if(s.nativos)document.dispatchEvent(new CustomEvent('murcia-revision-cargada',{detail:s.f.id}));
}
function situar(){if(sesion)actualizar(sesion)}
function saltar(s,frame){s.root.dispatchEvent(new CustomEvent('murcia-tiempo',{detail:frame/s.f.fps,bubbles:true}))}
function mover(s,dir){const pos=s.frame??Math.round(s.getTime()*s.f.fps);const arr=dir>0?s.frames:s.frames.slice().reverse();const f=arr.find(x=>dir*(x-pos)>0);if(f!==undefined)saltar(s,f);else aviso(s,'Se ha alcanzado el extremo de las observaciones.')}
function cancelar(s){s.overlay.querySelector('.rev-borrador')?.remove();s.draft=null;s.dibujando=false;s.overlay.classList.remove('dibujar');ui(s,'editor').hidden=true}
function editar(s,e=null){
    const imagen=asociar(s);
    if(!s.listo||s.pending||imagen===null||(e&&e.frame!==imagen))return;
    s.surface.querySelector('video')?.pause();
    const anterior=e?.estado;
    s.draft=anterior?{...e}:{id:e ? "r-"+e.id : crypto.randomUUID(),frame:e?.frame??asociar(s),grupo:e?.grupo??grupos[0],descripcion:e?.descripcion??'',bbox:e?.bbox??null,estado:'pendiente',referencia:e?.id??null};
    s.dibujando=false;s.overlay.classList.remove('dibujar');
    ui(s,'titulo').textContent=`Etiqueta · fotograma ${s.draft.frame}`;
    for(const key of ['grupo','descripcion','estado'])ui(s,key).value=s.draft[key];
    ui(s,'editor').hidden=false;ui(s,'guardar').disabled=false;ui(s,'borrar').hidden=!anterior;mostrarCaja(s);aviso(s,'');
}
function dibujarBorrador(s){
    s.overlay.querySelector('.rev-borrador')?.remove();
    if(s.draft?.frame!==asociar(s)||!s.draft?.bbox)return;
    const [x,y,xx,yy]=s.draft.bbox;const box=texto('span','');box.className='rev-caja rev-trazo rev-borrador';
    Object.assign(box.style,{left:x*100+'%',top:y*100+'%',width:(xx-x)*100+'%',height:(yy-y)*100+'%'});s.overlay.append(box);
}
function mostrarCaja(s){dibujarBorrador(s);ui(s,'caja').textContent=s.draft.bbox?'Recuadro asociado':'Sin recuadro';}
function dibujar(s){
    if(!s.draft||s.draft.frame!==asociar(s))return aviso(s,'Vuelve al fotograma de la etiqueta para situar el recuadro.');
    s.dibujando=true;s.overlay.classList.add('dibujar');aviso(s,'Arrastra entre las dos esquinas del elemento.');
}
function punto(e,s){const r=s.overlay.getBoundingClientRect();return [Math.min(1,Math.max(0,(e.clientX-r.left)/r.width)),Math.min(1,Math.max(0,(e.clientY-r.top)/r.height))]}
function arrastre(s){
    const o=s.overlay;let origen=null,preview=null;
    function fin(){origen=null;preview?.remove();preview=null}
    o.onpointerdown=e=>{if(!s.dibujando||s.draft?.frame!==asociar(s))return;fin();origen=punto(e,s);preview=texto('span','');preview.className='rev-caja rev-trazo';o.append(preview);o.setPointerCapture(e.pointerId);e.preventDefault()};
    const box=e=>{const [x,y]=punto(e,s);return [Math.min(origen[0],x),Math.min(origen[1],y),Math.max(origen[0],x),Math.max(origen[1],y)]};
    o.onpointermove=e=>{if(!origen)return;const [x,y,xx,yy]=box(e);Object.assign(preview.style,{left:x*100+'%',top:y*100+'%',width:(xx-x)*100+'%',height:(yy-y)*100+'%'})};
    o.onpointercancel=fin;
    o.onpointerup=e=>{if(!origen)return;const b=box(e);fin();if(s.draft?.frame!==asociar(s)||b[2]-b[0]<.001||b[3]-b[1]<.001)return;
        s.draft.bbox=b;s.dibujando=false;o.classList.remove('dibujar');mostrarCaja(s);aviso(s,'Recuadro marcado. Guarda la etiqueta para conservarlo.')};
}
async function guardar(s,accion='guardar'){
    if(!s.draft||s.pending)return;
    if(s.draft.frame!==asociar(s))return aviso(s,'Vuelve al fotograma de la etiqueta y espera a que cargue la imagen.');
    const e={...s.draft,grupo:ui(s,'grupo').value,estado:ui(s,'estado').value,descripcion:ui(s,'descripcion').value.trim()};
    if(!e.descripcion)return aviso(s,'Introduce una descripción para guardar la etiqueta.');
    s.pending=true;ui(s,'editor').disabled=true;
    try{
        const res=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json','X-Murcia-Revision':'1','X-Geocoex-Token':s.token},body:JSON.stringify({video:s.f.id,version:s.doc.version,etiqueta:e,accion})});const doc=await res.json();
        if(s!==sesion)return;
        if(res.status===409){recibir(s,doc);aviso(s,'Otra sesión ha guardado cambios. Revisa la versión mostrada antes de volver a guardar tu borrador.');return}
        if(!res.ok)throw Error(doc.error||'No se pudo guardar.');
        cancelar(s);recibir(s,doc);aviso(s,'Revisión guardada · versión '+doc.version+'.');
    }catch(error){if(s===sesion)aviso(s,error.message)}finally{if(s===sesion){s.pending=false;ui(s,'editor').disabled=false}}
}
async function exportar(s){try{const res=await fetch(endpoint+'?video='+encodeURIComponent(s.f.id),{cache:'no-store'});if(!res.ok)throw Error('No se pudo leer la revisión.');const doc=await res.json();if(s!==sesion)return;recibir(s,doc);
    const contenido={...doc,id:doc.video,original:s.f.nombre,revision_version:doc.version,contenido:'revision'};
    const respuesta=await fetch('/api/murcia/exportar?video='+encodeURIComponent(doc.video)+'&formato=json',{method:'POST',headers:{'Content-Type':'application/json','X-Murcia-Exportar':'1','X-Geocoex-Token':s.token},body:JSON.stringify(contenido,null,2)});
    const recibo=await respuesta.json();if(!respuesta.ok)throw Error(recibo.error||'No se pudo guardar la exportación.');if(s===sesion)aviso(s,'Revisión exportada en '+recibo.ruta);
}catch(e){if(s===sesion)aviso(s,e.message)}}
async function abrir(root,f,surface,getTime,nativos=null){
    cerrar();if(!document.querySelector('link[data-murcia-revision]')){const l=document.createElement('link');l.rel='stylesheet';l.href='/estudio-n110/murcia/estudio/revision.css';l.dataset.murciaRevision='1';document.head.append(l)}
    const s=sesion={root,f,surface,getTime,nativos,abort:new AbortController(),fuentes:new Map(),porFrame:new Map(),activos:new Set(),frames:[],doc:{version:0,etiquetas:[]},origenes:[],frame:null,listo:false};
    if(nativos?.soloConsulta){
        const estado=texto('p','');estado.dataset.rev='aviso';estado.setAttribute('role','status');root.replaceChildren(estado);
    }else{
    root.innerHTML=`<div class="rev-capas" data-rev="capas"></div><p data-rev="ahora"></p><div class="rev-botones"><button data-rev="ant">Observación anterior</button><button data-rev="sig">Observación siguiente</button></div><div class="rev-lista" data-rev="lista"></div><div class="rev-botones"><button data-rev="nuevo" disabled>Nueva etiqueta</button><button data-rev="exportar">Exportar revisión JSON</button></div><select data-rev="reabrir" aria-label="Ir a una etiqueta guardada" hidden></select><fieldset data-rev="editor" hidden><legend data-rev="titulo"></legend><label>Categoría<select data-rev="grupo"></select></label><label>Descripción<textarea maxlength="1600" data-rev="descripcion" rows="3"></textarea></label><label>Decisión<select data-rev="estado"><option value="pendiente">Pendiente</option><option value="aceptada">Aceptada</option><option value="rechazada">Rechazada</option></select></label><small data-rev="caja"></small><div class="rev-botones"><button data-rev="dibujar">Dibujar recuadro</button><button data-rev="quitar">Quitar recuadro</button><button data-rev="guardar">Guardar etiqueta</button><button data-rev="cancelar">Cancelar</button><button data-rev="borrar">Eliminar etiqueta</button></div></fieldset><p role="status" data-rev="aviso"></p>`;
    for(const g of grupos){const label=texto('label','');const c=document.createElement('input');c.type='checkbox';c.onchange=()=>{if(c.checked)s.activos.add(g);else s.activos.delete(g);cargarMascaras(s);actualizar(s,true)};label.append(c,document.createTextNode(g));ui(s,'capas').append(label);ui(s,'grupo').add(new Option(g,g))}
    if(nativos){
        ui(s,'capas').remove();
        for(const button of root.querySelectorAll('button'))button.classList.add('f-btn','secondary');
        for(const input of root.querySelectorAll('select,textarea'))input.classList.add('f-input');
    }
    ui(s,'reabrir').onchange=e=>{const target=s.doc.etiquetas.find(v=>v.id===e.target.value);if(target){saltar(s,target.frame);e.target.value=''}};
    const acciones={ant:()=>mover(s,-1),sig:()=>mover(s,1),nuevo:()=>editar(s),guardar:()=>guardar(s),cancelar:()=>cancelar(s),dibujar:()=>dibujar(s),quitar:()=>{s.draft.bbox=null;mostrarCaja(s)},borrar:()=>guardar(s,'eliminar'),exportar:()=>exportar(s)};
    for(const [key,fn] of Object.entries(acciones))ui(s,key).onclick=fn;
    }
    s.overlay=document.createElement('div');s.overlay.className='rev-overlay';s.overlay.setAttribute('aria-hidden','true');if(getComputedStyle(surface).position==='static')surface.style.position='relative';surface.append(s.overlay);
    if(!nativos?.soloConsulta)arrastre(s);
    s.resize=new ResizeObserver(()=>{if(s===sesion){ajustarSuperposicion(s,true);actualizar(s,true)}});s.resize.observe(surface);
    for(const medio of surface.querySelectorAll(':scope > img,:scope > video'))s.resize.observe(medio);
    for(const event of ['load','seeked','loadeddata','emptied','seeking','error'])surface.addEventListener(event,()=>actualizar(s),{capture:true,signal:s.abort.signal});
    const get=async url=>{const resp=await fetch(url,{signal:s.abort.signal,cache:'no-store'});if(!resp.ok)throw Error('No se pudo cargar '+url);return resp.json()};
    try{const [src,doc,auth]=await Promise.all([get('/estudio-n110/murcia/estudio/revision-fuentes/'+encodeURIComponent(f.id)+'.json'),get(endpoint+'?video='+encodeURIComponent(f.id)),get('/api/session')]);if(s!==sesion)return;s.token=auth.token;
        for(const row of src.filas){if(!s.fuentes.has(row[1]))s.fuentes.set(row[1],[]);s.fuentes.get(row[1]).push(row)}s.origenes=src.procedencias;s.nMascaras=src.nMascaras;s.listo=true;recibir(s,doc);cargarMascaras(s);
    }catch(e){if(s===sesion){aviso(s,e.message);throw e}}
}
function capa(grupo,activa){
    const s=sesion;if(!s)return;
    if(activa)s.activos.add(grupo);else s.activos.delete(grupo);
    cargarMascaras(s);actualizar(s,true);
}
function superponer(visible){if(sesion){sesion.superponer=visible;actualizar(sesion,true)}}
function referenciaOptica(visible){if(sesion){sesion.optica=visible;actualizar(sesion,true)}}
window.RevisionMurcia={abrir,situar,cerrar,capa,superponer,referenciaOptica,
    datos:()=>sesion?.listo?{video:sesion.f.id,mascaras:sesion.mascaras,fuentes:sesion.fuentes,etiquetas:sesion.doc.etiquetas,origenes:sesion.origenes}:null};
})();
