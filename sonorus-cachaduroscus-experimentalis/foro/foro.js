// ============================================================
//  Foro / aula — Sonorus Cachaduroscus Experimentalis
// ============================================================
import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";
import { CONFIG } from "../config.js";
import { setupApp } from "../app.js";

const supa = createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY);
const CATEGORIAS = ["conversación", "consignas", "materiales", "escuchas", "registros", "links"];
const PAGE = 20;

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const st = { me: null, member: null, cat: null, posts: [], offset: 0, files: [], commentFiles: new Map(), open: new Set() };

// ---------- utilidades ----------
let toastT;
function toast(m, ms = 3500) {
  const t = $("#toast"); t.textContent = m; t.classList.add("show");
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove("show"), ms);
}
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const URL_RE = /\bhttps?:\/\/[^\s<]+[^\s<.,;:!?)\]'"]/g;
const linkify = (s) => esc(s).replace(URL_RE, (u) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`);
const fecha = (d) => new Date(d).toLocaleString("es-AR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const isAdmin = () => st.member?.role === "admin";
const myName = () => st.member?.display_name || st.me?.email.split("@")[0];

function embedFor(text) {
  const urls = String(text ?? "").match(URL_RE) || [];
  for (const u of urls) {
    const yt = u.match(/(?:youtube\.com\/(?:watch\?v=|shorts\/|live\/)|youtu\.be\/)([\w-]{11})/);
    if (yt) return `<div class="embed"><iframe src="https://www.youtube-nocookie.com/embed/${yt[1]}" allow="encrypted-media; picture-in-picture; fullscreen" loading="lazy" title="video"></iframe></div>`;
    const vm = u.match(/vimeo\.com\/(\d+)/);
    if (vm) return `<div class="embed"><iframe src="https://player.vimeo.com/video/${vm[1]}" allow="fullscreen; picture-in-picture" loading="lazy" title="video"></iframe></div>`;
    if (/soundcloud\.com\//.test(u)) return `<div class="embed sc"><iframe src="https://w.soundcloud.com/player/?url=${encodeURIComponent(u)}&color=%23c0357a&visual=false" loading="lazy" title="audio"></iframe></div>`;
  }
  return "";
}

function renderAtts(atts) {
  if (!atts?.length) return "";
  return `<div class="atts">${atts.map((a) => {
    const u = esc(a.url), n = esc(a.name), t = a.type || "";
    if (t.startsWith("image/")) return `<a href="${u}" target="_blank" rel="noopener"><img src="${u}" alt="${n}" loading="lazy"></a>`;
    if (t.startsWith("video/")) return `<video class="wide" controls preload="metadata" src="${u}"></video>`;
    if (t.startsWith("audio/")) return `<div class="audio wide"><span>${n}</span><audio controls preload="metadata" src="${u}"></audio></div>`;
    return `<a class="file" href="${u}" target="_blank" rel="noopener" download>↓ ${n}</a>`;
  }).join("")}</div>`;
}

async function uploadAll(files) {
  const out = [];
  for (const f of files) {
    if (f.size > 50 * 1024 * 1024) throw new Error(`${f.name} supera los 50 MB`);
    const safe = f.name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\w.\-]+/g, "_").slice(-120);
    const path = `${st.me.id}/${crypto.randomUUID()}-${safe}`;
    toast(`Subiendo ${f.name}…`, 60000);
    const { error } = await supa.storage.from("foro").upload(path, f, { contentType: f.type || "application/octet-stream" });
    if (error) throw error;
    out.push({ url: supa.storage.from("foro").getPublicUrl(path).data.publicUrl, name: f.name, type: f.type });
  }
  if (files.length) toast("Archivos subidos");
  return out;
}

// ---------- sesión ----------
async function boot() {
  const { data: { session } } = await supa.auth.getSession();
  await onSession(session);
  supa.auth.onAuthStateChange((_e, s) => { if ((s?.user?.id) !== st.me?.id) onSession(s); });
}

async function onSession(session) {
  st.me = session?.user ?? null;
  $("#login").classList.toggle("hidden", !!st.me);
  $("#user-box").classList.toggle("hidden", !st.me);
  $("#foro").classList.add("hidden");
  $("#no-access").classList.add("hidden");
  if (!st.me) return;
  const { data } = await supa.from("foro_miembros").select("*").eq("email", st.me.email.toLowerCase()).maybeSingle();
  st.member = data;
  if (!data) { $("#no-access").classList.remove("hidden"); return; }
  document.body.classList.toggle("is-admin", isAdmin());
  $("#edit-name").textContent = myName();
  $("#foro").classList.remove("hidden");
  renderCats();
  await loadPosts(true);
  if (isAdmin()) loadMembers();
  subscribe();
}

$("#login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const email = $("#email").value.trim().toLowerCase();
  const btn = e.submitter; btn.disabled = true;
  const { error } = await supa.auth.signInWithOtp({ email, options: { emailRedirectTo: location.origin + location.pathname } });
  btn.disabled = false;
  $("#login-msg").textContent = error
    ? "No se pudo enviar: " + error.message
    : "Listo: revisá tu mail (y la carpeta de spam) y abrí el enlace desde este mismo navegador.";
});
$("#logout").addEventListener("click", () => supa.auth.signOut());
$("#edit-name").addEventListener("click", async () => {
  const n = prompt("¿Cómo querés aparecer en el foro?", myName());
  if (!n?.trim()) return;
  const { error } = await supa.rpc("foro_set_nombre", { nombre: n.trim() });
  if (error) return toast(error.message);
  st.member.display_name = n.trim().slice(0, 60);
  $("#edit-name").textContent = myName();
});

// ---------- categorías ----------
function renderCats() {
  $("#cats").innerHTML = [`<button data-c="" class="${st.cat ? "" : "on"}">todo</button>`,
    ...CATEGORIAS.map((c) => `<button data-c="${c}" class="${st.cat === c ? "on" : ""}">${c}</button>`)].join("");
  $("#p-cat").innerHTML = CATEGORIAS.map((c) => `<option>${c}</option>`).join("");
  if (st.cat) $("#p-cat").value = st.cat;
}
$("#cats").addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  st.cat = b.dataset.c || null; renderCats(); loadPosts(true);
});

// ---------- publicaciones ----------
async function loadPosts(reset) {
  if (reset) { st.offset = 0; st.posts = []; }
  let q = supa.from("foro_posts").select("*, foro_comentarios(count)")
    .order("fijado", { ascending: false }).order("created_at", { ascending: false })
    .range(st.offset, st.offset + PAGE - 1);
  if (st.cat) q = q.eq("categoria", st.cat);
  const { data, error } = await q;
  if (error) return toast(error.message);
  st.posts.push(...data);
  st.offset += data.length;
  $("#more").classList.toggle("hidden", data.length < PAGE);
  renderPosts();
}
$("#more").addEventListener("click", () => loadPosts(false));

function renderPosts() {
  const box = $("#posts");
  if (!st.posts.length) { box.innerHTML = `<p class="poetic">todavía no hay nada acá. Inaugurá la conversación.</p>`; return; }
  box.innerHTML = st.posts.map((p) => {
    const mine = p.author_email === st.me.email.toLowerCase();
    const n = p.foro_comentarios?.[0]?.count ?? 0;
    return `<article class="post ${p.fijado ? "fijado" : ""}" data-id="${p.id}">
      <div class="post-meta">${p.fijado ? `<span class="pin">fijado</span>` : ""}<span class="cat">${esc(p.categoria)}</span>
        <span>${esc(p.author_name)}</span><span>${fecha(p.created_at)}</span></div>
      <h2>${esc(p.titulo)}</h2>
      ${p.cuerpo ? `<div class="post-body">${linkify(p.cuerpo)}</div>` : ""}
      ${embedFor(p.cuerpo)}
      ${renderAtts(p.adjuntos)}
      <div class="post-actions">
        <button class="link-btn" data-a="com">${st.open.has(p.id) ? "ocultar" : "comentarios"} (${n})</button>
        ${isAdmin() ? `<button class="link-btn" data-a="pin">${p.fijado ? "desfijar" : "fijar"}</button>` : ""}
        ${mine || isAdmin() ? `<button class="link-btn" data-a="del">borrar</button>` : ""}
      </div>
      <div class="comments ${st.open.has(p.id) ? "" : "hidden"}"></div>
    </article>`;
  }).join("");
  for (const id of st.open) loadComments(id);
}

$("#posts").addEventListener("click", async (e) => {
  const b = e.target.closest("button[data-a]"); if (!b) return;
  const art = b.closest(".post"), id = Number(art.dataset.id);
  const p = st.posts.find((x) => x.id === id);
  if (b.dataset.a === "com") {
    if (st.open.has(id)) st.open.delete(id); else st.open.add(id);
    renderPosts();
  }
  if (b.dataset.a === "pin") {
    const { error } = await supa.from("foro_posts").update({ fijado: !p.fijado }).eq("id", id);
    if (error) return toast(error.message);
    loadPosts(true);
  }
  if (b.dataset.a === "del") {
    if (!confirm("¿Borrar esta publicación y sus comentarios?")) return;
    const { error } = await supa.from("foro_posts").delete().eq("id", id);
    if (error) return toast(error.message);
    st.posts = st.posts.filter((x) => x.id !== id); renderPosts();
  }
  if (b.dataset.a === "del-com") {
    if (!confirm("¿Borrar el comentario?")) return;
    const { error } = await supa.from("foro_comentarios").delete().eq("id", Number(b.dataset.cid));
    if (error) return toast(error.message);
    loadComments(id);
  }
});

// archivos de la publicación nueva
function renderAttList(ul, files) {
  ul.innerHTML = files.map((f, i) => `<li>${esc(f.name)} <button type="button" data-i="${i}" aria-label="quitar">✕</button></li>`).join("");
}
$("#p-files").addEventListener("change", (e) => { st.files.push(...e.target.files); e.target.value = ""; renderAttList($("#p-att"), st.files); });
$("#p-att").addEventListener("click", (e) => {
  const i = e.target.closest("button")?.dataset.i; if (i === undefined) return;
  st.files.splice(Number(i), 1); renderAttList($("#p-att"), st.files);
});

$("#post-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = $("#p-submit"); btn.disabled = true; $("#p-err").textContent = "";
  try {
    const adjuntos = await uploadAll(st.files);
    const { error } = await supa.from("foro_posts").insert({
      author_name: myName(), categoria: $("#p-cat").value, titulo: $("#p-title").value.trim(),
      cuerpo: $("#p-body").value.trim() || null, adjuntos, fijado: isAdmin() && $("#p-pin").checked,
    });
    if (error) throw error;
    e.target.reset(); st.files = []; renderAttList($("#p-att"), st.files);
    $("#new-post").open = false;
    loadPosts(true);
  } catch (err) {
    $("#p-err").textContent = "No se pudo publicar: " + err.message;
  } finally { btn.disabled = false; }
});

// ---------- comentarios ----------
async function loadComments(postId) {
  const box = $(`.post[data-id="${postId}"] .comments`); if (!box) return;
  const { data, error } = await supa.from("foro_comentarios").select("*").eq("post_id", postId).order("created_at");
  if (error) return toast(error.message);
  const files = st.commentFiles.get(postId) || [];
  box.innerHTML = data.map((c) => `<div class="com">
      <div class="post-meta"><span>${esc(c.author_name)}</span><span>${fecha(c.created_at)}</span>
      ${c.author_email === st.me.email.toLowerCase() || isAdmin() ? `<button class="link-btn" data-a="del-com" data-cid="${c.id}">borrar</button>` : ""}</div>
      ${c.cuerpo ? `<div class="com-body">${linkify(c.cuerpo)}</div>` : ""}
      ${embedFor(c.cuerpo)}${renderAtts(c.adjuntos)}
    </div>`).join("") + `
    <form class="com-form" data-post="${postId}">
      <textarea rows="2" placeholder="comentar…"></textarea>
      <div class="row">
        <label class="btn ghost small">adjuntar<input type="file" multiple hidden></label>
        <ul class="att-list">${files.map((f, i) => `<li>${esc(f.name)} <button type="button" data-i="${i}">✕</button></li>`).join("")}</ul>
        <button class="btn primary small">enviar</button>
      </div>
    </form>`;
}

$("#posts").addEventListener("change", (e) => {
  if (!e.target.matches(".com-form input[type=file]")) return;
  const id = Number(e.target.closest(".com-form").dataset.post);
  const arr = st.commentFiles.get(id) || [];
  arr.push(...e.target.files); st.commentFiles.set(id, arr);
  renderAttList(e.target.closest(".com-form").querySelector(".att-list"), arr);
});
$("#posts").addEventListener("click", (e) => {
  const b = e.target.closest(".com-form .att-list button"); if (!b) return;
  const form = b.closest(".com-form"), id = Number(form.dataset.post);
  const arr = st.commentFiles.get(id) || []; arr.splice(Number(b.dataset.i), 1);
  renderAttList(form.querySelector(".att-list"), arr);
});
$("#posts").addEventListener("submit", async (e) => {
  if (!e.target.matches(".com-form")) return;
  e.preventDefault();
  const form = e.target, id = Number(form.dataset.post);
  const cuerpo = form.querySelector("textarea").value.trim();
  const files = st.commentFiles.get(id) || [];
  if (!cuerpo && !files.length) return;
  const btn = form.querySelector("button.primary"); btn.disabled = true;
  try {
    const adjuntos = await uploadAll(files);
    const { error } = await supa.from("foro_comentarios").insert({ post_id: id, author_name: myName(), cuerpo: cuerpo || null, adjuntos });
    if (error) throw error;
    st.commentFiles.delete(id);
    const p = st.posts.find((x) => x.id === id);
    if (p?.foro_comentarios?.[0]) p.foro_comentarios[0].count++;
    renderPosts();
  } catch (err) { toast("No se pudo comentar: " + err.message); btn.disabled = false; }
});

// ---------- en vivo ----------
let channel;
function subscribe() {
  channel?.unsubscribe();
  channel = supa.channel("foro")
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "foro_posts" }, (pl) => {
      if (pl.new.author_email !== st.me.email.toLowerCase()) toast(`Nueva publicación de ${pl.new.author_name}: ${pl.new.titulo}`);
      loadPosts(true);
    })
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "foro_comentarios" }, (pl) => {
      if (st.open.has(pl.new.post_id)) loadComments(pl.new.post_id);
    })
    .subscribe();
}

// ---------- miembros (admin) ----------
async function loadMembers() {
  const { data, error } = await supa.from("foro_miembros").select("*").order("added_at");
  if (error) return toast(error.message);
  $("#members").innerHTML = data.map((m) => `<li data-email="${esc(m.email)}">
    <span>${esc(m.display_name || m.email)} <small>${m.display_name ? esc(m.email) : ""}</small>${m.role === "admin" ? "<em>admin</em>" : ""}</span>
    ${m.email === st.me.email.toLowerCase() ? "" : `<button class="link-btn" data-a="rm">quitar</button>`}</li>`).join("");
}
$("#members-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const emails = [...new Set($("#m-emails").value.split(/[\s,;]+/).map((s) => s.trim().toLowerCase()).filter((s) => /.+@.+\..+/.test(s)))];
  if (!emails.length) return toast("No encontré mails válidos");
  const role = $("#m-admin").checked ? "admin" : "alumno";
  const { error } = await supa.from("foro_miembros").upsert(emails.map((email) => ({ email, role })), { onConflict: "email" });
  if (error) return toast(error.message);
  e.target.reset(); toast(`${emails.length} ${emails.length > 1 ? "personas agregadas" : "persona agregada"}`);
  loadMembers();
});
$("#members").addEventListener("click", async (e) => {
  const b = e.target.closest("button[data-a=rm]"); if (!b) return;
  const email = b.closest("li").dataset.email;
  if (!confirm(`¿Quitar el acceso de ${email}?`)) return;
  const { error } = await supa.from("foro_miembros").delete().eq("email", email);
  if (error) return toast(error.message);
  loadMembers();
});

setupApp({ installButtons: [$("#f-install")], fullscreenButtons: [$("#f-full")] });
boot();
