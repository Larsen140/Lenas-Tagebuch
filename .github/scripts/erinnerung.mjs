// Tägliche Erinnerung (GitHub-Zeitplan, unabhängig von Claude): schickt eine nette Mitteilung, wenn Lena die App heute noch nicht geöffnet hat.
// Die App speichert beim Öffnen in den Daten { id: 'seen', day: 'JJJJ-MM-TT' } (Ortszeit des Geräts).
import webpush from 'web-push';

const OWNER = 'Larsen140', DATA_REPO = 'lenas-tagebuch-daten';
const VAPID_PUBLIC = 'BOoCkVQJDPO3JN1-SehY6M6JMyG3Shk2CVS5Htu9Ydte2NNA2XrVfZ8C5Aaztai0eqLpBh5-fIts6WgIR-VLrvo';
const { DATA_TOKEN, VAPID_PRIVATE_KEY } = process.env, TEST = process.env.TEST === 'true';
const API = f => `https://api.github.com/repos/${OWNER}/${DATA_REPO}/contents/${f}`;
const H = { Authorization: `Bearer ${DATA_TOKEN}`, 'X-GitHub-Api-Version': '2022-11-28' };

const TEXTE = [
  ['✨ Hey Lena', 'Wie war dein Tag? Ein paar Sätze in dein Tagebuch und er ist für immer festgehalten 📖'],
  ['🌙 Kleiner Abend-Gedanke', 'Was war heute das Schönste? Schreib es auf, bevor du es vergisst 💙'],
  ['📖 Dein Tagebuch vermisst dich', 'Schau kurz rein – ein Satz reicht schon ✍️'],
  ['🌟 Hallo Lena!', 'Noch Pläne für morgen? Trag sie in deinen Kalender ein, dann hast du alles im Blick 📅'],
  ['🧩 Rätselzeit', 'Das Tagesrätsel wartet auf dich – schaffst du es heute? 🪙'],
  ['💭 Wie fühlst du dich heute?', 'Halte deine Stimmung fest – in einem Monat siehst du, wie dein Dezember war 😊'],
  ['🏁 Deine Bucket List', 'Gibt es einen neuen Traum, den du einmal erleben willst? Schreib ihn auf ✦'],
  ['☕ Kurze Pause?', 'Mach es dir gemütlich und erzähl deinem Tagebuch von heute 🌸'],
  ['✅ To-Do-Check', 'Hast du heute etwas geschafft? Hak es ab – das fühlt sich gut an 💪'],
  ['🌈 Schön, dass es dich gibt', 'Deine App freut sich über deinen Besuch – was gibt es Neues? 💙'],
  ['📸 Ein Bild sagt mehr …', 'Hast du heute ein schönes Foto gemacht? Pack es in einen Eintrag 🖼️'],
  ['🔥 Bleib dran!', 'Schreib heute etwas, dann wächst deine Serie weiter ✍️'],
  ['🌙 Bevor der Tag vorbei ist', 'Ein kurzer Eintrag für dein zukünftiges Ich – es wird sich freuen ✨'],
  ['💌 Für dich, Lena', 'Dein Tagebuch ist dein Ort. Nimm dir zwei Minuten für dich 💙'],
];

const berlinDay = d => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
async function readJson(f, raw = false) {
  const r = await fetch(API(f), { headers: { ...H, Accept: 'application/vnd.github.raw' } });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`${f} nicht lesbar (${r.status})`);
  return JSON.parse(await r.text());
}
async function sha(f) {
  const r = await fetch(API(f), { headers: { ...H, Accept: 'application/vnd.github+json' } });
  return r.ok ? (await r.json()).sha : undefined;
}

async function main() {
  if (!DATA_TOKEN || !VAPID_PRIVATE_KEY) { console.log('⚠️  Secrets fehlen – nichts gesendet.'); return; }
  const today = berlinDay(new Date());
  const hour = +new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', hour: '2-digit', hourCycle: 'h23' }).format(new Date());
  const manual = process.env.GITHUB_EVENT_NAME === 'workflow_dispatch';
  if (!manual && (hour < 15 || hour > 21)) { console.log(`Jetzt ist es ${hour} Uhr – erinnert wird nur zwischen 15 und 21 Uhr.`); return; }
  const data = await readJson('lenas-tagebuch.json') || {};
  const seen = (data.state || []).find(x => x.id === 'seen' && !x.deleted);
  const wrote = (data.notes || []).some(n => !n.deleted && n.date === today);
  if (!TEST && (seen?.day === today || wrote)) { console.log(`Lena war heute (${today}) schon in der App – keine Erinnerung nötig 💙`); return; }

  const log = await readJson('erinnerung-gesendet.json') || {};
  if (!TEST && log.day === today) { console.log(`Heute (${today}) wurde schon erinnert.`); return; }

  const subs = await readJson('push-abos.json') || [];
  if (!subs.length) { console.log('Kein Gerät angemeldet.'); return; }
  const dn = Math.floor(Date.parse(today) / 864e5);
  const [title, body] = TEXTE[dn % TEXTE.length];
  webpush.setVapidDetails('https://larsen140.github.io/Lenas-Tagebuch/', VAPID_PUBLIC, VAPID_PRIVATE_KEY.trim());
  const payload = JSON.stringify({ title, body, url: './?open=notes', tag: 'erinnerung-' + today });
  let ok = 0;
  for (const s of subs) {
    try { await webpush.sendNotification({ endpoint: s.endpoint, keys: s.keys }, payload, { TTL: 6 * 3600, urgency: 'high' }); ok++; console.log(`✓ gesendet an ${s.device || 'Gerät'}`); }
    catch (e) { console.log(`✗ ${s.device || 'Gerät'}: ${e.statusCode || ''} ${e.body || e.message}`); }
  }
  console.log(`${title} – ${body}`);
  if (ok && !TEST) {
    const content = Buffer.from(JSON.stringify({ day: today, at: new Date().toISOString() }) + '\n').toString('base64');
    await fetch(API('erinnerung-gesendet.json'), { method: 'PUT', headers: { ...H, Accept: 'application/vnd.github+json' },
      body: JSON.stringify({ message: `Erinnerung ${today}`, content, sha: await sha('erinnerung-gesendet.json') }) });
  }
}
main().catch(e => { console.log('Fehler:', e.message); process.exit(1); });
