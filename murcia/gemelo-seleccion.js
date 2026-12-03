'use strict';

// Selección gráfica sobre estaciones publicadas; no calcula métricas ni anclajes.
function gemeloSelectionSegments(values) {
    const result = []; let current = [];
    const flush = () => { if (current.length > 1) result.push(current); current = []; };
    for (const p of Array.isArray(values) ? values : []) {
        if (Array.isArray(p) && p.length === 3 && p.every(Number.isFinite)) current.push(p.slice());
        else flush();
    }
    flush(); return result;
}

function gemeloSelectionStations(metrics, frame) {
    if (frame !== 'ENU' || metrics?.frame !== 'ENU' || !Array.isArray(metrics.estaciones)
            || metrics.estaciones.length > 20000) return [];
    return metrics.estaciones.map((row, index) => {
        if (!row || row.index !== index || row.frame !== 'ENU' || !Number.isFinite(row.station_m)
                || !Array.isArray(row.center_enu_m) || row.center_enu_m.length !== 3
                || !row.center_enu_m.every(Number.isFinite)) return null;
        const sections = gemeloSelectionSegments(row.section_enu_m);
        const support = gemeloSelectionSegments(row.support_enu_m);
        return {index, station:row.station_m, center:row.center_enu_m.slice(), sections, support,
            start:Number.isFinite(row.start_m) ? row.start_m : null,
            end:Number.isFinite(row.end_m) ? row.end_m : null};
    });
}

function gemeloSelectionProjected(stations, project, pointer, tolerance = 9) {
    if (!Array.isArray(pointer) || pointer.length !== 2 || !pointer.every(Number.isFinite)) return null;
    let best = null, distance = tolerance * tolerance, depth = Infinity;
    const consider = (row, p, a, b) => {
        let x = p[0], y = p[1], z = p[2];
        if (a && b) {
            const dx=b[0]-a[0],dy=b[1]-a[1],length=dx*dx+dy*dy;
            const u=length ? Math.max(0,Math.min(1,((pointer[0]-a[0])*dx+(pointer[1]-a[1])*dy)/length)) : 0;
            x=a[0]+u*dx;y=a[1]+u*dy;z=a[2]+u*(b[2]-a[2]);
        }
        const d=(pointer[0]-x)**2+(pointer[1]-y)**2;
        if (d < distance || (d === distance && z < depth)) {best=row.index;distance=d;depth=z;}
    };
    for (const row of stations) {
        if (!row) continue;
        const center=project(row.center);if(center)consider(row,center);
        for(const segment of row.sections) {
            let previous=null;
            for(const point of segment) {
                const current=project(point);
                if(current) {consider(row,current);if(previous)consider(row,current,previous,current);}
                previous=current;
            }
        }
    }
    return best;
}

function gemeloSelectionNearest(stations, point) {
    if (!Array.isArray(point) || point.length !== 3 || !point.every(Number.isFinite)) return null;
    let best = null, distance = Infinity;
    for (const row of stations) {
        if (!row) continue;
        const d = Math.hypot(point[0]-row.center[0], point[1]-row.center[1]);
        // Tolerancia de selección visual; no es una medida de ancho de calzada.
        let extent = 3;
        for (const segment of row.sections) for (const p of segment) extent = Math.max(extent,Math.hypot(p[0]-row.center[0],p[1]-row.center[1]));
        if (d <= extent && d < distance) {best = row.index; distance = d;}
    }
    return best;
}

