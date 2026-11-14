// Liest countdown.json ([{ at: ISO-Zeit, titel, text }]) und schickt jede Nachricht zu ihrer Uhrzeit.
import webpush from 'web-push';
import fs from 'node:fs';

const OWNER = 'Larsen140', DATA_REPO = 'lenas-tagebuch-daten', FILE = 'push-abos.json';
const VAPID_PUBLIC = 'BOoCkVQJDPO3JN1-SehY6M6JMyG3Shk2CVS5Htu9Ydte2NNA2XrVfZ8C5Aaztai0eqLpBh5-fIts6WgIR-VLrvo';
const { DATA_TOKEN, VAPID_PRIVATE_KEY } = process.env;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const berlin = d => new Date(d).toLocaleTimeString('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' });

async function subs() {
  const r = await fetch(`https://api.github.com/repos/${OWNER}/${DATA_REPO}/contents/${FILE}`,
    { headers: { Authorization: `Bearer ${DATA_TOKEN}`, Accept: 'application/vnd.github+json' } });
  if (!r.ok) throw new Error(`Daten-Repo nicht lesbar (${r.status})`);
  return JSON.parse(Buffer.from((await r.json()).content, 'base64').toString('utf8'));
}

async function main() {
  if (!DATA_TOKEN || !VAPID_PRIVATE_KEY) { console.log('⚠️  Secrets fehlen – nichts gesendet.'); return; }
  webpush.setVapidDetails('https://larsen140.github.io/Lenas-Tagebuch/', VAPID_PUBLIC, VAPID_PRIVATE_KEY.trim());
  const plan = JSON.parse(fs.readFileSync('countdown.json', 'utf8')).sort((a, b) => new Date(a.at) - new Date(b.at));
  console.log('Plan:'); plan.forEach(p => console.log(`  ${berlin(p.at)}  ${p.titel} – ${p.text}`));
  for (const p of plan) {
    const wait = new Date(p.at).getTime() - Date.now();
    if (wait < -5 * 60e3) { console.log(`übersprungen (zu spät): ${p.text}`); continue; }
    if (wait > 0) await sleep(wait);
    const payload = JSON.stringify({ title: p.titel, body: p.text, url: './?open=notes', tag: 'countdown-' + p.at });
    for (const s of await subs()) {
      try { await webpush.sendNotification({ endpoint: s.endpoint, keys: s.keys }, payload, { TTL: 600, urgency: 'high' }); console.log(`${berlin(Date.now())} ✓ ${s.device}: ${p.text}`); }
      catch (e) { console.log(`${berlin(Date.now())} ✗ ${s.device}: ${e.statusCode || ''} ${e.body || e.message}`); }
    }
  }
  console.log('Countdown fertig.');
}
main().catch(e => console.log('Fehler:', e.message));
