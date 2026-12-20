// ============================================================
//  Sonorus Cachaduroscus Experimentalis — sala (versión VDO.Ninja)
// ============================================================
import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";
import { CONFIG } from "./config.js";
import { setupApp, enterFullscreen, exitFullscreen, isFullscreen, isStandalone } from "./app.js";

const API = `${CONFIG.SUPABASE_URL}/functions/v1/sala`;
const supa = createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY);
// El modo anfitriona se recuerda en este dispositivo (así funciona también desde la app instalada)
const IS_ADMIN = (() => {
  const q = new URLSearchParams(location.search);
  try {
    if (q.has("admin")) localStorage.setItem("sce:admin", "1");
    return q.has("admin") || localStorage.getItem("sce:admin") === "1";
  } catch { return q.has("admin"); }
})();
const THEME_URL = new URL("vdo-tema.css", location.href).href;

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const store = {
  get(k, d) { try { const v = localStorage.getItem("sce:" + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem("sce:" + k, JSON.stringify(v)); } catch { /* sin storage */ } },
};

const state = {
  name: store.get("name", ""), password: "", lobbyId: sessionStorage.getItem("sce:lobby"),
  vdo: null, settings: null,
  micId: store.get("micId", ""), camId: store.get("camId", ""), micLabel: "", camLabel: "",
  micOn: true, camOn: true,
  adminView: store.get("adminView", "sala"),
  ns: store.get("ns", "estandar") === "apagada" ? "apagada" : "estandar", vq: store.get("vq", "normal"), layout: store.get("layout", "grilla"),
  lastUrl: "", inRoom: false,
  chatLast: 0, chatIds: new Set(), pendingFile: null, lobbySeen: new Set(),
  timers: {}, preview: null, previewMeterStop: null,
};

if (IS_ADMIN) document.body.classList.add("is-admin");
document.title = (CONFIG.TITULO || "Sonorus Cachaduroscus Experimentalis") + " — sala";

// ---------------- utilidades ----------------

async function api(action, data = {}) {
  const body = { action, ...data };
  if (IS_ADMIN && state.password) { body.password = state.password; body.name = state.name; }
  else if (state.lobbyId) body.lobbyId = state.lobbyId;
  const r = await fetch(API, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: CONFIG.SUPABASE_ANON_KEY,
      Authorization: `Bearer ${CONFIG.SUPABASE_ANON_KEY}`,
    },
    body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({ error: "Respuesta inválida del servidor" }));
  if (!r.ok) { const e = new Error(j.error || "Error de conexión"); e.status = r.status; throw e; }
  return j;
}

let toastT;
function toast(msg, ms = 3800) {
  const t = $("#toast");
  t.textContent = msg; t.classList.add("show");
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove("show"), ms);
}
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const linkify = (s) => esc(s).replace(/\bhttps?:\/\/[^\s<]+[^\s<.,;:!?)\]'"]/g, (u) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`);
const MOBILE_Q = matchMedia("(max-width: 860px), (max-height: 540px) and (pointer: coarse)");
const isMobile = () => MOBILE_Q.matches;
function show(id) { for (const s of ["umbral", "espera", "fin", "sala"]) $("#" + s).classList.toggle("hidden", s !== id); }
function every(name, ms, fn) { clearInterval(state.timers[name]); fn(); state.timers[name] = setInterval(fn, ms); }
function stopTimers() { Object.values(state.timers).forEach(clearInterval); state.timers = {}; }

function beep() {
  try {
    const ctx = new AudioContext(), o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.value = 880;
    g.gain.setValueAtTime(0.0001, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.15, ctx.currentTime + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.6);
    o.connect(g).connect(ctx.destination); o.start(); o.stop(ctx.currentTime + 0.65);
    o.onended = () => ctx.close();
  } catch { /* sin audio */ }
}

// ---------------- UMBRAL ----------------

