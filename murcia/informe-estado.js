'use strict';
// ═══════════════════════════════════════════════════════════════════════
// Informe técnico en la ventana de Estudio.
//
// Pinta `report.document` de informe_documento.build_document, compartido
// con el PDF: portada con indicadores de
// estado, «01 Resumen de estado», «02 Cómo se ha realizado la inspección»,
// «03 Resultados por elemento» (cada tabla con su frase de lectura), «04
// Propuestas», «05 Reconstrucción 3D y límites de uso» y los anexos A (detalle,
// plegado) y B (trazabilidad en lenguaje llano). Aquí no se calcula ni se
// redacta nada: los tramos y su color salen de tramos.py (la misma capa que
// /api/firme-tramos) y los textos, del servidor.
//
// Lenguaje: para técnicos de carreteras; sin jerga informática visible.
//
// Los colores de las filas son tokens de
// :root (index.html: --estado-*, --firme-*, --va-*, --error) que manda el
// servidor y se validan antes de usarlos; el hex del PDF no se usa aquí.
//
// Enganche: renderTechnicalReport (gis-core.js), con typeof. Un informe sin
// `document` (versión anterior) sigue por el camino antiguo de gis-core.js,
// con `renderStateSummary` si trae `state_summary`.
// Ids estables (grabación): article#report-document[data-version] ·
// #report-doc-cover (#report-doc-badge, #report-doc-kpis > .report-doc-kpi[data-kpi]) ·
// section#report-section-<clave>[data-section] (resumen, metodo, resultados,
// propuestas, limites, anexo_detecciones, anexo_trazabilidad) ·
// table#report-doc-table-<clave> (signs, pavement_legend, pavement, voice,
// class_counts, observations, metrics) · #report-doc-voice-label ·
// .report-doc-proposal[data-id] · #report-doc-criteria.
// ═══════════════════════════════════════════════════════════════════════
const REPORT_STATE_TABLE_ORDER = ['signs', 'pavement_legend', 'pavement', 'voice'];

function reportStateEscape(value) {
    return String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'})[ch]);
}

// Texto con saltos de línea del servidor → <br>, siempre escapado.
function reportDocMultiline(value) {
    return reportStateEscape(value).replace(/\n/g, '<br>');
}

// Solo un nombre de token CSS (--letras-y-guiones): nunca CSS arbitrario del servidor.
function reportStateToken(color) {
    const token = color && typeof color === 'object' ? color.token : '';
    return typeof token === 'string' && /^--[a-z0-9-]+$/.test(token) ? token : '';
}

function reportDocKey(value) {
    return String(value ?? '').replace(/[^a-z0-9_-]/g, '');
}

