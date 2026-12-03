/* Adaptador de datos locales para el mapa OpenLayers y los mandos de GeoCoex. */
(() => {
    'use strict';
    const byId = id => document.getElementById(id);
    const local = '/estudio-n110/murcia/estudio/mapa/';
    const files = new Map(), cssStyles = new Map();
    const from = coordinate => ol.proj.fromLonLat(coordinate);
    const decimals = (value, n=0) => value.toLocaleString('es-ES',{minimumFractionDigits:n,maximumFractionDigits:n});
    let study=null, version=0, cartography=null, raster=null, roads=[], markers=[], selectedStart=null;
    let fieldFilter=null, mode='gps', traceLayer, cameraLayer, car, follow=false,viewRestored=false;
    const aviso = msg => showToast(msg,4200);
    function json(url) {
        if(!files.has(url))files.set(url,fetch(url).then(response=>{
            if(!response.ok)throw Error('Datos locales '+response.status+' · '+url);
            return response.json();
        }).catch(error=>{files.delete(url);throw error;}));
        return files.get(url);
    }
    function emit(t){document.dispatchEvent(new CustomEvent('murcia-tiempo',{detail:t}));}
    function feature(geometry,props){return new ol.Feature({geometry,...props});}
    function setContent(layer,features){
        if(!layer)return;
        const source=layer.getSource(); source.clear(true); source.addFeatures(features);
    }
    function paint(key,create){
        if(!cssStyles.has(key))cssStyles.set(key,create());
        return cssStyles.get(key);
    }
    function line(color,width){return new ol.style.Style({stroke:new ol.style.Stroke({color,width})});}
    function point(color,radius){
        return new ol.style.Style({image:new ol.style.Circle({radius,fill:new ol.style.Fill({color}),
            stroke:new ol.style.Stroke({color:'white',width:2})})});
    }
    function textStyle(name){
        return new ol.style.Text({text:name,font:'600 11px Segoe UI,sans-serif',overflow:false,placement:'line',
            fill:new ol.style.Fill({color:'#34434a'}),stroke:new ol.style.Stroke({color:'white',width:3})});
    }
    function roadStyle(f,r){
        const name=f.get('carretera');
        return paint('eje_'+(name||'ramal')+(r<22?'_detalle':''),()=>{
            const s=line(name?'#70818b':'#9ba9a4',name?2:1.2);
            if(r<22 && name)s.setText(textStyle(name));
            return s;
        });
    }
    function markerStyle(f,r){
        if(r>19)return null;
        return paint('hito_'+f.get('pk')+(r<4?'_detalle':''),()=>{
            const s=point('#99651b',4);
            if(r<4)s.setText(new ol.style.Text({text:String(f.get('pk')),offsetY:-11,
                fill:new ol.style.Fill({color:'#603e13'}),stroke:new ol.style.Stroke({color:'white',width:3})}));
            return s;
        });
    }
    function setupMap(){
        const popup=byId('popup');isolateMapPopupPointers(popup);
        popupOverlay=new ol.Overlay({element:popup,positioning:'bottom-center',offset:[0,-6],autoPan:true});
        layers={};
        for(const key of ['osm','ign','topo','catastro','trafico','senales','inventario','guardavias','accidentes','expedientes','denuncias','incidencias','waze']){
            layers[key]=emptyVectorLayer(null,0);
        }
        layers.pnoa=new ol.layer.Image({visible:false,zIndex:0});
        layers.trazado=new ol.layer.Vector({source:new ol.source.Vector(),style:roadStyle,zIndex:4,declutter:true,visible:false});
        layers.hitos=new ol.layer.Vector({source:new ol.source.Vector(),style:markerStyle,zIndex:5,declutter:true,visible:false});
        layers.notas=emptyVectorLayer(styleNota,91);layers.notas.setVisible(true);
        traceLayer=layers.murcia_traza=emptyVectorLayer(line('#1995dc',5),95);traceLayer.setVisible(true);
        cameraLayer=layers.murcia_camara=emptyVectorLayer(styleCar,98);cameraLayer.setVisible(true);
        map=new ol.Map({target:'map',overlays:[popupOverlay],layers:Object.values(layers),view:new ol.View({
            center:from([-1.145,37.99]),zoom:12,minZoom:5,maxZoom:21}),controls:ol.control.defaults.defaults({
            rotate:false,attribution:true}).extend([new ol.control.ScaleLine({units:'metric'})])});
        map.on('pointermove',onPointerMove);
        map.on('singleclick',mapClick);
        map.on('pointerdrag',()=>{follow=false;});
        map.getViewport().addEventListener('contextmenu',onRightClick);
        map.getView().on('change:resolution',updateStatusBar);
        updateStatusBar();
    }
    function makePoints(groups){
        const rows=[];let segment=-1;
        for(const group of groups){
            let prev=null, distance=0;
            for(const p of group.points){
                if(![p.t,p.lon,p.lat].every(Number.isFinite)){prev=null;continue;}
                const t=p.t+group.offset, ll=[p.lon,p.lat],sourceSegment=p.segment??0;
                if(prev && t<=prev.t)throw Error('Reloj GPS desordenado en '+study.id);
                if(!prev || sourceSegment!==prev.sourceSegment || t-prev.t>1.000001){segment++;distance=0;}
                else distance+=ol.sphere.getDistance(prev.ll,ll);
                const xy=from(ll);
                const alt=p.ele??p.alt;
                const row={t,segment,sourceSegment,ll,xy,distance,speed:Number.isFinite(p.speed)?p.speed:null,heading:null,
                    z:p.fix===3 && Number.isFinite(alt)?alt:null,fix:p.fix,dop:p.dop};
                if(prev && prev.segment===segment && (prev.xy[0]!==xy[0] || prev.xy[1]!==xy[1])){
                    row.heading=Math.atan2(xy[0]-prev.xy[0],xy[1]-prev.xy[1]);
                    if(prev.heading===null)prev.heading=row.heading;
                }
                rows.push(row);prev=row;
            }
        }
        return rows;
    }
    function sample(t){
        const p=study?.points;if(!p?.length)return null;
        let lo=0,hi=p.length;
        while(lo<hi){const mid=(lo+hi)>>1;if(p[mid].t<t)lo=mid+1;else hi=mid;}
        const a=p[lo-1],b=p[lo];
        if(b && Math.abs(t-b.t)<1e-6)return b;
        if(!a || !b || (a.segment!==b.segment && !study.borders?.has(a.t)))return null;
        const f=(t-a.t)/(b.t-a.t),lerp=(v,w)=>v+(w-v)*f;
        return {t,segment:a.segment,ll:[lerp(a.ll[0],b.ll[0]),lerp(a.ll[1],b.ll[1])],
            xy:[lerp(a.xy[0],b.xy[0]),lerp(a.xy[1],b.xy[1])],distance:lerp(a.distance,b.distance),
            heading:a.xy[0]!==b.xy[0] || a.xy[1]!==b.xy[1]?Math.atan2(b.xy[0]-a.xy[0],b.xy[1]-a.xy[1]):null,
            speed:a.speed!==null && b.speed!==null?lerp(a.speed,b.speed):null};
    }
    function refAt(t){
        return study?.entry?.pk.find(p=>p.tipo==='imagen'?Math.floor((t+1e-7)*25)===Math.round(p.t*25):t>=p.t && t<p.t+1);
    }
    function datosGemelo(){
        if(!study?.preparado)return null;
        if(!study.tramosGemelo){
            study.tramosGemelo=[];
            let previous=null,series;
            for(const p of study.points){
                const medidas=[['Velocidad GPS',p.speed,'km/h'],['Fijación',p.fix,''],['DOP',p.dop,'']]
                    .filter(([,v])=>Number.isFinite(v)).map(([nombre,valor,unidad])=>({nombre,
                        valor:decimals(valor,nombre==='Velocidad GPS'?1:nombre==='DOP'?2:0),unidad,fuente:study.fuente}));
                const station={lon:p.ll[0],lat:p.ll[1],t:p.t,medidas};
                if(p.z!==null)station.z=p.z;
                // Los puntos que bordean el corte editorial del recinto son fijaciones
                // sucesivas del mismo original. Los saltos reales conservan dos series.
                if(!previous || (p.segment!==previous.segment && !study.borders?.has(previous.t))){
                    series=[];study.tramosGemelo.push(series);
                }
                series.push(station);previous=p;
            }
        }
        return {id:study.id,t:study.t,tramos:study.tramosGemelo,fuente:study.fuente,anexo:study.anexo,descripcion:coverage(),recorte:!!study.entry.puntos_raster};
    }
    function verEstacion(punto){
        const c=from([punto.lon,punto.lat]);follow=false;map.getView().setZoom(Math.max(16,map.getView().getZoom()));centerCamera(c);
        showPopup(c,'Estación de la cámara · '+study.id,decimals(punto.t,2)+' s · '+decimals(punto.lat,6)+'°, '+decimals(punto.lon,6)+'°');
    }
    function lectura(t){
        const p=sample(t),ref=refAt(t),label=ref?.texto.split(' · ')[1],pk=label?.startsWith('salida')?null:label?.replace(/^km\s+/,'');
        return {lat:p?.ll[1]??null,lon:p?.ll[0]??null,velocidadKmh:p?.speed??null,pk:pk??null,fuentePk:ref?.tipo??null};
    }
    function situar(t){
        if(!study || !Number.isFinite(t))return;
        study.t=t;const p=sample(t),ref=refAt(t);
        const src=cameraLayer?.getSource();
        if(p && src){
            if(!car){car=feature(new ol.geom.Point(p.xy),{nombre:'Posición de la cámara',fuente:study.fuente});src.addFeature(car);}
            else car.getGeometry().setCoordinates(p.xy);
            car.set('t',t,true);car.set('heading',p.heading);
            if(follow)centerCamera(p.xy);
        }else if(car && src){src.removeFeature(car);car=null;}
        const txt=study.entry?.sin_posicion || (p?decimals(p.ll[1],5)+'°, '+decimals(p.ll[0],5)+'°':'Sin posición GPS en este instante');
        const status=byId('status-right');
        status.textContent=decimals(t,2)+' s · '+txt+(ref?' · '+(ref.tipo==='imagen'?'Imagen':'Grabadora')+' · '+ref.texto:'')+' · IGN/CNIG';
        status.title=coverage();
        window.MurciaRecorrido?.sincronizar(t);
    }
    function centerCamera(coord){
        const size=map.getSize(), view=map.getView();
        const a=byId('map').getBoundingClientRect(),p=byId('video-player').getBoundingClientRect();
        let center=[size[0]/2,size[1]/2];
        if(p.width && p.height && p.left<a.right && p.right>a.left && p.bottom>a.top && p.top<a.bottom){
            const gaps=[[0,0,Math.max(0,p.left-a.left),size[1]],[Math.min(size[0],p.right-a.left),0,size[0],size[1]],
                [0,0,size[0],Math.max(0,p.top-a.top)],[0,Math.min(size[1],p.bottom-a.top),size[0],size[1]]];
            const area=r=>(r[2]-r[0])*(r[3]-r[1]);
            const b=gaps.reduce((q,r)=>area(r)>area(q)?r:q);
            if(area(b)>5000)center=[(b[0]+b[2])/2,(b[1]+b[3])/2];
        }
        view.centerOn(coord,size,center);
    }
    function coverage(){
        if(!study?.entry)return 'Seleccione un capítulo de Murcia.';
        const e=study.entry;
        if(e.sin_posicion)return e.sin_posicion;
        return [e.cobertura,e.puntos+' posiciones GPS.',e.puntos_raster?e.puntos_raster+' dentro del recorte de ortofoto.':'Capítulo fuera del recorte de ortofoto.'].filter(Boolean).join(' ');
    }
    function fit(){
        const ext=traceLayer?.getSource().getExtent();
        if(ext && !ol.extent.isEmpty(ext)){
            map.updateSize();const w=map.getSize()?.[0]||800;
            map.getView().fit(ext,{padding:[40,45,50,w>700?Math.min(w*.35,400):45],maxZoom:17});
            follow=false;
        }else aviso(coverage());
    }
    function nearest(coord){
        let winner=null,limit=(map.getView().getResolution()*12)**2;
        for(const p of study?.points||[]){
            const d=(coord[0]-p.xy[0])**2+(coord[1]-p.xy[1])**2;
            if(d<limit){winner=p;limit=d;}
        }
        return winner;
    }
    function mapClick(evt){
        const ll=ol.proj.toLonLat(evt.coordinate);lastClickCoord=evt.coordinate;
        byId('gps-lon').value=ll[0].toFixed(6);byId('gps-lat').value=ll[1].toFixed(6);
        const gps=activeTool==='measureDist' && mode==='gps';
        const p=(gps || activeTool==='identify') && traceLayer.getVisible()?nearest(evt.coordinate):null;
        if(gps){
            if(!p){aviso('Pulse sobre el tramo azul con posición GPS.');return;}
            if(!selectedStart){
                selectedStart=p;aviso('Elija el final sobre el mismo tramo GPS.');
                measureLayer.getSource().addFeature(feature(new ol.geom.Point(p.xy),{}));return;
            }
            if(p.segment!==selectedStart.segment){aviso('Hay un hueco GPS entre los puntos. Elija el final en el mismo tramo.');return;}
            const a=selectedStart;selectedStart=null;
            const vertices=study.points.filter(v=>v.segment===p.segment && v.t>=Math.min(a.t,p.t)&&v.t<=Math.max(a.t,p.t)).map(v=>v.xy);
            if(vertices.length>1)measureLayer.getSource().addFeature(feature(new ol.geom.LineString(vertices),{}));
            const msg=decimals(Math.abs(p.distance-a.distance),1)+' m por la traza GPS';
            showPopup(p.xy,'Distancia por la traza',msg+' · '+decimals(Math.min(a.t,p.t),2)+'–'+decimals(Math.max(a.t,p.t),2)+' s');
            byId('mn-medida').textContent=msg;return;
        }
        if(p){
            emit(p.t);const txt=decimals(p.t,2)+' s · '+decimals(p.ll[1],5)+'°, '+decimals(p.ll[0],5)+'°';
            showPopup(p.xy,'Cámara · '+study.id,txt);return;
        }
        if(activeTool==='identify'){
            // populateResults del núcleo reutiliza su nodo vacío. Restaurarlo antes de otra selección.
            clearResults();onMapClick(evt);
        }
    }
    function carto(data){
        if(cartography)return;
        cartography=data;
        roads=data.ejes.map(([road,id,coords])=>feature(new ol.geom.LineString(coords.map(from)),{nombre:road||'Ramal',carretera:road,id,fuente:'Redes de Transporte IGN'}));
        markers=data.hitos.map(([lon,lat,road,pk,id])=>feature(new ol.geom.Point(from([lon,lat])),{nombre:road+' · km '+pk,carretera:road,pk:Number(pk),id,fuente:'Hito IGN'}));
        const roadNames=[...new Set(roads.concat(markers).map(f=>f.get('carretera')).filter(Boolean))].sort();
        for(const [id,initial] of [['pk-carretera','Seleccione carretera'],['f-acc-carretera','Todas las carreteras']]){
            const sel=byId(id);sel.replaceChildren(new Option(initial,''));
            for(const name of roadNames)sel.add(new Option(name,name));
        }
    }
    function displayFiltered(){
        const road=fieldFilter?.road,lo=fieldFilter?.lo,hi=fieldFilter?.hi;
        const eligible=f=>!road || f.get('carretera')===road;
        setContent(layers.trazado,roads.filter(eligible));
        setContent(layers.hitos,markers.filter(f=>eligible(f)&&(lo==null || f.get('pk')>=lo)&&(hi==null||f.get('pk')<=hi)));
        updateLayerCounts();const panel=byId('active-filters');
        panel.textContent=fieldFilter?['Ejes e hitos IGN',road,lo==null?'':'desde km '+lo,hi==null?'':'hasta km '+hi].filter(Boolean).join(' · '):'';
    }
    function counts(){
        for(const item of document.querySelectorAll('#layer-tree .lcount')){
            const key=item.id.slice(4);
            item.textContent=layers[key]?.getSource()?.getFeatures?.().length ?? 0;
        }
        byId('badge-accidentes').textContent='0';
        const status=byId('coex-status');
        const description=coverage()+(cartography?' Corredor local IGN con '+roads.length+' ejes y ramales y '+markers.length+' hitos.':'');
        if(status.textContent!==description)status.textContent=description;
        const trajectory=[traceLayer,cameraLayer].some(l=>l?.getVisible()&&l.getSource().getFeatures().length);
        byId('sb-layers').textContent=Number(trajectory)+[layers.pnoa,layers.trazado,layers.hitos,layers.notas,measureLayer]
            .filter(l=>l?.getVisible() && (l===layers.pnoa?l.getSource():l.getSource()?.getFeatures?.().length)).length;
    }
    function changeBaseLocal(key){
        if(key==='pnoa' && !study?.entry?.puntos_raster){aviso(coverage());return;}
        if(!['osm','ign','pnoa'].includes(key)){aviso('Este estudio dispone de la cartografía vectorial IGN y el recorte PNOA local.');return;}
        if(key==='osm' || key==='ign'){
            for(const name of ['trazado','hitos']){layers[name].setVisible(key==='ign');byId('chk-'+name).checked=key==='ign';}
        }
        layers.pnoa.setVisible(key==='pnoa');byId('study-basemap').value=key;
        for(const item of document.querySelectorAll('.bm-thumb'))item.classList.toggle('active',item.dataset.base===key);
        counts();
    }
    function pnoaFocus(){
        if(!study?.entry?.puntos_raster){aviso(coverage());return;}
        changeBaseLocal('pnoa');const b=ol.proj.transformExtent(raster.bbox,'EPSG:4326','EPSG:3857');
        map.getView().fit(b,{padding:[40,30,40,55],maxZoom:17});follow=false;
    }
    function setFacts(){
        const notice=byId('mn-referencias');notice.replaceChildren();
        if(study?.entry?.pk?.length){
            for(const ref of study.entry.pk){
                const button=document.createElement('button');button.type='button';button.className='f-btn secondary';
                button.textContent=(ref.tipo==='imagen'?'Imagen':'Grabadora')+' · '+ref.texto+' · '+decimals(ref.t,2)+' s';
                button.title=ref.detalle;button.onclick=()=>{emit(ref.t);byId('pk-lookup-feedback').textContent=ref.detalle;};
                notice.append(button);
            }
        }else notice.textContent='Este capítulo carece de referencias kilométricas leídas en imagen o sincronizadas con la grabadora.';
        const option=byId('study-basemap').querySelector('[value=pnoa]');option.disabled=!study?.entry?.puntos_raster;
        document.querySelector('.bm-thumb[data-base=pnoa]').title=study?.entry?.puntos_raster?'Ortofoto local IGN/CNIG de unos 3 m/píxel, con ejes e hitos impresos.':coverage();
        byId('mn-opcion-orto').disabled=!study?.entry?.puntos_raster;
        if(!study?.entry?.puntos_raster && mode==='ortofoto'){mode='gps';byId('mn-modo').value=mode;}
        counts();updatePlugins();
    }
    function viewLink(){
        if(!study)return null;
        const url=new URL(location.href),view=map.getView(),ll=ol.proj.toLonLat(view.getCenter());
        url.hash='';url.searchParams.set('video',study.anexo?study.id:study.id+'.MP4');url.searchParams.set('abrir_estudio','1');
        url.searchParams.set('vista',[view.getZoom().toFixed(3),ll[0].toFixed(6),ll[1].toFixed(6)].join(','));
        url.searchParams.set('fondo',byId('study-basemap').value);
        url.searchParams.set('ejes',layers.trazado.getVisible()?'1':'0');url.searchParams.set('hitos',layers.hitos.getVisible()?'1':'0');
        return url.href;
    }
    function restoreView(){
        if(viewRestored)return;viewRestored=true;
        const q=new URLSearchParams(location.search);
        if(!q.has('vista') || q.get('video')!==(study.anexo?study.id:study.id+'.MP4'))return;
        const [z,x,y]=q.get('vista').split(',').map(Number);
        if(![z,x,y].every(Number.isFinite)||z<5||z>21||Math.abs(x)>180||Math.abs(y)>85)return;
        const b=q.get('fondo');if(['osm','ign','pnoa'].includes(b))changeBaseLocal(b);
        for(const [name,key] of [['trazado','ejes'],['hitos','hitos']]){
            if(!q.has(key))continue;const on=q.get(key)==='1';layers[name].setVisible(on);byId('chk-'+name).checked=on;
        }
        map.getView().setCenter(from([x,y]));map.getView().setZoom(z);counts();
    }
    function parsePK(value){
        const v=leerBusquedaPk(value);
        return v?.pk??(v && v.metros<1000?v.hito+v.metros/1000:null);
    }
    function buscarPK(value,road){
        const pk=parsePK(value);
        if(pk===null)return {mensaje:'Indique un PK numérico o un hito y metros, por ejemplo 580+100.'};
        const ref=study?.entry?.pk.find(p=>{
            const [name,label]=p.texto.split(' · ');
            // Una salida de enlace citada por su número no acredita un PK.
            if(label.startsWith('salida'))return false;
            const n=parsePK(label.replace(/^km\s+/,''));
            return (!road || name===road) && n!==null && Math.abs(n-pk)<.00001;
        });
        if(ref){
            emit(ref.t);
            return {emitido:true,t:ref.t,nota:(ref.tipo==='imagen'?'Imagen':'Referencia verbal')+' · '+ref.texto+' · '+decimals(ref.t,2)+' s. '+ref.detalle};
        }
        if(road){
            const exact=markers.filter(f=>f.get('carretera')===road && Math.abs(f.get('pk')-pk)<.00001);
            if(exact.length){
                const xy=exact[0].getGeometry().getCoordinates();map.getView().setZoom(17);centerCamera(xy);
                return {mensaje:'Hito oficial '+road+' km '+decimals(pk)+'. '+exact.length+' registro(s) IGN. Sin instante de paso acreditado en este capítulo.'};
            }
        }
        return {mensaje:'Falta una referencia acreditada de ese PK en el capítulo'+(road?' y en los hitos locales de '+road:'')+'.'};
    }
    function coordPK(){
        const lon=byId('gps-lon').valueAsNumber,lat=byId('gps-lat').valueAsNumber;
        const out=byId('pk-result');out.style.display='block';
        if(!Number.isFinite(lon)||!Number.isFinite(lat)||Math.abs(lat)>90 || Math.abs(lon)>180){out.textContent='Indique una longitud y una latitud válidas.';return;}
        const close=markers.map(f=>({f,d:ol.sphere.getDistance([lon,lat],ol.proj.toLonLat(f.getGeometry().getCoordinates()))})).sort((a,b)=>a.d-b.d)[0];
        out.textContent=close?.d<=35?'Hito IGN próximo · '+close.f.get('nombre')+' a '+decimals(close.d,1)+' m.':'Sin hito oficial a menos de 35 m de estas coordenadas.';
        if(close?.d<=35){map.getView().setZoom(17);centerCamera(from([lon,lat]));}
    }
    function searchRoad(){
        const q=byId('search-input').value.trim().toUpperCase();
        const out=byId('search-results');out.replaceChildren();out.style.display=q?'block':'none';
        if(!q)return;
        const names=[...new Set(roads.map(f=>f.get('carretera')).filter(n=>n && n.toUpperCase().includes(q)))];
        if(!names.length){out.textContent='Sin coincidencias en las carreteras del corredor local.';return;}
        for(const name of names.slice(0,20)){
            const b=document.createElement('button');b.type='button';b.className='f-btn secondary';b.textContent=name;
            b.onclick=()=>{const ext=ol.extent.createEmpty();roads.filter(f=>f.get('carretera')===name).forEach(f=>ol.extent.extend(ext,f.getGeometry().getExtent()));
                map.getView().fit(ext,{padding:[40,40,40,50],maxZoom:17});out.style.display='none';};out.append(b);
        }
    }
    function drawMeasurement(type){
        selectedStart=null;if(type==='LineString' && mode==='gps'){aviso('Pulse el inicio y el final en el mismo tramo GPS.');return;}
        if(!study?.entry?.puntos_raster){
            aviso('La medición en ortofoto requiere un capítulo con cobertura PNOA local.');clearMeasure();return;
        }
        changeBaseLocal('pnoa');
        measureDraw=new ol.interaction.Draw({source:measureLayer.getSource(),type,
            condition:event=>{
                if(!layers.pnoa.getVisible())return false;
                const ok=ol.extent.containsCoordinate(raster.bbox,ol.proj.toLonLat(event.coordinate));
                if(!ok)aviso('Seleccione puntos dentro del recorte de ortofoto.');
                return ok;
            }});
        map.addInteraction(measureDraw);
        measureDraw.on('drawend',e=>{
            const shape=e.feature.getGeometry(),area=type==='Polygon';
            const msg='≈ '+decimals(area?ol.sphere.getArea(shape):ol.sphere.getLength(shape))+(area?' m²':' m')+' · PNOA de unos 3 m/píxel';
            const coord=area?shape.getInteriorPoint().getCoordinates():shape.getLastCoordinate();
            byId('mn-medida').textContent=msg;showPopup(coord,area?'Superficie en planta':'Distancia en planta',msg);
        });
        aviso('Marque los vértices dentro de la ortofoto. Doble clic para terminar.');
    }
    function updatePlugins(){
        const node=byId('mn-complementos');if(!node)return;
        node.textContent='En Reconstrucción 3D se puede abrir el gemelo ligero de la trayectoria de cámara y consultar el perfil GNSS. Estudio reúne también la cartografía local, las transcripciones disponibles y el informe del capítulo.';
    }
    async function saveMap(fmt){
        if(!study){aviso('Seleccione un capítulo antes de exportar.');return;}
        const {id,t}=study;
        const out=byId('mn-exportacion');out.textContent='Guardando '+fmt.toUpperCase()+'…';
        try{
            let body;
            if(fmt==='png'){
                map.renderSync();const image=document.createElement('canvas'),size=map.getSize();
                image.width=size[0];image.height=size[1];const ctx=image.getContext('2d');
                ctx.fillStyle=getComputedStyle(byId('map-wrap')).backgroundColor;
                if(ctx.fillStyle==='rgba(0, 0, 0, 0)')ctx.fillStyle='#e4edf5';
                ctx.fillRect(0,0,image.width,image.height);
                for(const canvas of byId('map').querySelectorAll('.ol-layer canvas')){
                    if(!canvas.width)continue;
                    ctx.save();ctx.globalAlpha=Number(canvas.parentElement.style.opacity||canvas.style.opacity||1);
                    ctx.setTransform(new DOMMatrix(canvas.style.transform||undefined));ctx.drawImage(canvas,0,0);ctx.restore();
                }
                body=await new Promise((ok,fail)=>image.toBlob(b=>b?ok(b):fail(Error('No se pudo crear el PNG.')),'image/png'));
            }else{
                const writer=new ol.format.GeoJSON(),features=[];
                for(const [name,layer] of Object.entries({trazado:layers.trazado,hitos:layers.hitos,murcia_traza:traceLayer,
                    murcia_camara:cameraLayer,notas:layers.notas,mediciones:measureLayer})){
                    if(!layer?.getVisible())continue;
                    for(const f of layer.getSource().getFeatures()){
                        if(!f.getGeometry())continue;
                        const item=writer.writeFeatureObject(f,{featureProjection:'EPSG:3857',dataProjection:'EPSG:4326',decimals:7});
                        item.properties={...item.properties,capa:name};features.push(item);
                    }
                }
                body=new Blob([JSON.stringify({type:'FeatureCollection',capitulo:id,segundo_original:t,features})],{type:'application/geo+json'});
            }
            const url=await authorizedUrl('/api/murcia/mapa-exportar?'+new URLSearchParams({video:id,t:String(t),formato:fmt}));
            const resp=await fetch(url,{method:'POST',headers:{'X-Murcia-Mapa':'1'},body});
            const result=await resp.json();if(!resp.ok)throw Error(result.error||'No se pudo guardar.');
            if(study?.id===id){out.dataset.formato=fmt;out.dataset.archivo=result.archivo;out.textContent='Guardado en '+result.ruta;}
            return result;
        }catch(e){if(study?.id===id)out.textContent='No se pudo guardar la exportación. '+e.message;}
    }
    function disable(item,msg){
        if(!item)return;
        item.title=msg;item.setAttribute('aria-disabled','true');
        for(const el of [item,...item.querySelectorAll('input,button,select')]){
            if('disabled' in el)el.disabled=true;
        }
    }
    function hint(parent,id,txt){
        const p=document.createElement('p');p.id=id;p.className='sec-hint';p.textContent=txt;parent.append(p);return p;
    }
    function setupUI(){
        byId('search-input').placeholder='Buscar carretera en Murcia…';
        byId('search-btn').setAttribute('aria-label','Buscar carretera del corredor local');
        byId('coex-refresh').textContent='Consultar cobertura local';byId('coex-refresh').onclick=()=>{counts();aviso(coverage());};
        const neutral=document.querySelector('.bm-thumb[data-base=osm]');
        neutral.querySelector('.bm-label').textContent='Recorrido';neutral.querySelector('.bm-placeholder').textContent='GPS';neutral.title='Mapa del recorrido GPS';neutral.querySelector('img').hidden=true;
        byId('study-basemap').querySelector('[value=osm]').textContent='Mapa del recorrido';
        for(const id of ['topo']){
            const thumb=document.querySelector('.bm-thumb[data-base='+id+']');
            thumb.onclick=()=>aviso('Esta base no está en el archivo local de Murcia.');
            thumb.title='Sin teselas locales para este corredor';thumb.setAttribute('aria-disabled','true');
            byId('study-basemap').querySelector('[value='+id+']').disabled=true;
        }
        document.querySelector('.bm-thumb[data-base=ign] .bm-label').textContent='Ejes IGN';
        const thumbnail=document.querySelector('.bm-thumb[data-base=pnoa] img');
        thumbnail.onload=()=>{thumbnail.hidden=false;};thumbnail.src=local+'pnoa.jpg';
        byId('study-basemap').querySelector('[value=ign]').textContent='Cartografía local IGN';
        document.querySelector('label[for=chk-trazado] small').textContent='(IGN local)';
        byId('chk-trazado').checked=false;byId('chk-hitos').checked=false;
        const sourceHint='Murcia carece de un inventario georreferenciado de esta capa. Las imágenes revisadas se abren en Estudio de carretera.';
        for(const el of document.querySelectorAll('#layer-tree .litem')){
            if(['litem-hitos','litem-trazado'].includes(el.id))continue;
            const input=el.querySelector('input[type=checkbox]');if(input)input.checked=false;
            disable(el,sourceHint);
        }
        for(const hdr of document.querySelectorAll('#layer-tree .lgroup-hdr')){
            const body=hdr.nextElementSibling;
            if(!body.querySelector('#chk-trazado,#chk-hitos'))disable(body,sourceHint);
        }
        const roadBody=byId('litem-trazado').parentElement;
        for(const [key,label,color] of [['murcia_traza','Trayecto GPS de la cámara','#1995dc'],['murcia_camara','Posición de la cámara','#ffdc31']]){
            const row=document.createElement('div');row.className='litem';row.innerHTML='<div class="litem-top"><input type="checkbox" checked><div class="litem-dot"></div><label></label></div>';
            const input=row.querySelector('input');input.id='chk-'+key;input.onchange=()=>toggleLayer(key,input.checked);
            const lbl=row.querySelector('label');lbl.htmlFor=input.id;lbl.textContent=label;
            row.querySelector('.litem-dot').style.background=color;roadBody.append(row);
        }
        const filters=byId('filter-pane').querySelectorAll('.filter-block');
        filters[0].querySelector('.filter-block-hdr').lastChild.textContent=' Ejes e hitos IGN';
        for(const i of [byId('f-acc-desde'),byId('f-acc-hasta'),...filters[0].querySelectorAll('[data-sev]')]){
            disable(i,'Las fuentes de Murcia no incluyen accidentes fechados.');i.onclick=null;
        }
        hint(filters[0].querySelector('.filter-block-body'),'mn-filtro','La carretera filtra ejes e hitos. El intervalo de PK se aplica a los hitos que tienen un número oficial.');
        disable(filters[1].querySelector('.filter-block-body'),sourceHint);
        for(const chip of filters[1].querySelectorAll('[data-est]')){chip.onclick=null;chip.classList.remove('active');}
        hint(filters[1],'mn-inventario',sourceHint);
        const sec=byId('btn-dist').parentElement;
        const select=document.createElement('select');select.className='f-input';select.id='mn-modo';select.setAttribute('aria-label','Base para medir distancias');
        select.add(new Option('Distancia por la traza GPS','gps'));const ortho=new Option('Distancia en planta sobre PNOA','ortofoto');ortho.id='mn-opcion-orto';select.add(ortho);
        select.onchange=()=>{mode=select.value;clearMeasure();};sec.insertBefore(select,byId('btn-dist'));
        hint(sec,'mn-medida','El área se mide dentro de la ortofoto. El recorrido GPS sólo admite puntos en un tramo continuo.');
        hint(byId('pk-pane'),'mn-referencias','');
        hint(byId('tab-plugins'),'mn-complementos','');updatePlugins();
        const receipt=hint(document.querySelector('[onclick="exportPNG()"]').parentElement,'mn-exportacion','Las exportaciones se guardan en la carpeta del capítulo dentro del proyecto.');
        receipt.setAttribute('role','status');receipt.style.overflowWrap='anywhere';
        for(const el of document.querySelectorAll('[onclick="geolocate()"]')){
            el.title='Centrar y seguir la cámara de Murcia';el.setAttribute('aria-label',el.title);
            if(el.classList.contains('tool-btn'))el.childNodes[2].textContent=' Cámara del recorrido ';
        }
        for(const el of document.querySelectorAll('[onclick="openStreetView()"],[onclick*="ctxAction(\'street-view\')"]')){
            const why='Street View requiere un servicio externo. El estudio de Murcia funciona con cartografía local.';
            disable(el,why);el.setAttribute('aria-label','Street View. '+why);el.onclick=null;
        }
        const ref=byId('btn-pnoa-reference');if(ref){ref.onclick=pnoaFocus;ref.title='Abrir en planta el recorte local de ortofoto PNOA de unos 3 m/píxel. El modelo de elevaciones se consulta en el gemelo.';}
        const dest=byId('desktop-destinos');dest.hidden=false;
        for(const [id,title] of [['GX010016','Salida del 17 de noviembre'],['GX010018','Salida del 19 de noviembre']]){
            const button=document.createElement('button');button.type='button';button.className='f-btn secondary';
            button.textContent=title;button.onclick=()=>{document.querySelector('.stab[data-tab=video]').click();window.MurciaVideoNativo?.abrir(id);};dest.append(button);
        }
        const keyButton=byId('pk-lookup-button');keyButton.title='Localizar un PK acreditado por imagen, grabadora o hito oficial';
        // El arranque del núcleo solicita también su contador: aquí sólo cuentan los datos de Murcia.
        // El temporizador creado por gis-core conserva su primera función de importación.
        // Si esta escribe su resultado tardío, reponer el resumen propio de la ficha vigente.
        new MutationObserver(counts).observe(byId('coex-status'),{childList:true});
        counts();
    }
    function cerrar(nextId){
        window.MurciaRecorrido?.cerrar(nextId);
        version++;study=null;car=null;selectedStart=null;follow=false;
        if(!map)return;
        setContent(traceLayer,[]);setContent(cameraLayer,[]);layers.pnoa.setVisible(false);
        clearMeasure();clearResults();closePopup();
        byId('status-right').textContent='Murcia · Cartografía local IGN/CNIG';
    }
    async function abrir(ficha){
        cerrar(ficha.id);const current=version;
        const terreno=window.MurciaRecorrido?.preparar(ficha.id);
        study={id:ficha.id,t:ficha.inicio||0,points:[],entry:null,anexo:!!ficha.anexo,
            fuente:ficha.anexo?(ficha.mapa?.fuente||'GPS del archivo incorporado'):'GoPro GPS9'};
        const [index,data]=await Promise.all([json(local+'indice.json'),json(local+'ign.json'),terreno]);
        if(version!==current)return;
        const entry=ficha.anexo?ficha.mapa:index.videos[ficha.id];if(!entry)throw Error('Falta la ficha cartográfica');
        study.entry=entry;carto(data);raster=index.raster;
        if(!layers.pnoa.getSource())layers.pnoa.setSource(new ol.source.ImageStatic({
            url:local+'pnoa.jpg',projection:'EPSG:4326',imageExtent:raster.bbox,attributions:'Ortofoto PNOA · IGN/CNIG'}));
        fieldFilter=null;byId('f-acc-carretera').value='';byId('f-acc-pk-ini').value='';byId('f-acc-pk-fin').value='';
        displayFiltered();
        if(!entry.sin_posicion){
            const [track,site]=await Promise.all([json(entry.track),entry.recinto?json('/estudio-n110/murcia/salidas-murcia/recinto.json'):null]);
            if(version!==current)return;
            const groups=[{points:track.points,offset:entry.offset}];
            if(site){
                const extra=site.find(r=>r.video===ficha.id+'.MP4');
                if(!extra)throw Error('Falta el extremo de recinto de '+ficha.id);
                groups[ficha.id==='GX010016'?'unshift':'push']({points:extra.puntos,offset:0});
            }
            study.points=makePoints(groups);
            // La edición corta la traza en el límite del recinto. Dos fijaciones consecutivas
            // del mismo original pueden situar ese fotograma aun conservando dos líneas independientes.
            study.borders=new Set();
            if(groups.length===2){
                const b=groups[1].points[0],a=groups[0].points.at(-1),start=b.t+groups[1].offset,end=a.t+groups[0].offset;
                if(a.fix>=2 && b.fix>=2 && start>end && start-end<.15)study.borders.add(end);
            }
            const features=[];let group=[];
            function finish(){
                if(!group.length)return;
                const g=group.length===1?new ol.geom.Point(group[0].xy):new ol.geom.LineString(group.map(v=>v.xy));
                features.push(feature(g,{nombre:'Trayecto GPS · '+ficha.id,segmento:group[0].segment,
                    desde_s:group[0].t,hasta_s:group[group.length-1].t,source_video:ficha.id,fuente:study.fuente}));group=[];
            }
            for(const p of study.points){
                if(group.length && group[0].segment!==p.segment)finish();
                group.push(p);
            }
            finish();setContent(traceLayer,features);
            fit();
        }else{
            map.getView().setCenter(from([-1.145,37.99]));map.getView().setZoom(12);
        }
        byId('pk-carretera').value=entry.pk[0]?.texto.split(' · ')[0]||'';
        study.preparado=true;changeBaseLocal('osm');setFacts();window.MurciaRecorrido?.capitulo(ficha);situar(study.t);restoreView();
    }

    // Las llamadas de los mandos y del propio arranque de gis-core conservan sus nombres.
    // Se sustituyen antes de DOMContentLoaded para que no se construyan teselas externas.
    window.initMap=setupMap;
    window.loadOfficialRoadData=window.loadCoexLayers=()=>{};
    window.loadCoexStatus=counts;
    window.updateLayerCounts=window.updateActiveLayerCount=counts;
    window.geocode=searchRoad;
    window.changeBase=changeBaseLocal;
    window.coordsToPK=coordPK;
    window.buscarPkDesdeMapa=e=>{e.preventDefault();const road=byId('pk-carretera').value;
        const r=buscarPK(byId('pk-valor').value,road);byId('pk-lookup-feedback').textContent=r.nota||r.mensaje;};
    window.applyFilters=()=>{
        const lo=byId('f-acc-pk-ini').valueAsNumber,hi=byId('f-acc-pk-fin').valueAsNumber;
        if(Number.isFinite(lo)&&Number.isFinite(hi)&&lo>hi){aviso('El PK final debe ser mayor o igual que el inicial.');return;}
        fieldFilter={road:byId('f-acc-carretera').value,lo:Number.isFinite(lo)?lo:null,hi:Number.isFinite(hi)?hi:null};
        if(!layers.trazado.getVisible()&&!layers.hitos.getVisible())changeBaseLocal('ign');
        displayFiltered();
    };
    window.clearFilters=()=>{
        byId('f-acc-carretera').value='';byId('f-acc-pk-ini').value='';byId('f-acc-pk-fin').value='';fieldFilter=null;displayFiltered();
    };
    window.startMeasure=drawMeasurement;
    window.exportPNG=()=>saveMap('png');
    window.exportGeoJSON=()=>saveMap('geojson');
    window.exportCSV=()=>saveMap('csv');
    window.copyLink=async()=>{
        const url=viewLink();if(!url){aviso('Seleccione un capítulo de Murcia.');return;}
        try{await navigator.clipboard.writeText(url);aviso('Enlace copiado a la vista local de este capítulo.');}
        catch{byId('mn-exportacion').textContent=url;}
    };
    const nativeClear=clearMeasure;
    window.clearMeasure=()=>{selectedStart=null;nativeClear();if(byId('mn-medida'))byId('mn-medida').textContent='';};
    window.geolocate=()=>{
        const p=sample(study?.t);if(!p){aviso('Sin posición GPS para este instante del capítulo.');return;}
        follow=true;map.getView().setZoom(Math.max(16,map.getView().getZoom()));centerCamera(p.xy);
    };
    window.fitTrack=fit;
    window.openStreetView=window.openStreetViewAt=()=>aviso('Street View requiere un servicio externo.');
    window.openPnoaReference=pnoaFocus;
    document.addEventListener('DOMContentLoaded',setupUI);
    window.MurciaMapaNativo={abrir,situar,cerrar,lectura,buscarPK,datosGemelo,verEstacion};
})();