function meter(track, el) {
  if (!track) { el.style.width = "0"; return () => {}; }
  const ctx = new AudioContext();
  const an = ctx.createAnalyser(); an.fftSize = 512;
  ctx.createMediaStreamSource(new MediaStream([track])).connect(an);
  const buf = new Float32Array(an.fftSize);
  let raf;
  const loop = () => {
    an.getFloatTimeDomainData(buf);
    let peak = 0; for (const v of buf) peak = Math.max(peak, Math.abs(v));
    el.style.width = Math.max(0, Math.min(100, (20 * Math.log10(peak || 1e-6) + 60) / 60 * 100)) + "%";
    raf = requestAnimationFrame(loop);
  };
  loop();
  return () => { cancelAnimationFrame(raf); ctx.close(); el.style.width = "0"; };
}

function fillSelect(sel, list, current, emptyLabel) {
  sel.innerHTML = "";
  if (!list.length) { sel.append(new Option(emptyLabel, "")); return; }
  list.forEach((d, i) => sel.append(new Option(d.label || `${emptyLabel} ${i + 1}`, d.deviceId)));
  if (current && list.some((d) => d.deviceId === current)) sel.value = current;
}

async function startPreview() {
  stopPreview();
  const wantCam = $("#pre-cam-on").checked;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { deviceId: state.micId ? { exact: state.micId } : undefined },
      video: wantCam ? { deviceId: state.camId ? { exact: state.camId } : undefined } : false,
    });
    state.preview = stream;
    $("#preview-video").srcObject = wantCam ? stream : null;
    $("#preview-empty").classList.toggle("hidden", wantCam && stream.getVideoTracks().length > 0);
    state.previewMeterStop = meter(stream.getAudioTracks()[0], $("#preview-meter"));
    $("#join-err").textContent = "";
  } catch (e) {
    console.warn(e);
    const mac = /Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints === 0;
    $("#join-err").textContent = isStandalone() && mac
      ? "La app no tiene permiso de cámara y micrófono. En la barra de menú: Sonorus → Ajustes → Privacidad, permití Cámara y Micrófono y volvé a abrir la app. (Si la instalaste con Chrome: ícono de candado o de ajustes en la barra de la app → Cámara y Micrófono → Permitir.)"
      : "No pude acceder al micrófono o la cámara. Revisá los permisos del navegador.";
  }
  const devs = await navigator.mediaDevices.enumerateDevices();
  fillSelect($("#pre-mic"), devs.filter((d) => d.kind === "audioinput"), state.micId, "micrófono");
  fillSelect($("#pre-cam"), devs.filter((d) => d.kind === "videoinput"), state.camId, "cámara");
}
function stopPreview() {
  state.previewMeterStop?.(); state.previewMeterStop = null;
  state.preview?.getTracks().forEach((t) => t.stop()); state.preview = null;
}

function initUmbral() {
  $("#name").value = state.name;
  $("#join-btn").textContent = IS_ADMIN ? "entrar como anfitriona" : "pedir entrada";
  if (IS_ADMIN) $("#password").required = true;
  $("#pre-mic").addEventListener("change", (e) => { state.micId = e.target.value; store.set("micId", state.micId); startPreview(); });
  $("#pre-cam").addEventListener("change", (e) => { state.camId = e.target.value; store.set("camId", state.camId); startPreview(); });
  $("#pre-cam-on").addEventListener("change", startPreview);
  $("#join-form").addEventListener("submit", onJoin);
  $("#cancel-wait").addEventListener("click", () => { stopTimers(); sessionStorage.removeItem("sce:lobby"); state.lobbyId = null; show("umbral"); startPreview(); });
  $("#rejoin").addEventListener("click", () => location.reload());
  if (!navigator.mediaDevices?.getUserMedia) {
    $("#join-err").textContent = "Este navegador no permite audio/video. Probá con Chrome, Edge, Firefox o Safari actualizados.";
    return;
  }
  startPreview();
}

async function onJoin(e) {
  e.preventDefault();
  state.name = $("#name").value.trim();
  if (!state.name) return;
  store.set("name", state.name);
  state.micOn = $("#pre-mic-on").checked;
  state.camOn = $("#pre-cam-on").checked;
  // VDO.Ninja busca los dispositivos por nombre. En celulares los nombres cambian
  // según el navegador, así que ahí dejamos que use la cámara y el micrófono por defecto.
  const mobile = matchMedia("(pointer: coarse)").matches;
  const label = (sel) => { const o = $(sel).selectedOptions[0]; return o && o.value && !mobile ? o.text.replace(/,/g, " ") : ""; };
  state.micLabel = label("#pre-mic");
  state.camLabel = label("#pre-cam");
  const btn = $("#join-btn");
  btn.disabled = true; $("#join-err").textContent = "";
  try {
    if (IS_ADMIN) {
      state.password = $("#password").value;
      const r = await api("admin_login");
      enterRoom(r);
    } else {
      const r = await api("guest_request", { name: state.name });
      state.lobbyId = r.id;
      sessionStorage.setItem("sce:lobby", r.id);
      waitForApproval();
    }
  } catch (err) {
    $("#join-err").textContent = err.message;
    show("umbral");
  } finally { btn.disabled = false; }
}

