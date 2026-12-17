/* Estudio de Murcia. El reloj mantiene los segundos originales incluso si falta imagen. */
(() => {
'use strict';
const el=id=>document.getElementById(id);
const claves=['firmes','senales','marcas_viales','contencion_balizamiento'];
const grupos=['Firmes','Señalización','Marcas Viales','Contención y balizamiento'];
const color=['#ff8585','#6ae5ff','#fadd44','#7de881'];
const estilos=document.createElement('style');
estilos.textContent=[
 '#m-reproduccion{display:flex;align-items:center;gap:7px;min-height:33px;padding:4px 8px;background:#102e41;color:white;font:12px system-ui}',
 '#m-reproduccion button{color:white;background:#225374;border:1px solid #6492ac;border-radius:4px;padding:3px 7px;font:inherit;white-space:nowrap;cursor:pointer}',
 '#m-reproduccion button:disabled{opacity:.55;cursor:default}#m-reproduccion input{flex:1;min-width:28px;height:7px;appearance:none;border-radius:5px;accent-color:#58cec7;cursor:pointer}',
 '#m-reproduccion input::-webkit-slider-thumb{appearance:none;width:13px;height:13px;border-radius:50%;background:#75e8df;border:1px solid #143649}',
 '#m-reproduccion output{font-variant-numeric:tabular-nums;white-space:nowrap}',
 '.m-etiqueta{display:flex;align-items:center;gap:8px;padding:2px 6px 6px 22px;font-size:12px;cursor:pointer}',
 '.m-etiqueta input{width:32px;height:16px;border:0;border-radius:10px;appearance:none;background:radial-gradient(circle at 8px 8px,#fff 5px,transparent 6px),#687987;cursor:pointer}',
 '.m-etiqueta input:checked{background:radial-gradient(circle at 24px 8px,#fff 5px,transparent 6px),#1064a2}',
 '.m-etiqueta span{margin-left:auto;color:var(--text2);font-size:11px}',
 '#m-pasos{display:flex;align-items:center;gap:4px}#m-pasos button{padding:5px;margin:0;min-width:36px;width:auto;flex:1}',
 '#m-pasos button:nth-child(2){flex:3}#m-explicacion{font-size:11px;margin:5px 0;color:var(--text2);line-height:1.35}',
 '.m-rotulo{position:absolute;color:#102332;cursor:pointer;pointer-events:auto;font:600 10px/15px system-ui;border:0;border-radius:2px;padding:0 4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;height:16px;box-shadow:0 0 0 1px #19283088}',
 '#murcia-ficha-observacion h3{margin:0 0 6px}#murcia-ficha-observacion .m-contexto{display:block;color:#465b6a;font-size:12px;margin:6px 0}',
 '#murcia-ficha-observacion .m-imagen{position:relative;background:#17262e;margin:8px 0}',
 '.m-imagen .m-marca{position:absolute;border:2px solid #ffdc65;outline:1px solid #152431;pointer-events:none}',
 '#m-info{white-space:normal;line-height:1.35}#m-instantes{width:100%;margin:4px 0 5px}',
 '#video-player #vp-title{min-width:0}#video-player #vp-readout{display:none!important}',
 '#murcia-superficie[data-sin-imagen]::after{content:"Sin imagen de carretera en este segundo";position:absolute;inset:0;display:grid;place-items:center;color:#fff;font-size:13px}',
 '#m-visor{width:min(580px,94vw);max-height:80vh;padding:14px;color:var(--text1);background:var(--bg0);border:1px solid var(--border);border-radius:6px;margin:auto}',
 '#m-visor button{white-space:normal;text-align:left;margin:3px 0}#m-visor header{display:flex;align-items:center;justify-content:space-between;margin-bottom:8px}',
 '#m-visor header button{width:auto}#m-visor select{margin-bottom:5px;width:100%}#m-visor .m-fila{display:block;width:100%}',
 '#m-ficha-pos{font-size:11px;color:var(--text2)}',
 '#m-visor small{display:block;font-weight:400;line-height:1.4;margin-top:3px}'
].join('\n');
document.head.append(estilos);
const una=(tag,txt,cls='')=>Object.assign(document.createElement(tag),{textContent:txt,className:cls});
const btn=(txt,fn,tip=txt)=>Object.assign(una('button',txt,'f-btn secondary'),{type:'button',onclick:fn,title:tip});
const time=t=>Math.floor(t/60)+':'+String(Math.floor(t%60)).padStart(2,'0');
const seg=t=>t.toLocaleString('es-ES',{maximumFractionDigits:2})+' s';
const checks=[],etiquetas=[];
let toma,raw,filas=[],frames=[],seleccion='todas',actualFrame=-1,barra,v,play,range,tiempo,reader,anterior,siguiente,explica;
const activo=i=>checks[i].checked;
const get=()=>MurciaVideoNativo.estado();
function abrir(r){
 if(!r||!toma)return;
 v.pause();
 MurciaFichas.abrirFicha(toma,{id:r[0],frame:r[1],g:r[2],texto:r[3],caja:r[4],procedencia:raw.origenes[r[5]],cotejo:r[6]||''});
}
function pintar(overlay,elementos){
 if(!toma||get().id!==toma.id||!etiquetas.some(e=>e.checked))return;
 const w=overlay.clientWidth,h=overlay.clientHeight,ocup=[];
 if(w<50||!h)return;
 const mapa=new Map(elementos.map(e=>[e.referencia||e.id,e]));
 for(const caja of overlay.querySelectorAll('.rev-caja[data-observacion]')){
  const e=mapa.get(caja.dataset.observacion),g=grupos.indexOf(e?.grupo);
  if(g<0||!activo(g)||!etiquetas[g].checked)continue;
  const fila=raw.fuentes.get(e.frame)?.find(r=>r[0]===caja.dataset.observacion);
  if(!fila)continue;
  const [a,b,c,d]=e.bbox,ancho=Math.min(w,Math.max(58,Math.min(180,e.descripcion.length*6+10)));
  const x=Math.min(w-ancho,Math.max(0,Math.round((a+c)*w/2-ancho/2)));
  let y=0,libre=false;
  for(let n=0;n<Math.ceil(h/18)&&!libre;n++)for(const p of [Math.round(b*h)-18-n*18,Math.round(d*h)+2+n*18]){
    if(p<0||p+16>h||ocup.some(o=>p<o.y+18&&o.y<p+18&&x<o.x+o.ancho+2&&o.x<x+ancho+2))continue;
    y=p;libre=true;break;
  }
  if(!libre)continue;
  ocup.push({x,y,ancho});
  const tag=btn(e.descripcion,()=>abrir(fila),e.grupo+' · '+e.descripcion+' · f'+e.frame);
  tag.className='m-rotulo';tag.dataset.ref=fila[0];tag.setAttribute('aria-label','Abrir ficha · '+tag.title);
  Object.assign(tag.style,{left:x+'px',top:y+'px',width:ancho+'px',backgroundColor:color[g]});
  overlay.append(tag);
 }
}
window.MurciaTotal={pintar};
function ver(r){
 if(!activo(r[2]))checks[r[2]].click();
 if(!etiquetas[r[2]].checked)etiquetas[r[2]].click();
 const t=r[1]/toma.fps;
 toggleStudyVideo(true);
 MurciaVideoNativo.saltar(t);
 abrir(r);
}
function ordenar(){
 if(!toma)return;
 filas=[];
 const counts=[0,0,0,0];
 for(const rows of raw.fuentes.values())for(const r of rows){
  counts[r[2]]++;
  if(activo(r[2]))filas.push(r);
 }
 filas.sort((a,b)=>a[1]-b[1]);
 frames=[...new Set(filas.map(r=>r[1]))];
 etiquetas.forEach((c,i)=>c.nextElementSibling.textContent=counts[i].toLocaleString('es-ES'));
 explica.textContent=filas.length ? filas.length.toLocaleString('es-ES')+' observaciones en '+frames.length.toLocaleString('es-ES')+' fotogramas. Los puntos representan la cámara.':
   (toma.id.endsWith('18')?'Inventario visual de las fotos. Sin detección automática en esta salida.':toma.id==='GX030016'?'Solo 23 fotogramas recuperados, sin GPS.':'Activa una categoría para recorrer sus observaciones. Las propuestas pueden repetirse en varios fotogramas.');
 actualizar(true);
}
function ir(dir){
 const frame=get().frame;
 const n=dir<0?frames.findLast(x=>x<frame):frames.find(x=>x>frame);
 if(n!==undefined){toggleStudyVideo(true);MurciaVideoNativo.saltar(n/toma.fps)}
}
function revisar(){
 const lector=el('m-visor');
 const cat=una('select','','f-input'),lista=una('div',''),clase=una('select','','f-input'),info=una('small','');
 cat.setAttribute('aria-label','Categoría de las observaciones');clase.setAttribute('aria-label','Clase observada');
 cat.append(new Option('Todas las categorías','todas'),...grupos.map((g,i)=>new Option(g,String(i))));
 cat.value=seleccion;
 let pag=0,items=[];
 const render=()=>{
  const inicio=pag*20,end=Math.min(items.length,inicio+20);
  lista.replaceChildren();info.textContent=items.length?(inicio+1)+' – '+end+' de '+items.length+' observaciones':'Sin observaciones';
  for(const r of items.slice(inicio,end)){
   const b=btn(r[3],()=>{lector.close();ver(r)});
   b.classList.add('m-fila');b.dataset.id=r[0];b.append(una('small',seg(r[1]/toma.fps)+' · f'+r[1]+' · '+grupos[r[2]]+' · '+raw.origenes[r[5]]));
   lista.append(b);
  }
  prev.disabled=!inicio;next.disabled=end>=items.length;lector.scrollTop=0;
 };
 const datos=()=>[...raw.fuentes.values()].flat().filter(r=>cat.value==='todas'||r[2]===Number(cat.value)).sort((a,b)=>a[1]-b[1]);
 clase.onchange=()=>{pag=0;items=datos().filter(r=>!clase.value||clase.value===r[3]);render()};
 cat.onchange=()=>{seleccion=cat.value;clase.replaceChildren(new Option('Todas las clases',''),...[...new Set(datos().map(r=>r[3]))].sort().map(x=>new Option(x,x)));clase.onchange()};
 const prev=btn('Anterior',()=>{pag--;render()}),next=btn('Siguiente',()=>{pag++;render()});
 const cab=una('header','');cab.append(una('strong','Detecciones e inventario · '+toma.id),btn('Cerrar',()=>lector.close()));
 const pasos=una('header','');pasos.append(prev,info,next);
 lector.replaceChildren(cab,cat,clase,pasos,lista);cat.onchange();lector.showModal();
}
function actualizar(force=false){
 if(!toma||!v)return;
 const s=get();if(s.id!==toma.id||!force&&actualFrame===s.frame)return;
 actualFrame=s.frame;
 const info=MurciaMapaNativo.lectura(s.t);
 const via=info?.carretera||el('vp-title').title.split(' · ')[0].replace(/ \([^)]*\)/g,'');
 const hito=info?.pk!=null&&info.fuentePk?' · PK '+info.pk:'';
 const titulo=via+hito+' · '+toma.fecha.slice(8)+'/'+toma.fecha.slice(5,7);
 if(el('vp-title').textContent!==titulo)el('vp-title').textContent=titulo;
 if(!range.matches(':active'))range.value=s.frame;
 tiempo.textContent=time(s.t)+' / '+time(toma.duracionOriginal);
 range.setAttribute('aria-valuetext',seg(s.t)+' del original');
 anterior.disabled=!frames.length||frames[0]>=s.frame;
 siguiente.disabled=!frames.length||frames.at(-1)<=s.frame;
 play.textContent=v.paused?'▶ Reproducir':'Ⅱ Pausa';
 if(s.modo!=='video')play.textContent='▶ '+(s.modo==='foto'?'Vídeo':'Siguiente');
 play.disabled=s.modo!=='video'&&!toma.tramosPublicos.some(c=>c.fin>s.t);
}
function preparar(e){
 toma=e.detail;raw=RevisionMurcia.datos();if(!raw||raw.video!==toma.id)return;
 seleccion='todas';actualFrame=-1;etiquetas.forEach(t=>t.checked=false);
 range.max=Math.round(toma.duracionOriginal*toma.fps)-1;
 const pct=t=>(t/toma.duracionOriginal*100).toFixed(5)+'%';
 range.style.background='linear-gradient(to right,'+toma.tramosPublicos.flatMap(c=>['#475560 '+pct(c.inicio),'#51c6be '+pct(c.inicio),'#51c6be '+pct(c.fin),'#475560 '+pct(c.fin)]).join(',')+')';
 el('vp-title').title=el('media-video-select').selectedOptions[0].textContent;
 ordenar();
}
function montar(){
 v=el('vp-video');if(!v||!el('murcia-superficie'))return;
 const body=el('vision-layers');
 claves.forEach((k,i)=>{
  const c=el('vision-layer-'+k),fila=c.closest('.study-layer-row');
  checks.push(c);
  const label=una('label','Ver etiquetado','m-etiqueta');
  const enc=Object.assign(una('input',''),{type:'checkbox',id:'m-etiquetas-'+k});
  enc.setAttribute('role','switch');enc.setAttribute('aria-label','Ver etiquetado · '+grupos[i]);
  label.prepend(enc);label.append(una('span',''));fila.after(label);etiquetas.push(enc);
  enc.addEventListener('change',()=>{if(enc.checked&&!c.checked)c.click();RevisionMurcia.capa(grupos[i],c.checked)});
  c.addEventListener('change',()=>{if(!c.checked)enc.checked=false;ordenar()},{capture:true});
 });
 const pasos=una('div','');pasos.id='m-pasos';
 anterior=btn('‹',()=>ir(-1),'Observación anterior');siguiente=btn('›',()=>ir(1),'Observación siguiente');
 reader=btn('Revisar detecciones',revisar);reader.id='m-revisar';
 for(const b of [anterior,siguiente])b.setAttribute('aria-label',b.title);
 pasos.append(anterior,reader,siguiente);
 explica=una('p','');explica.id='m-explicacion';body.after(pasos,explica);
 const dlg=una('dialog','');dlg.id='m-visor';dlg.setAttribute('aria-label','Revisión de detecciones');document.body.append(dlg);
 barra=una('div','');barra.id='m-reproduccion';v.controls=false;v.playsInline=true;
 function reproducir(){
  if(!toma)return;
  if(!v.paused)return v.pause();
  const s=get();
  if(s.modo!=='video'){
    const c=toma.tramosPublicos.find(c=>c.fin>s.t);if(!c)return;
    MurciaVideoNativo.saltar(Math.max(c.inicio,s.t));
  }
  v.play().catch(e=>{if(e.name!=='AbortError')el('vp-seek-feedback').textContent='No se ha podido reproducir el tramo.'});
 }
 play=btn('▶ Reproducir',reproducir);play.className='';play.id='m-play';
 range=Object.assign(una('input',''),{type:'range',min:0,step:1,value:0,title:'Tiempo del capítulo original. En turquesa, tramos con vídeo.'});
 range.setAttribute('aria-label','Tiempo del capítulo original');tiempo=una('output','');
 range.oninput=()=>{tiempo.textContent=time(range.value/toma.fps)+' / '+time(toma.duracionOriginal)};
 range.onchange=()=>{MurciaVideoNativo.saltar(Number(range.value)/toma.fps);actualizar(true)};
 barra.append(play,range,tiempo);el('murcia-superficie').after(barra);
 for(const name of ['pause','play','ended','seeked','loadeddata','timeupdate'])v.addEventListener(name,()=>actualizar(true));
 new MutationObserver(()=>actualizar()).observe(el('vp-readout'),{childList:true});
 document.addEventListener('study-video-changed',()=>{dlg.close();toma=null;play.disabled=true;tiempo.textContent='';range.value=0});
 document.addEventListener('murcia-preparada',preparar);
}
document.addEventListener('DOMContentLoaded',montar);
document.addEventListener('murcia-ficha',e=>{
 const {item,d,f}=e.detail;
 const p=MurciaMapaNativo.posicionCamara(item.frame/f.fps),coords=p?p[1].toFixed(6)+', '+p[0].toFixed(6):'sin posición GPS';
 const text=una('small','Cámara · '+coords+' · '+(item.caja?'Recuadro de la observación':'Sin recuadro acreditado'),'m-contexto');
 d.querySelector('h3').after(text);
 const media=d.querySelector('img,canvas');
 if(!media||!item.caja)return;
 const caja=una('div','','m-imagen');media.before(caja);caja.append(media);
 const marca=una('div','','m-marca');caja.append(marca);marca.hidden=true;
 const situar=()=>{
  const w=media.naturalWidth||media.width,h=media.naturalHeight||media.height;
  if(!w||!media.clientWidth||!media.clientHeight||!h)return;
  const s=Math.min(media.clientWidth/w,media.clientHeight/h),[a,b,c,z]=item.caja;
  Object.assign(marca.style,{left:(media.clientWidth-w*s)/2+s*w*a+'px',top:(media.clientHeight-h*s)/2+s*h*b+'px',width:(c-a)*s*w+'px',height:(z-b)*s*h+'px'});
  marca.hidden=false;
 };
 const ro=new ResizeObserver(situar);ro.observe(media);media.addEventListener('load',situar);d.addEventListener('close',()=>ro.disconnect(),{once:true});
});
})();
