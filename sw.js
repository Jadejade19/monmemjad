/* Service worker : rend l'appli installable et utilisable hors ligne (GitHub Pages). */
const CACHE = 'soutenance-202612052322';
const CORE = ["./", "index.html", "reader.js", "pdfcat.js", "figs.js", "manifest.webmanifest", "icon-192.png", "icon-512.png", "vendor/pdf.min.js", "vendor/pdf.worker.min.js", "pdf/akter-2025.js", "pdf/alghawas-2026.js", "pdf/getaneh-2024.js", "pdf/getaneh-2024b.js", "pdf/hernandez-gutierrez-2022.js", "pdf/kong-2026.js", "pdf/liao-2021.js", "pdf/mccarty-2023.js", "pdf/mccarty-2025.js", "pdf/montaseri-2020.js", "pdf/niemi-2017.js", "pdf/seo-2016.js", "pdf/seo-2016.tr.js", "pdf/torro-ferrero-2022a.js", "pdf/torro-ferrero-2022b.js", "pdf/umarani-2021.js", "pdf-perso/abu-hatab-2026.js", "pdf-perso/ahmed-2015.js", "pdf-perso/aliabadi-2013.js", "pdf-perso/alice-2020.js", "pdf-perso/alvarez-2017.js", "pdf-perso/ang-2012.js", "pdf-perso/awad-2020.js", "pdf-perso/badr-2015.js", "pdf-perso/basiri-moghadam-2012.js", "pdf-perso/basiri-moghadam-2012.tr.js", "pdf-perso/bayomi-2015.js", "pdf-perso/cordeiro-2019.js", "pdf-perso/diego-2014.js", "pdf-perso/dieter-2003.js", "pdf-perso/eliakim-2002.js", "pdf-perso/elmoneim-2021.js", "pdf-perso/field-2002.js", "pdf-perso/field-2008.js", "pdf-perso/fucile-2010.js", "pdf-perso/fucile-2011.js", "pdf-perso/fucile-2012.js", "pdf-perso/haley-2012.js", "pdf-perso/ho-2010.js", "pdf-perso/johari-2016.js", "pdf-perso/keshavarz-2009.js", "pdf-perso/keshavarz-2009.tr.js", "pdf-perso/lee-2005.js", "pdf-perso/litmanovitz-2003.js", "pdf-perso/litmanovitz-2007.js", "pdf-perso/lu-2020.js", "pdf-perso/massaro-2009.js", "pdf-perso/mohamadzadeh-2009.js", "pdf-perso/molla-casanova-2023.js", "pdf-perso/moyer-mileur-2013.js", "pdf-perso/pepino-2015.js", "pdf-perso/procianoy-2010.js", "pdf-perso/song-2001.js", "pdf-perso/song-2001.tr.js", "pdf-perso/vignochi-2008.js", "pdf-perso/vignochi-2012.js", "pdf-perso/zhang-2019.js"];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => Promise.all(CORE.map(u => c.add(u).catch(() => null)))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const r = e.request; if (r.method !== 'GET') return;
  const u = new URL(r.url);
  if (u.origin !== location.origin && !u.host.endsWith('cdnjs.cloudflare.com')) return;
  e.respondWith(caches.open(CACHE).then(async c => {
    const hit = await c.match(r, { ignoreSearch: true });
    const net = fetch(r).then(res => { if (res && res.ok) c.put(r, res.clone()); return res; }).catch(() => null);
    if (hit) { e.waitUntil(net); return hit; }
    const res = await net; return res || new Response('Hors ligne', { status: 503 });
  }));
});