function waitForApproval() {
  let shown = false;
  every("wait", 2500, async () => {
    try {
      const r = await api("guest_status", { id: state.lobbyId, withRoom: true });
      if (r.status === "approved") {
        clearInterval(state.timers.wait);
        enterRoom(r);
      } else if (r.status === "rejected") {
        endWith("no se pudo entrar a la sala esta vez");
      } else if (r.status === "expired") {
        clearInterval(state.timers.wait);
        const again = await api("guest_request", { name: state.name });
        state.lobbyId = again.id; sessionStorage.setItem("sce:lobby", again.id);
        waitForApproval();
      } else if (!shown) { show("espera"); shown = true; }
    } catch (err) {
      if (err.status === 404) endWith("tu pedido de entrada ya no existe");
      else console.warn(err);
    }
  });
}

// ---------------- SALA ----------------

function enterRoom(r) {
  stopPreview();
  state.vdo = { host: r.host, room: r.room, roomPassword: r.roomPassword };
  state.settings = r.settings;
  state.inRoom = true;
  show("sala");
  if (isMobile()) $("#sala").classList.add("panel-closed");
  applySettingsUI();
  // darle un instante al navegador para soltar la cámara de la vista previa (en celulares tarda)
  setTimeout(() => applyIframe(true), 900);
  every("chat", 2500, pollChat);
  if (IS_ADMIN) every("lobby", 3000, pollLobby);
  else every("status", 5000, pollStatus);
}

function endWith(msg) {
  stopTimers();
  state.inRoom = false;
  clearInterval(live.refresher); live.ready = false; $("#vdo").onload = null;
  try { $("#vdo").contentWindow?.postMessage({ hangup: true }, "*"); } catch { /* */ }
  $("#vdo").src = "about:blank";
  state.lastUrl = "";
  stopPreview();
  if (/sacó|no se pudo/.test(msg)) { sessionStorage.removeItem("sce:lobby"); state.lobbyId = null; }
  $("#fin-msg").textContent = msg;
  show("fin");
}

// ---------------- VDO.Ninja: carga y cambios en vivo ----------------
// Solo se recarga la sala cuando cambia algo que VDO.Ninja no puede cambiar en vivo
// (entrar/salir de la sala de control, o la vista "solo la anfitriona").
// La vista, la calidad de video, el modo de audio y la supresión de ruido se aplican al instante.

const asDirector = () => IS_ADMIN && state.adminView === "control";
const effectiveLayout = () => (IS_ADMIN ? state.layout : (state.settings.layout || state.layout));

function buildUrl() {
  const s = state.settings, v = state.vdo;
  const parts = [];
  const add = (k, val) => parts.push(val === undefined ? k : `${k}=${encodeURIComponent(val)}`);
  const director = asDirector();

  if (director) add("director", v.room); else add("room", v.room);
  add("password", v.roomPassword);
  add("label", state.name);
  if (IS_ADMIN) add("push", hostStreamId());
  add("darkmode"); add("transparent"); add("hideheader"); add("ln", "es");
  add("css", THEME_URL);
  add("iframetarget", location.origin);
  add("chat", "0");          // el chat es el del panel (guarda historial y archivos)
  add("nofileshare");
  add("sss", "1");           // audio de pantalla compartida en estéreo y alta calidad
  add("stereo", "1");        // estéreo habilitado para todas las personas (así el modo música se activa en vivo)

  if (!director) {
    add("webcam"); add("ssb"); add("autostart");
    if (!IS_ADMIN) add("hands");
    const camAllowed = (IS_ADMIN || s.allowCamera) && state.vq !== "audio";
    add("vd", state.camOn && camAllowed ? (state.camLabel || "1") : "0");
    add("ad", state.micLabel || "1");
    if (!state.micOn) add("mute");
  }

  // procesamiento del micrófono al entrar (después se cambia en vivo)
  const music = s.audioMode === "musica";
  add("aec", music ? "0" : "1");
  add("agc", music ? "0" : "1");
  add("denoise", music || state.ns === "apagada" ? "0" : "1");
  add("audiobitrate", String(music ? (s.musBitrate || 192) : 64));

  if (!director) {
    const layout = effectiveLayout();
    if (layout === "anfitriona" && !IS_ADMIN) add("showonly", hostStreamId());  // se sigue escuchando a todas
    if (layout === "orador") add("activespeaker", "1");
    if (layout === "hablan") add("activespeaker", "2");
  }
  return v.host + (v.host.includes("?") ? "&" : "?") + parts.join("&");
}

