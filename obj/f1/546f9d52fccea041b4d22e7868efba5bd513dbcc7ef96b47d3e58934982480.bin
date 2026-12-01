'use strict';
importScripts('vision-tracking.js','carriageway-surfaces.js');

// Classifying all masks for a video can take several seconds. Keep the viewer
// responsive and return only derived fields. The originals stay in the viewer.
onmessage=event=>{
    const {geometry,detections}=event.data;
    try {
        const result=CarriagewaySurfaces.build({geometry,detections,maskRings:visionMaskRings});
        const rows=result.observations.map(({association,surface})=>({association,surface}));
        postMessage({rows,counts:result.counts,policy:result.policy});
    } catch (error) {
        postMessage({error:String(error.message)});
    }
};
