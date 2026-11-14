// Schickt eine eigene Nachricht (Titel + Text) an alle angemeldeten Geräte.
import webpush from 'web-push';
import fs from 'node:fs';

const OWNER = 'Larsen140', DATA_REPO = 'lenas-tagebuch-daten', FILE = 'push-abos.json';
const VAPID_PUBLIC = 'BOoCkVQJDPO3JN1-SehY6M6JMyG3Shk2CVS5Htu9Ydte2NNA2XrVfZ8C5Aaztai0eqLpBh5-fIts6WgIR-VLrvo';
const { DATA_TOKEN, VAPID_PRIVATE_KEY } = process.env;

async function main() {
  if (!DATA_TOKEN || !VAPID_PRIVATE_KEY) { console.log('⚠️  Secrets fehlen – nichts gesendet.'); return; }
  let titel = process.env.TITEL, text = process.env.TEXT;
  if (!text && fs.existsSync('nachricht.json')) { const j = JSON.parse(fs.readFileSync('nachricht.json', 'utf8')); titel = j.titel; text = j.text; }
  if (!text) { console.log('Kein Text angegeben.'); return; }
  titel = (titel || 'Lenas Tagebuch').slice(0, 80); text = String(text).slice(0, 300);

  const api = `https://api.github.com/repos/${OWNER}/${DATA_REPO}/contents/${FILE}`;
  const r = await fetch(api, { headers: { Authorization: `Bearer ${DATA_TOKEN}`, Accept: 'application/vnd.github+json' } });
  if (r.status === 404) { console.log('Noch kein Gerät angemeldet.'); return; }
  if (!r.ok) throw new Error(`Daten-Repo nicht lesbar (${r.status})`);
  const subs = JSON.parse(Buffer.from((await r.json()).content, 'base64').toString('utf8'));

  webpush.setVapidDetails('https://larsen140.github.io/Lenas-Tagebuch/', VAPID_PUBLIC, VAPID_PRIVATE_KEY.trim());
  const payload = JSON.stringify({ title: titel, body: text, url: './?open=notes', tag: 'nachricht-' + Date.now() });
  for (const s of subs) {
    try { await webpush.sendNotification({ endpoint: s.endpoint, keys: s.keys }, payload, { TTL: 86400, urgency: 'high' }); console.log(`✓ gesendet an ${s.device || 'Gerät'}`); }
    catch (e) { console.log(`✗ ${s.device || 'Gerät'}: ${e.statusCode || ''} ${e.body || e.message}`); }
  }
  console.log(`Titel: ${titel}\nText:  ${text}`);
}
main().catch(e => console.log('Fehler:', e.message));