// identificador fijo del video de la anfitriona (para la vista "solo la anfitriona")
function hostStreamId() {
  return (state.vdo.room.replace(/\W/g, "") + "_anfitriona").slice(-48);
}

// lo que obliga a recargar
function reloadKey() {
  return JSON.stringify({
    director: asDirector(), room: state.vdo.room,
    soloAnfitriona: !IS_ADMIN && effectiveLayout() === "anfitriona",
  });
}

// lo que se aplica en vivo
function desiredLive() {
  const s = state.settings, layout = effectiveLayout();
  return {
    speaker: asDirector() || layout === "anfitriona" ? null : (layout === "orador" ? 1 : layout === "hablan" ? 2 : false),
    vq: state.vq,
    camAllowed: IS_ADMIN || s.allowCamera,
    music: s.audioMode === "musica",
    ns: state.ns,
    abr: s.audioMode === "musica" ? (s.musBitrate || 192) : 64,
  };
}

const live = { ready: false, applied: null, key: "", refresher: null };

function sendVdo(msg) {
  const f = $("#vdo");
  if (!state.vdo || !f.contentWindow) return;
  f.contentWindow.postMessage(msg, new URL(state.vdo.host).origin);
}

// Vuelve a pedir el micrófono a VDO.Ninja con otro procesamiento, sin cortar la conexión
function setMicProcessing(c) {
  const code = `(function(c){try{
    var t=session.streamSrc&&session.streamSrc.getAudioTracks()[0]; if(!t) return;
    ["echoCancellation","noiseSuppression","autoGainControl"].forEach(function(k){ if(k in c) session[k]=c[k]; });
    var nc=Object.assign({}, t.getSettings?t.getSettings():{}, c);
    enumerateDevices().then(function(devices){
      var tr=session.streamSrc.getAudioTracks(); var mics=getRemoteMicrophoneTracks(devices,tr);
      if(mics){ var id=Object.keys(mics).find(function(i){return mics[i]===t}); if(id) nc.deviceId=id; }
      activatedPreview=false; gotDevices2(devices,mics);
      grabAudio("#audioSource3",null,{audio:nc,video:false},false,saveAudioResult,true,mics);
    });
  }catch(e){console.warn("sonorus audio",e)}})(${JSON.stringify(c)})`;
  sendVdo({ function: "eval", value: code });
}

function applyLive(force = false) {
  if (!live.ready) return;
  const d = desiredLive(), a = live.applied || {};

  if (d.speaker !== null && (force || d.speaker !== a.speaker)) sendVdo({ action: "activeSpeaker", value: d.speaker });

  if (force || d.vq !== a.vq) {
    if (d.vq === "normal") sendVdo({ bitrate: -1, lock: false });
    if (d.vq === "liviano") sendVdo({ bitrate: 300, lock: true });
    if (d.vq === "audio") { sendVdo({ bitrate: 0, lock: true }); sendVdo({ camera: false }); }
    if (a.vq === "audio" && d.vq !== "audio" && state.camOn && d.camAllowed) sendVdo({ camera: true });
  }
  if (!d.camAllowed && (force || a.camAllowed)) sendVdo({ camera: false });

  // micrófono: solo si cambió el procesamiento (en la carga ya viene bien desde el enlace)
  if (a.music !== undefined && (d.music !== a.music || (!d.music && d.ns !== a.ns))) {
    setMicProcessing(d.music
      ? { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 2 }
      : { echoCancellation: true, noiseSuppression: d.ns !== "apagada", autoGainControl: true, channelCount: 1 });
  }
  if (force || d.abr !== a.abr) sendVdo({ audiobitrate: d.abr, lock: true });

  live.applied = d;
}

