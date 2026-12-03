// Visor en GitHub Pages: los datos de estudio se distribuyen en archivos estáticos.
importScripts('medir-informe.js', 'editor-recortes.js', 'editor-worker.js');
const scope = new URL(self.registration.scope);
const catalogUrl = new URL('catalogo-d12211d10e28f940.json', scope);
let catalogPromise;
function catalogo() {
    if (!catalogPromise) catalogPromise = fetch(catalogUrl).then(r => {
        if (!r.ok) throw new Error('No se pudo cargar el índice del estudio');
        return r.json();
    }).catch(e => { catalogPromise = undefined; throw e; });
    return catalogPromise;
}
self.addEventListener('install', event => event.waitUntil(catalogo().then(() => self.skipWaiting())));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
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
                    const result = await fetch(new URL(path, scope), {signal:cancel.signal, credentials:'omit'});
                    if (!result.ok) throw new Error('No está disponible una parte del estudio');
                    const bytes = new Uint8Array(await result.arrayBuffer());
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
self.addEventListener('fetch', event => {
    const url=new URL(event.request.url);
    if(url.origin!==scope.origin) return;
    if(/^\/estudio-(?:alauda|granada)(?:\/|$)/.test(url.pathname)) return;
    const local=url.pathname.startsWith(scope.pathname)?url.pathname.slice(scope.pathname.length):null;
    if(local!==null && /^(granada|murcia|alauda)(\/|$)/.test(local)) return;
    if(local!==null && (['','index.html','estudios.html','cliente-pages.js','sw.js','medir-informe.js','editor-recortes.js','editor-worker.js'].includes(local)
        || local.startsWith('obj/') || local===catalogUrl.pathname.slice(scope.pathname.length))) return;
    event.respondWith(resolver(event.request,url).catch(()=>json({error:'No se pudo cargar el recurso del estudio'},503)));
});
