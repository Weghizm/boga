// BOĞA KAÇTI: arsivizm.com/boga
// Tanıtım sayfası + oda kodlu bağlantı. Oyunu oda sahibinin bilgisayarı yürütür,
// burası yalnızca paketleri aynı odadaki kişiler arasında taşır.
import express from 'express';
import path from 'node:path';
import { randomInt } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const SITE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'site');
const HARF = 'ABCDEFGHJKLMNPRSTUVYZ'; // I, O, Q, W, X yok: okurken karışmasın, her klavyede olsun
const KISI = 4;            // oda başına en fazla kişi (oda sahibi dahil)
const ODA_SINIR = 150;
const PAKET = 64 * 1024;   // tek paket üst sınırı
const HIZ = 400;           // üye başına saniyede en fazla paket
const BIRIKME = 48 * 1024; // yavaş bağlantıda bundan fazlası birikirse konum paketleri atlanır
const ILK_CEVAP = 400;     // ms
const DENEME = 40;         // aynı adresten dakikada en fazla bağlantı

/** kod -> { sahip, uyeler: Map<id, ws>, surum } */
const odalar = new Map();
const denemeler = new Map();

const yolla = (ws, o) => { if (ws.readyState === 1) ws.send(JSON.stringify(o)); };
// Aradaki katman kapanışı karşıya geç iletiyor. Bu yüzden her ayrılık önce yazıyla bildirilir:
// sunucu {t:'yok'} ve {t:'kapandi'} der, oyun çıkarken "ayril" yazar.
const kapat = (ws, kod, neden) => { ws.close(kod, neden); setTimeout(() => ws._socket?.end(), 150); setTimeout(() => ws.terminate(), 1500); };
const reddet = (ws, neden) => { yolla(ws, { t: 'yok', neden }); kapat(ws, 4000, neden); };

function yeniKod() {
  for (;;) {
    let k = '';
    for (let i = 0; i < 4; i++) k += HARF[randomInt(HARF.length)];
    if (!odalar.has(k)) return k;
  }
}

const wss = new WebSocketServer({ noServer: true, maxPayload: PAKET, perMessageDeflate: false });

wss.on('connection', (ws, _req, q) => {
  ws.canli = true; ws.sayi = 0;
  ws.on('pong', () => { ws.canli = true; });
  ws.on('error', () => {});
  // Render'ın önündeki katman, bağlantı açıldığı anda giden ilk cevabı yutabiliyor
  setTimeout(() => { if (ws.readyState === 1) karsila(ws, q); }, ILK_CEVAP);
});

function karsila(ws, q) {
  const surum = Number(q.get('v')) || 0;
  const kod = (q.get('oda') || '').toUpperCase();

  if (kod === 'YENI') {
    if (odalar.size >= ODA_SINIR) return reddet(ws, 'dolu_sunucu');
    const k = yeniKod();
    const oda = { sahip: ws, uyeler: new Map(), surum };
    odalar.set(k, oda);
    yolla(ws, { t: 'oda', kod: k });
    // sahip -> üye: [güvenli mi, hedef (int32), veri]
    ws.on('message', (d, ikili) => {
      if (!ikili) { if (d.toString() === 'ayril') dagit(); return; }
      if (d.length < 6) return;
      if (++ws.sayi > HIZ * 4) return kapat(ws, 4002, 'cok hizli');
      const hedef = d.readInt32LE(1), veri = d.subarray(5), onemli = d[0] === 1;
      const at = (u) => { if (u.readyState === 1 && (onemli || u.bufferedAmount < BIRIKME)) u.send(veri, { binary: true }); };
      if (hedef > 0) { const u = oda.uyeler.get(hedef); if (u) at(u); }
      else for (const [id, u] of oda.uyeler) if (id !== -hedef) at(u);
    });
    const dagit = () => {
      if (odalar.get(k) !== oda) return;
      odalar.delete(k);
      for (const u of oda.uyeler.values()) { yolla(u, { t: 'kapandi' }); kapat(u, 4001, 'oda kapandi'); }
    };
    ws.on('close', dagit);
    return;
  }

  const oda = odalar.get(kod);
  if (!oda) return reddet(ws, 'oda_yok');
  if (oda.surum !== surum) return reddet(ws, 'surum');
  if (oda.uyeler.size >= KISI - 1) return reddet(ws, 'dolu');
  let id;
  do id = randomInt(2, 2 ** 31 - 1); while (oda.uyeler.has(id));
  oda.uyeler.set(id, ws);
  yolla(ws, { t: 'girdin', id });
  yolla(oda.sahip, { t: 'gir', id });
  // üye -> sahip: [güvenli mi, veri]; sahibe gönderenin numarası eklenir
  ws.on('message', (d, ikili) => {
    if (!ikili) { if (d.toString() === 'ayril') cik(); return; }
    if (d.length < 2 || oda.uyeler.get(id) !== ws) return;
    if (++ws.sayi > HIZ) return kapat(ws, 4002, 'cok hizli');
    const s = oda.sahip;
    if (s.readyState !== 1 || (d[0] !== 1 && s.bufferedAmount > BIRIKME)) return;
    const b = Buffer.allocUnsafe(d.length + 3);
    b.writeInt32LE(id, 0); d.copy(b, 4, 1);
    s.send(b, { binary: true });
  });
  const cik = () => { if (oda.uyeler.get(id) === ws) { oda.uyeler.delete(id); yolla(oda.sahip, { t: 'cik', id }); } };
  ws.on('close', cik);
}

setInterval(() => { for (const w of wss.clients) w.sayi = 0; }, 1000).unref();
setInterval(() => denemeler.clear(), 60_000).unref();
setInterval(() => {
  for (const w of wss.clients) { if (!w.canli) { w.terminate(); continue; } w.canli = false; w.ping(); }
}, 10_000).unref();

function baglan(req, socket, head) {
  const geri = (d) => socket.end(`HTTP/1.1 ${d}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  socket.on("error", () => {});
  let u;
  try { u = new URL(req.url, 'http://x'); } catch { return geri('400 Bad Request'); }
  if (u.pathname !== '/boga/ws') return geri('404 Not Found');
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress).split(',')[0].trim();
  const n = (denemeler.get(ip) || 0) + 1; denemeler.set(ip, n);
  if (n > DENEME) return geri('429 Too Many Requests');
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req, u.searchParams));
}

/** Sayfayı ekler; gövde okuyuculardan ve genel statik klasörden önce çağrılmalı. */
export function bogaSayfa(app) {
  const r = express.Router();
  r.get('/durum', (_q, s) => { s.set('Cache-Control', 'no-store'); s.json({ ok: true, oda: odalar.size }); });
  r.use(express.static(SITE, {
    redirect: false,
    setHeaders: (s, f) => s.set('Cache-Control', f.endsWith('.html') ? 'no-cache' : 'public, max-age=86400'),
  }));
  r.use((_q, s) => s.status(404).type('text').send('Bulunamadı'));
  app.use('/boga', (req, res, next) => (req.originalUrl.split('?')[0] === '/boga' ? res.redirect(302, '/boga/') : r(req, res, next)));
}

export function bogaBaglanti(server) {
  server.on('upgrade', baglan);
}