function applyIframe(first = false) {
  const key = reloadKey();
  if (!first && key === live.key) { applyLive(); return; }
  live.key = key;
  live.ready = false;
  live.applied = { ...desiredLive(), vq: "normal" };  // lo que ya trae el enlace
  const url = buildUrl();
  state.lastUrl = url;
  if (!first) {
    $("#reconnect").classList.remove("hidden");
    setTimeout(() => $("#reconnect").classList.add("hidden"), 3500);
  }
  const f = $("#vdo");
  f.onload = () => setTimeout(() => { live.ready = true; applyLive(true); }, 3000);
  f.src = url;
  // quienes entran después también reciben la calidad elegida
  clearInterval(live.refresher);
  live.refresher = setInterval(() => {
    if (!live.ready || !live.applied) return;
    const d = live.applied;
    if (d.vq !== "normal") sendVdo({ bitrate: d.vq === "audio" ? 0 : 300, lock: true });
    sendVdo({ audiobitrate: d.abr, lock: true });
  }, 12000);
}

function applySettingsUI() {
  const s = state.settings;
  const music = s.audioMode === "musica";
  $("#mode-badge").textContent = music ? `♪ música · ${s.musBitrate} kbps` : "voz";
  $("#mode-badge").classList.toggle("music", music);
  $("#ns-wrap").classList.toggle("hidden", music);
  $("#ns").value = state.ns;
  $("#vq").value = state.vq;
  const forced = !!s.layout;
  $("#forced-badge").classList.toggle("hidden", !forced);
  $("#forced-badge").textContent = s.layout === "anfitriona" ? "solo la anfitriona" : "vista fijada";
  const control = IS_ADMIN && state.adminView === "control";
  $("#layout-seg").classList.toggle("locked", (forced && !IS_ADMIN) || control);
  const shown = !IS_ADMIN && s.layout && s.layout !== "anfitriona" ? s.layout : state.layout;
  if (IS_ADMIN) {
    $$("#view-seg button").forEach((b) => b.classList.toggle("on", b.dataset.view === state.adminView));
    $("#forced-badge").classList.add("hidden");
  }
  $$("#layout-seg button").forEach((b) => b.classList.toggle("on", b.dataset.layout === shown));
  $(".attach").style.opacity = s.allowChatFiles || IS_ADMIN ? "" : ".35";
  if (IS_ADMIN) fillAdminSettings();
}

async function pollStatus() {
  try {
    const r = await api("guest_status", { id: state.lobbyId });
    if (r.status === "rejected") return endWith("la anfitriona te sacó de la sala");
    if (r.status !== "approved") return endWith("tu acceso a la sala venció");
    const prev = state.settings;
    if (JSON.stringify(prev) !== JSON.stringify(r.settings)) {
      state.settings = r.settings;
      if (prev.audioMode !== r.settings.audioMode) {
        toast(r.settings.audioMode === "musica" ? "La sala pasó a modo música / jam: usá auriculares" : "La sala volvió a modo voz", 6000);
      }
      applySettingsUI();
      applyIframe();
    }
  } catch (e) { if (e.status === 404) endWith("tu acceso a la sala venció"); }
}

