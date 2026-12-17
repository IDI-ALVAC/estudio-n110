/* Datos y descargas de la edición estática. Las decisiones permanecen en este navegador. */
(() => {
    'use strict';
    const base=new URL('./',document.currentScript.src);
    const ambito='murcia-estudio-v1:'+base.pathname+':';
    const token=crypto.randomUUID();
    const grupos=['Firmes','Señalización','Marcas Viales','Contención y balizamiento'];
    const categorias=['firmes','senales','marcas_viales','contencion_balizamiento'];
    const remotos=new Map();
    const json=(d,status=200)=>Response.json(d,{status});
    const error=(texto,status=400)=>json({error:texto},status);
    const valido=id=>typeof id==='string' && /^[a-zA-Z0-9._:-]{1,150}$/.test(id);
    const campos=['id','original','fotograma','segundo','categoria','descripcion','procedencia','estado','referencia','bbox_xyxy','gps_t','lon_camara','lat_camara','version','contraste_va','propuesta_va','limite_ficha_kmh'];

    function leer(ruta){
        if(!remotos.has(ruta))remotos.set(ruta,fetch(ruta).then(r=>{
            if(!r.ok)throw Error('Falta una fuente publicada del capítulo.');
            return r.json();
        }).catch(e=>{remotos.delete(ruta);throw e;}));
        return remotos.get(ruta);
    }

    async function ficha(video){
        const f=(await leer('/estudio/catalogo.json')).find(f=>f.id===video);
        if(!f)throw Error('Capítulo desconocido.');
        return f;
    }
    const fuente=f=>leer('/estudio/revision-fuentes/'+encodeURIComponent(f.id)+'.json');
    function revision(id){
        const texto=localStorage.getItem(ambito+id);
        if(!texto)return {video:id,version:0,etiquetas:[]};
        const d=JSON.parse(texto);
        if(d.video!==id || !Number.isInteger(d.version) || !Array.isArray(d.etiquetas))
            throw Error('No se puede leer la revisión conservada en este navegador.');
        return d;
    }

    async function etiqueta(f,e){
        if(!e || !valido(e.id) || !Number.isInteger(e.frame) || e.frame<0 ||
            e.frame>=(f.id==='GX030016'?23:Math.round(f.duracionOriginal*f.fps)))throw Error('Identidad o fotograma no válido.');
        if(!grupos.includes(e.grupo) || !['aceptada','rechazada','pendiente'].includes(e.estado) ||
            typeof e.descripcion!=='string' || !e.descripcion.trim() || e.descripcion.trim().length>1600)throw Error('Revisa la categoría, el estado y la descripción.');
        const ref=e.referencia??null,bbox=e.bbox??null;
        if(ref!==null && (!valido(ref) || !(await fuente(f)).filas.some(row=>row[0]===ref && row[1]===e.frame)))
            throw Error('La referencia no coincide con el fotograma publicado.');
        if(bbox!==null && (!Array.isArray(bbox)||bbox.length!==4||!bbox.every(n=>Number.isFinite(n)&&n>=0&&n<=1)||
            bbox[0]>=bbox[2]||bbox[1]>=bbox[3]))throw Error('El recuadro queda fuera del fotograma o carece de superficie.');
        return {id:e.id,frame:e.frame,grupo:e.grupo,estado:e.estado,descripcion:e.descripcion.trim(),bbox,referencia:ref};
    }

    async function guardarRevision(req){
        if(req.headers.get('X-Murcia-Revision')!=='1')return error('Solicitud de revisión no válida.',403);
        const d=await req.json(),f=await ficha(d.video),e=await etiqueta(f,d.etiqueta);
        const accion=d.accion??'guardar';
        if(!['guardar','eliminar'].includes(accion)||!Number.isInteger(d.version)||d.version<0)throw Error('Acción o versión no válida.');
        if(!navigator.locks)return error('Esta edición necesita un navegador que permita coordinar el guardado entre pestañas.',503);
        return navigator.locks.request(ambito+f.id,()=>{
            const actual=revision(f.id);
            if(actual.version!==d.version)return json(actual,409);
            const et=new Map(actual.etiquetas.map(x=>[x.id,x])),prev=et.get(e.id);
            if(accion==='eliminar'){
                if(!et.delete(e.id))throw Error('La etiqueta ya no existe.');
            }else{
                if(prev && (prev.frame!==e.frame||prev.referencia!==e.referencia))throw Error('La referencia y el fotograma identifican la etiqueta.');
                if(e.referencia && actual.etiquetas.some(x=>x.referencia===e.referencia && x.id!==e.id))
                    throw Error('La fuente ya tiene una revisión.');
                et.set(e.id,{...e,actualizado_utc:new Date().toISOString()});
            }
            const nuevo={video:f.id,version:actual.version+1,etiquetas:[...et.values()].sort((a,b)=>a.frame-b.frame || a.id.localeCompare(b.id))};
            localStorage.setItem(ambito+f.id,JSON.stringify(nuevo));
            return json(nuevo);
        });
    }

    function descargar(blob,nombre){
        const a=document.createElement('a'),href=URL.createObjectURL(blob);
        a.href=href;a.download=nombre;document.body.append(a);
        try{a.click();}finally{a.remove();setTimeout(()=>URL.revokeObjectURL(href),30000);}
        return {archivo:nombre,ruta:nombre,bytes:blob.size};
    }

    async function exportar(req,q){
        const f=await ficha(q.get('video')),form=q.get('formato'),d=revision(f.id);
        if(req.headers.get('X-Murcia-Exportar')!=='1')return error('Solicitud de exportación no válida.',403);
        if(form==='pdf'){
            const informe=await req.json(),v=informe.variante;
            const publicada=f.pdfPorVariante?.[v];
            if(!publicada || d.version || informe.instrucciones)
                return error('Para guardar este informe actualizado como PDF, usa Imprimir informe y elige Guardar como PDF.',422);
            const u=new URL(publicada,base);
            if(u.origin!==base.origin || !u.pathname.startsWith(base.pathname))throw Error('Ruta de PDF ajena a la edición.');
            const resp=await fetch(u);if(!resp.ok)throw Error('Falta el PDF preparado.');
            const blob=await resp.blob();
            if(await blob.slice(0,5).text()!=='%PDF-')throw Error('El recurso publicado no es un PDF.');
            return json(descargar(blob,f.id+'-'+v+'.pdf'),201);
        }
        if(!['csv','json','geojson'].includes(form))return error('Formato no disponible en esta edición.',422);
        const blob=await req.blob();let clase='informe',version=d.version;
        if(form!=='csv'){
            const obj=JSON.parse(await blob.text());
            if(obj.original!==f.nombre)throw Error('El documento pertenece a otro capítulo.');
            if(obj.contenido==='revision')clase='revision';
            version=obj.revision_version??obj.version_revision;
        }
        const out=descargar(blob,f.id+'-'+clase+'-r'+version+'.'+form);
        return json({...out,video:f.id,formato:form,version_revision:version},201);
    }

    function celda(v){
        if(v==null)return '';
        if(typeof v==='number')return String(v);
        const txt=String(v),seguro=/^\s*[=+@-]|^[\t\r\n]/.test(txt)?"'"+txt:txt;
        return '"'+seguro.replaceAll('"','""')+'"';
    }

    async function posiciones(f){
        const reloj=new Map(),add=(ps,desfase)=>{
            for(const p of ps){
                if(![p.t,p.lon,p.lat].every(Number.isFinite))continue;
                const t=p.t+desfase,frame=Math.floor(t*f.fps+1e-8);
                if(!reloj.has(frame)||t<reloj.get(frame).t)reloj.set(frame,{t,lon:p.lon,lat:p.lat});
            }
        };
        if(f.track&&f.id!=='GX010017')add((await leer(f.track)).points,f.id==='GX010016'?95:0);

        return reloj;
    }

    async function capa(req){
        const d=await req.json(),f=await ficha(d.video),i=categorias.indexOf(d.categoria);
        if(i<0)throw Error('Categoría desconocida.');
        if(!['geojson','csv'].includes(d.formato))return error('Esta edición permite exportar la capa en CSV o GeoJSON.',422);
        const [src,gps]=await Promise.all([fuente(f),posiciones(f)]);
        const rev=revision(f.id),revisadas=new Map(rev.etiquetas.filter(e=>e.referencia).map(e=>[e.referencia,e]));
        const rows=[];
        function fila(id,frame,grupo,desc,origen,estado,ref,bbox){
            if(grupo!==grupos[i])return;
            const t=frame/f.fps;
            if(window.RevisionMurcia?.datos?.()?.video!==f.id)throw Error('El capítulo ha cambiado. Repita la descarga.');
            const ll=window.MurciaMapaNativo.posicionCamara(t);
            const p=ll?{t,lon:ll[0],lat:ll[1]}:null;
            const v3=!estado && ref===id ? window.contrasteV3[f.id]?.[id]:null;
            const datos=[id,f.nombre,frame,frame/f.fps,grupo,desc,origen,estado,ref,bbox?JSON.stringify(bbox):null,
                p?.t??null,p?.lon??null,p?.lat??null,rev.version,v3?.estado??null,v3?.propuesta??null,v3?.limite??null];
            rows.push(Object.fromEntries(campos.map((k,j)=>[k,datos[j]])));
        }
        for(const [id,frame,g,desc,bbox,o,hist] of src.filas){
            const e=revisadas.get(id);if(e?.estado==='rechazada'||(hist==='falso'&&e?.estado!=='aceptada'))continue;
            fila(e?.id??id,frame,e?.grupo??grupos[g],e?.descripcion??desc,src.procedencias[o],e?.estado??hist??'',id,e?e.bbox:bbox);
        }
        for(const e of rev.etiquetas)if(!e.referencia && e.estado!=='rechazada')fila(e.id,e.frame,e.grupo,e.descripcion,'Etiqueta propia',e.estado,null,e.bbox);
        let blob;
        if(d.formato==='csv'){
            const txt=[campos.join(','),...rows.map(r=>campos.map(k=>celda(r[k])).join(','))].join('\r\n');
            blob=new Blob(['\ufeff',txt,'\r\n'],{type:'text/csv;charset=utf-8'});
        }else{
            const features=rows.map(r=>({type:'Feature',id:r.id,properties:r,geometry:r.lon_camara===null?
                null:{type:'Point',coordinates:[r.lon_camara,r.lat_camara]}}));
            blob=new Blob([JSON.stringify({type:'FeatureCollection',referencia:'Posición de cámara en el instante del fotograma, interpolada entre muestras GPS válidas como en planta. Sin GPS la geometría es nula.',features})],{type:'application/geo+json'});
        }
        return json({...descargar(blob,f.id+'-'+d.categoria+'-r'+rev.version+'.'+d.formato),registros:rows.length,version:rev.version},201);
    }

    async function responder(path,req){
        const u=new URL(path,base.origin),p=u.pathname;
        if(!['/api/session','/api/murcia/revision','/api/murcia/exportar','/api/murcia/capa',
            '/api/murcia/anexos','/api/murcia/locucion','/api/murcia/audio-mp3'].includes(p)&&!p.startsWith('/api/murcia/anexos/'))return null;
        try{
            if(req.method==='GET'){
                if(p==='/api/session')return json({token});
                if(p==='/api/murcia/revision'){const f=await ficha(u.searchParams.get('video'));return json(revision(f.id));}
                if(p==='/api/murcia/anexos')return json({fichas:[]});
                if(p==='/api/murcia/locucion'&&!u.searchParams.has('toma'))return json({video:u.searchParams.get('video'),camara:false,grabadoras:[],tomas:[]});
                return error('Recurso no disponible en esta edición.',404);
            }
            if(req.method!=='POST')return error('Método no disponible.',405);
            if(req.headers.get('X-Geocoex-Token')!==token)return error('Identificador de edición no válido.',403);
            if(p==='/api/murcia/revision')return await guardarRevision(req);
            if(p==='/api/murcia/exportar')return await exportar(req,u.searchParams);
            if(p==='/api/murcia/capa')return await capa(req);
            return error('La edición web no incorpora archivos ni grabaciones.',405);
        }catch(e){return error(e.message||'La operación no se pudo completar.');}
    }

    function controles(){
        const formatos=document.getElementById('study-gis-format');
        if(formatos)for(const o of formatos.options){
            if(!['csv','geojson'].includes(o.value)){o.disabled=true;o.title='Disponible en la edición de escritorio.';}
        }
        const excel=document.getElementById('study-mark-excel');
        if(excel){excel.disabled=true;excel.title='En la edición web, usa la exportación CSV de Marcas Viales.';}
    }
    document.addEventListener('DOMContentLoaded',controles);
    window.MurciaDatosPages={responder,pdfDisponible:(f,informe)=>Boolean(f.pdfPorVariante?.[informe.variante]&&
        informe.version_revision===0&&!informe.instrucciones)};
})();