function ensureReportStateStyle() {
    if (typeof document === 'undefined' || !document || typeof document.createElement !== 'function' || !document.head) return;
    if (document.getElementById?.('informe-estado-style')) return;
    const style = document.createElement('style');
    style.id = 'informe-estado-style';
    style.textContent = [
        '#report-state-summary{border:1px solid var(--borde);border-left:4px solid var(--azul);background:var(--bg0);padding:12px 14px;margin:12px 0;}',
        '#report-state-summary h3{margin-top:0;}',
        '#report-state-summary h4{color:var(--azul);font-size:13px;margin:16px 0 6px;}',
        '.report-state-badge{display:inline-block;margin-left:8px;padding:2px 8px;font-size:11px;font-weight:700;color:var(--aviso);border:1px solid var(--aviso);background:var(--fila);border-radius:3px;vertical-align:middle;}',
        '.report-state-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:8px;margin:10px 0;}',
        '.report-state-kpi{border:1px solid var(--borde);background:var(--fila);padding:8px 10px;}',
        '.report-state-kpi small{display:block;color:var(--tenue);font-weight:600;}',
        '.report-state-kpi strong{display:block;font-size:18px;line-height:1.3;color:var(--texto);}',
        '.report-state-kpi span{display:block;font-size:11px;color:var(--tenue);}',
        '.report-state-table{border-collapse:collapse;width:100%;font-size:11px;}',
        '.report-state-table th{padding:5px;border:1px solid var(--borde);background:var(--fila);text-align:left;}',
        '.report-state-table td{padding:5px;border:1px solid var(--borde);vertical-align:top;}',
        '.report-state-swatch{display:inline-block;width:10px;height:10px;margin-right:6px;border:1px solid var(--texto);vertical-align:middle;}',
        '.report-state-table tr[data-token] td:first-child{white-space:nowrap;}',
        '.report-state-note{font-size:11px;color:var(--tenue);}',
        '.report-state-intro{font-size:12px;color:var(--texto);margin:4px 0 6px;}',
        '#report-state-voice-label,#report-doc-voice-label{border-left:4px solid var(--aviso);background:var(--fila);padding:6px 10px;font-weight:600;}',
    ].join('\n') + `
        #report-document {
            border: 1px solid var(--report-line);
            border-radius: 9px;
            padding: clamp(14px, 3.8cqi, 32px);
            color: var(--report-ink);
            font-size: 14px;
            line-height: 1.55;
            overflow-wrap: anywhere;
        }
        #report-doc-cover { border: 0; padding: 0; margin: 0; }
        #report-doc-cover .report-brand { color: var(--report-link); font-size: 12px; }
        #report-doc-cover h2 { font-size: clamp(24px, 4.7cqi, 36px); line-height: 1.14; margin: 8px 0 12px; }
        .report-doc-subtitle { font-size: 16px; font-weight: 650; color: var(--report-link); }
        .report-doc-lines { list-style: none; padding: 0; margin: 10px 0 0; color: var(--report-muted); }
        .report-doc-lines li + li { margin-top: 3px; }
        #report-document .report-state-badge {
            display: block; width: fit-content; margin: 0; padding: 5px 10px;
            color: var(--report-alert); border-color: var(--report-alert-line); background: var(--report-alert-bg);
            font-size: 12px; font-weight: 650; border-radius: 5px;
        }
        #report-document #report-doc-badge { margin-top: 12px; }
        #report-doc-kpis { grid-template-columns: repeat(2,minmax(0,1fr)); gap: 8px; margin: 14px 0 12px; }
        #report-doc-kpis .report-doc-kpi { padding: 9px 11px; border-color: var(--report-line); border-radius: 6px; background: var(--report-surface); }
        #report-doc-kpis small, #report-doc-kpis span { color: var(--report-muted); font-size: 12px; }
        #report-doc-kpis strong { color: var(--report-ink); font-size: 24px; font-variant-numeric: tabular-nums; }
        #report-document .report-doc-highlights {
            background: var(--report-surface); border-left: 3px solid var(--report-bar); border-radius: 0 6px 6px 0;
            padding: 10px 14px; margin: 14px 0 0; display: grid; gap: 6px;
        }
        .report-doc-highlights dt { font-weight: 700; }
        .report-doc-highlights dd { color: var(--report-muted); }
        #report-document .report-doc-prose { max-width: 78ch; margin: 9px 0; }
        .report-doc-scope { color: var(--report-muted); }
        .report-doc-intro { font-size: 15px; }
        #report-doc-index { margin: 15px 0 0; padding: 12px 14px; border: 1px solid var(--report-line); border-radius: 6px; }
        #report-doc-index h3 { margin: 0 0 6px; color: var(--report-ink); font-size: 15px; }
        #report-doc-index ol {
            display: grid; grid-template-columns: repeat(2,minmax(0,1fr));
            list-style: none; gap: 2px 12px; padding: 0;
        }
        #report-doc-index a { display: flex; gap: .65em; color: var(--report-link); align-items: baseline; min-height: 32px; padding: 5px 0; }
        .report-doc-number { flex: 0 0 auto; font-variant-numeric: tabular-nums; color: var(--report-muted); }
        #report-document :is(a,summary):focus-visible, .report-doc-section > h3:focus, .report-doc-table-scroll:focus-visible {
            outline: 2px solid var(--report-link); outline-offset: 2px; border-radius: 2px;
        }
        .report-doc-section { border-top: 1px solid var(--report-line); padding-top: 12px; margin-top: 22px; }
        #report-document .report-doc-section > h3 {
            display: flex; gap: .65em; align-items: baseline; margin: 0 0 6px; color: var(--report-ink); font-size: 20px;
            line-height: 1.25; scroll-margin-top: 12px;
        }
        #report-document .report-doc-section h4 { color: var(--report-ink); font-size: 15px; margin: 12px 0 4px; }
        #report-document .report-doc-section > .report-state-badge { margin: 8px 0; }
        #report-document .report-doc-caption { font-size: 15px; font-weight: 700; margin: 15px 0 4px; }
        #report-document .report-state-intro { font-size: 13px; color: var(--report-muted); }
        #report-document .report-state-note { font-size: 12px; color: var(--report-muted); }
        .report-doc-table-scroll { overflow: auto; margin: 7px 0; border: 1px solid var(--report-line); border-radius: 5px; }
        #report-document .report-state-table { font-size: 12px; }
        #report-document .report-state-table:has(th:nth-child(5)) { min-width: 540px; }
        #report-document .report-state-table th { background: var(--report-surface); text-wrap: pretty; }
        #report-document .report-state-table :is(th,td) { padding: 6px 8px; border: 1px solid var(--report-line); }
        #report-document .report-state-table tr > :first-child { border-left: 0; }
        #report-document .report-state-table tr > :last-child { border-right: 0; }
        #report-document .report-state-table thead tr:first-child th { border-top: 0; }
        #report-document .report-state-table tbody tr:last-child td { border-bottom: 0; }
        #report-document .report-state-table td:first-child { white-space: normal; }
        .report-doc-chart { border: 1px solid var(--report-line); border-radius: 6px; margin: 12px 0; padding: 10px 12px; }
        .report-doc-chart figcaption strong { display: block; }
        .report-doc-chart-unit, .report-doc-chart-note { color: var(--report-muted); font-size: 12px; }
        #report-document .report-doc-chart-rows { list-style: none; padding: 0; margin: 8px 0 2px; }
        .report-doc-chart-rows li, .report-doc-chart-axis {
            display: grid; grid-template-columns: minmax(0, 1.25fr) minmax(52px, 2fr) 6ch;
            align-items: center; column-gap: 9px; min-height: 27px; font-size: 13px;
        }
        .report-doc-chart-track { display: block; background: var(--report-surface); height: 9px; border-radius: 2px; }
        .report-doc-chart-fill { display: block; height: 100%; width: var(--report-bar-size); background: var(--report-bar); border-radius: inherit; }
        .report-doc-chart-value { text-align: right; font-variant-numeric: tabular-nums; overflow-wrap: normal; }
        .report-doc-chart-axis span { grid-column: 2; display: flex; justify-content: space-between; color: var(--report-muted); font-size: 11px; border-top: 1px solid var(--report-line); padding-top: 2px; }
        .report-doc-box { border: 1px solid var(--report-alert-line); border-radius: 6px; background: var(--report-alert-bg); padding: 9px 12px; margin: 10px 0; }
        .report-doc-box ul,.report-doc-section ul { padding-left: 19px; margin: 8px 0; }
        .report-doc-proposal { border-left: 3px solid var(--report-bar); background: var(--report-surface); padding: 9px 12px; margin: 10px 0; }
        #report-document .report-doc-proposal h4 { margin-top: 0; }
        .report-doc-meta { font-size: 12px; color: var(--report-muted); }
        .report-doc-photograph { margin: 10px 0 15px; padding: 8px; border: 1px solid var(--report-line); border-radius: 6px; background: var(--report-surface); }
        .report-doc-photograph img { display: block; max-width: 100%; height: auto; max-height: 420px; object-fit: contain; }
        .report-doc-photograph figcaption { font-size: 12px; color: var(--report-muted); margin-top: 5px; }
        #report-document .report-doc-details { border-color: var(--report-line); border-radius: 6px; margin: 10px 0; }
        #report-document .report-doc-details > summary { cursor: pointer; font-weight: 650; color: var(--report-link); }
        @container report-window (min-width: 440px) {
            #report-document .report-doc-prose { text-align: justify; hyphens: auto; }
        }
        @container report-window (min-width: 720px) {
            #report-doc-kpis { grid-template-columns: repeat(auto-fit,minmax(135px,1fr)); }
        }
        @container report-window (max-width: 520px) {
            #report-doc-index ol { grid-template-columns: minmax(0,1fr); }
        }
        @container report-window (max-width: 400px) {
            #report-document .report-doc-section > h3 { font-size: 18px; }
            #report-doc-index { padding: 9px 10px; }
        }
    `;
    document.head.appendChild(style);
}

