function compactarBarraVideo({studyLayout=false}={}) {
    const player = document.getElementById('video-player');
    const segundos = document.getElementById('vp-seek-form');
    const pk = document.getElementById('vp-pk-form');
    if (!player || !segundos || !pk || document.getElementById('vp-tools')) return;

    const barra = document.createElement('div');
    barra.id = 'vp-tools';
    const fila = document.createElement('div');
    fila.className = 'vp-tools-row';
    const acciones = document.createElement('div');
    acciones.className = 'vp-tools-actions';
    const mensajes = document.createElement('div');
    mensajes.className = 'vp-tools-feedback';

    for (const [form, nombre, etiqueta] of [[segundos, 'Segundo', 'Ir al segundo'], [pk, 'PK', 'Ir al PK']]) {
        const label = form.querySelector('label');
        if (label && !studyLayout) label.textContent = nombre;
        form.querySelector('button[type="submit"]')?.setAttribute('aria-label', etiqueta);
        const mensaje = form.querySelector('[role="status"]');
        if (mensaje) mensajes.append(mensaje);
    }
    const medir = document.getElementById('vp-measure-frame');
    const detecciones = !studyLayout && document.getElementById('vp-inventory');
    if (medir) acciones.append(medir);
    if (detecciones) {
        detecciones.textContent = 'Detecciones';
        acciones.append(detecciones);
    }

    const categorias = !studyLayout && document.getElementById('vp-detection-categories');
    if (categorias) {
        const menu = document.createElement('div');
        menu.id = 'vp-layers-menu';
        menu.append(categorias);
        if (typeof menu.showPopover === 'function') {
            const boton = document.createElement('button');
            boton.id = 'vp-layers-toggle';
            boton.type = 'button';
            boton.textContent = 'Capas';
            boton.setAttribute('popovertarget', menu.id);
            boton.setAttribute('aria-controls', menu.id);
            menu.setAttribute('popover', 'auto');
            function alinearCapas() {
                const rect = boton.getBoundingClientRect();
                const debajo = window.innerHeight - rect.bottom;
                const arriba = rect.top > debajo;
                menu.classList.toggle('vp-layers-above', arriba);
                menu.style.setProperty('--vp-layers-edge', `${rect.right}px`);
                menu.style.top = `${arriba ? rect.top - 6 : rect.bottom + 6}px`;
                menu.style.maxHeight = `${Math.max(0, (arriba ? rect.top : debajo) - 14)}px`;
            }
            function sincronizarCapas() {
                boton.hidden = categorias.hidden;
                if (menu.matches(':popover-open') && (boton.hidden || !boton.getClientRects().length)) menu.hidePopover();
            }
            menu.addEventListener('beforetoggle', evento => { if (evento.newState === 'open') alinearCapas(); });
            window.addEventListener('resize', () => { if (menu.matches(':popover-open')) alinearCapas(); });
            const observador = new MutationObserver(sincronizarCapas);
            observador.observe(categorias, {attributes:true, attributeFilter:['hidden']});
            observador.observe(player, {attributes:true, attributeFilter:['style', 'data-min']});
            sincronizarCapas();
            acciones.append(boton, menu);
        } else {
            const desplegable = document.createElement('details');
            desplegable.className = 'vp-layers-fallback';
            const titulo = document.createElement('summary');
            titulo.textContent = 'Capas';
            const alternar = () => {
                desplegable.hidden = categorias.hidden;
                if (categorias.hidden) desplegable.open = false;
            };
            new MutationObserver(alternar).observe(categorias, {attributes:true, attributeFilter:['hidden']});
            alternar();
            desplegable.append(titulo, menu);
            acciones.append(desplegable);
        }
    }

    const cabecera = studyLayout && document.getElementById('vp-bar');
    const velocidad = studyLayout && document.getElementById('vp-speed-field');
    if (cabecera) {
        cabecera.after(barra);
        const referencia = document.getElementById('vp-pk-reference');
        if (referencia) mensajes.append(referencia);
    } else {
        segundos.before(barra);
    }
    fila.append(segundos);
    if (velocidad) {
        fila.append(velocidad);
        document.getElementById('vp-video')?.addEventListener('emptied', () => actualizarCamposVideo(null));
        for (const form of [segundos, pk]) {
            const input = form.querySelector('input');
            input.addEventListener('focus', () => { input.dataset.editando = '1'; input.select(); });
            input.addEventListener('input', () => { input.dataset.editando = '1'; });
            input.addEventListener('blur', evento => {
                if (form.contains(evento.relatedTarget)) return;
                delete input.dataset.editando;
                input.value = input.dataset.actual || '';
            });
            input.addEventListener('keydown', evento => {
                if (evento.key === 'Escape') {
                    delete input.dataset.editando;
                    input.value = input.dataset.actual || '';
                    input.select();
                }
            });
        }
    }
    fila.append(pk, acciones);
    barra.append(fila, mensajes);
}

function actualizarCamposVideo(tiempo, velocidad, pk, pkDistancia) {
    const velocidadEl = document.getElementById('vp-speed-value');
    if (!velocidadEl) return;
    const valorVelocidad = Number.isFinite(velocidad) ? velocidad.toFixed(0) : '—';
    if (velocidadEl.textContent !== valorVelocidad) velocidadEl.textContent = valorVelocidad;
    const nominal = pk ? pk.split(' PK ').at(-1).replace('.', ',') : '';
    const valores = [
        ['vp-seek-time', Number.isFinite(tiempo) ? tiempo.toFixed(1).replace('.', ',') : ''],
        ['vp-pk-input', pkDistancia || nominal],
    ];
    for (const [id, valor] of valores) {
        const input = document.getElementById(id);
        if (tiempo == null) delete input.dataset.editando;
        input.dataset.actual = valor;
        if (!input.dataset.editando && input.value !== valor) input.value = valor;
    }
    const referencia = document.getElementById('vp-pk-reference');
    const nota = pkDistancia ? 'PK aproximado por distancia' + (nominal ? ' · PK nominal ' + nominal : '') : '';
    if (referencia.textContent !== nota) referencia.textContent = nota;
}
