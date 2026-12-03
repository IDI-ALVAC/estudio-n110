/* Comparación de una visual recta con el modelo de elevaciones, entre dos estaciones GPS. */
(() => {
    'use strict';
    const radio=6371008.8;
    const rad=Math.PI/180;
    const formatear=(v,n=1)=>v.toLocaleString('es-ES',{maximumFractionDigits:n});
    const porId=id=>document.getElementById(id);
    let panel,form,informe,boton,capitulo=null,modelos,solicitud=0;

    function terreno(){
        modelos??=fetch('/estudio-n110/murcia/estudio/mapa/terreno.json').then(async res=>{
            if(!res.ok)throw Error('El modelo de terreno de Murcia no está disponible.');
            const doc=await res.json();
            if(doc.version!==1 || !doc.teselas?.length)throw Error('El modelo de terreno no contiene mallas.');
            return doc;
        }).catch(e=>{modelos=null;throw e;});
        return modelos;
    }

    function cota(mallas,lon,lat){
        const m=mallas.find(t=>t.oeste<=lon && lon<=t.este && t.sur<=lat && lat<=t.norte);
        if(!m)return null;
        const x=(lon-m.oeste)/(m.este-m.oeste)*(m.columnas-1),y=(m.norte-lat)/(m.norte-m.sur)*(m.filas-1);
        const j=Math.min(Math.floor(x),m.columnas-2),i=Math.min(Math.floor(y),m.filas-2);
        const dx=x-j,dy=y-i,k=i*m.columnas+j;
        const z=[m.z[k],m.z[k+1],m.z[k+m.columnas],m.z[k+m.columnas+1]];
        if(!z.every(Number.isFinite))return null;
        return (1-dy)*((1-dx)*z[0]+dx*z[1])+dy*((1-dx)*z[2]+dx*z[3]);
    }

    function vector(p){
        const lat=p.lat*rad,lon=p.lon*rad;
        return [Math.cos(lat)*Math.cos(lon),Math.cos(lat)*Math.sin(lon),Math.sin(lat)];
    }

    function evaluar(a,b,alturaA,alturaB,mallas){
        const va=vector(a),vb=vector(b);
        const delta=2*Math.asin(Math.min(1,Math.hypot(...va.map((x,i)=>vb[i]-x))/2));
        const distancia=delta*radio;
        if(distancia<.01)return {estado:'coinciden',mensaje:'Las estaciones tienen la misma posición. Elige otro instante.'};
        const n=Math.max(2,Math.ceil(distancia/10)),total=n+1;
        const za=cota(mallas,a.lon,a.lat),zb=cota(mallas,b.lon,b.lat);
        let validas=0,minimo=Infinity,posicion=null;
        for(let i=0;i<=n;i++){
            const t=i/n,u=Math.sin((1-t)*delta)/Math.sin(delta),v=Math.sin(t*delta)/Math.sin(delta);
            const [x,y,z]=va.map((component,j)=>component*u+vb[j]*v);
            const lon=i===0?a.lon:i===n?b.lon:Math.atan2(y,x)/rad;
            const lat=i===0?a.lat:i===n?b.lat:Math.atan2(z,Math.hypot(x,y))/rad;
            const alturaTerreno=cota(mallas,lon,lat);
            if(alturaTerreno===null)continue;
            validas++;
            if(za===null || zb===null)continue;
            // Flecha de la Tierra respecto a la cuerda, válida a la escala del recorrido.
            const flecha=t*(1-t)*distancia*distancia/(2*radio);
            const margen=(1-t)*(za+alturaA)+t*(zb+alturaB)-flecha-alturaTerreno;
            if(margen<minimo){minimo=margen;posicion=t*distancia;}
        }
        const base={distancia_m:distancia,muestras:total,con_cota:validas,paso_m:distancia/n};
        if(validas<total)return {...base,estado:'sin_cobertura',margen_minimo_m:null,
            mensaje:'La recta sale de la cobertura del MDT o atraviesa celdas sin cota.'};
        return {...base,estado:minimo<0?'corta_terreno':'sobre_terreno',margen_minimo_m:minimo,
            desde_a_m:posicion,mensaje:minimo<0?'La recta corta el terreno en la malla muestreada.':
                'La recta se mantiene a la altura del terreno o por encima en la malla muestreada.'};
    }

    function resultado(r){
        informe.dataset.estado=r.estado;
        let txt=r.mensaje;
        if(Number.isFinite(r.distancia_m))txt+=' Distancia '+formatear(r.distancia_m)+' m. '+r.con_cota+' de '+r.muestras+' muestras con cota.';
        if(Number.isFinite(r.margen_minimo_m))txt+=' Margen mínimo '+formatear(r.margen_minimo_m,2)+' m, a '+formatear(r.desde_a_m)+' m de A.';
        informe.textContent=txt;
        informe.dataset.resultado=JSON.stringify(r);
    }

    function calcular(e){
        e.preventDefault();
        const datos=window.MurciaMapaNativo?.datosGemelo(),id=capitulo,orden=++solicitud;
        if(!datos || !id || datos.id!==id)return;
        const [ta,tb,ha,hb]=['a','b','ha','hb'].map(k=>form.elements[k].valueAsNumber);
        if(![ta,tb,ha,hb].every(Number.isFinite) || Math.min(ta,tb,ha,hb)<0){
            resultado({estado:'entrada',mensaje:'Introduce dos instantes y dos alturas sobre el terreno, mayores o iguales a cero.'});return;
        }
        const a=window.MurciaMapaNativo.lectura(ta),b=window.MurciaMapaNativo.lectura(tb);
        if(![a.lon,a.lat,b.lon,b.lat].every(Number.isFinite)){
            resultado({estado:'sin_gps',mensaje:'Falta posición GPS en al menos uno de los dos instantes.'});return;
        }
        if(!datos.tramos.some(tr=>tr.length && Math.min(ta,tb)>=tr[0].t && Math.max(ta,tb)<=tr.at(-1).t)){
            resultado({estado:'corte_gps',mensaje:'Hay un corte en el GPS del capítulo entre A y B. Elige dos instantes del mismo tramo observado.'});return;
        }
        informe.textContent='Consultando el terreno…';
        terreno().then(doc=>{
            if(orden!==solicitud || capitulo!==id)return;
            const r=evaluar(a,b,ha,hb,doc.teselas);
            resultado({...r,capitulo:id,t_a:ta,t_b:tb,altura_a_m:ha,altura_b_m:hb});
        }).catch(err=>{if(orden===solicitud)resultado({estado:'error',mensaje:err.message});});
    }

    function preparar(){
        if(!panel.open)return;
        const data=window.MurciaMapaNativo?.datosGemelo(),id=porId('study-road-body')?.dataset.murciaListo;
        if(id===capitulo)return;
        capitulo=id;solicitud++;delete informe.dataset.resultado;delete informe.dataset.estado;
        const series=id===data?.id ? data?.tramos.filter(t=>t.length>1) : [];
        boton.disabled=!series?.length;
        if(boton.disabled){
            form.elements.a.value=form.elements.b.value='';
            resultado({estado:'sin_gps',mensaje:'El capítulo seleccionado carece de un tramo con dos posiciones GPS.'});return;
        }
        const actual=window.MurciaVideoNativo.actual();
        const tramo=series.find(tr=>actual>=tr[0].t && actual<=tr.at(-1).t) || series[0];
        const par=[tramo[0].t,tramo.at(-1).t],ta=actual>=par[0]&&actual<par[1]?actual:par[0];
        form.elements.a.value=ta;form.elements.b.value=Math.min(par[1],ta+10);
        informe.textContent='Selecciona los instantes A y B del capítulo original.';
    }

    function montar(){
        panel=porId('study-visibility-panel');
        if(!panel || porId('murcia-visual-terreno'))return;
        form=document.createElement('form');form.id='murcia-visual-terreno';form.noValidate=true;
        const h=document.createElement('h4');h.textContent='Recta entre dos puntos sobre el terreno';
        const nota=document.createElement('p');nota.className='sec-hint';
        nota.textContent='Modelo de elevaciones IGN/CNIG. Malla de unos 22 × 28 m, muestreada cada 10 m o menos. La línea considera el terreno natural. La visibilidad entre vehículos requiere comprobar la calzada y sus obstáculos, incluidos vegetación, edificios, barreras y tableros de puentes.';
        form.append(h);
        for(const [k,texto,valor] of [['a','Instante A (s)',''],['b','Instante B (s)',''],['ha','Altura de A sobre el MDT (m)','1.1'],['hb','Altura de B sobre el MDT (m)','0.5']]){
            const lab=document.createElement('label'),input=document.createElement('input');lab.className='f-label';
            input.name=k;input.type='number';input.className='f-input';input.min='0';input.step='any';input.value=valor;
            lab.append(document.createTextNode(texto),input);form.append(lab);
        }
        boton=document.createElement('button');boton.type='submit';boton.className='f-btn secondary';boton.textContent='Calcular recta sobre el MDT';
        informe=document.createElement('output');informe.setAttribute('role','status');
        form.append(boton,nota,informe);porId('study-visibility').after(form);
        form.addEventListener('submit',calcular);
        form.addEventListener('input',()=>{solicitud++;delete informe.dataset.resultado;delete informe.dataset.estado;informe.textContent='Pulsa Calcular para aplicar estos valores.';});
        panel.addEventListener('toggle',preparar);
        new MutationObserver(preparar).observe(porId('study-road-body'),{attributes:true,attributeFilter:['data-murcia-listo']});
        preparar();
    }
    if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',montar,{once:true});else montar();
})();