function reportStateTable(key, table) {
    if (!table || !Array.isArray(table.headers) || !Array.isArray(table.rows)) return '';
    const safeKey = reportDocKey(key);
    let html = `<h4>${reportStateEscape(table.title)}</h4>`;
    if (safeKey === 'voice' && (table.label || table.note)) html += `<p id="report-state-voice-label">${reportStateEscape(table.label || table.note)}</p>`;
    if (table.intro) html += `<p class="report-state-intro">${reportStateEscape(table.intro)}</p>`;
    html += `<div style="overflow:auto;"><table class="report-state-table" id="report-state-table-${safeKey}"><thead><tr>`
        + table.headers.map(head => `<th>${reportStateEscape(head)}</th>`).join('') + '</tr></thead><tbody>';
    for (const row of table.rows) {
        const cells = Array.isArray(row?.cells) ? row.cells : [];
        const token = reportStateToken(row?.color);
        const swatch = token ? `<span class="report-state-swatch" style="background:var(${token})"></span>` : '';
        html += (token ? `<tr data-token="${token}">` : '<tr>')
            + cells.map((cell, index) => `<td>${index === 0 ? swatch : ''}${reportDocMultiline(cell)}</td>`).join('') + '</tr>';
    }
    html += '</tbody></table></div>';
    if (safeKey !== 'voice' && table.note) html += `<p class="report-state-note">${reportStateEscape(table.note)}</p>`;
    return html;
}