function initRoomControls() {
  $$("#layout-seg button").forEach((b) => b.addEventListener("click", () => {
    if (IS_ADMIN && state.adminView === "control") return toast("En la sala de control ves a todas las personas. Pasá a “sala” para elegir cómo verlas.");
    if (!IS_ADMIN && state.settings.layout) return toast("La anfitriona fijó la vista para todas las personas");
    state.layout = b.dataset.layout; store.set("layout", state.layout);
    applySettingsUI(); applyIframe();
  }));
  $$("#view-seg button").forEach((b) => b.addEventListener("click", () => {
    if (state.adminView === b.dataset.view) return;
    state.adminView = b.dataset.view; store.set("adminView", state.adminView);
    applySettingsUI(); applyIframe();
    toast(state.adminView === "control"
      ? "Sala de control: silenciar, apagar cámaras y expulsar. Para que te vean, tocá “habilitar mi cámara/micrófono”."
      : "Vista de sala: ves y escuchás como las demás personas.", 6000);
  }));
  $("#ns").addEventListener("change", (e) => { state.ns = e.target.value; store.set("ns", state.ns); applyIframe(); });
  $("#vq").addEventListener("change", (e) => {
    state.vq = e.target.value; store.set("vq", state.vq); applyIframe();
    if (state.vq === "audio") toast("Solo audio: no mandás ni recibís video. Ideal si la conexión no da.");
  });
  $("#btn-leave").addEventListener("click", () => {
    if (confirm("¿Salir de la sala?")) endWith("saliste de la sala");
  });

  // hoja de opciones (celular)
  const opts = (open) => { $("#opts").classList.toggle("open", open); $("#opts-backdrop").classList.toggle("open", open); };
  $("#btn-opts").addEventListener("click", () => opts(!$("#opts").classList.contains("open")));
  $("#opts-close").addEventListener("click", () => opts(false));
  $("#opts-backdrop").addEventListener("click", () => opts(false));
  $$("#opts select, #opts .seg button").forEach((el) => el.addEventListener(el.tagName === "SELECT" ? "change" : "click", () => {
    if (isMobile()) setTimeout(() => opts(false), 250);
  }));
  $("#panel-close").addEventListener("click", () => $("#sala").classList.add("panel-closed"));

  // pantalla completa: la del navegador (Android, iPad, computadora);
  // en iPhone, donde no existe, oculta la barra y el chat (y si no está instalada, explica cómo instalarla)
  const setImmersive = (on) => { $("#sala").classList.toggle("inmersivo", on); $("#exit-full").classList.toggle("hidden", !on); };
  $("#btn-full").addEventListener("click", async () => {
    if (await enterFullscreen()) { setImmersive(true); return; }
    setImmersive(true);
    if (!isStandalone()) toast("Para quitar del todo la barra del navegador en iPhone, instalá la app: Compartir → Agregar a inicio.", 7000);
  });
  $("#exit-full").addEventListener("click", () => { if (isFullscreen()) exitFullscreen(); setImmersive(false); });
  ["fullscreenchange", "webkitfullscreenchange"].forEach((ev) =>
    document.addEventListener(ev, () => { if (!isFullscreen()) setImmersive(false); }));
  $("#toggle-panel").addEventListener("click", () => {
    $("#sala").classList.toggle("panel-closed");
    if (!$("#sala").classList.contains("panel-closed")) $("#chat-dot").classList.add("hidden");
  });
  $$(".tabs button").forEach((b) => b.addEventListener("click", () => {
    $$(".tabs button").forEach((x) => x.classList.toggle("on", x === b));
    $$(".tab-body").forEach((x) => x.classList.toggle("hidden", x.dataset.body !== b.dataset.tab));
  }));

  // eventos que manda VDO.Ninja (p. ej. cortar desde su barra)
  window.addEventListener("message", (e) => {
    if (!state.vdo || e.source !== $("#vdo").contentWindow) return;
    if (new URL(state.vdo.host).origin !== e.origin) return;
    const a = e.data?.action;
    if (a === "hungup" && state.inRoom) endWith("saliste de la sala");
  });
}

// ---------------- ADMIN ----------------

