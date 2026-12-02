"use strict";

(() => {
    const VIDEO = "N-110.mp4";
    const ESTADO = "NO_VALIDADO";
    const RAIZ = "medir-informe/";
    const VARIANTES = new Set(["tecnico", "resumen", "conservacion"]);
    const PARAMETROS = {
        "/api/medicion-fotograma": new Set(["file", "frame", "asset_sha256", "x1", "y1", "x2", "y2", "token"]),
        "/api/report": new Set(["file", "variant", "cached_only", "token"]),
        "/api/report-export": new Set(["file", "variant", "format", "report_id", "token"]),
        "/api/transcript-cache": new Set(["file", "token"]),
    };

    function json(body, status = 200) {
        return new Response(JSON.stringify(body), {status, headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "no-store",
        }});
    }

    function error(message, status = 400) {
        return json({error: message}, status);
    }

    function unavailable(reason, message) {
        return json({status: "unavailable", reason, message, measurement_status: ESTADO});
    }

    async function read(resource, path) {
        const response = await resource(RAIZ + path);
        if (!response?.ok) throw new Error("Recurso preparado no disponible");
        return response;
    }

    function vector(data, type) {
        const bytes = Uint8Array.from(atob(data), value => value.charCodeAt(0));
        if (type === Float32Array || type === Float64Array || type === Uint16Array || type === Uint32Array) {
            const size = type.BYTES_PER_ELEMENT;
            if (bytes.length % size !== 0) throw new Error("Malla local inválida");
            // Los navegadores objetivo usan orden little-endian; DataView también cubre el caso inverso.
            if (new Uint8Array(new Uint16Array([1]).buffer)[0] === 1) return new type(bytes.buffer);
            const view = new DataView(bytes.buffer);
            const readValue = {Float32Array: "getFloat32", Float64Array: "getFloat64",
                               Uint16Array: "getUint16", Uint32Array: "getUint32"}[type.name];
            return type.from({length: bytes.length / size}, (_, i) => view[readValue](i * size, true));
        }
        throw new Error("Formato de malla desconocido");
    }

    function hit(x, y, world, projection, indices, depth) {
        let first = null;
        for (let k = 0; k < indices.length; k += 3) {
            const a = indices[k], b = indices[k + 1], c = indices[k + 2];
            const ax = projection[2 * a], ay = projection[2 * a + 1];
            const bx = projection[2 * b] - ax, by = projection[2 * b + 1] - ay;
            const cx = projection[2 * c] - ax, cy = projection[2 * c + 1] - ay;
            const area = bx * cy - by * cx;
            if (Math.abs(area) <= 1e-8) continue;

            const wb = ((x - ax) * cy - (y - ay) * cx) / area;
            const wc = (bx * (y - ay) - by * (x - ax)) / area;
            const wa = 1 - wb - wc;
            if (Math.min(wa, wb, wc) < -1e-8) continue;

            const za = wa / depth[a], zb = wb / depth[b], zc = wc / depth[c];
            const total = za + zb + zc;
            const point = [0, 1, 2].map(axis =>
                (za * world[3 * a + axis] + zb * world[3 * b + axis] + zc * world[3 * c + axis]) / total);
            if (first === null) first = point;
            else if (Math.hypot(...point.map((value, axis) => value - first[axis])) > 1e-5) return null;
        }
        return first;
    }

    function calculate(frame, calculation, points, base) {
        const mesh = frame.mesh;
        const world = vector(mesh.positionsBase64, Float32Array);
        const projection = vector(calculation.projection, Float64Array);
        const depth = vector(calculation.depth, Float64Array);
        const indices = vector(mesh.indicesBase64, mesh.indexType === "uint16" ? Uint16Array : Uint32Array);
        const hits = points.map(([x, y]) =>
            hit(x * mesh.depthWidth - 0.5, y * mesh.depthHeight - 0.5, world, projection, indices, depth));
        const missing = hits.indexOf(null);
        if (missing !== -1) return unavailable("no_depth",
            "El punto " + (missing + 1) + " está fuera de la superficie 3D disponible. Marca otro punto.");
        const [p, q] = hits;
        return json({status: "estimated", distance_m: Math.hypot(...p.map((value, axis) => value - q[axis])),
            points_enu_m: hits, asset_sha256: base.asset_sha256, source_frame: frame.source_frame,
            time_s: frame.time_s, time_basis: frame.time_basis, measurement_status: ESTADO, warning: base.warning});
    }

    async function medir(q, resource) {
        const endpoints = ["x1", "y1", "x2", "y2"];
        const frameNumber = q.get("frame");
        const wantsMeasure = q.has("asset_sha256") || endpoints.some(key => q.has(key));
        if (frameNumber !== null && !/^[0-9]{1,9}$/.test(frameNumber)) return error("Fotograma no válido.");
        if (wantsMeasure && (frameNumber === null || !q.has("asset_sha256") || endpoints.some(key => !q.has(key)))) {
            return error("Indique el fotograma y dos puntos de la misma imagen.");
        }
        const base = await (await read(resource, "medicion/index.json")).json();
        if (frameNumber === null) return json(base);
        if (wantsMeasure && q.get("asset_sha256") !== base.asset_sha256) {
            return unavailable("stale_view", "La superficie seleccionada ha cambiado. Vuelve a abrir el fotograma.");
        }
        const selected = Number(frameNumber);
        if (!base.frames.some(frame => frame.source_frame === selected)) {
            return unavailable("no_frame", "Este fotograma no tiene una superficie 3D preparada. Elige un instante disponible.");
        }
        const {frame, calculation} = await (await read(resource, "medicion/f" + selected + ".json")).json();
        if (!wantsMeasure) {
            const {frames, ...summary} = base;
            return json({...summary, frame});
        }
        const coordinates = endpoints.map(key => q.get(key).trim());
        const values = coordinates.map(Number);
        if (coordinates.some(value => value === "") || values.some(value => !Number.isFinite(value) || value < 0 || value > 1)) {
            return error("Los puntos deben estar dentro de la imagen.");
        }
        return calculate(frame, calculation, [values.slice(0, 2), values.slice(2)], base);
    }

    async function informe(path, q, resource) {
        const variant = q.get("variant") ?? "tecnico";
        if (!VARIANTES.has(variant)) return error("Variante de informe desconocida.");
        const report = await (await read(resource, "informes/" + variant + ".json")).json();
        if (path === "/api/report") return json(report);
        const format = q.get("format");
        if (format !== "pdf" && format !== "html") return error("Indique PDF o HTML.");
        if (q.has("report_id") && q.get("report_id") !== report.report_id) {
            return error("Ha cambiado el informe visible. Vuelve a abrirlo.", 409);
        }
        const body = await read(resource, "informes/" + variant + "." + format);
        const headers = new Headers(body.headers);
        headers.set("Content-Type", format === "pdf" ? "application/pdf" : "text/html; charset=utf-8");
        headers.set("Content-Disposition", 'attachment; filename="N-110-informe-' + variant + "." + format + '"');
        return new Response(body.body, {status: 200, headers});
    }

    self.PVMedirInforme = async (url, request, resource) => {
        const path = url.pathname;
        if (!Object.hasOwn(PARAMETROS, path)) return undefined;
        if (!["GET", "HEAD"].includes(request.method)) return error("Operación de consulta.", 405);
        const q = url.searchParams;
        const keys = [...q.keys()];
        if (keys.length !== new Set(keys).size || keys.some(key => !PARAMETROS[path].has(key))) {
            return error("Parámetros no válidos.");
        }
        if (q.get("file") !== VIDEO) return error("Solo se admite el vídeo N-110 de esta entrega.", 404);
        if (path === "/api/transcript-cache") {
            // PVv8 guardó un análisis completo del audio original de la N-110 sin fragmentos reconocidos.
            const body = {ok: true, cached: true, empty: true, segments: [], warnings: [],
                message: "Sin voz reconocida en la transcripción automática guardada del audio de la cámara."};
            const response = json(body);
            return request.method === "HEAD"
                ? new Response(null, {status: response.status, headers: response.headers})
                : response;
        }
        try {
            const response = await (path === "/api/medicion-fotograma" ? medir(q, resource) : informe(path, q, resource));
            return request.method === "HEAD"
                ? new Response(null, {status: response.status, headers: response.headers})
                : response;
        } catch {
            return path === "/api/medicion-fotograma"
                ? unavailable("invalid_surface", "Los datos de la superficie preparada no están disponibles o son incompatibles.")
                : error("El informe preparado no está disponible.", 503);
        }
    };
})();