// Camino antiguo: un informe con `state_summary` pero sin `document`.
function renderStateSummary(state) {
    if (!state || typeof state !== 'object') return '';
    ensureReportStateStyle();
    const version = Number.isFinite(Number(state.version)) ? Number(state.version) : '';
    const badge = state.badge ? `<span class="report-state-badge" id="report-state-badge">${reportStateEscape(state.badge)}</span>` : '';
    let html = `<section id="report-state-summary" data-version="${version}"><h3>01 · ${reportStateEscape(state.title || 'Resumen de estado')}${badge}</h3>`;
    const kpis = Array.isArray(state.kpis) ? state.kpis : [];
    if (kpis.length) {
        html += '<div class="report-state-kpis" id="report-state-kpis">' + kpis.map(kpi =>
            `<div class="report-state-kpi" data-kpi="${reportStateEscape(kpi?.key)}"><small>${reportStateEscape(kpi?.label)}</small>`
            + `<strong>${reportStateEscape(kpi?.value)}</strong><span>${reportStateEscape(kpi?.detail)}</span></div>`).join('') + '</div>';
    }
    const text = Array.isArray(state.text) ? state.text : [];
    if (text.length) html += '<div id="report-state-text">' + text.map(sentence => `<p>${reportStateEscape(sentence)}</p>`).join('') + '</div>';
    const method = Array.isArray(state.method) ? state.method : [];
    if (method.length) html += '<div id="report-state-method"><h4>Cómo se ha realizado la inspección</h4>' + method.map(item =>
        `<p><b>${reportStateEscape(item?.title)}.</b> ${reportStateEscape(item?.text)}</p>`).join('') + '</div>';
    const tables = state.tables && typeof state.tables === 'object' ? state.tables : {};
    for (const key of REPORT_STATE_TABLE_ORDER) html += reportStateTable(key, tables[key]);
    const criteria = Array.isArray(state.criteria) ? state.criteria : [];
    // El criterio se ve abierto: sin él, los porcentajes no se pueden interpretar.
    if (criteria.length) html += '<details id="report-state-criteria" open><summary>Criterio aplicado</summary><ul>'
        + criteria.map(item => `<li>${reportStateEscape(item)}</li>`).join('') + '</ul></details>';
    const notes = Array.isArray(state.notes) ? state.notes : [];
    if (notes.length) html += '<details id="report-state-notes"><summary>Salvedades del resumen</summary><ul>'
        + notes.map(item => `<li>${reportStateEscape(item)}</li>`).join('') + '</ul></details>';
    return html + '</section>';
}

