/* Filas de VA y dibujo sobre imagen de la edición de Murcia.
   El cálculo de cuadro, la caja y la máscara provienen de RevisionMurcia. */
(() => {
    'use strict';
    const claves=['firmes','senales','marcas_viales','contencion_balizamiento'];
    const grupos=['Firmes','Señalización','Marcas Viales','Contención y balizamiento'];
    const el=id=>document.getElementById(id);
    const capa=i=>el('vision-layer-'+claves[i]);
    const nombre=i=>el('vision-etiquetado-'+claves[i]);
    const estadoAnterior=i=>el('m-etiquetas-'+claves[i]);
    const plantilla=document.createElement('canvas').getContext('2d');
    const pixel=document.createElement('canvas');
    pixel.width=pixel.height=1;
    const alpha=pixel.getContext('2d',{willReadFrequently:true});
    const familiaSeñal=[
        [/\bpanel(?:es)? direccional|cartela|placa kilométrica|panel de distancia|hito kilométrico|panel azul|indicación de evacuación/i,'#00897b'],
        [/\bpeligro\b|\bcurvas?\b|pavimento deslizante/i,'#ef6c00'],
        [/\bprohibición\b|\bprohibido\b|\blímite\b/i,'#c62828'],
        [/\bobligación\b/i,'#1565c0'],
        [/\bstop\b/i,'#6a1b9a']
    ];
    const colores=[
        [[/bache/i,'--firme-bache'],[/malla/i,'--firme-malla'],[/transversal/i,'--firme-transversal'],
         [/longitudinal/i,'--firme-longitudinal'],[/sellada/i,'--firme-reparacion']],
        familiaSeñal,[],
        [[/captafaro/i,'--va-captafaro'],[/hito sobre/i,'--va-hito-barrera'],[/hito de arista/i,'--va-hito-arista'],
         [/extremo|terminal/i,'--va-terminal'],[/metálica/i,'--va-barrera-metalica'],[/hormigón/i,'--va-pretil']]
    ];
    function color(g,descripcion){
        const valor=colores[g].find(([exp])=>exp.test(descripcion))?.[1];
        if(g===1)return valor||'#ffeb3b';
        if(g===2)return '#fadd44';
        return 'var('+(valor||'--firme-sin-dato')+')';
    }
    let ficha=null, objetivos=[];
    const visible=id=>window.MurciaFiltro?.visible(id)!==false;
    function abrir(item){
        if(!ficha||!visible(item.id))return;
        const est=MurciaVideoNativo.estado();
        if(est.id!==ficha.id||est.frame!==item.frame||!capa(item.g).checked)return;
        el('vp-video').pause();
        if(typeof MurciaFichas.seleccionar==='function')MurciaFichas.seleccionar(item);
        else MurciaFichas.abrirFicha(ficha,item);
    }

    // Los candidatos de la N-110 priorizan posiciones contiguas al rectángulo.
    // Si hay varios objetos juntos se ensayan filas libres antes de omitir un nombre.
    function posicion(t,ancho,alto,w,h,ocupados){
        const {x,y,r,b}=t;
        function disponible(a,d){
            const l=Math.round(Math.max(0,Math.min(w-ancho,a))),s=Math.round(Math.max(0,Math.min(h-alto,d)));
            if(ocupados.some(o=>l<o.r+1&&o.x<l+ancho+1&&s<o.b+1&&o.y<s+alto+1))return;
            const lugar={x:l,y:s,r:l+ancho,b:s+alto};
            ocupados.push(lugar);
            return lugar;
        }
        const proxima=disponible(x-1,y-alto-1)||disponible(x-1,b+1)||disponible(r+3,y)||disponible(x-ancho-3,y)
            ||disponible(r-ancho+1,y-alto-1)||disponible(r-ancho+1,b+1);
        if(proxima)return proxima;
        const izq=Math.max(0,Math.min(x,w-ancho));
        // En grupos densos se aprovechan también los huecos a ambos lados.
        // Se ordenan por distancia a la caja y se enlazan mediante una guía.
        const vecinas=[];
        for(let j=0;j<=Math.min(2,Math.ceil(w/(ancho+2)));j++){
            for(const l of (j?[izq-j*(ancho+2),izq+j*(ancho+2)]:[izq])){
                for(let i=0;i<=Math.min(12,Math.ceil(h/(alto+2)));i++){
                    for(const s of [y-alto-1-i*(alto+2),b+1+i*(alto+2)]){
                        if(l+ancho<0||l>w||s+alto<0||s>h)continue;
                        vecinas.push([l,s,Math.hypot(l-izq,s-y)]);
                    }
                }
            }
        }
        for(const [a,d] of vecinas.sort((a,b)=>a[2]-b[2])){
            const lugar=disponible(a,d);if(lugar)return lugar;
        }
    }
    function rotular(overlay,t,lugar,ancho){
        const {item,tono}=t;
        const x=Math.max(lugar.x+3,Math.min(lugar.r-3,(t.x+t.r)/2));
        const y=Math.max(lugar.y+2,Math.min(lugar.b-2,(t.y+t.b)/2));
        const a=Math.max(t.x,Math.min(t.r,x)),b=Math.max(t.y,Math.min(t.b,y));
        const largo=Math.hypot(x-a,y-b);
        if(largo>3){
            const linea=document.createElement('span');
            linea.className='va-cb-guia';
            linea.setAttribute('aria-hidden','true');
            Object.assign(linea.style,{left:a+'px',top:b+'px',width:largo+'px',backgroundColor:tono,
                transform:'rotate('+Math.atan2(y-b,x-a)+'rad)'});
            overlay.append(linea);
        }
        const rotulo=document.createElement('button');
        rotulo.type='button';rotulo.className='m-rotulo';rotulo.textContent=item.texto;
        rotulo.dataset.ref=item.id;rotulo.dataset.categoria=claves[item.g];
        rotulo.toggleAttribute('data-indefinida',tono==='#ffeb3b');
        rotulo.title=grupos[item.g]+' · '+item.texto+' · f'+item.frame;
        rotulo.setAttribute('aria-label','Abrir ficha · '+rotulo.title);
        rotulo.style.setProperty('--color-rotulo',tono);
        Object.assign(rotulo.style,{left:lugar.x+'px',top:lugar.y+'px',width:ancho+'px'});
        rotulo.onclick=e=>{e.stopPropagation();abrir(item)};
        overlay.append(rotulo);
    }
    function pintar(overlay,elementos){
        objetivos=[];
        const surface=el('murcia-superficie');
        surface?.removeAttribute('data-objetivo');
        if(!ficha||!elementos.length)return;
        const actual=MurciaVideoNativo.estado();
        if(actual.id!==ficha.id||actual.modo==='sin-imagen'){overlay.replaceChildren();return}
        overlay.removeAttribute('aria-hidden');
        const mapa=new Map(elementos.map(e=>[e.referencia||e.id,e]));
        const w=overlay.clientWidth,h=overlay.clientHeight;
        for(const nodo of overlay.querySelectorAll('.rev-caja[data-observacion]')){
            const id=nodo.dataset.observacion,e=mapa.get(id),g=grupos.indexOf(e?.grupo);
            const previo=nodo.previousElementSibling;
            const mascara=previo?.classList.contains('rev-mascara')?previo:null;
            if(g<0||!visible(id)||e.frame!==actual.frame){
                mascara?.remove();nodo.remove();continue;
            }
            const item={id,frame:e.frame,g,texto:e.descripcion,caja:e.bbox,procedencia:e.procedencia,cotejo:e.cotejo||''};
            const tono=color(g,e.descripcion);
            nodo.dataset.categoria=claves[g];nodo.dataset.frame=e.frame;
            nodo.style.borderColor=tono;
            if(mascara){
                nodo.dataset.mascara='1';
                mascara.dataset.observacion=id;
            }
            const [x,y,r,b]=e.bbox;
            objetivos.push({item,tono,mascara,x:x*w,y:y*h,r:r*w,b:b*h});
        }
        if(!objetivos.length||!w||!h)return;
        const ocupados=objetivos.filter(t=>!t.mascara&&(t.r-t.x)*(t.b-t.y)<w*h*.15);
        for(const t of objetivos){
            if(!estadoAnterior(t.item.g)?.checked)continue;
            const senal=t.item.g===1;
            plantilla.font=senal?'600 11px system-ui,sans-serif':'600 10px system-ui,sans-serif';
            const ancho=Math.min(w,260,Math.ceil(plantilla.measureText(t.item.texto).width)+(senal?11:16));
            const lugar=posicion(t,ancho,16,w,h,ocupados);
            if(lugar)rotular(overlay,t,lugar,ancho);
        }
    }
    // Lee únicamente el píxel pulsado de una máscara ya preparada.
    function apuntar(ev){
        if(!objetivos.length||ev.target.closest('button,input,select')||el('video-player')?.classList.contains('midiendo'))return;
        const overlay=el('murcia-superficie').querySelector('.rev-overlay');
        if(!overlay||overlay.classList.contains('dibujar')||overlay.style.visibility==='hidden')return;
        const box=overlay.getBoundingClientRect();
        const x=ev.clientX-box.x,y=ev.clientY-box.y;
        if(x<0||y<0||x>=box.width||y>=box.height)return;
        let mejor,distancia=Infinity;
        for(const t of objetivos){
            if(t.mascara){
                const m=t.mascara;
                if(!m.complete||!m.naturalWidth)continue;
                alpha.clearRect(0,0,1,1);
                alpha.drawImage(m,Math.floor(m.naturalWidth*x/box.width),Math.floor(m.naturalHeight*y/box.height),1,1,0,0,1,1);
                if(alpha.getImageData(0,0,1,1).data[3])return t.item;
            }else if(x>=t.x-2&&x<=t.r+2&&y>=t.y-2&&y<=t.b+2){
                const borde=Math.min(Math.abs(t.x-x),Math.abs(t.r-x),Math.abs(t.y-y),Math.abs(t.b-y));
                if(borde<distancia){distancia=borde;mejor=t.item}
            }
        }
        return mejor;
    }
    function limpiar(){
        objetivos=[];ficha=null;
        el('murcia-superficie')?.removeAttribute('data-objetivo');
        el('murcia-superficie')?.querySelector('.rev-overlay')?.replaceChildren();
        for(const [i] of claves.entries()){
            const n=nombre(i),c=estadoAnterior(i);
            if(n)n.setAttribute('aria-checked','false');
            if(c)c.checked=false;
        }
    }
    function rotulos(i,activo){
        if(i<0||!nombre(i))return;
        estadoAnterior(i).checked=!!activo;
        nombre(i).setAttribute('aria-checked',String(!!activo));
        if(ficha)RevisionMurcia.capa(grupos[i],capa(i).checked);
    }
    function montar(){
        const cont=el('vision-layers'),surface=el('murcia-superficie');
        if(!cont||!surface||!el('m-revisar')||!estadoAnterior(0))return;
        for(const [i,k] of claves.entries()){
            const check=capa(i),fila=check.closest('.study-layer-row');
            const actual=estadoAnterior(i),anterior=actual.closest('.m-etiqueta');
            anterior.hidden=true;
            const label=check.closest('label');
            for(const hijo of [...label.childNodes])if(hijo.nodeType===3)hijo.remove();
            const cuenta=el('vision-count-'+k);cuenta.classList.add('study-layer-count');
            const texto=document.createElement('span');
            texto.textContent=grupos[i];texto.className='study-layer-name';check.after(texto);
            const control=document.createElement('button');
            control.type='button';control.className='vision-etiquetado';control.id='vision-etiquetado-'+k;
            control.setAttribute('role','switch');control.setAttribute('aria-label','Ver etiquetado de '+grupos[i]);
            control.setAttribute('aria-checked','false');control.textContent='Ver etiquetado';
            control.onclick=()=>rotulos(i,control.getAttribute('aria-checked')!=='true');
            actual.addEventListener('change',()=>control.setAttribute('aria-checked',String(actual.checked)));
            check.addEventListener('change',()=>{actual.checked=control.getAttribute('aria-checked')==='true'},{capture:true});
            fila.append(control);
        }
        const revisar=el('m-revisar');cont.after(revisar);
        const dir=el('murcia-detalles-capitulo');
        if(dir){
            const pasos=el('m-pasos');
            for(const b of pasos.querySelectorAll('button'))b.textContent=b.title;
            dir.append(pasos,el('m-explicacion'));
        }
        window.setVerEtiquetado=(k,activo)=>rotulos(claves.indexOf(k),activo);
        surface.addEventListener('click',ev=>{
            const item=apuntar(ev);
            if(!item)return;
            ev.stopPropagation();ev.preventDefault();abrir(item);
        },true);
        surface.addEventListener('pointermove',ev=>surface.toggleAttribute('data-objetivo',!!apuntar(ev)));
        surface.addEventListener('pointerleave',()=>surface.removeAttribute('data-objetivo'));
        document.addEventListener('study-video-changed',limpiar);
        document.addEventListener('murcia-preparada',e=>{
            limpiar();ficha=e.detail;
            RevisionMurcia.superponer(el('video-inventory').checked);
        });
        document.addEventListener('murcia-filtro',()=>{
            if(ficha)RevisionMurcia.superponer(el('video-inventory').checked);
        });
    }
    window.MurciaTotal.pintar=pintar;
    document.addEventListener('DOMContentLoaded',montar);
})();
