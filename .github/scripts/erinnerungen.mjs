// Findet fällige Erinnerungen in Lenas Daten und schickt sie als Mitteilung an alle angemeldeten Geräte.
import webpush from 'web-push';

const OWNER = 'Larsen140', DATA_REPO = 'lenas-tagebuch-daten';
const DATA_FILE = 'lenas-tagebuch.json', SUBS_FILE = 'push-abos.json', SENT_FILE = 'erinnerungen-gesendet.json';
const VAPID_PUBLIC = 'BOoCkVQJDPO3JN1-SehY6M6JMyG3Shk2CVS5Htu9Ydte2NNA2XrVfZ8C5Aaztai0eqLpBh5-fIts6WgIR-VLrvo';
const MAX_LATE = 3 * 3600e3;   // ältere verpasste Erinnerungen nicht mehr senden
const EARLY = 90e3;            // bis zu 90 s vorher ist ok
const { DATA_TOKEN, VAPID_PRIVATE_KEY } = process.env;
const api = f => `https://api.github.com/repos/${OWNER}/${DATA_REPO}/contents/${f}`;
const headers = () => ({ Authorization: `Bearer ${DATA_TOKEN}`, Accept: 'application/vnd.github+json' });

export async function readJson(file, fallback, fetchFn = fetch) {
  const r = await fetchFn(api(file), { headers: headers() });
  if (r.status === 404) return { data: fallback, sha: null };
  if (!r.ok) throw new Error(`${file} nicht lesbar (${r.status})`);
  const j = await r.json();
  return { data: JSON.parse(Buffer.from(j.content, 'base64').toString('utf8')), sha: j.sha };
}
async function writeJson(file, data, sha, message, fetchFn = fetch) {
  const body = { message, content: Buffer.from(JSON.stringify(data, null, 1)).toString('base64') };
  if (sha) body.sha = sha;
  return fetchFn(api(file), { method: 'PUT', headers: { ...headers(), 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
}

const fmtTime = (ms, tz) => new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit', timeZone: tz || 'Europe/Berlin' }).format(ms);
const dayKey = (ms, tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'Europe/Berlin' }).format(ms);
// date = 'JJJJ-MM-TT' des Eintrags, verglichen mit „heute" in Lenas Zeitzone
export function whenText(date, tz, nowMs) {
  const today = dayKey(nowMs, tz);
  const shift = n => { const [y, m, d] = today.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
  if (date === today) return 'Heute';
  if (date === shift(1)) return 'Morgen';
  if (date === shift(2)) return 'Übermorgen';
  const [y, m, d] = date.split('-').map(Number);
  return new Intl.DateTimeFormat('de-DE', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(Date.UTC(y, m - 1, d, 12));
}

// Ortszeit → Millisekunden (UTC), z. B. zoned('2026-11-20', '14:00', 'Europe/Berlin')
function tzOffset(ms, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(ms).map(x => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - ms;
}
export function zoned(date, hm, tz) {
  const [y, m, d] = date.split('-').map(Number), [H, M] = (hm || '09:00').split(':').map(Number);
  let g = Date.UTC(y, m - 1, d, H, M);
  for (let i = 0; i < 2; i++) g = Date.UTC(y, m - 1, d, H, M) - tzOffset(g, tz || 'Europe/Berlin');
  return g;
}
const shiftDay = (date, n) => { const [y, m, d] = date.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
const dnum = s => { const [y, m, d] = s.split('-').map(Number); return Math.round(Date.UTC(y, m - 1, d) / 864e5); };
export function occursOn(e, day) {   // gleiche Regeln wie in der App
  if (!e.date) return false;
  const r = e.repeat || 'none';
  if (r === 'none') return e.date === day;
  if (day < e.date || (e.repeatUntil && day > e.repeatUntil)) return false;
  const diff = dnum(day) - dnum(e.date);
  if (r === 'daily') return true;
  if (r === 'weekly') return diff % 7 === 0;
  if (r === 'biweekly') return diff % 14 === 0;
  if (r === 'monthly') return day.slice(8) === e.date.slice(8);
  if (r === 'yearly') return day.slice(5) === e.date.slice(5);
  return false;
}
// Alle Termin-Vorkommen rund um heute (für Wiederholungen); einfache Termine wie bisher
function eventOccurrences(e, nowMs) {
  if (!e.repeat || e.repeat === 'none') return e.remindAt ? [{ date: e.date, startAt: e.startAt, remindAt: e.remindAt }] : [];
  if (e.remind === undefined || Number(e.remind) < 0) return [];
  const tz = e.tz || 'Europe/Berlin', today = dayKey(nowMs, tz), out = [];
  for (let i = -1; i <= 3; i++) {
    const d = shiftDay(today, i);
    if (!occursOn(e, d)) continue;
    const startAt = zoned(d, e.allDay || !e.start ? '09:00' : e.start, tz);
    out.push({ date: d, startAt, remindAt: startAt - Number(e.remind) * 60000 });
  }
  return out;
}

const MORNING = [
  'Ein neuer Tag voller Möglichkeiten – du schaffst das! ☀️', 'Kaffee, Kakao oder Tee? Hauptsache, du startest gut in den Tag ☕',
  'Heute wird ein guter Tag. Ich hab da so ein Gefühl ✨', 'Kleine Erinnerung: Du bist großartig 💙', 'Lächeln nicht vergessen – steht dir am besten 😊',
  'Die Sonne ist schon wach. Und du? 🌞', 'Atme tief durch und mach heute etwas, das dich glücklich macht 🌸', 'Du bist stärker, als du denkst 💪',
  'Heute ist ein perfekter Tag für etwas Schönes 🌈', 'Ein Schritt nach dem anderen – du machst das super 👣', 'Vergiss nicht, genug Wasser zu trinken 💧',
  'Jemand denkt heute an dich 💌', 'Heute darfst du stolz auf dich sein 🏆', 'Mach dir den Tag so schön, wie du bist 🌷',
  'Kleiner Tipp: Ein Lied, das du liebst, macht jeden Morgen besser 🎶', 'Du hast heute schon etwas geschafft: Aufstehen! 🎉',
  'Glück ist, wenn der Kaffee noch warm ist ☕', 'Lass dich heute nicht stressen – du hast alles im Griff 🧘', 'Heute ist dein Tag! 🌟',
  'Gib dem Tag eine Chance, wunderbar zu werden 🦋', 'Neuer Tag, neues Glück 🍀', 'Schon gewusst? Du bist der Grund, warum es diese App gibt 💙',
  'Mut tut gut. Probier heute etwas Neues aus 🚀', 'Du bist wie ein Sonnenstrahl an einem grauen Tag 🌤️', 'Heute wird gelacht! 😄',
  'Ein bisschen Chaos ist okay. Du machst das trotzdem toll 🌪️💫', 'Denk dran: Pausen sind auch produktiv 🛋️', 'Guten Morgen, Sonnenschein! 🌻',
]
const DIARY = [
  'Du hast heute noch nichts geschrieben. Wie war dein Tag? ✍️', 'Dein Tagebuch wartet auf dich 📖 Was ist heute passiert?',
  'Was war heute das Schönste? Schreib es auf, bevor du es vergisst 🌙', 'Kurzer Gedanke zum Tag? Ein Satz reicht schon ✨',
  'Heute noch ein Eintrag? Dein zukünftiges Ich freut sich darüber 💭', 'Wie fühlst du dich heute? Dein Tagebuch hört zu 💙',
]

// Tägliche Mitteilungen pro Gerät (Guten Morgen, Tagebuch-Erinnerung)
export function dailyMessages(subs, data, sent, nowMs) {
  const out = [];
  for (const s of subs) {
    const p = s.prefs; if (!p) continue;      // Gerät hat seine Einstellungen noch nicht gemeldet
    const tz = p.tz || 'Europe/Berlin', today = dayKey(nowMs, tz);
    const due = (on, hm) => { if (!on || !hm) return false; const at = zoned(today, hm, tz); return nowMs >= at - EARLY && nowMs < at + 3 * 3600e3; };
    const pick = (list, salt) => list[(dnum(today) * 7 + salt) % list.length];
    if (due(p.morning, p.morningTime) && !sent[`m:${s.id}:${today}`])
      out.push({ key: `m:${s.id}:${today}`, sub: s, payload: { title: '☀️ Guten Morgen, Lena!', body: pick(MORNING, 0), url: './?open=notes', tag: 'morgen-' + today } });
    const wrote = (data.notes || []).some(n => !n.deleted && n.date === today);
    if (due(p.diary, p.diaryTime) && !wrote && !sent[`d:${s.id}:${today}`])
      out.push({ key: `d:${s.id}:${today}`, sub: s, payload: { title: '✍️ Tagebuch', body: pick(DIARY, 3), url: './?open=notes&new=1', tag: 'tagebuch-' + today } });
  }
  return out;
}

// Welche Erinnerungen sind jetzt dran? (reine Funktion, damit testbar)
export function dueReminders(data, sent, nowMs) {
  const out = [];
  for (const e of data.events || []) {
    if (e.deleted || !e.title) continue;
    for (const o of eventOccurrences(e, nowMs)) {
      if (!o.remindAt || o.remindAt > nowMs + EARLY || o.remindAt < nowMs - MAX_LATE) continue;
      // Termin hat schon begonnen (z. B. zu spät eingetragen) → keine Erinnerung mehr; ganztägige gelten den ganzen Tag
      if (!e.allDay && o.startAt && o.startAt < nowMs - 60e3) continue;
      const key = `e:${e.id}:${o.remindAt}`; if (sent[key]) continue;
      const when = whenText(o.date, e.tz, nowMs);
      const time = e.allDay ? 'ganztägig' : `um ${fmtTime(o.startAt, e.tz)}`;
      out.push({ key, payload: { title: `📅 ${e.title}`, body: `${when} ${time}${e.place ? ' · ' + e.place : ''}`,
        url: `./?open=cal&day=${o.date}`, tag: key } });
    }
  }
  for (const t of data.todos || []) {
    if (t.deleted || t.done || !t.remindAt || !t.text) continue;
    if (t.remindAt > nowMs + EARLY || t.remindAt < nowMs - MAX_LATE) continue;
    const key = `t:${t.id}:${t.remindAt}`; if (sent[key]) continue;
    const when = whenText(t.due, t.tz, nowMs).replace(/^Heute$/, 'heute').replace(/^Morgen$/, 'morgen').replace(/^Übermorgen$/, 'übermorgen');
    out.push({ key, payload: { title: '✅ Aufgabe', body: `${t.text} – fällig ${/^[a-zü]/.test(when) ? when : 'am ' + when}`, url: './?open=todo', tag: key } });
  }
  return out;
}

async function main() {
  if (!DATA_TOKEN || !VAPID_PRIVATE_KEY) { console.log('⚠️  Secrets fehlen – keine Erinnerungen gesendet.'); return; }
  const nowMs = Date.now();
  const { data } = await readJson(DATA_FILE, { events: [], todos: [] });
  const sentFile = await readJson(SENT_FILE, {});
  const sent = sentFile.data || {};
  const subsFile = await readJson(SUBS_FILE, []);
  const subs = subsFile.data || [];
  if (!subs.length) { console.log('Kein Gerät angemeldet.'); return; }
  console.log(`${new Date(nowMs).toLocaleString('de-DE', { timeZone: 'Europe/Berlin' })} · ${subs.length} Geräte: ` +
    subs.map(x => `${x.device}${x.prefs ? ` (Morgen ${x.prefs.morning ? x.prefs.morningTime : 'aus'}, Tagebuch ${x.prefs.diary ? x.prefs.diaryTime : 'aus'})` : ' (noch keine Einstellungen)'}`).join(', '));
  const due = [...dueReminders(data, sent, nowMs), ...dailyMessages(subs, data, sent, nowMs)];
  if (!due.length) { console.log('Gerade nichts fällig.'); return; }
  webpush.setVapidDetails('https://larsen140.github.io/Lenas-Tagebuch/', VAPID_PUBLIC, VAPID_PRIVATE_KEY.trim());

  const gone = new Set();
  for (const r of due) {
    let ok = false;
    for (const s of (r.sub ? [r.sub] : subs)) {   // tägliche Grüße nur an das jeweilige Gerät
      if (gone.has(s.endpoint)) continue;
      try { await webpush.sendNotification({ endpoint: s.endpoint, keys: s.keys }, JSON.stringify(r.payload), { TTL: 3600, urgency: 'high' }); ok = true; }
      catch (e) { if (e.statusCode === 404 || e.statusCode === 410) gone.add(s.endpoint); else console.log('Fehler', e.statusCode || '', e.body || e.message); }
    }
    console.log(`${ok ? '✓' : '✗'} ${r.payload.title} – ${r.payload.body}`);
    sent[r.key] = nowMs;
  }
  // gesendete merken (Einträge älter als 4 Tage aufräumen)
  for (const [k, v] of Object.entries(sent)) if (v < nowMs - 4 * 864e5) delete sent[k];
  await writeJson(SENT_FILE, sent, sentFile.sha, 'Erinnerungen gesendet');
  if (gone.size) await writeJson(SUBS_FILE, subs.filter(s => !gone.has(s.endpoint)), subsFile.sha, 'Abgemeldete Geräte entfernt');
}

if (process.argv[1] && process.argv[1].endsWith('erinnerungen.mjs')) main().catch(e => console.log('Fehler:', e.message));
