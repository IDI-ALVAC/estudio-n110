/* Traduce las consultas del escritorio a ficheros y acciones del navegador. */
(() => {
    'use strict';
    const base = new URL('./', document.currentScript.src);
    const archivo = window.fetch.bind(window);
    const json = (obj, status=200) => Response.json(obj, {status});
    const entrada = new URL(location.href);
    entrada.searchParams.set('abrir_estudio', '1');
    history.replaceState(null, '', entrada);
    window.MurciaPages = true;
    let catalogo;
    window.fetch = async (recurso, opciones) => {
        const req = new Request(recurso, opciones);
        const url = new URL(req.url);
        if (url.origin !== base.origin) return json({error:'Recurso externo al estudio.'},404);
        const ruta = url.pathname.startsWith(base.pathname)
            ? '/' + url.pathname.slice(base.pathname.length) : url.pathname;
        if (!ruta.startsWith('/api/')) {
            if (req.method !== 'GET' && req.method !== 'HEAD') return json({error:'Sólo lectura.'},405);
            return archivo(new Request(new URL(ruta.slice(1)+url.search,base),req));
        }
        if (ruta === '/api/murcia/mapa-exportar' && req.method === 'POST') {
            const formato = url.searchParams.get('formato');
            if (!['png','geojson'].includes(formato)) return json({error:'Formato desconocido.'},400);
            const a = document.createElement('a');
            a.download = url.searchParams.get('video') + '-mapa.' + formato;
            a.href = URL.createObjectURL(await req.blob());
            a.click();
            setTimeout(() => URL.revokeObjectURL(a.href),1000);
            return json({archivo:a.download,ruta:'descargas del navegador'});
        }
        if (ruta === '/api/murcia/copias') return json({});
        const resultado = await window.MurciaDatosPages?.responder(ruta+url.search,req);
        if (resultado) return resultado;
        catalogo ??= archivo(new URL('servicios.json',base)).then(r=>r.json()).catch(e=>{catalogo=null;throw e;});
        const datos = (await catalogo)[ruta.slice(5)];
        return datos === undefined ? json({error:'Función sin fuente pública en Murcia.'},404) : json(datos);
    };
})();