// ── Documento común (informe_documento.py) ──
function reportDocTable(block) {
    if (!Array.isArray(block?.headers) || !Array.isArray(block?.rows)) return '';
    const key = reportDocKey(block.key);
    const caption = reportStateEscape(block.caption || block.title);
    let html = `<p class="report-doc-caption" id="report-doc-caption-${key}">${caption}</p>`;
    if (block.intro) html += `<p class="report-state-intro">${reportStateEscape(block.intro)}</p>`;
    let table = `<div class="report-doc-table-scroll" tabindex="0" role="region" aria-labelledby="report-doc-caption-${key}">`
        + `<table class="report-state-table" id="report-doc-table-${key}" aria-labelledby="report-doc-caption-${key}"><thead><tr>`
        + block.headers.map(head => `<th scope="col">${reportStateEscape(head)}</th>`).join('') + '</tr></thead><tbody>';
    for (const row of block.rows) {
        const cells = Array.isArray(row?.cells) ? row.cells : [];
        const token = reportStateToken(row?.color);
        const swatch = token ? `<span class="report-state-swatch" style="background:var(${token})" aria-hidden="true"></span>` : '';
        table += (token ? `<tr data-token="${token}">` : '<tr>')
            + cells.map((cell, index) => `<td>${index === 0 ? swatch : ''}${reportDocMultiline(cell)}</td>`).join('') + '</tr>';
    }
    table += '</tbody></table></div>';
    // El detalle largo (anexo A) va plegado: el cuerpo del informe se lee sin él.
    html += block.collapsed
        ? `<details class="report-doc-details" id="report-doc-details-${key}"><summary>${reportStateEscape(block.summary || 'Ver el detalle')}</summary>${table}</details>`
        : table;
    if (block.note) html += `<p class="report-state-note">${reportStateEscape(block.note)}</p>`;
    return html;
}

function reportDocChart(block) {
    if (!Array.isArray(block.items) || !block.items.length) return '';
    // Un dato inválido invalidaría también la escala y la comparación entre barras.
    if (block.items.some(item => !item || typeof item.label !== 'string'
        || !Number.isSafeInteger(item.value) || item.value < 0)) return '';
    const max = block.items.reduce((maximum, item) => Math.max(maximum, item.value), 0);
    const fmt = new Intl.NumberFormat('es-ES');
    const key = reportDocKey(block.key);
    const unit = block.unit ? `<span class="report-doc-chart-unit">${reportStateEscape(block.unit)}</span>` : '';
    const rows = block.items.map(({label, value}) => {
        const percent = max ? 100 * (value / max) : 0;
        return `<li data-value="${value}"><span>${reportStateEscape(label)}</span>`
            + `<span class="report-doc-chart-track" aria-hidden="true"><span class="report-doc-chart-fill" style="--report-bar-size:${percent}%"></span></span>`
            + `<strong class="report-doc-chart-value">${fmt.format(value)}</strong></li>`;
    }).join('');
    const scale = max ? `<div class="report-doc-chart-axis" aria-hidden="true"><span><b>0</b><b>${fmt.format(max)}</b></span></div>` : '';
    const note = block.note ? `<p class="report-doc-chart-note">${reportStateEscape(block.note)}</p>` : '';
    return `<figure class="report-doc-chart" data-chart="${key}" data-scale-max="${max}" aria-labelledby="report-doc-chart-${key}">`
        + `<figcaption id="report-doc-chart-${key}"><strong>${reportStateEscape(block.title)}</strong>${unit}</figcaption>`
        + `<ul class="report-doc-chart-rows" role="list">${rows}</ul>${scale}${note}</figure>`;
}

function reportPhotoUrl(block) {
    const value=block?.url, digest=block?.image_sha256;
    if (typeof value!=='string' || !value.startsWith('/api/detection-evidence-image?') || !/^[0-9a-f]{64}$/.test(digest||'')) return '';
    try {
        const url=new URL(value,'http://localhost');
        if (url.origin!=='http://localhost' || url.pathname!=='/api/detection-evidence-image' || url.hash) return '';
        const keys=['file','id','view','expected_image_sha256'];
        if ([...url.searchParams.keys()].length!==keys.length || keys.some(k=>url.searchParams.getAll(k).length!==1)) return '';
        const file=url.searchParams.get('file'), id=url.searchParams.get('id');
        if (!file || /[\\/\x00-\x1f]/.test(file) || !/^[A-Za-z0-9_.:-]{1,200}$/.test(id||'')) return '';
        if (url.searchParams.get('view')!=='frame' || url.searchParams.get('expected_image_sha256')!==digest) return '';
        return value;
    } catch (_) { return ''; }
}