// Correspondencia exacta con el eje publicado; un valor duplicado no identifica estación.
function gemeloMapStations(metrics, geojson, project) {
    const stations = gemeloSelectionStations(metrics, 'ENU');
    const positions = new Map();
    for (const feature of geojson?.features || []) {
        const s = feature?.properties?.s_m, xy = feature?.geometry?.coordinates;
        if (!Number.isFinite(s) || feature?.geometry?.type !== 'Point' || !Array.isArray(xy)
                || xy.length !== 2 || !xy.every(Number.isFinite)) continue;
        positions.set(s, positions.has(s) ? null : xy);
    }
    return stations.map(row => {
        if (!row) return null;
        const ll = positions.get(row.station);
        if (!ll || Math.abs(ll[1]) >= 85) return null;
        const center = project(ll), scale = 1 / Math.cos(ll[1] * Math.PI / 180);
        if (!center || !center.every(Number.isFinite)) return null;
        const convert = p => [center[0] + (p[0]-row.center[0])*scale, center[1] + (p[1]-row.center[1])*scale];
        return {...row, center, sections:row.sections.map(seg=>seg.map(convert)), support:row.support.map(seg=>seg.map(convert))};
    });
}

function gemeloMapPick(stations, pixel, project, tolerance = 9) {
    if (!Array.isArray(pixel) || !pixel.every(Number.isFinite)) return null;
    let best = null, distance = tolerance * tolerance;
    const consider = (row, p, q) => {
        if (!p || !p.every(Number.isFinite)) return;
        let u=0;
        if (q && q.every(Number.isFinite)) {
            const dx=q[0]-p[0], dy=q[1]-p[1], d=dx*dx+dy*dy;
            u=d ? Math.max(0,Math.min(1,((pixel[0]-p[0])*dx+(pixel[1]-p[1])*dy)/d)) : 0;
        } else q=p;
        const d=(pixel[0]-p[0]-u*(q[0]-p[0]))**2+(pixel[1]-p[1]-u*(q[1]-p[1]))**2;
        if (d < distance) {distance=d; best=row.index;}
    };
    for (let i=0;i<stations.length;i++) {
        const row=stations[i]; if (!row) continue;
        const p=project(row.center); consider(row,p);
        const next=stations[i+1];
        // No interpolar a través de huecos o saltos de la geometría publicada.
        if (next && next.station > row.station && next.station-row.station <= 10
                && Math.hypot(next.center[0]-row.center[0],next.center[1]-row.center[1]) <= 25) {
            const q=project(next.center);
            if (p && q) {
                const dx=q[0]-p[0],dy=q[1]-p[1],len=dx*dx+dy*dy;
                const u=len ? Math.max(0,Math.min(1,((pixel[0]-p[0])*dx+(pixel[1]-p[1])*dy)/len)) : 0;
                consider(u < .5 ? row : next,p,q);
            }
        }
    }
    return best;
}

// Distancia en el terreno; se rechazan ramas distintas igualmente cercanas.
function gemeloMapNearestMetric(stations, coordinate, latitude, maxMetres = 8) {
    if (!Array.isArray(coordinate) || coordinate.length < 2 || !coordinate.slice(0,2).every(Number.isFinite)
            || !Number.isFinite(latitude) || Math.abs(latitude) >= 85) return null;
    const scale=Math.cos(latitude*Math.PI/180), candidates=[];
    for(let i=0;i<stations.length;i++) {
        const a=stations[i]; if(!a) continue;
        const b=stations[i+1];
        const valid=b && b.station>a.station && b.station-a.station<=10
            && Math.hypot(b.center[0]-a.center[0],b.center[1]-a.center[1])*scale<=18;
        const q=valid?b.center:a.center, dx=q[0]-a.center[0],dy=q[1]-a.center[1],len=dx*dx+dy*dy;
        const u=len?Math.max(0,Math.min(1,((coordinate[0]-a.center[0])*dx+(coordinate[1]-a.center[1])*dy)/len)):0;
        const distance=Math.hypot(coordinate[0]-a.center[0]-u*dx,coordinate[1]-a.center[1]-u*dy)*scale;
        if(distance<=maxMetres)candidates.push({i,index:valid && u>=.5?b.index:a.index,distance});
    }
    candidates.sort((a,b)=>a.distance-b.distance);
    const best=candidates[0];
    if(!best || candidates.some(c=>Math.abs(c.i-best.i)>2 && c.distance<=best.distance+2)) return null;
    return best.index;
}
