/* Norma 3.1-IC, Orden FOM/273/2016. Escenarios introducidos por el técnico. */
(function () {
    'use strict';

    const boe = 'https://www.boe.es/boe/dias/2016/03/04/pdfs/BOE-A-2016-2217.pdf';
    // Tabla 3.1, desde 40 km/h en pasos de 10 km/h.
    const rozamiento = [0.432, 0.411, 0.390, 0.369, 0.348, 0.334, 0.320, 0.306, 0.291, 0.277, 0.263];
    const da1 = [50, 75, 100, 130, 165, 205, 250];
    const da2 = [150, 180, 220, 260, 300, 340, 400];
    // Longitud total (tabla A3.1) y aceleración en g (apartado 3.2.7).
    const vehiculos = new Map([
        ['Turismo', [4.80, 0.150]],
        ['Furgón', [6.35, 0.150]],
        ['Camión ligero rígido', [10.55, 0.075]],
        ['Autobús rígido', [15.00, 0.075]],
        ['Autobús articulado', [18.75, 0.055]],
        ['Camión articulado', [16.50, 0.055]],
        ['Tren de carretera', [18.75, 0.055]]
    ]);
    const maniobras = new Map([
        ['Cruce de vía preferente', 3],
        ['Giro a la izquierda con carril central de espera', 3],
        ['Giro a la izquierda sin carril central de espera', 8]
    ]);
    const modos = {
        parada: {titulo: 'Parada', pagina: 21, referencia: '§ 3.2.1 y tabla 3.1'},
        adelantamiento: {titulo: 'Adelantamiento', pagina: 25, referencia: '§ 3.2.3 y tablas 3.2 y 3.3'},
        cruce: {titulo: 'Cruce', pagina: 28, referencia: '§ 3.2.7 y tabla A3.1'}
    };
    const formato = new Intl.NumberFormat('es-ES', {maximumFractionDigits: 1});
    const formatoRozamiento = new Intl.NumberFormat('es-ES', {maximumFractionDigits: 5});

    function numero(valor) {
        if (typeof valor === 'number') return Number.isFinite(valor) ? valor : NaN;
        if (typeof valor !== 'string' || !/^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)$/.test(valor.trim())) return NaN;
        return Number(valor.trim().replace(',', '.'));
    }

    function calcular(entrada) {
        if (!entrada || !Object.prototype.hasOwnProperty.call(modos, entrada.modo)) throw new Error('Elige una maniobra.');
        const fuente = typeof entrada.fuente === 'string' ? entrada.fuente.trim() : '';
        if (!fuente) throw new Error('Indica la procedencia de los parámetros o identifica la hipótesis de trabajo.');
        const vp = numero(entrada.vp);
        if (!(vp > 0) || !Number.isFinite(vp)) throw new Error('Introduce una velocidad de proyecto positiva en km/h.');
        const fila = (vp - 40) / 10;
        const base = {modo: entrada.modo, fuente, vp, disponibleM: null};
        if (entrada.modo === 'parada') {
            if (vp < 40 || vp > 140) throw new Error('La tabla de rozamiento abarca de 40 a 140 km/h.');
            const pendiente = numero(entrada.pendiente);
            if (!Number.isFinite(pendiente)) throw new Error('Introduce la pendiente longitudinal con su signo en el sentido estudiado.');
            const inferior = Math.floor(fila);
            const fl = rozamiento[inferior] + (fila - inferior) * (rozamiento[Math.ceil(fila)] - rozamiento[inferior]);
            if (fl + pendiente / 100 <= 0) throw new Error('La pendiente indicada impide aplicar la fórmula de frenado.');
            const distanciaM = vp * 2 / 3.6 + vp ** 2 / (254 * (fl + pendiente / 100));
            return {...base, pendiente, fl, distanciaM};
        }
        if (entrada.modo === 'adelantamiento') {
            if (entrada.convencional !== true) throw new Error('Estas tablas requieren una carretera convencional con circulación en ambos sentidos.');
            if (numero(entrada.vSenal) !== vp) throw new Error('Las tablas requieren que la velocidad máxima señalizada coincida con la de proyecto.');
            if (!Number.isInteger(fila) || fila < 0 || fila >= da1.length) throw new Error('Las tablas de adelantamiento recogen 40, 50, 60, 70, 80, 90 y 100 km/h.');
            return {...base, da1M: da1[fila], da2M: da2[fila]};
        }
        const ancho = numero(entrada.ancho);
        if (!(ancho > 0) || !Number.isFinite(ancho)) throw new Error('Indica el ancho total de los carriles que atraviesa la maniobra.');
        if (!vehiculos.has(entrada.vehiculo) || !maniobras.has(entrada.maniobra)) throw new Error('Elige el vehículo patrón y el movimiento de cruce.');
        const [longitud, j] = vehiculos.get(entrada.vehiculo);
        const avance = maniobras.get(entrada.maniobra);
        const tiempoS = 2 + Math.sqrt(2 * (avance + longitud + ancho) / (9.8 * j));
        const distanciaM = vp * tiempoS / 3.6;
        if (!Number.isFinite(distanciaM)) throw new Error('Revisa las dimensiones del cruce.');
        return {...base, vehiculo: entrada.vehiculo, maniobra: entrada.maniobra, ancho, longitud, j, tiempoS, distanciaM};
    }

    const escenarios = new WeakMap();
    function mount(contenedor, claveEstudio) {
        if (!contenedor) return;
        if (escenarios.get(contenedor) === claveEstudio && contenedor.querySelector('[data-visibilidad]')) return;
        escenarios.set(contenedor, claveEstudio);
        // Todo este marcado es constante. Los campos de texto libre sólo se muestran con textContent.
        contenedor.innerHTML = `<div data-visibilidad>
            <strong>Visibilidad disponible · Sin medir</strong>
            <p>La medición requiere comprobar la escala y las cotas con datos de campo, localizar los bordes de los carriles y verificar la cobertura de los obstáculos. Para el adelantamiento se necesita el eje que separa los dos sentidos. Para el cruce también se necesita la geometría de los accesos y comprobar la visibilidad entre los conductores en ambos sentidos.</p>
            <details open><summary>Calcular una distancia necesaria</summary>
            <p>Introduce los datos de proyecto o de un escenario hipotético.</p>
            <div data-campos>
              <label>Maniobra <select name="modo"></select></label>
              <label><span data-vp>Velocidad de proyecto</span> (km/h) <input type="text" inputmode="decimal" name="vp" size="6"></label>
              <div data-grupo="parada"><label>Pendiente en el sentido de marcha (%). Subida positiva y bajada negativa <input type="text" inputmode="decimal" name="pendiente" size="6"></label></div>
              <div data-grupo="adelantamiento" hidden>
                <label><input type="checkbox" name="convencional"> Carretera convencional con circulación en ambos sentidos</label>
                <label>Velocidad máxima señalizada (km/h) <input type="text" inputmode="decimal" name="vSenal" size="6"></label>
              </div>
              <div data-grupo="cruce" hidden>
                <label>Movimiento de cruce <select name="maniobra"></select></label>
                <label>Vehículo patrón según la composición del tráfico <select name="vehiculo"></select></label>
                <label>Ancho total de los carriles atravesados (m) <input type="text" inputmode="decimal" name="ancho" size="6"></label>
              </div>
              <label>Fuente de los datos o hipótesis del escenario <input type="text" name="fuente" maxlength="300"></label>
              <button type="button" data-calcular>Calcular</button>
            </div>
            <p data-resultado aria-live="polite"></p>
            <a data-norma target="_blank" rel="noopener noreferrer"></a>
            </details></div>`;
        const campo = nombre => contenedor.querySelector('[name="' + nombre + '"]');
        const resultado = contenedor.querySelector('[data-resultado]');
        const enlace = contenedor.querySelector('[data-norma]');
        const opciones = (nombre, pares) => {
            for (const [valor, etiqueta] of pares) {
                const opcion = contenedor.ownerDocument.createElement('option');
                opcion.value = valor;
                opcion.textContent = etiqueta;
                campo(nombre).appendChild(opcion);
            }
        };
        opciones('modo', Object.entries(modos).map(([k, m]) => [k, m.titulo]));
        for (const [nombre, tabla] of [['maniobra', maniobras], ['vehiculo', vehiculos]]) {
            opciones(nombre, [['', 'Seleccionar…'], ...Array.from(tabla.keys(), k => [k, k])]);
        }
        for (const etiqueta of contenedor.querySelectorAll('label')) {
            etiqueta.style.display = 'block';
            etiqueta.style.margin = '0.45em 0';
        }
        function actualizar() {
            const modo = campo('modo').value;
            for (const grupo of contenedor.querySelectorAll('[data-grupo]')) grupo.hidden = grupo.dataset.grupo !== modo;
            contenedor.querySelector('[data-vp]').textContent = modo === 'cruce' ? 'Velocidad de proyecto de la vía atravesada' : 'Velocidad de proyecto del tramo';
            enlace.href = boe + '#page=' + modos[modo].pagina;
            enlace.textContent = 'BOE · Norma 3.1-IC, ' + modos[modo].referencia;
            resultado.textContent = '';
        }
        const campos = contenedor.querySelector('[data-campos]');
        campos.addEventListener('input', () => { resultado.textContent = ''; });
        campos.addEventListener('change', event => {
            if (event.target === campo('modo')) {
                for (const control of campos.querySelectorAll('[name]')) {
                    if (control === event.target) continue;
                    if (control.type === 'checkbox') control.checked = false;
                    else control.value = '';
                }
            }
            actualizar();
        });
        contenedor.querySelector('[data-calcular]').addEventListener('click', () => {
            const datos = {};
            for (const control of contenedor.querySelectorAll('[name]')) datos[control.name] = control.type === 'checkbox' ? control.checked : control.value;
            try {
                const r = calcular(datos);
                let texto;
                if (r.modo === 'parada') {
                    texto = 'La distancia de parada necesaria es ' + formato.format(r.distanciaM) + ' m (reacción de 2 s y rozamiento ' + formatoRozamiento.format(r.fl) + ').';
                } else if (r.modo === 'adelantamiento') {
                    texto = 'Según la Norma 3.1-IC, el umbral al inicio de la prohibición (Da1) es ' + r.da1M + ' m y al final (Da2), ' + r.da2M + ' m. La señalización se rige por la Norma 8.2-IC.';
                } else {
                    texto = 'Este movimiento y vehículo requieren ' + formato.format(r.distanciaM) + ' m (tiempo de cruce de ' + formato.format(r.tiempoS) + ' s).';
                }
                resultado.textContent = texto + ' Referencia del escenario «' + r.fuente + '».';
            } catch (error) {
                resultado.textContent = error.message;
            }
        });
        actualizar();
    }

    const api = {calcular, mount};
    if (typeof window !== 'undefined') window.VisibilidadTrazado = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
