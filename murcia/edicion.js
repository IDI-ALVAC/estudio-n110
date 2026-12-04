/* La copia pública sólo utiliza material del itinerario y el almacenamiento del navegador. */
(() => {
    const motivo='La edición pública contiene vídeo sin sonido. El audio de campo se conserva en el estudio local.';
    function limitar() {
        const panel=document.getElementById('study-locucion-body');
        if(panel && !panel.querySelector('[data-aviso-pages]')) {
            const aviso=document.createElement('p');
            aviso.dataset.avisoPages=''; aviso.textContent=motivo;
            panel.prepend(aviso);
        }
        const importar=document.getElementById('video-file');
        if(importar) {
            importar.disabled=true;
            const etiqueta=importar.closest('label') || document.querySelector('label[for="video-file"]');
            if(etiqueta){etiqueta.setAttribute('aria-disabled','true');etiqueta.title='La incorporación de archivos está disponible en la edición de escritorio.';}
        }
        panel?.querySelectorAll('button:not(#study-locucion),input,select,textarea').forEach(e=>{e.disabled=true;e.title=motivo;});
    }
    document.addEventListener('DOMContentLoaded',()=>{
        limitar();
        const panel=document.getElementById('study-locucion-body');
        if(panel)new MutationObserver(limitar).observe(panel,{childList:true,subtree:true});
        document.querySelector('[aria-controls="study-locucion-body"]')?.addEventListener('click',limitar);
    });
})();
