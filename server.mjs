// arsivizm.com/boga buraya yönlenir. Yönlendirme "/boga" önekini sayfalarda siler,
// bağlantılarda silmez; bu yüzden adres hem "/boga/..." hem "/..." olarak kabul edilir.
import express from 'express';
import { bogaSayfa, bogaBaglanti } from './oda.mjs';

const app = express();
app.disable('x-powered-by');
app.get('/health', (_q, s) => s.json({ ok: true }));
app.use((q, _s, next) => {
  if (!/^\/boga(\/|\?|$)/.test(q.url)) q.url = q.originalUrl = '/boga' + q.url;
  next();
});
bogaSayfa(app);
const port = Number(process.env.PORT) || 3000;
bogaBaglanti(app.listen(port, '0.0.0.0', () => console.log(`Boğa Kaçtı ${port} portunda`)));
