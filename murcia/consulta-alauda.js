function setAlaudaResults(name) {
    const button = document.getElementById('study-alauda-open');
    const panel = document.getElementById('study-alauda-panel');
    const frame = document.getElementById('study-alauda-frame');
    if (panel.open) panel.close();
    frame.removeAttribute('src');
    const road = name?.replace(/\.m4v$/, '');
    button.hidden = !(APP_STATE.providerStudyName === name && ['M-612', 'N-630'].includes(road));
    button.onclick = button.hidden ? null : () => {
        const path = '/consulta-alauda/Resultados-' + road + '.html';
        if (frame.getAttribute('src') !== path) frame.src = path;
        panel.showModal();
    };
}
window.addEventListener('message', event => {
    const frame = document.getElementById('study-alauda-frame');
    if (event.origin !== location.origin || event.source !== frame?.contentWindow) return;
    const data = event.data;
    if (data?.tipo !== 'alauda-fotograma' || VIDEO.currentName !== APP_STATE.providerStudyName
        || VIDEO.currentName !== data.carretera + '.m4v' || !Number.isInteger(data.fotograma)) return;
    const point = VIDEO.points[data.fotograma];
    if (!point || !Number.isFinite(point.t)) return;
    VIDEO.el.pause();
    if (seekStudyVideo(point.t)) {
        document.getElementById('study-alauda-panel').close();
        toggleStudyVideo(true);
    }
});
