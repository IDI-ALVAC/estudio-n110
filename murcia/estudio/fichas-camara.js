/* Las fotografías del catálogo conservan su propio control, fuera de los recuentos de VA. */
window.MurciaFotos=(()=>{
 let capa;
 function soporte(f,i){
   if(f.fotos.some(p=>p.frame===i.frame))return 'Foto';
   const t=i.frame/f.fps;
   return f.tramosPublicos?.some(p=>t>=p.inicio&&t<p.fin)?'Fotograma':'Sin imagen';
 }
 function mostrarFotos(f,posiciones){
   if(capa)capa.getSource().clear(true);
   if(!posiciones.length)return;
   if(!capa){
     capa=new ol.layer.Vector({source:new ol.source.Vector(),zIndex:110,style:new ol.style.Style({
       image:new ol.style.Circle({radius:7,fill:new ol.style.Fill({color:'#684d92'}),stroke:new ol.style.Stroke({color:'white',width:2})})
     })});map.addLayer(capa);
   }
   for(const {ll,foto} of posiciones){
     const xy=ol.proj.fromLonLat(ll);
     const item={id:'foto:'+f.id+':'+foto.frame,frame:foto.frame,g:4,texto:foto.leyenda||'Fotografía',procedencia:'Fotograma del catálogo',_xy:xy};
     capa.getSource().addFeature(new ol.Feature({geometry:new ol.geom.Point(xy),item,video:f.id}));
   }
 }
 function identificar(pixel,f){
   const fotos=[];
   if(capa)map.forEachFeatureAtPixel(pixel,x=>{if(x.get('video')===f.id)fotos.push(x.get('item'))},{layerFilter:l=>l===capa,hitTolerance:6});
   return fotos;
 }
 return {soporte,mostrarFotos,identificar};
})();
