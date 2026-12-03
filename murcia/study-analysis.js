/* Análisis secuencial de vídeo e informe. La reconstrucción se solicita en Gemelo. */
(function (root) {
    'use strict';
    const categories = ['firmes', 'marcas_viales', 'balizamiento'];
    // Un único modelo para las dos capas (contención y balizamiento se separan
    // por clase en el mapa): la categoría de análisis sigue siendo 'balizamiento'.
    const categoryLabels = {firmes:'Firmes',marcas_viales:'Marcas Viales',balizamiento:'Contención y balizamiento'};
    const labels = {gps:'Posicionamiento',playback:'Reproducción',transcript:'Transcripción',signs:'Señalización',vision:'Firmes, marcas, contención y balizamiento',layers:'Capas del vídeo',report:'Informe técnico'};
    const state = {running:false, run:null, steps:[], status:'idle'};
    labels.roadVideo='Señales, balizamiento y carriles del vídeo';
    root.STUDY_ANALYSIS = state;
    const element = id => document.getElementById(id);
    let lastSummary = null;
    function showSummary(message) {
        const status=element('video-status');
        if(status){status.style.display='block';status.textContent=message;}
        lastSummary=message;
    }
    function clearSummary() {
        const status=element('video-status');
        if(lastSummary!==null && status?.textContent===lastSummary){
            status.textContent='';
        }
        lastSummary=null;
    }
    function render() {
        const progress=element('study-analysis-progress');
        if (progress) {progress.style.display=state.steps.length?'block':'none';progress.textContent=state.steps.map(s=>`${labels[s.id]}: ${s.message || s.status}`).join('\n');progress.setAttribute('aria-live','polite');}
        const readOnly=typeof isStudyReadOnly==='function' && isStudyReadOnly();
        const start=element('study-analysis-start');if(start)start.disabled=state.running || readOnly;
        for (const button of document.querySelectorAll?.(':is(#tab-video, #study-vision-details) button[onclick]') || []) {
            if (/^(detectSignsVideo|rehacerDeteccionSenales|transcribeNow|generateGemelo)\(/.test(button.getAttribute('onclick') || '')) {
                button.disabled=state.running || readOnly;
                button.title=readOnly?'Consulta de resultados: los cálculos nuevos están desactivados.':state.running?'Espera al análisis completo o cancélalo antes de iniciar otro cálculo.':'';
            }
        }
        const cancel=element('study-analysis-cancel');if(cancel){cancel.disabled=!state.running;cancel.hidden=!state.running;}
    }
    function closeStreams(run) {
        for(const stream of run.streams) {try{stream.close();}catch(_){}}
        run.streams.clear();
        run.transcriptJob?.cancel();run.transcriptJob=null;
        run.signsJob?.cancel();run.signsJob=null;
    }
    function cancelFullVideoAnalysis(reason) {
        const run=state.run;if(!state.running || !run || run.cancelled)return;
        run.cancelled=true;run.reason=typeof reason==='string'?reason:'Análisis cancelado.';
        const row=run.steps.find(s=>s.status==='running');
        if(row)Object.assign(row,{status:'cancelled',message:run.reason});
        run.playbackJob?.finish({cancelled:true});run.playbackJob=null;
        closeStreams(run);run.cancelResolve({cancelled:true});
        state.running=false;state.status='cancelled';showSummary(run.reason);render();
    }
    root.cancelFullVideoAnalysis=cancelFullVideoAnalysis;
    root.resetStudyAnalysis=function resetStudyAnalysis() {
        if(state.running)cancelFullVideoAnalysis('El vídeo cambió; el análisis anterior se ha detenido.');
        clearSummary();
        state.run=null;state.running=false;state.steps=[];state.status='idle';render();
    };
    function current(run) {return state.run===run && !run.cancelled && (!run.name || VIDEO.currentName===run.name && VIDEO.loadGeneration===run.generation);}
    function assertCurrent(run) {
        if(!current(run)){
            const reason=run.reason || 'El vídeo cambió; el análisis anterior se ha detenido.';
            // Una petición del análisis cancelado puede terminar después de iniciar otro.
            // Sólo su propia operación puede cambiar el estado o cancelar sus trabajos.
            if(state.run===run)cancelFullVideoAnalysis(reason);
            throw new Error(reason);
        }
    }
    async function guarded(run, operation) {
        assertCurrent(run);
        const result=await Promise.race([Promise.resolve().then(()=>{assertCurrent(run);return operation();}),run.cancelPromise]);
        assertCurrent(run);return result;
    }
    async function stream(run,url,kind) {
        const endpoint=await guarded(run,()=>authorizedUrl(url));assertCurrent(run);
        return guarded(run,()=>new Promise(resolve=>{
            const es=new EventSource(endpoint);run.streams.add(es);const results=[];let settled=false;
            const finish=value=>{if(settled)return;settled=true;es.close();run.streams.delete(es);resolve(value);};
            es.onmessage=event=>{
                if(settled)return;
                if(!current(run)){finish({cancelled:true});return;}
                let message;try{message=JSON.parse(event.data);}catch(_){}
                if(!message || typeof message!=='object' || Array.isArray(message)){
                    finish({error:'Se recibió una respuesta ilegible durante el análisis.'});return;
                }
                if(message.cancelled){finish(message);return;}
                if(message.category && typeof message.category==='object')results.push(message.category);
                if(message.progress && typeof message.progress==='object') {
                    const p=message.progress;const row=state.steps.find(s=>s.id===kind);
                    if(row){const count=p.frames_sampled ?? p.frame ?? p.frames ?? p.current;const total=p.total_frames ?? p.total;row.message=(categoryLabels[p.category] || categoryLabels[message.category] || labels[kind])+(Number.isFinite(count)?` · ${count}${Number.isFinite(total)?'/'+total:''} fotogramas`:' · Procesando…')+(Number.isFinite(p.fraction)?` · ${(p.fraction*100).toFixed(0)} %`:'');render();}
                }
                if(message.category && (message.skipped || message.error || message.status==='complete' || message.status==='skipped'))results.push({...message,status:message.error?'error':message.skipped?'skipped':message.status});
                if(message.done) {
                    if(kind==='roadVideo')finish(message);
                    else if(kind==='vision')finish({...message,results:Array.isArray(message.results)?message.results:results});
                    else finish(message.error?{error:message.error}:message.ply || message.output?message:{error:'La reconstrucción 3D terminó sin un resultado comprobable.'});
                } else if(message.error && !message.category)finish({error:message.error});
                else if(message.status && typeof message.status==='string'){const step=state.steps.find(s=>s.id===kind);if(step){step.message=message.status;render();}}
            };
            es.onerror=()=>finish({error:'La conexión se interrumpió antes de confirmar el resultado.'});
        }));
    }
    function ordinary(result) {
        if(result?.ok===false)return {status:'error',message:String(result.error || result.message || 'El servicio no confirmó el resultado.')};
        if(result?.error)return {status:'error',message:String(result.error)};
        if(result?.skipped || result?.pending)return {status:'skipped',message:String(result.message || result.reason || 'Paso no disponible.'),result};
        if(result?.completed===false)return {status:'error',message:String(result.message || 'El servicio no completó este paso.'),result};
        if(!result?.done && !result?.ok)return {status:'error',message:'No se recibió una confirmación de finalización.'};
        return {status:'complete',message:result.cached?'Completado con resultados ya guardados.':'Completado.',result};
    }
    function visionResult(payload) {
        if(payload?.error || payload?.ok===false || payload?.completed===false){
            return {status:'error',message:String(payload.error || payload.message || 'No se confirmó el análisis de las imágenes.'),result:payload};
        }
        const records=Array.isArray(payload?.results)?payload.results:[];
        const normalized=categories.map(category=>{
            const matching=records.filter(r=>(r.category || r.domain)===category);
            if(!matching.length)return {category,status:'skipped',message:'Sin resultado confirmado para esta categoría.'};
            const statuses=matching.map(r=>r.error || r.ok===false || r.status==='error'?'error':r.status==='complete'?'complete':'skipped');
            // Una categoría puede necesitar varios modelos; todos deben terminar.
            return {category,status:statuses.includes('error')?'error':statuses.every(s=>s==='complete')?'complete':'skipped',
                message:[...new Set(matching.map(r=>String(r.message || r.reason || r.error || '')).filter(Boolean))].join('; '),results:matching};
        });
        const complete=normalized.every(r=>r.status==='complete') && payload?.done && !payload?.partial;
        return {status:complete?'complete':normalized.some(r=>r.status==='error')?'error':'skipped',message:normalized.map(r=>`${categoryLabels[r.category]}: ${r.status==='complete'?'completado':r.status==='error'?'error':'no disponible'}${r.message?' ('+r.message+')':''}`).join('; '),result:{...payload,results:normalized}};
    }
    async function step(run,id,operation,convert=ordinary) {
        assertCurrent(run);
        const row={id,status:'running',message:'En curso…'};state.steps.push(row);render();
        try {
            const value=await guarded(run,operation);
            assertCurrent(run);
            if(value?.cancelled){cancelFullVideoAnalysis();throw new Error(run.reason);}
            Object.assign(row,convert(value));
        } catch(error){
            if(run.cancelled)throw error;
            Object.assign(row,{status:'error',message:error.message || String(error)});
        }
        render();return row;
    }
    root.analyzeFullVideo=async function analyzeFullVideo() {
        if(typeof isStudyReadOnly==='function' && isStudyReadOnly())return {status:'blocked',steps:[],message:'Consulta de resultados: los cálculos nuevos están desactivados.'};
        if(state.running)return {status:'running',steps:state.steps};
        const run={name:null,generation:null,cancelled:false,streams:new Set(),steps:[]};run.cancelPromise=new Promise(resolve=>run.cancelResolve=resolve);
        clearSummary();
        state.run=run;state.running=true;state.steps=run.steps;state.status='running';render();
        let outcome='cancelled';
        const monitor=setInterval(()=>{if(state.run===run && run.name && !current(run))cancelFullVideoAnalysis('El vídeo cambió; el análisis anterior se ha detenido.');},100);
        try {
            const gps=await step(run,'gps',async()=>{const name=await loadProjectVideoForAnalysis({isCancelled:()=>run.cancelled,onPlaybackStart:job=>{if(run.cancelled)job.finish({cancelled:true});else run.playbackJob=job;},onPlaybackResult:result=>{run.playbackResult=result;}});run.playbackJob=null;run.name=name;run.generation=VIDEO.loadGeneration;if(VIDEO.currentName!==name || !VIDEO.points?.length)throw new Error('No se confirmó el posicionamiento del vídeo seleccionado.');return {done:true};});
            if(gps.status!=='complete')throw new Error(gps.message);
            await step(run,'playback',async()=>run.playbackResult || {error:'No se confirmó la reproducción del vídeo.'});
            if(typeof reloadAutomaticVideo==='function'){
                const road=await step(run,'roadVideo',()=>stream(run,'/api/automatic-video-stream?file='+encodeURIComponent(run.name),'roadVideo'));
                assertCurrent(run);
                await reloadAutomaticVideo(road.result?.playback);
            }
            await step(run,'transcript',()=>{
                const media=typeof APP_STATE!=='undefined' ? APP_STATE.studyVideos?.get(run.name)?.medios : null;
                if(media?.audio===false)return {skipped:true,message:'Vídeo sin pista de audio.'};
                return startAutoTranscription(run.name,'es',{isCancelled:()=>!current(run),onStart:job=>{run.transcriptJob=job;if(!current(run))job.cancel();}});
            });
            await step(run,'signs',()=>detectSignsVideo({name:run.name,openPanel:false,updateVideoStatus:false,isCancelled:()=>!current(run),onStart:job=>{run.signsJob=job;if(!current(run))job.cancel();}}));
            await step(run,'vision',()=>stream(run,'/api/vision-analysis-stream?file='+encodeURIComponent(run.name)+'&categories='+categories.join(','),'vision'),visionResult);
            await step(run,'layers',async()=>{
                const selector=element('vision-dataset');if(selector)selector.value='';
                const loaded=await loadVisionResults();assertCurrent(run);
                if(loaded?.cancelled)return loaded;
                if(!loaded?.ok)throw new Error(loaded?.error || 'No se confirmó la carga de las capas del vídeo.');
                const data=loaded.data;
                if(VISION.independent || data.association==='independent')throw new Error('Los resultados elegidos son de otro recorrido y no corresponden al vídeo analizado.');
                return {done:true};
            });
            await step(run,'report',async()=>{
                const previous=REPORT_STATE;
                const response=await generateReport({isCancelled:()=>!current(run)});
                assertCurrent(run);
                if(response?.cancelled || response?.error || response?.ok===false)return response;
                if(REPORT_STATE===previous || !REPORT_STATE?.structured || REPORT_STATE.video!==run.name)
                    throw new Error('No se confirmó el informe del vídeo analizado.');
                return {done:true};
            });
            assertCurrent(run);
            state.status=state.steps.some(s=>s.status!=='complete')?'partial':'complete';
            showSummary(state.status==='complete'?'Análisis completado; consulta las evidencias y el informe.':'Análisis parcial; consulta los pasos no disponibles o con errores.');
        } catch(error) {
            if(state.run===run){
                state.status=run.cancelled?'cancelled':'error';
                if(!run.cancelled)showSummary(error.message);
            }
        } finally {
            clearInterval(monitor);closeStreams(run);
            if(state.run===run){outcome=state.status;state.running=false;state.run=null;render();}
        }
        return {status:outcome,steps:run.steps};
    };
    document.addEventListener('change',event=>{
        if(event.target?.id==='media-video-select')root.resetStudyAnalysis();
    });
    if(typeof module!=='undefined')module.exports={state,ordinary,visionResult};
})(globalThis);
