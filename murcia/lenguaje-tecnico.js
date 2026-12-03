'use strict';
// ═══════════════════════════════════════════════════════════════════════
// Lenguaje para técnicos de carreteras (21/10/2026, decisión de Innovador).
// Lo que se ve en pantalla —interfaz, informe y rótulos del vídeo— no lleva
// jerga informática («caché», «hash», «pesos», «fps», «YOLO», «Whisper»…). Las
// salvedades NO se quitan: se dicen como en un informe de inspección. La
// trazabilidad (huellas, versiones, rutas) se queda en los datos.
//
// Los avisos internos que el servidor manda tal cual (warnings de señales,
// de Visión Artificial o de la transcripción) se traducen aquí ANTES de
// enseñarlos. La tabla es la de civil_report._NOTICE_RULES / _JARGON (fuente
// del informe), reducida a los avisos que llegan a la interfaz; si cambia allí,
// cambiarla aquí. Lo desconocido pasa por el mismo lavado de jerga.
// ═══════════════════════════════════════════════════════════════════════
const LENGUAJE_TECNICO_REGLAS = [
    [/El vídeo no tiene GPS propio|\.track\.json/, () => 'El vídeo no tiene posición GPS propia: no se dibujan tramos.'],
    [/sin p\.k\. \(indica road=|road=…/, () => 'No se deduce la carretera del nombre del vídeo: tramos por distancia recorrida, sin p.k.'],
    [/Failed to fetch|NetworkError|Load failed|HTTP \d{3}/i, () => 'No se pudo consultar el servicio. Vuelve a intentarlo.'],
    // Lo que devolvió la transcripción: no se afirma que no hubiera voz.
    [/^Sin voz reconocida/, () => 'La transcripción automática no ha reconocido voz en el audio de la cámara; no acredita que no haya voz.'],
    [/^No se (?:ha reconocido|detecto|detectó) voz/i, () => 'No se ha reconocido voz en el audio del vídeo.'],
    [/^Transcripción automática sin revisar/, () => 'Transcripción automática sin revisar: puede contener errores de reconocimiento.'],
    [/^Revisión humana: (\d+) cambios? no coincide/, m => {
        const n = Number(m[1]);
        return n === 1 ? '1 corrección de una revisión anterior no corresponde a esta detección y no se ha aplicado: conviene repetir la revisión de señales.'
            : `${n} correcciones de una revisión anterior no corresponden a esta detección y no se han aplicado: conviene repetir la revisión de señales.`;
    }],
    [/^Revisión humana ilegible/, () => 'La revisión de señales hecha por una persona no se ha podido leer y no se ha aplicado.'],
    [/^Señales (?:procedentes de una caché histórica|calculadas con una versión anterior)/,
        () => 'Señales calculadas con una versión anterior del detector: no quedó registrado el modelo exacto con que se obtuvieron.'],
    [/^La caché de señales es histórica/, () => 'El inventario de señales se calculó con una versión anterior del detector.'],
    [/^Las coordenadas sitúan la cámara/, () => 'Las coordenadas son las del vehículo en el recorrido, no una medición de la posición del elemento detectado.'],
    [/^(\d+) observaciones sin coordenadas válidas/, m => `${m[1]} detecciones no tienen posición válida y no se sitúan en el mapa.`],
    [/^(\d+) observaciones fuera de cobertura GPS/, m => `${m[1]} detecciones quedan fuera del tramo con posición GPS: no se les asigna posición.`],
    [/^No hay resultados VA vinculados/, () => 'No hay análisis automáticos de firme, contención ni balizamiento asociados a este vídeo.'],
    [/^Resultado independiente\/histórico/, () => 'Resultado de un análisis de otro recorrido: no está asociado al vídeo abierto.'],
    [/^Análisis local excluido/, () => 'Un análisis automático se ha excluido porque cambió el vídeo o el modelo con que se hizo.'],
    [/^El GPS cambió/, () => 'La posición GPS del vídeo cambió después del análisis automático: ese análisis se excluye hasta repetirlo.'],
    [/^Sin GPS propio vigente/, () => 'El análisis automático se hizo sin posición GPS vigente: sus detecciones no tienen coordenadas.'],
    [/máscara vacía o inválida|no entregó máscara/, () => 'En algunas detecciones solo se conserva el recuadro del elemento, no su contorno.'],
    [/^El decodificador no entregó todos/, () => 'En algunos fotogramas el instante se calculó por su número de orden.'],
];

// Último recurso (mismo lavado que civil_report._JARGON).
const LENGUAJE_TECNICO_JERGA = [
    // (Sin /u, \b no ve la «é» como letra: la cola de «caché» va con lookahead.)
    [/`[^`]*`/g, ''], [/\bcach[ée]s?(?![\wáéíóúñ])/gi, 'resultados guardados'], [/\bSHA-?256\b|\bhash(?:es)?\b/gi, 'huella'],
    [/\bpesos\b/gi, 'modelos'], [/\bpeso\b/gi, 'modelo'], [/\bVA\b/g, 'visión artificial'], [/\bclip\b/gi, 'vídeo'],
    [/\bJSON\b/g, 'datos'], [/\bfps\b/gi, 'imágenes por segundo'], [/\bGPMF\b/g, 'telemetría de la cámara'],
    [/\bbbox\b/gi, 'recuadro'],
    [/\b(?:openai-)?whisper\b(?:\s+(?:tiny|base|small|medium|large(?:-v\d)?(?:-turbo)?))?(?:\s*\([^)]*\))?/gi, 'transcripción automática'],
    [/\bendpoint\b/gi, 'servicio'], [/\bstream\b/gi, 'flujo de datos'], [/\bexperimental(es)?\b/gi, 'sin validar'],
    [/\bENU\b/g, 'coordenadas locales'], [/\bYOLO\b/gi, 'detector'], [/\bMTSD\b/g, 'catálogo de señales'],
    [/\b_hidden\b/g, ''], [/\s{2,}/g, ' '],
];

// Texto visible de un aviso interno.
function textoTecnico(texto) {
    const original = String(texto ?? '').replace(/\s+/g, ' ').trim();
    if (!original) return '';
    for (const [patron, reescribir] of LENGUAJE_TECNICO_REGLAS) {
        const m = original.match(patron);
        if (m) return reescribir(m);
    }
    let limpio = original;
    for (const [patron, sustituto] of LENGUAJE_TECNICO_JERGA) limpio = limpio.replace(patron, sustituto);
    return limpio.trim();
}

// Lista de avisos → textos visibles sin repetidos.
function avisosTecnicos(lista) {
    const vistos = new Set();
    for (const aviso of Array.isArray(lista) ? lista : []) {
        const texto = textoTecnico(aviso);
        if (texto) vistos.add(texto);
    }
    return [...vistos];
}

if (typeof module !== 'undefined') module.exports = {textoTecnico, avisosTecnicos, LENGUAJE_TECNICO_REGLAS, LENGUAJE_TECNICO_JERGA};
