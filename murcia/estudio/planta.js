/* Murcia · selección por identidad del capítulo y cuadro en el reloj original. */
(()=>{
'use strict';
const el=id=>document.getElementById(id);
const claves=['firmes','senales','marcas_viales','contencion_balizamiento'];
const grupos=['Firmes','Señalización','Marcas Viales','Contención y balizamiento','Fotografía de la cámara'];
const baliza=i=>i.g===3&&!/barrera|contenci[oó]n|pretil|defensa|terminal/i.test(i.texto);
const grupo=i=>i.g===3?(baliza(i)?'balizamiento':'contencion'):claves[i.g];
const familia=grupo;
const coord=i=>MurciaMapaNativo.posicionCamara(i.frame/cap.fps);
const lado=i=>!i.caja?'centro':(i.caja[0]+i.caja[2])/2<.45?'izquierda':(i.caja[0]+i.caja[2])/2>.55?'derecha':'centro';
const xywh=i=>i.caja?[i.caja[0],i.caja[1],i.caja[2]-i.caja[0],i.caja[3]-i.caja[1]]:null;
const base=window.MurciaFotos;
let cap=null,datos=[],activos=[],porId=new Map(),filtrados=new Set(),capa=null,pending=0,actual=null;
function acepta(i){
 const g=el('vision-domain')?.value,origen=el('vision-dataset')?.value,clase=el('vision-class')?.value;
 return (!g||String(i.g)===g)&&(!origen||i.origen===origen)&&(!clase||i.texto===clase);
}
function ordenar(cambioFiltro=false){
 if(!cap)return;
 const gruposActivos=claves.map(k=>el('vision-layer-'+k)?.checked);
 if(cambioFiltro)filtrados=new Set(datos.filter(acepta).map(i=>i.id));
 activos=datos.filter(i=>gruposActivos[i.g]&&filtrados.has(i.id));
 if(actual&&(!activos.includes(actual)||cambioFiltro||el('planta-coincidentes')))limpiar();
 programar();
 document.dispatchEvent(new CustomEvent('murcia-fichas'));
 if(cambioFiltro)document.dispatchEvent(new CustomEvent('murcia-filtro'));
}
function cargar(f,items){
  cap=f;const ubicaciones=new Map();
 datos=items.map(i=>{
   if(!ubicaciones.has(i.frame)){const ll=coord(i);ubicaciones.set(i.frame,ll?ol.proj.fromLonLat(ll):null)}
   return {...i,_xy:ubicaciones.get(i.frame)};
 });
 porId=new Map(datos.map(i=>[i.id,i]));ordenar(true);
}
function cerrar(){
 cap=null;datos=[];activos=[];porId.clear();filtrados.clear();
 if(capa)capa.getSource().clear(true);limpiar();leyenda();
 document.dispatchEvent(new CustomEvent('murcia-fichas'));
}
function seleccionar(item){
 if(!cap)return;
 const i=porId.get(item.id);if(!i||!filtrados.has(i.id))return;
 const coinciden=activos.filter(x=>x.frame===i.frame);
 ficha(i,coinciden);
}
function programar(){if(!pending)pending=requestAnimationFrame(()=>{pending=0;if(cap)planta()})}
window.MurciaFiltro={visible:id=>!cap||filtrados.has(id),actualizar:()=>ordenar(true)};
window.MurciaFichas={cargar,cerrar,lista:()=>activos,baliza,seleccionar,soporte:base.soporte,mostrarFotos:base.mostrarFotos,
 abrirFicha:(f,item)=>{if(cap?.id===f.id)seleccionar(item)},identificar:pixel=>identificar(pixel)};
document.addEventListener('change',e=>{if(claves.some(k=>e.target.id==='vision-layer-'+k))ordenar()},true);
document.addEventListener('murcia-preparada',()=>ordenar(true));
document.addEventListener('murcia-preparada',()=>{
  const seccion=document.querySelector('[aria-controls="study-vision-body"]');
  if(seccion)toggleGroup(seccion,true);
},{once:true});
let pelicula=null;
const svg=c=> 'data:image/svg+xml;charset=utf-8,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100">'+c+'</svg>');
const circular='<circle cx="50" cy="50" r="44" stroke="#cf181e" stroke-width="10" fill="#fff"/>';
const rot=(s,x,y,t)=>'<text text-anchor="middle" fill="#142331" font-family="Arial,sans-serif" font-weight="bold" x="'+x+'" y="'+y+'" font-size="'+t+'">'+s+'</text>';
const dibujos={
 circulo:svg(circular+rot('?',50,70,53)),
 limite:svg(circular+rot('···',50,62,54)),
 peligro:svg('<path d="M50 8 L95 88 H5 Z" fill="white" stroke="#cf181e" stroke-width="9" stroke-linejoin="round"/>'+rot('?',50,77,42)),
 panel:svg('<rect x="3" y="26" width="94" height="48" rx="3" stroke="#637480" stroke-width="3" fill="#165386"/><text x="50" y="67" font-family="Arial" font-size="46" text-anchor="middle" fill="white">?</text>'),
 roja:svg('<circle cx="50" cy="50" r="39" fill="#fff" stroke="#b62929" stroke-width="5" stroke-dasharray="9 5"/>'+rot('?',50,67,48)),
 cien:svg(circular+rot('100',50,63,38)),
 hito:svg('<rect x="14" y="3" width="72" height="94" fill="white" rx="5" stroke="#182f39" stroke-width="3"/><path d="M16 5H84V34H16Z" fill="#074885"/><text x="50" y="26" text-anchor="middle" font-family="Arial" font-weight="bold" font-size="16" fill="white">MU-30</text>'+rot('km',50,52,16)+rot('4',50,87,36))
};
const simbolos=new Map(),paleta=['#7b3fa0','#858d98','#7b3fa0','#00897b'];
function icono(i){
 if(i.g!==1)return null;
 const n=i.texto;
 if(i.origen==='visual'&&!i.estado){
    const pref='pictogramas/';
    if(/^Límite de velocidad de 80 km\/h/.test(n))return pref+'r301-80.png';
    if(/^Límite de velocidad de 100 km\/h/.test(n))return dibujos.cien;
    if(/^Hito kilométrico MU-30, km 4/.test(n))return dibujos.hito;
    if(/^Señal circular azul con flecha blanca hacia delante/.test(n)&&cap.id==='GX020018'&&i.id==='vis-6')return pref+'r400c.png';
    if(/^Señal circular azul con tres flechas blancas/.test(n))return pref+'r402.png';
    if(/^Giro a la izquierda prohibido/.test(n))return pref+'r303.png';
    if(/^Señal circular roja de entrada prohibida/.test(n))return pref+'r101.png';
 }
 if(i.origen!=='auto')return null;
 if(/panel direccional/i.test(n))return dibujos.panel;
 if(/peligro/i.test(n))return dibujos.peligro;
 if(/circular/i.test(n))return dibujos.circulo;
 if(/límite pendiente/i.test(n))return dibujos.limite;
 if(/señal roja/i.test(n))return dibujos.roja;
 return null;
}
function nombre(i){
 const n=i.texto;
 if(i.g!==1||i.origen!=='visual'||i.estado)return n;
 if(/^Límite de velocidad de (80|100) km\/h/.test(n))return 'R-301 · '+n.replace('de velocidad de ','');
 if(/^Giro a la izquierda prohibido/.test(n))return 'R-303 · '+n;
 if(/^Señal circular azul con tres flechas blancas/.test(n))return 'R-402 · '+n;
 if(/^Señal circular azul con flecha blanca hacia delante/.test(n)&&cap.id==='GX020018'&&i.id==='vis-6')return 'R-400c · '+n;
 if(/^Señal circular roja de entrada prohibida/.test(n))return 'R-101 · '+n;
 return n;
}
const cssColor=i=>i.g===3?(baliza(i)?(/captafaro/i.test(i.texto)?'#ffb300':/hito de arista/i.test(i.texto)?'#00897b':'#3949ab'):'#c2185b'):paleta[i.g];
function simbolo(i){
 const url=icono(i),color=cssColor(i),k=[i.g,color,url,i.origen].join('|');
 if(!simbolos.has(k)){
   const circle=(r,c,s=1)=>new ol.style.Circle({radius:r,fill:new ol.style.Fill({color:c}),stroke:s?new ol.style.Stroke({color:'white',width:s}):undefined});
   const marco=i.origen==='visual'?'#336b36':'#858d98';
   const imagen=url?[new ol.style.RegularShape({points:4,radius:22.3,angle:Math.PI/4,fill:new ol.style.Fill({color:'white'}),stroke:new ol.style.Stroke({color:marco,width:2.5})}),
     new ol.style.Icon({src:url,width:29,height:29})]:
     [i.g===2?circle(2,color,0):i.g===3?circle(6.4,color,2):i.origen==='visual'?circle(7,'#336b36',2):circle(6,'#7b3fa0')];
   simbolos.set(k,imagen);
 }
 return simbolos.get(k);
}
function normal(t){
 const a=MurciaMapaNativo.posicionCamara(Math.max(cap.inicio||0,t-.24))||MurciaMapaNativo.posicionCamara(t),
 b=MurciaMapaNativo.posicionCamara(Math.min(cap.duracionOriginal-.04,t+.24))||MurciaMapaNativo.posicionCamara(t);
 if(!a||!b)return null;
 const c=ol.proj.fromLonLat(a),d=ol.proj.fromLonLat(b),x=d[0]-c[0],y=d[1]-c[1],h=Math.hypot(x,y);
 return h>.2?[y/h,-x/h]:null;
}
function compacto(i,xy,miembros,destino,guia=true){
 const geometria=new ol.geom.Point(destino),t=i.frame/cap.fps;
 const f=new ol.Feature({geometry:geometria,video:cap.id,fichas:[i,...miembros.filter(x=>x!==i)],origen:xy,t,clase:grupo(i),nombre:nombre(i),position_reference:'video_camera'});
 const styles=[];
 if(guia){
   styles.push(new ol.style.Style({geometry:new ol.geom.LineString([xy,destino]),stroke:new ol.style.Stroke({width:1,color:'#34434de0',lineDash:[3,3]}),zIndex:0}),
    new ol.style.Style({geometry:new ol.geom.Point(xy),image:new ol.style.Circle({radius:2.6,fill:new ol.style.Fill({color:'#1a2733'}),stroke:new ol.style.Stroke({color:'white',width:1})}),zIndex:1}));
 }
 simbolo(i).forEach((image,n)=>styles.push(new ol.style.Style({image,zIndex:(i.g===1?10:2)+n})));
 f.setStyle(styles);return f;
}
function detalle(res){
 const bins=new Map(),lista=[],vista=map.getView(),rad=40;
 // Cada círculo o placa remite a ID de cámara. Agrupar gráficamente las repeticiones
 // cercanas no acredita identidad física y no elimina ninguna fila de la ficha.
 const box=ol.extent.buffer(vista.calculateExtent(map.getSize()),res*230);
 for(const i of activos){
   const xy=i._xy;if(!xy||!ol.extent.containsCoordinate(box,xy))continue;
   const sentido=lado(i),sin=i.g===2||!i.caja;
   const k=[grupo(i),sentido,sin?xy.join(','):''].join('|');
   const prev=bins.get(k);
   const paso=i.g===1?rad:i.g===3?17:14;
   if(prev&&Math.hypot(prev.xy[0]-xy[0],prev.xy[1]-xy[1])<res*paso){
     prev.miembros.push(i);
     if(prev.i.origen==='auto'&&i.origen!=='auto'){prev.i=i;prev.xy=xy}
   }else{const entry={i,xy,miembros:[i]};lista.push(entry);bins.set(k,entry)}
 }
 const ocupados=[],salida=[];
 lista.sort((a,b)=>Number(b.i.origen==='visual')-Number(a.i.origen==='visual')||(b.i.g===1)-(a.i.g===1)||a.i.frame-b.i.frame);
 for(const {i,xy,miembros} of lista){
   const n=normal(i.frame/cap.fps),ladoFoto=lado(i),signo=ladoFoto==='izquierda'?-1:ladoFoto==='derecha'?1:n?.[1]>=0?1:-1;
   let punto=xy;
   const radio=icono(i)?17:i.g===2?2:8;
   if(n&&i.g!==2){
     const dist=i.g===1?Math.max(62,Math.min(96,27/res)):i.g===0?22:baliza(i)?28:12;
     let hallado=false;
     for(let fila=0;fila<5&&!hallado;fila++){
       for(const desplazamiento of [0,19,-19,38,-38,57,-57]){
         const x=xy[0]+res*(signo*n[0]*(dist+fila*37)-n[1]*desplazamiento);
         const y=xy[1]+res*(signo*n[1]*(dist+fila*37)+n[0]*desplazamiento);
         if(ocupados.some(o=>Math.abs(o.x-x)<res*(o.r+radio+2)&&Math.abs(o.y-y)<res*(o.r+radio+2)))continue;
         punto=[x,y];hallado=true;break;
       }
     }
   }
   ocupados.push({x:punto[0],y:punto[1],r:radio});
   salida.push(compacto(i,xy,miembros,punto,punto!==xy));
 }
 return salida;
}
function lejos(res){
 const porFamilia=new Map();
 for(const i of activos){
   if(!i._xy)continue;
   const k=familia(i);if(!porFamilia.has(k))porFamilia.set(k,[]);
   porFamilia.get(k).push(new ol.Feature({geometry:new ol.geom.Point(i._xy),item:i,t:i.frame/cap.fps,bbox:xywh(i),position_reference:'video_camera'}));
 }
 const entradas=Array.from(porFamilia,([categoria,fs])=>({categoria,capa:{getSource:()=>({getFeatures:()=>fs})}}));
 return ordenMapaAgrupar(res,entradas).map(({categoria,miembros,centro,lado,t})=>{
    const f=new ol.Feature({geometry:new ol.geom.Point(centro),orden_grupo:categoria,n:miembros.length,lado,t,normalCamara:normal(t),video:cap.id,
      nombre:ordenMapaNombreGrupo(categoria,miembros.length),fichas:miembros.map(m=>m.get('item'))});
    ORDEN_MAPA.miembros.set(f,miembros);
    f.setStyle(ordenMapaEstiloGrupo(f,res));
    return f;
 });
}
function planta(){
 if(!capa){
   capa=new ol.layer.Vector({source:new ol.source.Vector(),zIndex:112,renderBuffer:230});
   capa.set('murcia_grupos',true);map.addLayer(capa);
   map.on('moveend',programar);
   map.getView().on('change:resolution',()=>{if(!map.getView().getAnimating()&&!map.getView().getInteracting())programar()});
 }
 const res=map.getView().getResolution();
 const src=capa.getSource();src.clear(true);
 if(activos.length)src.addFeatures(ordenMapaAgrupa(res)?lejos(res):detalle(res));
 leyenda();
}
let anteriorLeyenda='';
function leyenda(){
 const visibles=Array.from(new Set(activos.map(grupo))).sort().join();
 if(anteriorLeyenda===visibles)return;anteriorLeyenda=visibles;
 const rows={senales:['Señalización',[['--orden-grupo-senales','Observaciones'],['--mu-gris','Sin evaluar'],['--mu-verde','Inventario visual']]],
   balizamiento:['Balizamiento',[['--mu-cf','Captafaro'],['--orden-grupo-balizamiento','Hito de arista'],['--mu-bz','Otros']]],
   contencion:['Contención',[['--va-barrera-metalica','Barrera']]],firmes:['Firmes',[['--ia','Observación']]],marcas_viales:['Marcas Viales',[['--ia','Cámara']]]};
 Object.entries(rows).forEach(([k,[titulo,items]],n)=>{
   if(visibles.includes(k))showMapLegend('mu-'+k,items.map(([token,etiqueta])=>mapLegendRow({token,etiqueta})).join(''),30+n,{titulo});
   else hideMapLegend('mu-'+k);
 });
}
function identificar(pixel){
 if(!cap||!capa)return false;
 const hits=[];
 map.forEachFeatureAtPixel(pixel,(f,l)=>{if(l===capa)hits.push(f)},{layerFilter:l=>l===capa,hitTolerance:8});
 const fotos=base.identificar(pixel,cap);
 if(!hits.length){if(fotos.length){ficha(fotos[0],fotos);return true}return false}
 function distancia(f){
   const xy=f.get('orden_grupo')?ordenMapaPosicionGrupo(f,map.getView().getResolution())||f.getGeometry().getCoordinates():f.getGeometry().getCoordinates();
   const v=map.getPixelFromCoordinate(xy);return Math.hypot(v[0]-pixel[0],v[1]-pixel[1]);
 }
 hits.sort((a,b)=>distancia(a)-distancia(b));
 const f=hits[0];if(f.get('orden_grupo')){limpiar();return ordenMapaAbrirGrupo(f)}
 const miembros=hits.flatMap(g=>g.get('fichas'));
 const i=miembros[0];if(!i)return false;
 ficha(i,miembros.concat(fotos));return true;
}


function soltar(){
 if(!pelicula)return;
 const v=pelicula;pelicula=null;
 v.onloadedmetadata=v.onseeked=v.onerror=null;v.removeAttribute('src');v.load();
}
function limpiar(){
 soltar();
 if(document.querySelector('#results-list .mu-coincidente'))clearResults();
 if(el('planta-ficha')){closePopup();el('popup-body').replaceChildren();el('popup-actions').replaceChildren()}
 actual=null;
}
const nodo=(tag,t,clase='')=>Object.assign(document.createElement(tag),{textContent:t,className:clase});
const boton=(label,fn)=>Object.assign(nodo('button',label,'f-btn secondary'),{type:'button',onclick:fn});
const seg=t=>t.toFixed(2).replace('.',',')+' s';
function fila(cont,k,v){
 if(!v)return;
 const d=nodo('div','','popup-row');d.append(nodo('span',k,'popup-k'),nodo('span',v,'popup-v'));cont.append(d);
}
function imagen(i,cont,foto,clip){
 const f=cap,t=i.frame/f.fps,box=i.caja,st=nodo('small','Cargando imagen…');
 const canvas=nodo('canvas','');canvas.id='murcia-ficha-foto';canvas.hidden=true;
 const cambiar=boton('Ver fotograma completo',()=>{});cambiar.hidden=true;
 canvas.setAttribute('role','img');canvas.setAttribute('aria-label',i.texto+' · f'+i.frame);
 cont.append(canvas,st,cambiar);
 const vigente=()=>actual===i&&f===cap&&canvas.isConnected;
 const error=()=>{if(vigente()){st.textContent='No se ha podido cargar la imagen de f'+i.frame+'.';soltar()}};
 function pintar(fuente){
   if(!vigente())return;
   const w=fuente.naturalWidth||fuente.videoWidth,h=fuente.naturalHeight||fuente.videoHeight;
   const original=document.createElement('canvas');original.width=w;original.height=h;
   if(!w||!h)return error();
   original.getContext('2d').drawImage(fuente,0,0);
   soltar();
   let recorte=Boolean(box&&(i.g===1||i.g===3)),mascara;
   function ver(){
    const a=box||[0,0,1,1];
    // Las coordenadas de la fuente son x0, y0, x1, y1 normalizadas.
    const x=a[0]*w,y=a[1]*h,b=(a[2]-a[0])*w,d=(a[3]-a[1])*h;
    let x0=0,y0=0,x1=w,y1=h;
    if(recorte){x0=Math.max(0,x-b*.12);x1=Math.min(w,x+b*1.12);y0=Math.max(0,y-d*.12);y1=Math.min(h,y+d*1.12)}
    const contexto=recorte&&(b<35||d<30);
    if(contexto){
      const ancho=Math.min(w,Math.max(160,2*b)),alto=Math.min(h,Math.max(100,2*d));
      x0=Math.max(0,Math.min(w-ancho,x+(b-ancho)/2));y0=Math.max(0,Math.min(h-alto,y+(d-alto)/2));
      x1=x0+ancho;y1=y0+alto;
    }
    const escala=Math.min(2,700/(x1-x0),560/(y1-y0));
    canvas.width=Math.max(1,Math.round((x1-x0)*escala));canvas.height=Math.max(1,Math.round((y1-y0)*escala));
    const g=canvas.getContext('2d');
    g.drawImage(original,x0,y0,x1-x0,y1-y0,0,0,canvas.width,canvas.height);
    canvas.dataset.contexto=String(contexto);
    if(contexto){
      const sx=canvas.width/(x1-x0),sy=canvas.height/(y1-y0);
      for(const [color,grosor] of [['#152331',3],['#ffdc65',1.5]]){
        g.strokeStyle=color;g.lineWidth=grosor;g.strokeRect((x-x0)*sx,(y-y0)*sy,b*sx,d*sy);
      }
    }
    if(!recorte&&box){
      if(mascara){g.drawImage(mascara,0,0,canvas.width,canvas.height);canvas.dataset.mascara='1'}
      g.strokeStyle='#ffdc65';g.lineWidth=2;g.strokeRect(x*escala,y*escala,b*escala,d*escala);
    }
    canvas.hidden=false;
    Object.assign(canvas.dataset,{id:i.id,frame:i.frame,origen:foto?'foto':'vídeo',recorte:String(recorte)});
    cambiar.textContent=recorte?'Ver fotograma completo':'Ver recorte';cambiar.hidden=!box;
   }
   st.remove();ver();cambiar.onclick=()=>{recorte=!recorte;ver()};
   const datos=RevisionMurcia.datos(),r=datos?.fuentes.get(i.frame)?.find(r=>r[0]===i.id);
   const png=i.g===2&&box&&r&&JSON.stringify(r[4])===JSON.stringify(box)&&datos.mascaras?.[i.id];
   if(png){const m=new Image();m.onload=()=>{if(vigente()){mascara=m;ver()}};m.src='data:image/png;base64,'+png}
 }
 if(foto){const img=new Image();img.onload=()=>pintar(img);img.onerror=error;img.src=foto.url}
 else if(clip){
   const v=pelicula=document.createElement('video');v.crossOrigin='anonymous';v.muted=true;v.preload='auto';v.playsInline=true;
   v.onloadedmetadata=()=>{v.currentTime=(i.frame-Math.round(clip.inicio*f.fps)+.5)/f.fps};
   v.onseeked=()=>{canvas.dataset.inicio=clip.inicio;canvas.dataset.local=v.currentTime;pintar(v)};
   v.onerror=error;v.src=clip.url;
 }else st.textContent='Sin imagen publicada para este instante.';
}
function tarjetas(items,seleccion){
 if(window.revisionLateralActiva?.()){MurciaLateral.marcar(seleccion.id);return}
 const lista=el('results-list'),badge=el('results-count');
 clearResults();el('rp-empty').style.display='none';badge.textContent=items.length;badge.style.display='';
 for(const i of items){
   const d=nodo('div','','result-card mu-coincidente'+(i===seleccion?' activa':''));
   d.tabIndex=0;d.setAttribute('role','button');d.dataset.id=i.id;
   const titulo=nodo('div','','rc-hdr');titulo.append(nodo('i','','fa-solid fa-circle-info'),nodo('span',nombre(i)));
   const cuerpo=nodo('div','','rc-body');
   fila(cuerpo,'Tiempo',seg(i.frame/cap.fps)+' · f'+i.frame);
   fila(cuerpo,'Origen',i.procedencia);
   d.append(titulo,cuerpo);d.onclick=()=>ficha(i,items);
   d.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();d.click()}};
   lista.append(d);
 }
}
function ficha(i,vecinos=[]){
 soltar();actual=i;
 const t=i.frame/cap.fps,xy=i._xy,ll=xy&&ol.proj.toLonLat(xy);
 const foto=cap.fotos.find(p=>p.frame===i.frame),clip=cap.tramosPublicos.find(p=>t>=p.inicio&&t<p.fin);
 const punto=x=>x.frame===i.frame||xy&&x._xy&&Math.hypot(x._xy[0]-xy[0],x._xy[1]-xy[1])<.001;
 const items=[...new Map([i,...activos.filter(punto),...vecinos.filter(x=>x.g===4||activos.includes(x))].map(x=>[x.id,x])).values()];
 showPopup(xy||undefined,nombre(i),'<section id="planta-ficha"></section>');
 const cont=el('planta-ficha');Object.assign(cont.dataset,{id:i.id,frame:i.frame,video:cap.id});
 if(items.length>1){
   const sel=nodo('select','','f-input');sel.id='planta-coincidentes';
   const label=nodo('label','Observaciones · '+items.length);label.htmlFor=sel.id;
   items.forEach((v,n)=>sel.add(new Option((n+1)+' · f'+v.frame+' · '+v.texto+' · '+v.id,v.id)));
   sel.value=i.id;sel.onchange=()=>ficha(items.find(x=>x.id===sel.value),items);
   cont.append(label,sel);
 }
 const icon=icono(i);
 if(icon){const img=new Image();img.className='mu-picto';img.alt=nombre(i);img.src=icon;cont.append(img)}
 imagen(i,cont,foto,clip);
 const pano=window.MurciaVisionNativa?.pano?.(i.frame);
 if(i.g===0&&pano){
   const details=nodo('details','');const img=new Image();
   img.alt='Paño de firme sin escala métrica · f'+i.frame;img.src=pano.url;img.style='width:100%;max-height:180px;object-fit:contain';
   details.append(nodo('summary','Vista cenital del firme · sin escala métrica'),img);
   cont.append(details);
 }
 fila(cont,'Nombre',nombre(i));fila(cont,'Categoría',grupos[i.g]);
 fila(cont,'Posición',xy?'GPS de cámara · sin posición medida del elemento':'Sin GPS de cámara');
 if(ll){fila(cont,'Latitud',ll[1].toFixed(6));fila(cont,'Longitud',ll[0].toFixed(6))}
 fila(cont,'Tiempo',seg(t)+' · f'+i.frame);fila(cont,'Capítulo',cap.id);
 fila(cont,'Origen',i.procedencia);fila(cont,'Contraste',i.cotejo);fila(cont,'Revisión',i.estado);
 fila(cont,'VA',window.contrasteV3?.[cap.id]?.[i.id]?.estado);fila(cont,'Referencia',i.id);
 if(clip||foto){
   const b=boton(clip?'Ver en el vídeo':'Ver fotografía',()=>{
    toggleStudyVideo(true);el('vp-video').pause();
    if(clip)MurciaVideoNativo.saltar(t);
    else document.dispatchEvent(new CustomEvent('murcia-foto',{detail:foto}));
   });b.id='planta-salto';el('popup-actions').append(b);
   window.MurciaGlorieta?.accion(el('popup-actions'),cap,i);
 }
 tarjetas(items,i);
 // Al desplegar Resultados la columna ocupa parte del mapa. Mantener el ancla
 // de la cámara dentro de la parte visible sin moverla al centro de la caja.
 if(xy&&!window.revisionLateralActiva?.())setTimeout(()=>{
   if(actual!==i||!cont.isConnected||!el('popup').offsetHeight||!resultsOpen)return;
   const [w,h]=map.getSize(),p=map.getPixelFromCoordinate(xy);
   if(p&&(p[0]<100||p[0]>w-100||p[1]<100||p[1]>h-100))map.getView().setCenter(xy);
 },530);
}

})();
