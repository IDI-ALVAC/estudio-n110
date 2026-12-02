/* Recorte del relleno par-impar en el navegador, en la cuadrícula del fotograma. */
(() => {
    'use strict';
    const circulo = 2 * Math.PI;
    const puntoValido = p => Array.isArray(p) && p.length === 2 &&
        p.every(n => Number.isFinite(n) && 0 <= n && n <= 1);

    function poligono(puntos, ancho, alto) {
        const path = new Path2D();
        puntos.forEach(([x, y], i) => path[i === 0 ? 'moveTo' : 'lineTo'](x * ancho, y * alto));
        path.closePath();
        return path;
    }

    function leerMascara(geom) {
        if (geom?.type === 'polygon') return {width: 1280, height: 720, points: geom.points};
        const [width, height] = geom?.viewBox || [];
        if (geom?.type !== 'path' || geom.open || !Number.isFinite(width) || !Number.isFinite(height) ||
            width < 1 || height < 1 || width > 100000 || height > 100000) {
            throw new Error('Selecciona una máscara cerrada.');
        }
        return {width, height, d: geom.d};
    }

    function recortarZona(pixels, puntos, ancho, alto) {
        let dobleArea = 0;
        const orient = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
        const cruza = (a, b, c, d) => {
            if ([0, 1].some(axis => Math.max(a[axis], b[axis]) < Math.min(c[axis], d[axis]) ||
                    Math.max(c[axis], d[axis]) < Math.min(a[axis], b[axis]))) return false;
            return orient(a, b, c) * orient(a, b, d) <= 0 && orient(c, d, a) * orient(c, d, b) <= 0;
        };
        const longitud = puntos.length;
        if (new Set(puntos.map(p => p.join(','))).size !== longitud) throw new Error('Evita repetir puntos del recorte.');
        for (let i = 0; i < longitud; i++) {
            const a = puntos[i], b = puntos[(i + 1) % longitud];
            dobleArea += a[0] * b[1] - a[1] * b[0];
            for (let j = i + 2; j < longitud; j++) {
                if (i === 0 && j === longitud - 1) continue;
                if (cruza(a, b, puntos[j], puntos[(j + 1) % longitud])) {
                    throw new Error('El polígono de recorte se cruza consigo mismo.');
                }
            }
        }
        if (Math.abs(dobleArea) <= 1e-12) throw new Error('Dibuja un polígono con una zona interior.');
        // El centro de cada celda decide su pertenencia al polígono. El suavizado
        // del lienzo puede borrar celdas que sólo roza el borde del recorte.
        const filas = Array.from({length: alto}, () => []);
        const vertices = puntos.map(([x, y]) => [x * ancho, y * alto]);
        for (let i = 0; i < vertices.length; i++) {
            const [x0, y0] = vertices[i];
            const [x1, y1] = vertices[(i + 1) % vertices.length];
            const inicio = Math.ceil(Math.min(y0, y1) - .5);
            const fin = Math.ceil(Math.max(y0, y1) - .5);
            for (let y = inicio; y < fin; y++) {
                filas[y].push(x0 + (x1 - x0) * (y + .5 - y0) / (y1 - y0));
            }
        }
        let quitados = 0;
        for (let y = 0; y < alto; y++) {
            const cortes = filas[y].sort((a, b) => a - b);
            for (let i = 0; i < cortes.length; i += 2) {
                const inicio = Math.max(0, Math.ceil(cortes[i] - .5));
                const fin = Math.min(ancho, Math.ceil(cortes[i + 1] - .5));
                for (let x = inicio; x < fin; x++) {
                    const celda = y * ancho + x;
                    quitados += pixels[celda];
                    pixels[celda] = 0;
                }
            }
        }
        return quitados;
    }

    function quitarComponente(pixels, punto, width, height) {
        const [x, y] = punto;
        const inicio = Math.min(height - 1, Math.floor(y * height)) * width +
            Math.min(width - 1, Math.floor(x * width));
        if (!pixels[inicio]) throw new Error('Pulsa dentro de la mancha que quieres quitar.');
        const pendientes = new Uint32Array(pixels.length);
        pendientes[0] = inicio;
        pixels[inicio] = 0;
        let total = 1;
        for (let cursor = 0; cursor < total; cursor++) {
            const index = pendientes[cursor], col = index % width;
            const vecinos = [col > 0 ? index - 1 : -1, col < width - 1 ? index + 1 : -1, index - width, index + width];
            for (const vecino of vecinos) {
                if (pixels[vecino]) {
                    pixels[vecino] = 0;
                    pendientes[total++] = vecino;
                }
            }
        }
        return total;
    }

    function vectorizar(pixels, width, height) {
        const stride = width + 1;
        const aristas = new Map();
        function guardar(a, b) {
            const destinos = aristas.get(a);
            if (destinos) destinos.add(b);
            else aristas.set(a, new Set([b]));
        }
        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                const i = y * width + x;
                if (!pixels[i]) continue;
                const a = y * stride + x, b = a + 1, c = b + stride, d = c - 1;
                if (y === 0 || !pixels[i - width]) guardar(a, b);
                if (x === width - 1 || !pixels[i + 1]) guardar(b, c);
                if (y === height - 1 || !pixels[i + width]) guardar(c, d);
                if (x === 0 || !pixels[i - 1]) guardar(d, a);
            }
        }
        const xy = key => [key % stride, Math.floor(key / stride)];
        function rumbo(a, b) {
            const [x1, y1] = xy(a), [x2, y2] = xy(b);
            return Math.atan2(y2 - y1, x2 - x1);
        }
        function escoger(a, b, opciones) {
            const rumboEntrada = rumbo(b, a);
            return [...opciones].reduce((mejor, c) => {
                const giro = (rumboEntrada - rumbo(b, c) + circulo) % circulo;
                return giro < mejor.giro ? {c, giro} : mejor;
            }, {giro: Infinity}).c;
        }
        const contornos = [];
        while (aristas.size) {
            const inicio = aristas.keys().next().value;
            let a = inicio, b = aristas.get(a).values().next().value;
            const contorno = [];
            do {
                const destinos = aristas.get(a);
                destinos.delete(b);
                if (!destinos.size) aristas.delete(a);
                contorno.push(a);
                if (b === inicio) break;
                const opciones = aristas.get(b);
                if (!opciones?.size) throw new Error('No se pudo cerrar el recorte de la máscara.');
                [a, b] = [b, escoger(a, b, opciones)];
            } while (true);
            const extremos = contorno.filter((key, i) => {
                const anterior = contorno[(i + contorno.length - 1) % contorno.length];
                const siguiente = contorno[(i + 1) % contorno.length];
                return key - anterior !== siguiente - key;
            });
            contornos.push('M' + extremos.map(key => xy(key).join(',')).join('L') + 'Z');
        }
        return {type: 'path', viewBox: [width, height], d: contornos.join('')};
    }

    self.PVRecorte = function (geom, operacion, puntos) {
        if (!Array.isArray(puntos) || !puntos.every(puntoValido) ||
            (operacion === 'componente' ? puntos.length !== 1 : operacion !== 'zona' || puntos.length < 3 || puntos.length > 512)) {
            throw new Error('Selecciona una mancha o dibuja una zona dentro de la imagen.');
        }
        if (typeof OffscreenCanvas === 'undefined') throw new Error('Este navegador no admite el recorte de máscaras.');
        const figura = leerMascara(geom);
        const scale = Math.min(1, 2560 / figura.width, 1440 / figura.height);
        const width = Math.max(1, Math.round(figura.width * scale)), height = Math.max(1, Math.round(figura.height * scale));
        const canvas = new OffscreenCanvas(width, height);
        const ctx = canvas.getContext('2d', {willReadFrequently: true});
        if (figura.d) {
            ctx.setTransform(width / figura.width, 0, 0, height / figura.height, 0, 0);
            ctx.fill(new Path2D(figura.d), 'evenodd');
            ctx.resetTransform();
        } else {
            ctx.fill(poligono(figura.points, width, height), 'evenodd');
        }
        function leer() {
            const alpha = ctx.getImageData(0, 0, width, height).data;
            const pixels = new Uint8Array(width * height);
            let total = 0;
            for (let i = 0; i < pixels.length; i++) {
                pixels[i] = Number(alpha[i * 4 + 3] >= 128);
                total += pixels[i];
            }
            return {pixels, total};
        }
        const inicial = leer();
        const quitados = operacion === 'componente'
            ? quitarComponente(inicial.pixels, puntos[0], width, height)
            : recortarZona(inicial.pixels, puntos, width, height);
        if (quitados === inicial.total) throw new Error('Este recorte quitaría todo el elemento. Para hacerlo, usa «Quitar elemento entero».');
        if (!quitados) throw new Error('El recorte no toca la máscara seleccionada.');
        return vectorizar(inicial.pixels, width, height);
    };
})();