function fillAdminSettings() {
  const s = state.settings;
  $$("[data-set]").forEach((el) => {
    const k = el.dataset.set;
    if (el.type === "checkbox") el.checked = !!s[k];
    else el.value = s[k] ?? "";
  });
}
async function adminSettings(patch) {
  try {
    const prevMode = state.settings.audioMode;
    state.settings = await api("settings", { settings: patch });
    if (prevMode !== state.settings.audioMode) toast(state.settings.audioMode === "musica" ? "Modo música / jam para toda la sala: usá auriculares" : "La sala volvió a modo voz", 5000);
    applySettingsUI();
    applyIframe();
  } catch (e) { toast(e.message); fillAdminSettings(); }
}
function initAdmin() {
  if (!IS_ADMIN) return;
  $$("[data-set]").forEach((el) => el.addEventListener("change", () => {
    const k = el.dataset.set;
    let v = el.type === "checkbox" ? el.checked : (el.value || null);
    if (k === "musBitrate") v = Number(v);
    if (k === "locked" && v && !confirm("¿Cerrar la sala? Nadie más va a poder entrar hasta que la abras.")) { el.checked = false; return; }
    adminSettings({ [k]: v });
  }));
  const decide = async (id, approve, all = false) => {
    try { await api("lobby_decide", { id, approve, all }); } catch (err) { toast(err.message); }
    pollLobby();
  };
  $("#lobby").addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    b.closest("li").remove();
    decide(b.closest("li")?.dataset.id ?? b.dataset.id, b.dataset.a === "ok");
  });
  $("#inside").addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    const li = b.closest("li");
    if (!confirm(`¿Sacar a ${li.dataset.name} de la sala? Para volver va a tener que pedir entrada de nuevo.`)) return;
    decide(li.dataset.id, false);
    toast(`${li.dataset.name} sale de la sala en unos segundos`);
  });
  $("#lobby-all").addEventListener("click", () => decide(null, true, true));
  $("#chat-clear").addEventListener("click", async () => {
    if (!confirm("¿Borrar todo el chat, para todas las personas?")) return;
    try { await api("chat_clear"); clearChat(); } catch (err) { toast(err.message); }
  });
}
async function pollLobby() {
  let r;
  try { r = await api("lobby_list"); } catch { return; }
  $("#lobby").innerHTML = r.pending.length
    ? r.pending.map((p) => `<li class="req" data-id="${p.id}"><span>${esc(p.name)}</span><div>
        <button class="btn primary small" data-a="ok" data-id="${p.id}">aceptar</button>
        <button class="btn ghost small" data-a="no" data-id="${p.id}">rechazar</button></div></li>`).join("")
    : `<li class="hint">nadie esperando</li>`;
  $("#inside").innerHTML = r.approved.length
    ? r.approved.map((p) => `<li class="in" data-id="${p.id}" data-name="${esc(p.name)}"><span>${esc(p.name)}</span>
        <button class="btn ghost small danger">sacar</button></li>`).join("")
    : `<li class="hint">todavía nadie</li>`;
  const badge = $("#lobby-badge");
  badge.textContent = r.pending.length;
  badge.classList.toggle("hidden", !r.pending.length);
  const fresh = r.pending.filter((p) => !state.lobbySeen.has(p.id));
  fresh.forEach((p) => state.lobbySeen.add(p.id));
  if (fresh.length) {
    beep();
    toast(`${fresh.map((p) => p.name).join(", ")} ${fresh.length > 1 ? "esperan" : "espera"} para entrar`, 6000);
    if ($("#sala").classList.contains("panel-closed")) $("#chat-dot").classList.remove("hidden");
  }
}

// ---------------- CHAT ----------------

function clearChat() { $("#chat-list").replaceChildren(); state.chatIds.clear(); state.chatLast = 0; }

async function pollChat() {
  try {
    const r = await api("chat_since", { after: state.chatLast });
    if (r.maxId < state.chatLast) { clearChat(); return pollChat(); } // la anfitriona borró el chat
    const fresh = r.rows.filter((row) => !state.chatIds.has(row.id));
    fresh.forEach(addMsg);
    if (fresh.length && state.chatLast && fresh.some((m) => !m.mine) &&
        ($("#sala").classList.contains("panel-closed") || $("[data-body=chat]").classList.contains("hidden"))) {
      $("#chat-dot").classList.remove("hidden");
    }
    state.chatLast = Math.max(state.chatLast, r.maxId);
  } catch (e) { if (e.status === 401 && !IS_ADMIN) pollStatus(); }
}

function myIdentity() { return IS_ADMIN ? "admin" : `g-${(state.lobbyId || "").slice(0, 8)}`; }

