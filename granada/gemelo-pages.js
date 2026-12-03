/* Adaptador estático del terreno de Granada. Los recursos se resuelven desde esta edición. */
(() => {
    'use strict';
    const url = new URL('superficie.json', document.currentScript.src);
    let malla, version = 0, reloj = null, vista = null, recurso = null;
    const finito = Number.isFinite;
    const puntoValido = p => p && finito(p.lon) && finito(p.lat);
    const dentro = (p,b) => b.oeste<=p.lon && p.lon<=b.este && b.sur<=p.lat && p.lat<=b.norte;

    function toca(a,b,q) {
        if (dentro(a,q) || dentro(b,q)) return true;
        if (Math.max(a.lon,b.lon)<q.oeste || Math.min(a.lon,b.lon)>q.este ||
            Math.max(a.lat,b.lat)<q.sur || Math.min(a.lat,b.lat)>q.norte) return false;
        // Los dos rectángulos se solapan; verifica que sus esquinas rodeen a la recta.
        const dx = b.lon-a.lon, dy = b.lat-a.lat;
        const d = dy*((q.oeste+q.este)/2-a.lon)-dx*((q.sur+q.norte)/2-a.lat);
        return Math.abs(d) <= Math.abs(dy)*(q.este-q.oeste)/2 + Math.abs(dx)*(q.norte-q.sur)/2;
    }

    function cota(p,q) {
        const x=(p.lon-q.oeste)/(q.este-q.oeste)*(q.columnas-1), y=(q.norte-p.lat)/(q.norte-q.sur)*(q.filas-1);
        const col=Math.min(q.columnas-2,Math.floor(x)),fila=Math.min(q.filas-2,Math.floor(y));
        const i=fila*q.columnas+col, j=i+q.columnas;
        const h=[q.z[i],q.z[i+1],q.z[j],q.z[j+1]];
        if (!h.every(finito)) return null;
        const u=x-col,v=y-fila;
        return (h[0]*(1-u)+h[1]*u)*(1-v)+(h[2]*(1-u)+h[3]*u)*v;
    }

    function cerrar() {
        version++;
        if (vista) {
            const contenedor=vista.parentElement;
            window.GemeloRecorridoLigero?.desmontar(vista);
            vista.remove(); vista = null;
            if (contenedor) contenedor.hidden=true;
        }
        if (recurso) { URL.revokeObjectURL(recurso); recurso=null; }
    }

    async function abrir({titulo,tramos,tiempo,irA}) {
        cerrar();
        const turno=version;
        const contenedor=document.getElementById('pagina-geo');
        if (!contenedor) return;
        vista=document.createElement('section');
        contenedor.append(vista); contenedor.hidden=false;
        vista.textContent='Cargando el terreno del IGN…';
        reloj=finito(tiempo)?tiempo:null;
        try {
            if (!malla) malla=fetch(url).then(async r=>{
                if (!r.ok) throw Error('Superficie del IGN no disponible (HTTP '+r.status+').');
                const s=await r.json();
                if (s.version!==1 || !s.fuente || !Array.isArray(s.teselas)) throw Error('El terreno publicado carece de fuente o de malla.');
                return s;
            }).catch(error=>{malla=null;throw error;});
            const s=await malla;
            if(turno!==version)return;
            const lineas=(tramos||[]).filter(Array.isArray);
            const teselas=s.teselas.filter(q=>lineas.some(l=>l.some((p,i)=>{
                if (!puntoValido(p))return false;
                return dentro(p,q) || (i>0 && puntoValido(l[i-1]) && toca(l[i-1],p,q));
            })));
            const geometria=lineas.map(l=>l.map(p=>{
                if (!puntoValido(p) || (finito(p.z) && p.fuenteZ)) return p;
                const punto={...p}; delete punto.z;
                for (const q of teselas) {
                    if(!dentro(p,q))continue;
                    const h=cota(p,q);
                    if(finito(h)){punto.z=h;punto.fuenteZ='IGN/CNIG · cota interpolada en la malla de visualización del MDT05';break;}
                }
                return punto;
            }));
            vista.replaceChildren();
            if (!window.GemeloRecorridoLigero) throw Error('Falta el visor de geometría del recorrido.');
            if (teselas.length) recurso=URL.createObjectURL(new Blob([JSON.stringify({version:1,fuente:s.fuente,teselas})],{type:'application/json'}));
            window.GemeloRecorridoLigero.abrir({contenedor:vista,titulo,tramos:geometria,tiempo:reloj,irA,
                fuente:'GPS de la cámara · Granada · 1 de diciembre de 2026',
                terrenoUrl:recurso, motivoSinTerreno:'Sin malla del MDT para esta selección.'});
        } catch(error) {
            if(turno===version) vista.textContent=error.message;
        }
    }
    function sincronizar(t) {
        reloj=finito(t)?t:null;
        if(vista)window.GemeloRecorridoLigero?.sincronizar(vista,reloj);
    }
    window.granadaGemeloPages={abrir,sincronizar,cerrar};
})();
