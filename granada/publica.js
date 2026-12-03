'use strict';
(() => {
    const el=id=>document.getElementById(id);
    const categories=['Firmes','Señalización','Marcas Viales','Contención y balizamiento'];
    const slugs=['firmes','senales','marcas_viales','contencion_balizamiento'];
    const video=el('vp-video'), float=el('video-player'), selector=el('media-video-select');
    let catalogue, media=new Map(), group, index=0, part, clip=null, rows=new Map(), options=[], generation=0, time=0, waiting=false, autoNext=false, currentFrame=-1;
    let lastImage=-1, draft=null, corners=[], editKey=null, editId=null;
    const chosen=new Set(), storeKey='granada-pages-etiquetas-v1';
    const format=n=>Number(n).toLocaleString('es-ES',{maximumFractionDigits:2});
    const node=(tag,value)=>{const n=document.createElement(tag);n.textContent=value;return n;};
    function status(message){el('estado').textContent=message;}
    function tab(name){for(const b of document.querySelectorAll('.stab')){const on=b.dataset.tab===name;b.classList.toggle('active',on);b.setAttribute('aria-pressed',String(on));el('tab-'+b.dataset.tab).classList.toggle('active',on);}}
    function expand(key){const body=el('study-'+key+'-body'), button=body.previousElementSibling;body.classList.remove('collapsed');button.classList.remove('collapsed');button.setAttribute('aria-expanded','true');}
    for(const b of document.querySelectorAll('.stab'))b.onclick=()=>tab(b.dataset.tab);
    for(const b of document.querySelectorAll('#video-pane .lgroup-hdr')){
        b.removeAttribute('onclick');b.onclick=()=>{const closed=el(b.getAttribute('aria-controls')).classList.toggle('collapsed');b.classList.toggle('collapsed',closed);b.setAttribute('aria-expanded',String(!closed));};
    }
    el('tb-sidebar').onclick=()=>{el('sidebar').hidden=!el('sidebar').hidden;window.dispatchEvent(new Event('resize'));};
    function showVideo(on){float.hidden=!on;el('study-show-video').textContent=on?'Ocultar vídeo':'Mostrar vídeo';if(on)requestAnimationFrame(position);}
    function mapView(){el('documento').hidden=true;el('map-wrap').hidden=false;el('map-toolbar').hidden=false;window.dispatchEvent(new Event('resize'));}
    el('study-show-video').onclick=()=>{mapView();showVideo(float.hidden);};el('vp-close').onclick=()=>showVideo(false);
    async function json(url){
        const r=await fetch(url);
        if(!r.ok)throw Error('No se pudo leer '+url+' ('+r.status+').');
        if(url.endsWith('.gz') && !r.headers.get('Content-Encoding')) {
            const bytes=await r.arrayBuffer();
            if(new Uint8Array(bytes)[0]===31)return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).json();
            return JSON.parse(new TextDecoder().decode(bytes));
        }
        return r.json();
    }
    function download(name,data){
        const href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
        const a=document.createElement('a');a.href=href;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(href),3000);
    }
    function annotations(){return JSON.parse(localStorage.getItem(storeKey)||'{}');}
    function persist(change){try{const obj=annotations();change(obj);localStorage.setItem(storeKey,JSON.stringify(obj));return true;}catch(e){el('estado-editor').textContent='No se pudo guardar en este navegador: '+e.message;return false;}}
    function position(){
        if(!video.videoWidth || float.hidden)return;
        const w=video.clientWidth,h=video.clientHeight,s=Math.min(w/video.videoWidth,h/video.videoHeight),vw=s*video.videoWidth,vh=s*video.videoHeight;
        Object.assign(el('cajas').style,{left:(w-vw)/2+'px',top:(h-vh)/2+'px',width:vw+'px',height:vh+'px'});
    }
    new ResizeObserver(position).observe(el('imagen'));
    function layer(item,ref){
        const ns='http://www.w3.org/2000/svg', color=ref?'#ffe451':['#ff8864','#ffcb44','#44e0fa','#9eee83'][categories.indexOf(item.categoria)];
        function figure(tag,attrs){const p=document.createElementNS(ns,tag);for(const [k,v] of Object.entries(attrs))p.setAttribute(k,v);
            p.setAttribute('stroke',color);p.setAttribute('fill','none');p.setAttribute('stroke-width','2');p.setAttribute('vector-effect','non-scaling-stroke');p.dataset.categoria=item.categoria;
            if(ref)p.setAttribute('stroke-dasharray','5 3');el('cajas').append(p);}
        if(item.bbox){const [x,y,width,height]=item.bbox;figure('rect',{x,y,width,height});}
        for(const polygon of item.poligonos||[]) if(polygon.length>2)figure('polygon',{points:polygon.map(p=>p.join(',')).join(' ')});
    }
    function paint(frame){
        if(frame===lastImage)return;lastImage=frame;el('cajas').replaceChildren();if(!clip||waiting)return;
        for(const item of rows.get(frame)||[])if(chosen.has(item.categoria))layer(item,false);
        for(const r of clip.referencias||[])if(r.frame===frame && chosen.has(r.categoria))layer(r,true);
    }
    function clock(local,frame=null){
        if(!part)return;
        time=Math.min(part.fin_continuo_s,Math.max(part.inicio_continuo_s,part.inicio_continuo_s+local-part.inicio_s));
        el('continuo').value=time;el('reloj').textContent=format(time)+' / '+format(group.duracion_s)+' s';
        if(document.activeElement!==el('segundo'))el('segundo').value=time.toFixed(2);
        window.mapaGranada?.sincronizar(time);window.granadaGemeloPages?.sincronizar(time);el('pk-actual').textContent=window.mapaGranada?.pk(time)||'';
        currentFrame=frame??Math.floor(local*(clip?.fps||25)+.0001);paint(currentFrame);
    }
    function next(){if(!part||waiting||autoNext)return;autoNext=true;
        if(index+1<group.partes.length)openPart(index+1,group.partes[index+1].inicio_s,true);else{video.pause();status('Fin del recorrido.');}
    }
    function update(local,frame){if(waiting||!part)return;clock(local,frame);if(!video.paused&&local>=part.fin_s-.0005)next();}
    if(video.requestVideoFrameCallback){const tick=(_now,meta)=>{update(meta.mediaTime,Math.round(meta.mediaTime*(clip?.fps||25)));video.requestVideoFrameCallback(tick);};video.requestVideoFrameCallback(tick);}
    video.ontimeupdate=()=>{if(!video.requestVideoFrameCallback||video.paused)update(video.currentTime);};
    video.onended=next;
    function inventoryMenu(){
        const opt=el('origen').value==='optica', filter=el('filtro').value;
        options=[];
        if(clip){
            const add=(frame,o)=>{const t=frame/clip.fps;if(t>=part.inicio_s&&t<part.fin_s&&(!filter||o.categoria===filter))options.push({...o,frame});};
            if(opt)for(const r of clip.referencias||[])add(r.frame,r);
            else for(const s of clip.muestras)for(const o of s.observaciones)add(s.frame,o);
        }
        const out=el('hallazgo');out.replaceChildren();
        for(const [i,o] of options.entries())out.add(new Option('f. '+o.frame+' · '+(o.etiqueta||o.tipo||o.clase),String(i)));
        if(!options.length)out.add(new Option('Sin observaciones para esta selección',''));
        el('ver-hallazgo').disabled=!options.length;
    }
    function counts(){
        el('conteos').replaceChildren();
        categories.forEach((c,i)=>{const n=group?.conteos?.[c]||0;el('vision-count-'+slugs[i]).textContent=format(n);
            el('vision-export-'+slugs[i]).disabled=!clip;
            if(!el('filtro').value||el('filtro').value===c)el('conteos').append(node('p',c+' · '+format(n)+' propuestas en el recorrido'));});
    }
    async function openPart(i,local,play=false){
        const epoch=++generation;video.onloadedmetadata=null;video.onseeked=null;video.onerror=null;waiting=true;autoNext=false;
        video.pause();video.removeAttribute('src');video.load();clip=null;rows.clear();lastImage=-1;currentFrame=-1;el('cajas').replaceChildren();
        index=i;part=group.partes[i];el('parte').value=String(i);el('vp-title').textContent=part.video+' · '+(i+1)+'/'+group.partes.length;
        clock(local);counts();inventoryMenu();el('revisar').disabled=true;
        const meta=catalogue.capitulos[part.video], record=media.get(part.video);
        try {
            const details=await json(meta.datos);
            if(epoch!==generation)return;
            if(details.video!==part.video || (record&&meta.sha256!==record.sha256_original))throw Error('La identidad del capítulo difiere del catálogo.');
            clip=details;rows=new Map(details.muestras.map(s=>[s.frame,s.observaciones]));counts();inventoryMenu();
            if(!record?.src){status(part.video+' · vídeo pendiente de preparar. GPS e inventario disponibles.');return;}
            const source=new URL(record.src,document.baseURI);
            if(source.origin!==location.origin && source.protocol!=='https:')throw Error('URL de vídeo externa no admitida.');
            video.onloadedmetadata=()=>{
                if(epoch!==generation)return;
                waiting=false;video.currentTime=Math.max(part.inicio_s,Math.min(local,part.fin_s-.001));
                position();lastImage=-1;clock(video.currentTime);
                el('revisar').disabled=false;
                status(part.video+' · '+group.nombre+' · '+[...media.values()].filter(m=>m.src).length+'/'+media.size+' capítulos con vídeo.');
                if(play)video.play().catch(e=>status(e.message));
            };
            video.onseeked=()=>{if(epoch===generation&&!waiting){lastImage=-1;clock(video.currentTime);}};
            video.onerror=()=>{if(epoch===generation){waiting=true;el('revisar').disabled=true;status('No se pudo reproducir '+part.video+'.');}};
            video.src=source.href;
        }catch(e){if(epoch===generation)status(e.message);}
    }
    function seek(t,play=false){if(!group||!Number.isFinite(t))return;t=Math.max(0,Math.min(t,group.duracion_s-.001));
        let i=group.partes.findIndex(p=>p.inicio_continuo_s<=t && t<p.fin_continuo_s);if(i<0)i=group.partes.length-1;
        const p=group.partes[i],local=t-p.inicio_continuo_s+p.inicio_s;
        if(i!==index||waiting)openPart(i,local,play);else{if(!play)video.pause();video.currentTime=local;}}
    async function setGroup(){
        group=catalogue.grupos.find(g=>g.id===selector.value);const key=group.id;mapView();window.granadaGemeloPages?.cerrar();el('pagina-geo').hidden=true;
        el('parte').replaceChildren(...group.partes.map((p,i)=>new Option((i+1)+' · '+p.video,String(i))));
        el('continuo').max=group.duracion_s;el('segundo').max=group.duracion_s;
        openPart(0,group.partes[0].inicio_s);try{await window.mapaGranada?.abrir(group);if(group.id!==key)return;
            const hits=window.mapaGranada?.hitos(group)||[];el('hito').replaceChildren(...hits.map(h=>new Option(h.etiqueta,String(h.t))));
            el('ver-hito').disabled=!hits.length;window.mapaGranada?.sincronizar(time);
        }catch(e){status(e.message);}
    }
    async function init(){
        const [c,m]=await Promise.all([json('datos/catalogo.json'),json('manifest-video.json')]);catalogue=c;media=new Map(m.capitulos.map(r=>[r.video,r]));
        selector.replaceChildren();for(const kind of ['jornada','lote','tramo']){const o=document.createElement('optgroup');o.label={jornada:'Jornada',lote:'Lote',tramo:'Tramo'}[kind];
            for(const g of c.grupos.filter(g=>g.tipo===kind))o.append(new Option(g.nombre,g.id));selector.append(o);}
        const wanted=new URLSearchParams(location.search).get('grupo');if(c.grupos.some(g=>g.id===wanted))selector.value=wanted;
        await setGroup();
    }
    selector.onchange=setGroup;el('cargar').onclick=setGroup;el('recargar').onclick=()=>init().catch(e=>status(e.message));
    el('parte').onchange=()=>{const i=Number(el('parte').value);openPart(i,group.partes[i].inicio_s);};
    el('continuo').onchange=()=>seek(Number(el('continuo').value));el('ir').onclick=()=>seek(el('segundo').valueAsNumber);
    el('filtro').add(new Option('Todas',''));categories.forEach(c=>{el('filtro').add(new Option(c,c));el('clase').add(new Option(c,c));});
    categories.forEach((c,i)=>{const toggle=el('vision-layer-'+slugs[i]);toggle.checked=false;toggle.onchange=()=>{toggle.checked?chosen.add(c):chosen.delete(c);lastImage=-1;paint(currentFrame);};
        el('vision-export-'+slugs[i]).onclick=()=>{if(!clip)return;download(part.video+'-'+slugs[i]+'.json',{grupo:group.id,video:part.video,sha256:catalogue.capitulos[part.video].sha256,categoria:c,
            muestras:clip.muestras.filter(s=>s.frame/clip.fps>=part.inicio_s&&s.frame/clip.fps<part.fin_s).map(s=>({frame:s.frame,observaciones:s.observaciones.filter(o=>o.categoria===c)})).filter(s=>s.observaciones.length)});};});
    el('filtro').onchange=()=>{counts();inventoryMenu();};el('origen').onchange=inventoryMenu;
    el('buscar-observaciones').onclick=()=>{tab('video');expand('vision');el('hallazgo').closest('details').open=true;inventoryMenu();};
    el('ver-hallazgo').onclick=()=>{const o=options[Number(el('hallazgo').value)];if(!o||!clip)return;
        const toggle=el('vision-layer-'+slugs[categories.indexOf(o.categoria)]);toggle.checked=true;toggle.onchange();showVideo(true);seek(part.inicio_continuo_s+(o.frame+.1)/clip.fps-part.inicio_s);};
    function fit(){mapView();window.mapaGranada?.encuadrar();}
    el('encuadrar').onclick=el('ajustar').onclick=fit;el('seguir').onchange=e=>window.mapaGranada?.seguir(e.target.checked);el('traza').onchange=e=>window.mapaGranada?.mostrarTraza(e.target.checked);
    el('ver-hito').onclick=()=>{showVideo(true);seek(Number(el('hito').value));};
    function twin(){mapView();el('pagina-geo').hidden=false;window.mapaGranada?.gemelo(time,t=>{showVideo(true);seek(t);});}
    el('pagina-gemelo').onclick=el('complemento-gemelo').onclick=twin;
    el('planta').onclick=()=>{window.granadaGemeloPages?.cerrar();el('pagina-geo').hidden=true;fit();};
    function report(){
        if(!group)return;video.pause();el('map-wrap').hidden=true;el('map-toolbar').hidden=true;
        const out=el('documento');out.hidden=false;out.replaceChildren();const back=node('button','Volver al mapa');back.className='tb-btn';back.onclick=mapView;out.append(back);
        out.append(node('h1',el('report-variant').selectedOptions[0].textContent),node('h2',group.nombre),node('p',group.partes.length+' partes · '+format(group.duracion_s)+' segundos filmados.'));
        const table=document.createElement('table');
        for(const c of categories){const row=table.insertRow();row.insertCell().textContent=c;row.insertCell().textContent=format(group.conteos[c])+' propuestas automáticas';}out.append(table);
        out.append(node('p','Las propuestas corresponden a fotogramas muestreados. La traza sitúa la cámara. Las referencias ópticas se consultan por toma y fotograma.'));
        if(el('report-variant').value==='conservacion')out.append(node('p','Para priorizar una actuación, revisa las propuestas en vídeo y contrasta su alcance en campo.'));
        if(el('report-variant').value==='tecnico'){const ul=document.createElement('ul');for(const p of group.partes)ul.append(node('li',p.video+' · '+format(p.inicio_s)+'–'+format(p.fin_s)+' s de la toma'));out.append(ul);}
        if(group.tipo==='jornada' && el('report-variant').value==='tecnico'){
            const pdf=node('a','Descargar informe técnico completo de la jornada');pdf.href='informes/jornada.pdf';pdf.download='Granada - Informe técnico.pdf';out.append(pdf);
        }
        const audio=node('button','Informe de audio del recorrido');audio.className='tb-btn';audio.onclick=reportAudio;out.append(audio);
        const print=node('button','Imprimir o guardar PDF');print.className='tb-btn';print.onclick=()=>window.print();out.append(print);
    }
    function reportAudio(){
        video.pause();el('map-wrap').hidden=true;el('map-toolbar').hidden=true;
        const out=el('documento');out.hidden=false;out.replaceChildren();
        const back=node('button','Volver al mapa');back.className='tb-btn';back.onclick=mapView;
        const frame=document.createElement('iframe');frame.title='Informe de audio del recorrido';
        frame.src='informe-audio.pdf';frame.className='pagina-informe';
        out.append(back,frame);
    }
    el('informe-voz').onclick=reportAudio;
    el('informe').onclick=el('complemento-informe').onclick=report;
    el('descargar').onclick=()=>download('Granada-etiquetas.json',{version:1,etiquetas:annotations()});
    const canvas=el('foto-edicion'), dialog=el('editor');
    function renderEditor(){
        const ctx=canvas.getContext('2d');ctx.drawImage(draft,0,0);
        const saved=annotations()[editKey]||[];el('guardadas').replaceChildren();
        function box(b,color){if(!b)return;ctx.strokeStyle=color;ctx.lineWidth=2;ctx.strokeRect(b[0]*canvas.width,b[1]*canvas.height,b[2]*canvas.width,b[3]*canvas.height);}
        for(const entry of saved){box(entry.bbox,'#72dd9e');const li=node('li',entry.categoria+' · '+entry.etiqueta+' '),b=node('button','Editar');
            b.onclick=()=>{editId=entry.id;corners=[[entry.bbox[0],entry.bbox[1]],[entry.bbox[0]+entry.bbox[2],entry.bbox[1]+entry.bbox[3]]];el('clase').value=entry.categoria;el('etiqueta').value=entry.etiqueta;renderEditor();};li.append(b);el('guardadas').append(li);}
        if(corners.length===2)box(rectangle(),'#ffe65c');
        if(corners.length===1){ctx.fillStyle='#ffe65c';ctx.fillRect(corners[0][0]*canvas.width-2,corners[0][1]*canvas.height-2,4,4);}
    }
    function rectangle(){const [[a,b],[c,d]]=corners;return [Math.min(a,c),Math.min(b,d),Math.abs(c-a),Math.abs(d-b)];}
    el('revisar').onclick=()=>{
        if(waiting||!clip||!video.videoWidth||video.seeking)return;video.pause();currentFrame=Math.floor(video.currentTime*clip.fps+.0001);
        editKey=catalogue.capitulos[part.video].sha256+'@'+currentFrame;
        draft=document.createElement('canvas');canvas.width=draft.width=video.videoWidth;canvas.height=draft.height=video.videoHeight;
        draft.getContext('2d').drawImage(video,0,0);corners=[];editId=null;el('etiqueta').value='';el('estado-editor').textContent='';
        el('identidad').textContent=part.video+' · fotograma '+currentFrame;dialog.showModal();renderEditor();
    };
    canvas.onclick=e=>{const r=canvas.getBoundingClientRect();if(corners.length===2)corners=[];corners.push([(e.clientX-r.left)/r.width,(e.clientY-r.top)/r.height]);renderEditor();};
    el('guardar').onclick=()=>{const label=el('etiqueta').value.trim();if(corners.length!==2||!label){el('estado-editor').textContent='Escribe una etiqueta y marca dos esquinas.';return;}
        const bbox=rectangle();if(!bbox[2]||!bbox[3])return;
        const id=editId||crypto.randomUUID(), item={id,video:part.video,sha256:catalogue.capitulos[part.video].sha256,frame:currentFrame,categoria:el('clase').value,etiqueta:label,bbox};
        if(persist(all=>{const items=all[editKey]||[];all[editKey]=[...items.filter(e=>e.id!==id),item];})){
            editId=null;corners=[];el('etiqueta').value='';el('estado-editor').textContent='Etiqueta guardada.';renderEditor();}};
    tab('video');init().catch(e=>status(e.message));
})();