function reportDocBlock(block) {
    if (!block || typeof block !== 'object') return '';
    switch (block.type) {
    case 'paragraph': {
        const lead = block.lead ? `<b>${reportStateEscape(block.lead)}</b> ` : '';
        const className = block.style === 'intro' ? 'report-doc-prose report-doc-intro' : 'report-doc-prose';
        return `<p class="${className}">${lead}${reportStateEscape(block.text)}</p>`;
    }
    case 'heading':
        return `<h4>${reportStateEscape(block.text)}</h4>`;
    case 'label':
        return `<p id="report-doc-voice-label">${reportStateEscape(block.text)}</p>`;
    case 'list': {
        const items = Array.isArray(block.items) ? block.items : [];
        return (block.title ? `<h4>${reportStateEscape(block.title)}</h4>` : '')
            + '<ul>' + items.map(item => `<li>${reportStateEscape(item)}</li>`).join('') + '</ul>';
    }
    case 'box': {
        const items = Array.isArray(block.items) ? block.items : [];
        return `<div class="report-doc-box" id="report-doc-criteria"><b>${reportStateEscape(block.title)}</b><ul>`
            + items.map(item => `<li>${reportStateEscape(item)}</li>`).join('') + '</ul></div>';
    }
    case 'table':
        return reportDocTable(block);
    case 'bar_chart':
        return reportDocChart(block);
    case 'proposal': {
        const meta = Array.isArray(block.meta) ? block.meta : [];
        const fields = Array.isArray(block.fields) ? block.fields : [];
        return `<div class="report-doc-proposal" data-id="${reportStateEscape(block.id)}"><h4>${reportStateEscape(block.title)}</h4>`
            + meta.map(item => `<p class="report-doc-meta">${reportStateEscape(item)}</p>`).join('')
            + fields.map(field => `<p class="report-doc-prose"><b>${reportStateEscape(Array.isArray(field) ? field[0] : '')}.</b> ${reportStateEscape(Array.isArray(field) ? field[1] : '')}</p>`).join('')
            + `<p class="report-doc-meta">${reportStateEscape(block.trace)}</p></div>`;
    }
    case 'photograph': {
        const url=reportPhotoUrl(block);
        if (!url) return '<p class="report-doc-meta">Fotografía de apoyo no disponible.</p>';
        return `<figure class="report-doc-photograph" data-photo-id="${reportStateEscape(block.photo_id)}">`
            + `<img src="${reportStateEscape(url)}" alt="Fotografía de evidencia" loading="lazy" `
            + `onerror="this.onerror=null;this.hidden=true;this.style.display='none';this.nextElementSibling.hidden=false">`
            + '<p class="report-doc-meta" hidden>No se pudo cargar la fotografía de apoyo.</p>'
            + `<figcaption>${reportStateEscape(block.caption)}</figcaption></figure>`;
    }
    default:
        return '';
    }
}

function navigateReportSection(event) {
    const link = event.target.closest('a');
    if (!link) return;
    const heading = document.getElementById(link.hash.slice(1))?.querySelector('h3');
    if (!heading) return;
    event.preventDefault();
    heading.focus({preventScroll: true});
    heading.scrollIntoView({block: 'start', inline: 'nearest'});
}