function addMsg(row) {
  if (state.chatIds.has(row.id)) return;
  state.chatIds.add(row.id);
  const list = $("#chat-list");
  const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 60;
  const me = row.identity === myIdentity();
  row.mine = me;
  const t = new Date(row.created_at).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" });
  let file = "";
  if (row.file_url) {
    const u = esc(row.file_url), n = esc(row.file_name || "archivo"), ty = row.file_type || "";
    if (ty.startsWith("image/")) file = `<a href="${u}" target="_blank" rel="noopener"><img src="${u}" alt="${n}" loading="lazy"></a>`;
    else if (ty.startsWith("audio/")) file = `<audio controls preload="metadata" src="${u}"></audio><a class="file" href="${u}" target="_blank" rel="noopener" download>↓ ${n}</a>`;
    else if (ty.startsWith("video/")) file = `<video controls preload="metadata" src="${u}"></video>`;
    else file = `<a class="file" href="${u}" target="_blank" rel="noopener" download>↓ ${n}</a>`;
  }
  const div = document.createElement("div");
  div.className = "msg" + (me ? " me" : "") + (row.identity === "admin" ? " host" : "");
  div.innerHTML = `<div class="msg-head"><span>${esc(row.name)}</span><time>${t}</time></div>
    ${row.body ? `<div class="msg-body">${linkify(row.body)}</div>` : ""}
    ${file ? `<div class="msg-file">${file}</div>` : ""}`;
  list.append(div);
  if (atBottom || me) list.scrollTop = list.scrollHeight;
}

function setPendingFile(f) {
  if (f && !(state.settings?.allowChatFiles || IS_ADMIN)) { toast("Subir archivos está desactivado"); f = null; }
  if (f && f.size > 50 * 1024 * 1024) { toast("El archivo supera los 50 MB"); f = null; }
  state.pendingFile = f;
  const chip = $("#chat-file-chip");
  chip.classList.toggle("hidden", !f);
  chip.innerHTML = f ? `<span>📎 ${esc(f.name)}</span><button type="button" aria-label="quitar">✕</button>` : "";
}

async function sendChat(e) {
  e?.preventDefault();
  const ta = $("#chat-input");
  const body = ta.value.trim(), f = state.pendingFile;
  if (!body && !f) return;
  const btn = $("#chat-form button[type=submit]");
  btn.disabled = true;
  try {
    let file;
    if (f) {
      toast("Subiendo " + f.name + "…", 60000);
      const up = await api("upload_url", { filename: f.name });
      const { error } = await supa.storage.from("sala").uploadToSignedUrl(up.path, up.token, f, { contentType: f.type || "application/octet-stream" });
      if (error) throw error;
      file = { url: up.publicUrl, name: f.name, type: f.type };
      toast("Archivo subido");
    }
    const row = await api("chat_post", { body, file });
    addMsg(row);
    ta.value = ""; ta.style.height = "";
    setPendingFile(null);
  } catch (err) {
    toast("No se pudo enviar: " + err.message);
  } finally { btn.disabled = false; }
}

function initChat() {
  $("#chat-form").addEventListener("submit", sendChat);
  const ta = $("#chat-input");
  ta.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendChat(); } });
  ta.addEventListener("input", () => { ta.style.height = "auto"; ta.style.height = Math.min(140, ta.scrollHeight) + "px"; });
  ta.addEventListener("paste", (e) => { const f = e.clipboardData?.files?.[0]; if (f) { e.preventDefault(); setPendingFile(f); } });
  $("#chat-file").addEventListener("change", (e) => { setPendingFile(e.target.files[0] || null); e.target.value = ""; });
  $("#chat-file-chip").addEventListener("click", (e) => { if (e.target.closest("button")) setPendingFile(null); });
  const panel = $("#panel");
  panel.addEventListener("dragover", (e) => { e.preventDefault(); panel.classList.add("drop"); });
  panel.addEventListener("dragleave", () => panel.classList.remove("drop"));
  panel.addEventListener("drop", (e) => {
    e.preventDefault(); panel.classList.remove("drop");
    const f = e.dataTransfer.files?.[0]; if (f) setPendingFile(f);
  });
}

// ---------------- inicio ----------------

setupApp({ installButtons: [$("#u-install")], fullscreenButtons: [$("#u-full")] });
$("#leave-admin")?.addEventListener("click", (e) => {
  e.preventDefault();
  try { localStorage.removeItem("sce:admin"); } catch { /* */ }
  location.href = "./";
});

initUmbral();
initRoomControls();
initAdmin();
initChat();

// si la persona recarga la página mientras esperaba o estando adentro, retomar
if (state.lobbyId && !IS_ADMIN && state.name) {
  state.camOn = false;
  waitForApproval();
}
