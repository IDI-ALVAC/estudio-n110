// Visor en GitHub Pages: los datos de estudio se distribuyen en archivos estáticos.
importScripts('medir-informe.js', 'editor-recortes.js', 'editor-worker.js');
const scope = new URL(self.registration.scope);
const clientes=new Set();
let indice=null,clave=null;
const nombreIndice='indice-15265b9b2e06d64b.bin';
async function leerPrivado(ruta,llave,signal){
    const res=await fetch(new URL(ruta,scope),{credentials:'omit',signal,redirect:'error',referrerPolicy:'no-referrer'});
    if(!res.ok)throw new Error('Recurso inaccesible');
    const blob=new Uint8Array(await res.arrayBuffer());
    if(blob.length<28)throw new Error('Recurso inválido');
    const algoritmo={name:'AES-GCM',iv:blob.subarray(0,12),additionalData:new TextEncoder().encode(ruta)};
    return crypto.subtle.decrypt(algoritmo,llave,blob.subarray(12));
}
async function entrar(cliente,llave){
    if(!cliente?.id || !cliente.url.startsWith(scope.href) || llave?.extractable!==false)return false;
    const datos=await leerPrivado(nombreIndice,llave);
    const cat=JSON.parse(new TextDecoder().decode(datos));
    if(!cat.files||!cat.routes)return false;
    indice=cat;clave=llave;
    clientes.add(cliente.id);
    return true;
}
self.addEventListener('message',e=>{
    if(e.data?.accion!=='entrar'||!e.ports[0])return;
    e.waitUntil(entrar(e.source,e.data.llave).catch(()=>false).then(ok=>e.ports[0].postMessage(ok)));
});
const pendientes=new Map();
async function recuperar(id){
    if(!id)return false;
    if(clientes.has(id))return true;
    if(pendientes.has(id))return pendientes.get(id);
    const prueba=(async()=>{
        const c=await self.clients.get(id);
        if(!c || c.type!=='window')return false;
        // La URL del cliente puede seguir siendo la de entrada tras history.replaceState.
        // La ruta nunca concede acceso. Esta misma ventana debe responder con la clave.
        const origen=new URL(c.url);
        if(origen.origin!==scope.origin || !['','index.html','estudio.html'].some(
            name=>origen.pathname===scope.pathname+name))return false;
        const key=await new Promise(res=>{
            const {port1,port2}=new MessageChannel();
            const t=setTimeout(()=>{port1.close();res(null)},3500);
            port1.onmessage=e=>{clearTimeout(t);port1.close();res(e.data)};
            c.postMessage('recuperar',[port2]);
        });
        return entrar(c,key);
    })().catch(()=>false).finally(()=>pendientes.delete(id));
    pendientes.set(id,prueba);
    return prueba;
}
async function catalogo(){if(!indice)throw new Error('Acceso cerrado');return indice}
self.addEventListener('install', e=>e.waitUntil(self.skipWaiting()));
self.addEventListener('activate', e=>e.waitUntil(self.clients.claim()));
const json = (body, status=200) => Response.json(body, {status});

function rangeOf(header, n) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(header || '');
    if (!m || (!m[1] && !m[2])) return null;
    const first = m[1] ? Number(m[1]) : Math.max(0, n - Number(m[2]));
    const last = m[1] && m[2] ? Math.min(Number(m[2]), n-1) : n-1;
    return Number.isSafeInteger(first) && Number.isSafeInteger(last) && first >= 0 && last >= first && first < n
        ? [first, last] : null;
}

function bytesOf(entry, first, last) {
    let part = 0, offset = 0;
    const cancel = new AbortController();
    return new ReadableStream({
        async pull(controller) {
            try {
                while (part < entry.parts.length) {
                    const [path, length] = entry.parts[part++];
                    const start = offset;
                    offset += length;
                    if (offset <= first) continue;
                    if (start > last) break;
                    const a = Math.max(0, first - start), b = Math.min(length-1, last-start);
                    // Un bloque completo también se puede reutilizar en el siguiente salto del vídeo.
                    const bytes=new Uint8Array(await leerPrivado(path,clave,cancel.signal));
                    if (bytes.length !== length) throw new Error('Parte del estudio incompleta');
                    controller.enqueue(bytes.subarray(a, b+1));
                    if (offset > last || part === entry.parts.length) controller.close();
                    return;
                }
                controller.close();
            } catch (e) { controller.error(e); }
        },
        cancel() { cancel.abort(); }
    });
}

