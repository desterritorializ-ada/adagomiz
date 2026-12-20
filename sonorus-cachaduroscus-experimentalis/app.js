// ============================================================
//  App instalable + pantalla completa (sala y foro)
// ============================================================

const ua = navigator.userAgent;
export const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
export const isIPhone = /iPhone|iPod/.test(ua);
export const isStandalone = () =>
  matchMedia("(display-mode: standalone)").matches || matchMedia("(display-mode: fullscreen)").matches || navigator.standalone === true;

// ---------- pantalla completa ----------
const fsEl = () => document.fullscreenElement || document.webkitFullscreenElement;
export const canFullscreen = () => !!(document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen);

export async function enterFullscreen() {
  const el = document.documentElement;
  try {
    if (el.requestFullscreen) await el.requestFullscreen({ navigationUI: "hide" });
    else if (el.webkitRequestFullscreen) el.webkitRequestFullscreen();
    else return false;
    return true;
  } catch { return false; }
}
export function exitFullscreen() {
  if (document.exitFullscreen) document.exitFullscreen().catch(() => {});
  else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
}
export const isFullscreen = () => !!fsEl();

// ---------- instalación ----------
let deferredPrompt = null;
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredPrompt = e;
  document.dispatchEvent(new Event("sonorus:installable"));
});
window.addEventListener("appinstalled", () => { deferredPrompt = null; document.dispatchEvent(new Event("sonorus:installed")); });

function installDialog() {
  let d = document.getElementById("dlg-install");
  if (d) return d;
  d = document.createElement("dialog");
  d.id = "dlg-install";
  d.className = "dlg";
  const share = `<svg viewBox="0 0 24 24" style="width:18px;height:18px;vertical-align:-3px"><path d="M12 3v12M8 7l4-4 4 4"/><path d="M6 11v9h12v-9"/></svg>`;
  const isMacSafari = !isIOS && /Macintosh/.test(ua) && /Safari/.test(ua) && !/Chrome|Chromium|Edg|Firefox/.test(ua);
  d.innerHTML = isIOS
    ? `<form method="dialog"><h3>instalar la app</h3>
        <p class="hint">En ${isIPhone ? "iPhone" : "iPad"} se instala desde <b>Safari</b>:</p>
        <ol class="steps">
          <li>Tocá los <b>tres puntos •••</b> al lado de la barra de direcciones y elegí <b>Compartir</b> ${share}.
            <br><span class="hint">(En versiones anteriores a iOS 26, el botón Compartir ${share} está ${isIPhone ? "abajo, en el centro" : "arriba, a la derecha"}.)</span></li>
          <li>Bajá en la lista y tocá <b>Agregar a inicio</b>.</li>
          <li>Dejá activado <b>Abrir como app web</b> y tocá <b>Agregar</b>.</li>
          <li>Abrí <b>Sonorus</b> desde el ícono: sin barra de búsqueda ni pestañas.</li>
        </ol>
        <p class="hint">La primera vez que entres a la sala desde la app, aceptá el permiso de cámara y micrófono.</p>
        <button class="btn primary small">entendido</button></form>`
    : isMacSafari
    ? `<form method="dialog"><h3>instalar la app</h3>
        <ol class="steps">
          <li>En la barra de menú de Safari: <b>Archivo → Agregar al Dock…</b> y después <b>Agregar</b>.</li>
          <li>Abrí <b>Sonorus</b> desde el Dock.</li>
          <li>Para la cámara y el micrófono: con la app abierta, en la barra de menú tocá <b>Sonorus → Ajustes → Privacidad</b> y permití <b>Cámara</b> y <b>Micrófono</b>.</li>
        </ol>
        <button class="btn primary small">entendido</button></form>`
    : `<form method="dialog"><h3>instalar la app</h3>
        <ol class="steps">
          <li>Abrí el menú del navegador <b>⋮</b> (arriba a la derecha).</li>
          <li>Elegí <b>Instalar app</b> o <b>Agregar a pantalla principal</b>.</li>
          <li>Abrí <b>Sonorus</b> desde el ícono: se abre a pantalla completa.</li>
        </ol>
        <button class="btn primary small">entendido</button></form>`;
  document.body.append(d);
  return d;
}

export async function install() {
  if (deferredPrompt) {
    deferredPrompt.prompt();
    await deferredPrompt.userChoice.catch(() => {});
    deferredPrompt = null;
    return;
  }
  installDialog().showModal();
}

// Explica cómo tener pantalla completa donde el navegador no la permite (iPhone)
export function fullscreenHelp() { installDialog().showModal(); }

// ---------- arranque ----------
export function setupApp({ installButtons = [], fullscreenButtons = [], onFullscreenChange } = {}) {
  if ("serviceWorker" in navigator) {
    const base = new URL(".", import.meta.url);
    navigator.serviceWorker.register(new URL("sw.js", base), { scope: base.pathname }).catch(() => {});
  }
  const refresh = () => {
    const standalone = isStandalone();
    installButtons.forEach((b) => b && b.classList.toggle("hidden", standalone));
    // Ya instalada en iPhone no hay barras del navegador: el botón sobra
    fullscreenButtons.forEach((b) => b && b.classList.toggle("hidden", standalone && !canFullscreen()));
    fullscreenButtons.forEach((b) => b && b.classList.toggle("on", isFullscreen()));
  };
  installButtons.forEach((b) => b && b.addEventListener("click", install));
  fullscreenButtons.forEach((b) => b && b.addEventListener("click", async () => {
    if (isFullscreen()) { exitFullscreen(); return; }
    const ok = await enterFullscreen();
    if (!ok && !isStandalone()) fullscreenHelp();
    onFullscreenChange?.(ok);
  }));
  ["fullscreenchange", "webkitfullscreenchange"].forEach((ev) => document.addEventListener(ev, () => {
    refresh(); onFullscreenChange?.(isFullscreen());
  }));
  matchMedia("(display-mode: standalone)").addEventListener?.("change", refresh);
  document.addEventListener("sonorus:installed", refresh);
  refresh();
}
