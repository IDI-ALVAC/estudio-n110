/* Paso GPS más cercano al punto del registro. Nunca desplaza el accidente al recorrido. */
'use strict';

function studyAccidentNearest(selection, points, offset, continuous) {
    if (!selection || !Number.isFinite(selection.lon) || !Number.isFinite(selection.lat) ||
        !Array.isArray(points) || !Number.isFinite(offset)) return null;
    const k = Math.PI * 6371000 / 180, xScale = k * Math.cos(selection.lat * Math.PI / 180);
    let best = null;
    function consider(x, y, time) {
        const metres = Math.hypot(x, y);
        if (metres <= 25 && time >= 0 && (!best || metres < best.metres)) best = {metres, time};
    }
    let previous = null;
    for (const p of points) {
        if (!p || ![p.lon,p.lat,p.t].every(Number.isFinite)) { previous = null; continue; }
        const x = (p.lon-selection.lon)*xScale, y = (p.lat-selection.lat)*k;
        consider(x,y,p.t-offset);
        if (previous && continuous(previous.p,p)) {
            const dx=x-previous.x, dy=y-previous.y, d=dx*dx+dy*dy;
            const f=d ? Math.max(0,Math.min(1,-(previous.x*dx+previous.y*dy)/d)) : 0;
            consider(previous.x+f*dx, previous.y+f*dy, previous.p.t+f*(p.t-previous.p.t)-offset);
        }
        previous={p,x,y};
    }
    return best;
}

function studyAccidentPass(feature) {
    if (!VIDEO.currentName || !feature || !layers.accidentes?._rawSource?.hasFeature(feature)) return null;
    return studyAccidentNearest(pnoaAccidentSelection(feature),VIDEO.points,VIDEO.offset,videoTrackPair);
}
function studyAccidentBody(feature,p) {
    const pass=studyAccidentPass(feature), fmt=n=>n.toLocaleString('es-ES',{maximumFractionDigits:1});
    const date=typeof p.fecha==='string' && /^(\d{4})-(\d{2})-(\d{2})/.exec(p.fecha);
    const row=(k,v)=>v==null || v==='' ? '' : '<div class="popup-row"><span class="popup-k">'+k+'</span><strong class="popup-v">'+escapeHtml(String(v))+'</strong></div>';
    const place=[p.carretera, p.pk!=null ? 'PK '+String(p.pk).replace('.',',') : ''].filter(Boolean).join(' · ');
    const other=Object.fromEntries(Object.entries(p).filter(([k])=>!['geometry','id','carretera','pk','fecha'].includes(k)));
    return row('Localización',place)+row('Fecha del accidente',date ? date[3]+'/'+date[2]+'/'+date[1] : p.fecha)+
        (pass ? row('Paso más próximo del vídeo','≈ '+fmt(pass.time)+' s')+row('Distancia GPS al registro','≈ '+fmt(pass.metres)+' m')+
            '<p class="accident-gps-note">Proximidad al punto registrado; no identifica el carril del accidente.</p>' : '')+
        '<details class="accident-details"><summary>Datos de GeoCoex</summary>'+renderProps(other)+'</details>';
}
function studyAccidentVideoAction(feature) {
    if (!studyAccidentPass(feature)) return '';
    const call='studyAccidentShowPass('+JSON.stringify(String(feature.get('id')))+','+JSON.stringify(VIDEO.currentName)+','+JSON.stringify(VIDEO.loadGeneration)+')';
    return '<button class="popup-action-btn accident-video-action" onclick="'+escapeHtml(call)+'">Ver paso en vídeo</button>';
}
function studyAccidentShowPass(id, name, generation) {
    const f=APP_STATE.selectedFeature;
    if (!f || String(f.get('id'))!==id || name!==VIDEO.currentName || generation!==VIDEO.loadGeneration) return;
    const pass=studyAccidentPass(f), el=VIDEO.el;
    if (!pass || !el || el.error || !el.src) { showToast('El vídeo no está disponible en este punto.'); return; }
    el.pause();
    if (el.readyState<1 || el.currentSrc!==el.src) {
        VIDEO.pendingMapSeek={time:pass.time,name,generation,points:VIDEO.points};
    } else if (pass.time>el.duration || !seekStudyVideo(pass.time)) {
        showToast('El instante del recorrido queda fuera del vídeo.'); return;
    }
    toggleStudyVideo(true);
}