function renderReportDocument(report) {
    const doc = report && typeof report.document === 'object' && report.document ? report.document : null;
    if (!doc) return '';
    ensureReportStateStyle();
    const cover = doc.cover && typeof doc.cover === 'object' ? doc.cover : {};
    const version = Number.isFinite(Number(doc.version)) ? Number(doc.version) : '';
    let html = `<article class="technical-report" id="report-document" data-version="${version}" lang="es" aria-labelledby="report-doc-title"><header id="report-doc-cover">`
        + '<div class="report-brand">ALVAC · PLATAFORMA VIAL</div>'
        + `<h2 id="report-doc-title">${reportStateEscape(cover.title || 'Informe técnico')}</h2>`;
    if (cover.subtitle) html += `<p class="report-doc-subtitle">${reportStateEscape(cover.subtitle)}</p>`;
    const lines = Array.isArray(cover.lines) ? cover.lines : [];
    if (lines.length) html += '<ul class="report-doc-lines" role="list">' + lines.map(line => `<li>${reportStateEscape(line)}</li>`).join('') + '</ul>';
    if (cover.badge) html += `<p class="report-state-badge" id="report-doc-badge">${reportStateEscape(cover.badge)}</p>`;
    const highlights = Array.isArray(cover.highlights) ? cover.highlights : [];
    if (highlights.length) {
        html += '<dl class="report-doc-highlights">' + highlights.map(item =>
            `<div><dt>${reportStateEscape(item?.label)}</dt><dd>${reportStateEscape(item?.text)}</dd></div>`).join('') + '</dl>';
    }
    const kpis = Array.isArray(cover.kpis) ? cover.kpis : [];
    if (kpis.length) {
        html += '<div class="report-state-kpis" id="report-doc-kpis">' + kpis.map(kpi =>
            `<div class="report-state-kpi report-doc-kpi" data-kpi="${reportStateEscape(kpi?.key)}"><small>${reportStateEscape(kpi?.label)}</small>`
            + `<strong>${reportStateEscape(kpi?.value)}</strong><span>${reportStateEscape(kpi?.detail)}</span></div>`).join('') + '</div>';
    }
    if (cover.intro) html += `<p class="report-doc-prose report-doc-scope">${reportStateEscape(cover.intro)}</p>`;
    html += '</header>';
    const sections = (Array.isArray(doc.sections) ? doc.sections : []).map((section, index) => ({
        section,
        key: reportDocKey(section?.key) || `apartado-${index + 1}`,
        label: (section?.number ? `<span class="report-doc-number">${reportStateEscape(section.number)}</span> ` : '')
            + `<span>${reportStateEscape(section?.title)}</span>`,
    }));
    if (sections.length) {
        html += '<nav id="report-doc-index" aria-labelledby="report-doc-index-title" '
            + `onclick="if (typeof navigateReportSection === 'function') navigateReportSection(event)"><h3 id="report-doc-index-title">Índice</h3><ol role="list">`
            + sections.map(({key, label}) => `<li><a href="#report-section-${key}">${label}</a></li>`).join('') + '</ol></nav>';
    }
    for (const {section, key, label} of sections) {
        const badge = section?.badge ? `<p class="report-state-badge">${reportStateEscape(section.badge)}</p>` : '';
        html += `<section class="report-doc-section" id="report-section-${key}" data-section="${key}" aria-labelledby="report-doc-heading-${key}">`
            + `<h3 id="report-doc-heading-${key}" tabindex="-1">${label}</h3>${badge}`
            + (Array.isArray(section?.blocks) ? section.blocks.map(reportDocBlock).join('') : '') + '</section>';
    }
    return html + '</article>';
}

async function exportReportInstructions(copy) {
    const state = REPORT_STATE;
    const variant = document.getElementById('report-variant').value;
    if (!state?.context?.file || !state.report_id || !state.text || !reportContextMatchesCurrent(state)
        || (state.variant || 'tecnico') !== variant) {
        showToast('Genera la variante seleccionada para este vídeo antes de preparar las instrucciones.', 4000);
        return;
    }
    const instructions = document.getElementById('report-instructions');
    if (!instructions.value.trim()) {
        showToast('Escribe las instrucciones de redacción.', 3500);
        instructions.focus();
        return;
    }
    const text = [
        'Usa únicamente las evidencias del informe de referencia. Conserva cifras, unidades, fuentes y salvedades.',
        'Distingue detecciones automáticas, comprobaciones humanas y propuestas pendientes de inspección.',
        'Indica cuándo falta un dato. Cita el tramo, instante o referencia de evidencia que figure en el informe.',
        '\nInstrucciones de redacción', instructions.value.trim(),
        '\nInforme de referencia · ' + state.report_id, state.text,
    ].join('\n');
    if (copy) {
        try {
            await navigator.clipboard.writeText(text);
            showToast('Instrucciones e informe copiados.', 3000);
        } catch (_) {
            showToast('El portapapeles no está disponible. Usa la descarga en TXT.', 4000);
        }
        return;
    }
    const url = URL.createObjectURL(new Blob([text], {type:'text/plain;charset=utf-8'}));
    const link = document.createElement('a');
    link.href = url;
    const name = state.context.file.replace(/\.[^.]+$/, '').replace(/[<>:"/\\|?*]/g, '_');
    link.download = `${name}_instrucciones_${variant}.txt`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}
