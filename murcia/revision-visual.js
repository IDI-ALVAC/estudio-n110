/* Marcadores de revisión visual: se consultan en el vídeo, nunca en el inventario. */
'use strict';
let studyReviewSelection=null;

function setMurciaResults(available) {
    const panel = document.getElementById('study-murcia-results');
    if (!panel) return;
    const frame = panel.querySelector('iframe');
    panel.hidden = !available;
    if (!available) {
        panel.open = false;
        frame.removeAttribute('src');
    }
    panel.ontoggle = () => {
        if (panel.open && !panel.hidden && !frame.hasAttribute('src')) frame.src = '/estudio-n110/murcia/salidas-murcia/Salidas.html';
    };
}

function openStudyVisionDetails() {
    const dialog=document.getElementById('study-vision-details');
    if (!dialog) return false;
    if (dialog.parentElement!==document.body) {
        document.body.append(dialog);
        dialog.addEventListener('keydown', event=>{
            if (event.key!=='Escape') return;
            event.stopPropagation();
            dialog.close();
        });
    }
    if (!dialog.open) dialog.show();
    return true;
}

function openStudyReviewPoint(key) {
    const panel=document.getElementById('study-review'),select=document.getElementById('study-review-point');
    if (!panel || panel.hidden || !Array.from(select.options).some(o=>o.value===key)) return false;
    if (!openStudyVisionDetails()) {
        const group=document.querySelector('[aria-controls="study-vision-body"]');
        if (group?.getAttribute('aria-expanded')==='false') group.click();
    }
    panel.open=true;select.value=key;select.dispatchEvent(new Event('change'));
    const toggle=document.getElementById('study-review-marks');
    if (!document.getElementById('study-review-marks-row').hidden && !toggle.checked) toggle.click();
    document.getElementById('study-review-show').click();
    panel.scrollIntoView({block:'nearest'});
    return true;
}
function syncStudyReviewMarks(presented) {
    const s=studyReviewSelection, v=typeof VIDEO==='object' && VIDEO.el;
    let svg=document.getElementById('study-review-overlay');
    if (!s || !v || !v.paused || v.seeking || !Number.isFinite(presented) ||
        Math.abs(presented-s.t)>.010 || !s.current() || !s.enabled() || !s.marks.length) {
        if (svg && !svg.hidden) { svg.hidden=true; svg.style.display='none'; }
        return;
    }
    if (!v.videoWidth || !v.videoHeight || !v.clientWidth || !v.clientHeight) return;
    const parent=document.getElementById('video-player');
    if (!parent) return;
    const ns='http://www.w3.org/2000/svg', create=t=>document.createElementNS(ns,t);
    if (!svg) {
        svg=create('svg'); svg.id='study-review-overlay'; svg.setAttribute('viewBox','0 0 1000 1000');
        svg.setAttribute('preserveAspectRatio','none'); svg.setAttribute('role','img');
        svg.style.cssText='position:absolute;pointer-events:none;z-index:7;overflow:hidden;';
        parent.append(svg);
    }
    const scale=Math.min(v.clientWidth/v.videoWidth,v.clientHeight/v.videoHeight);
    const w=scale*v.videoWidth,h=scale*v.videoHeight;
    Object.assign(svg.style,{display:'block',width:w+'px',height:h+'px',
        left:(v.offsetLeft+(v.clientWidth-w)/2)+'px',top:(v.offsetTop+(v.clientHeight-h)/2)+'px'});
    svg.hidden=false;
    if (svg._studySelection===s) return;
    svg._studySelection=s; svg.replaceChildren();
    svg.setAttribute('aria-label','Revisión visual: '+[...new Set(s.marks.map(m=>m.label))].join('; '));
    for (const mark of s.marks) {
        const xy=mark.points.map(p=>p.map(c=>c*1000)), shape=create(mark.kind==='line'?'polyline':'rect');
        if (mark.kind==='line') shape.setAttribute('points',xy.map(p=>p.join(',')).join(' '));
        else for (const [k,n] of Object.entries({x:xy[0][0],y:xy[0][1],width:xy[1][0]-xy[0][0],height:xy[1][1]-xy[0][1]})) shape.setAttribute(k,String(n));
        shape.setAttribute('fill','none');shape.setAttribute('stroke','#ffcb4d');shape.setAttribute('stroke-width','2');
        shape.setAttribute('vector-effect','non-scaling-stroke'); const title=create('title');title.textContent=mark.label;
        shape.append(title);svg.append(shape);
    }
}
function prepararComparacionInstantes(name, generation) {
    const panel = document.getElementById('study-compare-points');
    if (!panel) return;
    const video = VIDEO.el;
    const fuente = video?.src;
    const estado = document.getElementById('study-compare-status');
    const instantes = new Map();
    const segundos = t => t.toLocaleString('es-ES', {maximumFractionDigits: 3}) + ' s';
    const disponible = () => name && VIDEO.currentName === name && VIDEO.loadGeneration === generation &&
        VIDEO.el === video && video.src === fuente && video.currentSrc === fuente && !video.error &&
        video.readyState >= 2 && Number.isFinite(video.duration);
    panel.hidden = !name || !fuente;
    panel.open = false;
    estado.textContent = '';
    for (const letra of ['A', 'B']) {
        const sufijo = letra.toLowerCase();
        const fijar = document.getElementById('study-set-' + sufijo);
        const ver = document.getElementById('study-go-' + sufijo);
        ver.disabled = true;
        ver.textContent = 'Ver ' + letra;
        fijar.onclick = () => {
            if (!disponible() || video.seeking) {
                estado.textContent = 'Espera a que se muestre el instante del vídeo.';
                return;
            }
            video.pause();
            const tiempo = videoOverlayTime();
            if (!Number.isFinite(tiempo) || tiempo < 0 || tiempo >= video.duration) {
                estado.textContent = 'Espera a que se muestre el fotograma y vuelve a fijarlo.';
                return;
            }
            const posicion = videoTrackPosition(tiempo + (VIDEO.offset || 0));
            const pk = posicion && pkLabel(posicion);
            instantes.set(letra, tiempo);
            ver.textContent = 'Ver ' + letra + ' · ' + segundos(tiempo) + (pk ? ' · ' + pk : '');
            ver.disabled = false;
            estado.textContent = instantes.size === 2
                ? 'Separación entre A y B · ' + segundos(Math.abs(instantes.get('B') - instantes.get('A')))
                : 'Punto ' + letra + ' fijado en este vídeo.';
        };
        ver.onclick = () => {
            if (!disponible() || !instantes.has(letra)) return;
            video.pause();
            if (seekStudyVideo(instantes.get(letra))) toggleStudyVideo(true);
        };
    }
}

