'use strict';

// El nodo de ingeniería civil firma el método y las carencias de cada magnitud.
// Los perfiles antiguos son diagnósticos de la nube y no alimentan esta ficha.
const DatosTrazado = (() => {
    function mount(container, informe) {
        if (!container) return;
        if (container.firstElementChild && container._informeCivil === informe) return;
        container._informeCivil = informe;
        container.replaceChildren();
        function add(parent, tag, text) {
            const el = container.ownerDocument.createElement(tag);
            el.textContent = text;
            parent.appendChild(el);
            return el;
        }
        add(container, 'h3', 'Mediciones de la carretera');
        const compatible = informe?.version === 1 && informe.estado === 'SIN_MEDICIONES_ACREDITADAS'
            && Array.isArray(informe.mediciones) && !informe.mediciones.length;
        if (!compatible) {
            add(container, 'p', 'No se dispone de una ficha de mediciones acreditadas para esta reconstrucción.');
            return;
        }
        add(container, 'p', 'Sin mediciones acreditadas para este tramo.');
        const list = add(container, 'dl', '');
        for (const key of ['pendiente', 'peralte', 'ancho', 'longitud', 'radio', 'iri', 'crt']) {
            const m = informe.metodos?.[key];
            if (!m || !['nombre', 'unidad', 'formula', 'requiere', 'motivo'].every(k => typeof m[k] === 'string' && m[k].trim())) continue;
            add(list, 'dt', m.nombre + ' (' + m.unidad + ')');
            const detail = add(list, 'dd', m.motivo);
            const methods = add(detail, 'details', '');
            add(methods, 'summary', 'Método y datos necesarios');
            add(methods, 'p', m.formula);
            if (typeof m.interpretacion === 'string' && m.interpretacion.trim()) add(methods, 'p', m.interpretacion);
            add(methods, 'p', m.requiere);
        }
    }
    const parametros = {
        pk: 'PK de la carretera',
        radio: 'Radio en planta (m)',
        ancho: 'Ancho de calzada (m)',
        pendiente: 'Pendiente longitudinal (%)'
    };

    function estacion(container, rows, index, pk, informe, selectStation, parameter, selectParameter) {
        if (!container) return;
        const doc = container.ownerDocument;
        const opciones = {...parametros};
        const hayPerfil = rows?.some(row => row?.perfil_modelo);
        if (hayPerfil) opciones.peralte = 'Inclinación transversal de la franja (%)';
        opciones.iri = 'IRI por rodada (m/km)';
        if (hayPerfil) opciones.irr = 'Regularidad relativa IRr (m/km)';
        let controls = container._estacion;
        if (!controls || controls.hayPerfil !== hayPerfil) {
            container.replaceChildren();
            const create = (tag, parent, text) => {
                const el = doc.createElement(tag);
                if (text) el.textContent = text;
                parent.appendChild(el);
                return el;
            };
            const ubicacion = create('p', container);
            ubicacion.className = 'station-location';
            const station = create('label', container, 'Estación ');
            station.title = 'Elige una sección con este control o pulsa la traza';
            const slider = create('input', station);
            slider.type = 'range';
            slider.min = '0';
            slider.style.width = '6em';
            const label = create('label', container, ' Parámetro ');
            const filter = create('select', label);
            filter.style.maxWidth = '100%';
            for (const [value, name] of Object.entries({todos:'Todos', ...opciones})) {
                create('option', filter, name).value = value;
            }
            filter.value = 'todos';
            const readout = create('div', container);
            readout.className = 'station-parameters';
            readout.setAttribute('aria-live', 'polite');
            controls = container._estacion = {slider, filter, readout, ubicacion, hayPerfil};
        }
        const {slider, filter, readout} = controls;
        const row = rows?.[index];
        const located = Number.isInteger(index) && row?.index === index && Number.isFinite(row.station_m);
        controls.ubicacion.textContent = located ? 'Sección '+(index+1)+' de '+rows.length+
            (hayPerfil ? ' · '+row.station_m.toLocaleString('es-ES')+' m desde el inicio · Estimaciones sin validar en campo' : '') : '';
        slider.disabled = !rows?.length;
        slider.max = String(Math.max(0, (rows?.length || 1) - 1));
        slider.value = String(located ? index : 0);
        slider.setAttribute('aria-valuetext', located ? 'Estación ' + (index + 1) + ' de ' + rows.length : 'Sin estación');
        slider.oninput = () => {
            if (!selectStation(Number(slider.value))) slider.value = String(located ? index : 0);
        };
        function render() {
            const lines = [];
            for (const [key, title] of Object.entries(opciones)) {
                if (filter.value !== 'todos' && filter.value !== key) continue;
                let value;
                if (key === 'pk') value = located && Number.isFinite(pk?.pk)
                    ? pk.road + ' ' + pk.pk.toLocaleString('es-ES', {minimumFractionDigits:3, maximumFractionDigits:3}) +
                        ' km (' + (pk.source === 'eje' ? 'eje de carretera' : 'hitos de carretera') + ')'
                    : 'Sin referencia de carretera';
                else if (located && Number.isFinite(row.perfil_modelo?.[key])) {
                    const significado = {pendiente:'rasante estimada', ancho:'franja de firme reconstruida',
                        radio:'curvatura estimada de la trayectoria',peralte:'positivo hacia la izquierda de la marcha',
                        irr:'comparación entre estaciones de esta nube'};
                    value = '≈ '+row.perfil_modelo[key].toLocaleString('es-ES',{maximumFractionDigits:2})+' · '+significado[key];
                } else value = 'Sin medición acreditada';
                if (filter.value === key && informe?.version === 1 && informe.estado === 'SIN_MEDICIONES_ACREDITADAS'
                        && typeof informe.metodos?.[key]?.motivo === 'string') value += '. ' + informe.metodos[key].motivo;
                const line = doc.createElement('div');
                const heading = doc.createElement('span');
                heading.textContent = title;
                const reading = doc.createElement('strong');
                const parts = value.split(' · ');
                reading.textContent = parts[0];
                line.appendChild(heading);
                line.appendChild(reading);
                if (parts.length > 1) {
                    const note = doc.createElement('small');
                    note.textContent = '· ' + parts.slice(1).join(' · ');
                    line.appendChild(note);
                }
                lines.push(line);
            }
            readout.replaceChildren(...lines);
        }
        filter.value = Object.hasOwn(opciones, parameter) ? parameter : 'todos';
        filter.onchange = () => selectParameter(filter.value);
        render();
    }
    return {mount, estacion};
})();
if (typeof window !== 'undefined') window.DatosTrazado = DatosTrazado;
if (typeof module !== 'undefined' && module.exports) module.exports = DatosTrazado;
