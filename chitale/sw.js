// Opens the locked files in the visitor's own browser, once the password page has saved the key.
const BASE = '/chitale', STORE = 'chitale-files'; let index = null, key = null, until = 0; const recent = new Map();
self.addEventListener('install', () => self.skipWaiting()); self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
const saved = () => new Promise((ok) => { const r = indexedDB.open('chitale-lock', 1); r.onupgradeneeded = () => r.result.createObjectStore('k'); r.onerror = () => ok(null); r.onsuccess = () => { const q = r.result.transaction('k').objectStore('k').get('key'); q.onsuccess = () => ok(q.result ?? null); q.onerror = () => ok(null); }; });
const open = async (buf) => new Response(new Blob([await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf.slice(0, 12) }, key, buf.slice(12))]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
async function ready(fresh) {
  if (!key || Date.now() > until) { const s = await saved(); if (!s || Date.now() > s.until) return false; if (!s.bits) return false; key = await crypto.subtle.importKey('raw', s.bits, 'AES-GCM', false, ['decrypt']); until = s.until; index = null; }
  if (index && !fresh) return true;
  try { const r = await fetch(BASE + '/_x/index', { cache: 'no-cache' }); const tag = r.headers.get('etag'); if (index && tag && tag === index.tag) return true; const next = JSON.parse(new TextDecoder().decode(await open(await r.arrayBuffer()))); next.tag = tag; index = next; tidy(); return true; } catch { return !!index; }
}
async function tidy() { const c = await caches.open(STORE), live = new Set(Object.values(index.files).map((f) => f[0])); for (const r of await c.keys()) if (!live.has(r.url.split('/').pop())) await c.delete(r); }
async function file([name, , size]) {
  if (recent.has(name)) return recent.get(name); const url = BASE + '/_x/' + name, c = await caches.open(STORE); let r = await c.match(url);
  if (!r) { r = await fetch(url); if (!r.ok) throw new Error('missing'); if (size < 3e6) await c.put(url, r.clone()); }
  const buf = await open(await r.arrayBuffer()); if (size > 5e5) { recent.set(name, buf); if (recent.size > 3) recent.delete(recent.keys().next().value); } return buf;
}
async function answer(req, url) {
  const nav = req.mode === 'navigate'; if (!(await ready(nav))) return fetch(req);
  let p = decodeURIComponent(url.pathname); if (p === BASE + '.txt') p = '/index.txt'; else if (p === BASE || p.startsWith(BASE + '/')) p = p.slice(BASE.length); if (p.length > 1) p = p.replace(/\/$/, ''); if (!p) p = '/';
  const to = index.moved[p]; if (nav && to) return Response.redirect(BASE + to, 302);
  const gone = nav && index.gone.includes(p); let f = gone ? null : index.files[p], status = 200; if (!f) { if (!nav) return fetch(req); f = index.files['/404']; status = gone ? 410 : 404; }
  const buf = await file(f), head = { 'Content-Type': f[1], 'Cache-Control': 'no-cache', 'X-Robots-Tag': 'noindex' }, m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.get('range') ?? '');
  if (m) { const a = +m[1], b = Math.min(m[2] ? +m[2] : buf.byteLength - 1, buf.byteLength - 1); if (a > b) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${buf.byteLength}` } }); return new Response(buf.slice(a, b + 1), { status: 206, headers: { ...head, 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${a}-${b}/${buf.byteLength}` } }); }
  return new Response(buf, { status, headers: { ...head, 'Accept-Ranges': 'bytes' } });
}
self.addEventListener('fetch', (e) => { const url = new URL(e.request.url); if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith(BASE + '/_x/') || url.pathname === BASE + '/sw.js') return; e.respondWith(answer(e.request, url).catch(() => new Response('Not available just now. Please try again.', { status: 503, headers: { 'Content-Type': 'text/plain' } }))); });