async function recurso(key, request, mime) {
    const entry = (await catalogo()).files[key];
    if (!entry) return json({error:'Recurso no incluido en la demo'},404);
    const headers = new Headers({'Content-Type':mime || entry.mime, 'Content-Length':String(entry.bytes)});
    const head = request?.method === 'HEAD';
    const wanted = typeof request === 'object' && request?.headers?.get?.('Range');
    let first=0, last=entry.stored-1, status=200;
    if (!entry.gzip) {
        headers.set('Accept-Ranges','bytes');
        if (wanted) {
            const range = rangeOf(wanted,entry.bytes);
            if (!range) return new Response(null,{status:416,headers:{'Content-Range':'bytes */'+entry.bytes}});
            [first,last]=range;
            status=206;
            headers.set('Content-Length',String(last-first+1));
            headers.set('Content-Range','bytes '+first+'-'+last+'/'+entry.bytes);
        }
    }
    let stream = head ? null : bytesOf(entry,first,last);
    if (stream && entry.gzip) stream=stream.pipeThrough(new DecompressionStream('gzip'));
    if (stream && entry.baseXYZ) {
        const [base, colores]=await Promise.all([
            recurso(entry.baseXYZ,null).then(r=>r.arrayBuffer()),new Response(stream).arrayBuffer()
        ]);
        if (base.byteLength!==322+926607*15 || colores.byteLength!==222+926607*3)
            throw new Error('Nube incompleta');
        const rgb=new Uint8Array(colores), datos=new Uint8Array(entry.bytes);
        datos.set(rgb.subarray(0,222));
        datos.set(new Uint8Array(base,322),222);
        for(let i=234,j=222;i<datos.length;i+=15,j+=3){
            datos[i]=rgb[j];datos[i+1]=rgb[j+1];datos[i+2]=rgb[j+2];
        }
        stream=datos;
    }
    return new Response(stream,{status,headers});
}

async function lookup(url, request) {
    const cat = await catalogo();
    let path=url.pathname;
    const q=new URLSearchParams(url.search);
    q.delete('token');
    if(path==='/api/detection-evidence-image') {q.delete('expected_image_sha256'); if(!q.has('view')) q.set('view','crop');}
    if(path==='/api/gemelo-metrics') q.set('cached_only','1');
    if(path==='/api/study-videos') {
        if(q.has('file') && q.get('file')!=='N-110.mp4') return json({},404);
        const catalog=cat.routes[path];
        return recurso(catalog.file,request,catalog.mime);
    }
    q.sort();
    let record=cat.routes[path+(q.size?'?'+q:'')];
    if(!record && !path.startsWith('/api/')) record=cat.routes[path];
    if(!record) return json({error:'Consulta no incluida en el estudio de la N-110'},404);
    if(record.status && record.status>=400) return new Response(await (await recurso(record.file,request,record.mime)).text(),
        {status:record.status,headers:{'Content-Type':record.mime}});
    return recurso(record.file,request,record.mime);
}
self.PVRuta=(path,request)=>lookup(new URL(path,scope.origin),request);
self.PVResource=recurso;

async function resolver(request, url) {
    if(url.pathname.startsWith(scope.pathname)) url.pathname='/'+url.pathname.slice(scope.pathname.length);
    if(url.pathname==='/estudio.html') url.pathname='/index.html';
    if(url.pathname==='/api/pv-pagina') return json({ok:true});
    if(url.pathname==='/api/pv-sesion') return json({edicion:'estudio-n110',modo:'consulta'});
    if(url.pathname==='/api/markerposts-bbox') {
        const cat=await catalogo();
        if(!cat.routes[url.pathname+url.search]) url.search='';
    }
    const editor = await self.PVEditor(url,request,recurso);
    if(editor) return editor;
    const informe = await self.PVMedirInforme(url,request,recurso);
    if(informe) return informe;
    if(request.method!=='GET' && request.method!=='HEAD') return json({error:'Operación no disponible'},405);
    return lookup(url,request);
}
self.addEventListener('fetch',event=>{
    const url=new URL(event.request.url);
    if(url.origin!==scope.origin)return;
    const local=url.pathname.startsWith(scope.pathname)?url.pathname.slice(scope.pathname.length):null;
    if(/^\/estudio-(?:alauda|granada)(?:\/|$)/.test(url.pathname))return;
    if(local!==null && /^(?:granada|murcia|alauda)(?:\/|$)/.test(local))return;
    if(local!==null && ['','estudios.html','index.html','sw.js','cliente-pages.js','medir-informe.js','editor-recortes.js','editor-worker.js'].includes(local))return;
    const denegar=()=>new Response(null,{status:404,headers:{'Cache-Control':'no-store'}});
    event.respondWith((async()=>{
        if(event.request.mode==='navigate'||local==='votos-clases'||!await recuperar(event.clientId))return denegar();
        if(event.request.destination==='worker'&&event.resultingClientId)clientes.add(event.resultingClientId);
        const res=await resolver(event.request,url);
        const headers=new Headers(res.headers);
        headers.set('Cache-Control','private, no-store');
        headers.set('Referrer-Policy','no-referrer');
        return new Response(res.body,{status:res.status,headers});
    })().catch(()=>denegar()));
});