function setStudyReview(points, name, generation) {
    prepararComparacionInstantes(name, generation);
    const el=id=>document.getElementById(id), panel=el('study-review');
    if (!panel) return;
    const acceso=el('study-open-review-points');
    if (acceso) { acceso.hidden=true; acceso.onclick=null; }
    const select=el('study-review-point'), note=el('study-review-note'), photo=el('study-review-photo'),
        img=el('study-review-img'), full=el('study-review-full'), feedback=el('study-review-feedback'), show=el('study-review-show');
    const marks=el('study-review-marks'), marksRow=el('study-review-marks-row');
    studyReviewSelection=null; syncStudyReviewMarks(null);
    marksRow.hidden=true;marks.onchange=panel.ontoggle=null;
    full.hidden=true; full.removeAttribute('href');
    panel.hidden=true; panel.open=false; photo.open=false; img.removeAttribute('src'); img.alt='';
    select.replaceChildren(); note.textContent=''; feedback.textContent='';
    photo.ontoggle=show.onclick=select.onchange=img.onerror=img.onload=null;
    if (!Array.isArray(points) || !points.length || VIDEO.currentName!==name || VIDEO.loadGeneration!==generation) return;
    const valid=p=>p && typeof p.id==='string' && /^[a-z0-9-]{1,48}$/.test(p.id) &&
        Number.isFinite(p.t) && p.t>=0 && typeof p.title==='string' && typeof p.note==='string';
    if (!points.every(valid)) return;
    const current=()=>VIDEO.currentName===name && VIDEO.loadGeneration===generation && !panel.hidden &&
        (!el('media-video-select')?.value || el('media-video-select').value===encodeURIComponent(name));
    for (const p of points) {
        const o=document.createElement('option'); o.value=p.id;
        o.textContent=p.t.toLocaleString('es-ES',{maximumFractionDigits:3})+' s · '+p.title; select.append(o);
    }
    const point=()=>points.find(p=>p.id===select.value);
    function imageUrl(p) {
        if (!p?.image_url) return '';
        const qs=new URLSearchParams({file:name,id:p.id});
        return '/api/study-review-image?'+qs.toString();
    }
    function updatePhoto() {
        const p=point(); feedback.textContent=''; full.hidden=true; full.removeAttribute('href');
        if (!current() || !p || !photo.open || !imageUrl(p)) {img.removeAttribute('src');return;}
        img.alt=p.title+' · imagen de contraste'; img.src=imageUrl(p);
    }
    img.onerror=()=>{ if (photo.open && current()) feedback.textContent='No se pudo abrir la imagen de contraste.'; };
    img.onload=()=>{
        feedback.textContent='';
        const url=imageUrl(point());
        if (current() && photo.open && url && img.getAttribute('src')===url) {
            full.href=url; full.hidden=false;
        }
    };
    photo.ontoggle=updatePhoto;
    function refreshMarks() {syncStudyReviewMarks(typeof videoOverlayTime==='function'?videoOverlayTime():null);}
    marks.onchange=panel.ontoggle=refreshMarks;
    select.onchange=()=>{
        const p=point(); note.textContent=p?.note||''; photo.hidden=!imageUrl(p);
        const shapes=Array.isArray(p?.marks)?p.marks:[];
        studyReviewSelection={t:p?.t,marks:shapes,current,enabled:()=>marks.checked && panel.open};
        marksRow.hidden=!shapes.length;
        refreshMarks();
        updatePhoto();
    };
    show.onclick=()=>{
        if (!current()) { showToast('Carga el vídeo seleccionado antes de revisar este punto.'); return; }
        const p=point(), video=VIDEO.el;
        if (!p || !video?.src || video.error) { showToast('No está disponible la reproducción de este vídeo.');return; }
        video.pause();
        if (video.readyState<1 || video.currentSrc!==video.src) {
            VIDEO.pendingMapSeek={time:p.t,name,generation,points:VIDEO.points};
        } else if (p.t>=video.duration || !seekStudyVideo(p.t)) {showToast('El instante queda fuera del vídeo.');return;}
        toggleStudyVideo(true);
    };
    panel.hidden=false; select.onchange();
    if (acceso && points.some(p=>p.mostrar_acceso_fotogramas===true)) {
        acceso.hidden=false;
        acceso.onclick=()=>{ if (current()) openStudyReviewPoint(select.value); };
    }
}
