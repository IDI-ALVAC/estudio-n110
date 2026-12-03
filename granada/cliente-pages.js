// Mantiene las nuevas ventanas y los enlaces dentro del directorio de este estudio.
(() => {
    const root = new URL('./', document.currentScript.src);
    window.PVURL = function (value) {
        if (!value || typeof value !== 'string' || value.startsWith('#')) return value;
        const url = new URL(value, document.baseURI);
        if (url.protocol !== root.protocol || url.origin !== root.origin || url.pathname.startsWith(root.pathname)) return value;
        return root.pathname + url.pathname.slice(1) + url.search + url.hash;
    };
    const open = window.open;
    window.open = function (url, ...args) { return open.call(this, window.PVURL(url), ...args); };
    document.addEventListener('click', event => {
        const a = event.target.closest?.('a[href]');
        if (a) a.href = window.PVURL(a.href);
    }, true);
    const NativeWorker = window.Worker;
    if (NativeWorker) window.Worker = class extends NativeWorker {
        constructor(url, options) { super(window.PVURL(String(url)), options); }
    };
})();
