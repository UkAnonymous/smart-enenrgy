const Reading = require('../models/Reading');
const Subscription = require('../models/Subscription');
const FIELDS = require('../config/fields');
const runtime = require('./runtime');
const settings = require('./settings');

const BASE_URL = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
const CHECK_EVERY_MS = 30 * 1000;

/* ---------------- providers (only enabled when .env has credentials) ---------------- */
let mailer = null;
if (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS) {
  try {
    const port = Number(process.env.SMTP_PORT) || 465;
    mailer = require('nodemailer').createTransport({
      host: process.env.SMTP_HOST, port, secure: port === 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    });
  } catch (e) { console.error('Email disabled: nodemailer is not installed (run npm install).'); }
}

let twilioClient = null;
if (process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN) {
  try { twilioClient = require('twilio')(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN); }
  catch (e) { console.error('SMS/WhatsApp disabled: twilio is not installed (run npm install).'); }
}
const SMS_FROM = (process.env.TWILIO_SMS_FROM || '').trim();
const WA_FROM = (process.env.TWILIO_WHATSAPP_FROM || '').replace(/^whatsapp:/, '').trim();

const available = () => ({
  email: !!mailer,
  sms: !!(twilioClient && SMS_FROM),
  whatsapp: !!(twilioClient && WA_FROM),
});

/* ---------------- small helpers ---------------- */
const f = (v, d) => (Number.isFinite(Number(v)) ? Number(v).toFixed(d) : '--');
const when = (d) => new Date(d).toLocaleString();
const errText = (e) => ((e && e.code ? `[${e.code}] ` : '') + ((e && e.message) || String(e))).slice(0, 220);

function intervalLabel(m) {
  if (m === 1440) return '24 hours';
  if (m >= 60 && m % 60 === 0) return `${m / 60} hour${m === 60 ? '' : 's'}`;
  return `${m} minutes`;
}

const costText = (ws, sum) => {
  const st = settings.get(ws);
  return `${st.currency}${f((sum.energy1 + sum.energy2) * st.tariff, 2)}`;
};

// "98765 43210" -> +919876543210 (country code from DEFAULT_COUNTRY_CODE), or null if invalid
function normalizePhone(raw) {
  let p = String(raw || '').replace(/[\s\-()]/g, '');
  if (/^\d{10}$/.test(p)) p = (process.env.DEFAULT_COUNTRY_CODE || '+91') + p;
  if (p.startsWith('00')) p = '+' + p.slice(2);
  return /^\+[1-9]\d{7,14}$/.test(p) ? p : null;
}

/* ---------------- statistics for a period ---------------- */
const STAT_KEYS = ['voltage', 'current1', 'current2', 'power1', 'power2'];

function stat(vals) {
  vals = vals.filter(Number.isFinite);
  if (!vals.length) return null;
  let min = Infinity, max = -Infinity, sum = 0;
  for (const v of vals) { if (v < min) min = v; if (v > max) max = v; sum += v; }
  return { avg: sum / vals.length, min, max };
}

// Energy is a running counter on the Arduino (it restarts at 0 on reset), so add up the increases.
function energyUsed(vals) {
  vals = vals.filter(Number.isFinite);
  let total = 0;
  for (let i = 1; i < vals.length; i++) {
    const d = vals[i] - vals[i - 1];
    total += d >= 0 ? d : vals[i];
  }
  return total;
}

function summarise(rows) {          // rows must be oldest -> newest
  const col = (k) => rows.map((r) => Number(r[k]));
  return {
    count: rows.length,
    last: rows.length ? rows[rows.length - 1] : null,
    stats: Object.fromEntries(STAT_KEYS.map((k) => [k, stat(col(k))])),
    energy1: energyUsed(col('energy1')),
    energy2: energyUsed(col('energy2')),
  };
}

/* ---------------- message builders ---------------- */
function shortText(ws, sum, from, to) {
  const l = sum.last;
  if (!l) return `Smart Energy report ${when(to)}\nNo readings received since ${when(from)}. Check that the Arduino is connected.`;
  const load = (n) => `Load ${n}: ${l['status' + n]}, ${f(l['current' + n], 3)} A, ${f(l['power' + n], 1)} VA`;
  return [
    `Smart Energy report ${when(to)}`,
    `Voltage: ${f(l.voltage, 1)} V`,
    load(1),
    load(2),
    `Energy used since ${when(from)}: Load 1 ${f(sum.energy1, 5)} kWh, Load 2 ${f(sum.energy2, 5)} kWh`,
    `Estimated cost: ${costText(ws, sum)}`,
    `Alarm: ${l.alarm}`,
  ].join('\n');
}

function emailHtml(ws, sum, from, to, unsubUrl) {
  const l = sum.last;
  const row = (name, key, unit, d) => {
    const s = sum.stats[key];
    return s ? `<tr><td style="padding:6px 10px">${name}</td><td style="padding:6px 10px">${f(s.avg, d)}</td><td style="padding:6px 10px">${f(s.min, d)}</td><td style="padding:6px 10px">${f(s.max, d)}</td><td style="padding:6px 10px;color:#666">${unit}</td></tr>` : '';
  };
  const head = 'style="padding:6px 10px;text-align:left;background:#eef2f7"';
  return `<div style="font-family:Segoe UI,Arial,sans-serif;max-width:620px;margin:auto;color:#1b2333">
  <h2 style="margin:0 0 4px">&#9889; Smart Energy report</h2>
  <p style="color:#666;margin:0 0 16px">${when(from)} &rarr; ${when(to)} &middot; ${sum.count} readings</p>
  ${l ? `<p><b>Now:</b> ${f(l.voltage, 1)} V &middot; Load 1 <b>${l.status1}</b> (${f(l.current1, 3)} A) &middot; Load 2 <b>${l.status2}</b> (${f(l.current2, 3)} A) &middot; Alarm <b>${l.alarm}</b></p>
  <table style="border-collapse:collapse;width:100%;font-size:14px"><tr><th ${head}>Reading</th><th ${head}>Average</th><th ${head}>Min</th><th ${head}>Max</th><th ${head}></th></tr>
    ${row('Voltage', 'voltage', 'V', 1)}${row('Load 1 current', 'current1', 'A', 3)}${row('Load 2 current', 'current2', 'A', 3)}
    ${row('Load 1 power', 'power1', 'VA', 2)}${row('Load 2 power', 'power2', 'VA', 2)}
  </table>
  <p><b>Energy used in this period:</b> Load 1 ${f(sum.energy1, 5)} kWh &middot; Load 2 ${f(sum.energy2, 5)} kWh &middot; <b>Estimated cost:</b> ${costText(ws, sum)}</p>
  <p style="color:#666;font-size:13px">All readings of this period are attached as a CSV file.</p>`
  : '<p>No readings were received in this period. Check that the Arduino is connected.</p>'}
  <hr style="border:0;border-top:1px solid #ddd">
  <p style="font-size:12px;color:#888">You get this because this address was added in Smart Energy. <a href="${unsubUrl}">Stop these emails</a></p></div>`;
}

function toCsv(rows) {
  const head = 'Time,' + FIELDS.map((x) => x.label).join(',');
  return [head].concat(rows.map((r) => new Date(r.createdAt).toISOString() + ',' + FIELDS.map((x) => r[x.key]).join(','))).join('\n');
}

function alertText(values, trippedNow) {
  const parts = trippedNow.map((n) => `Load ${n} TRIPPED (overcurrent protection)`);
  if (!parts.length) parts.push(`Alarm ${values.alarm}`);
  return `ALERT Smart Energy ${when(new Date())}: ${parts.join(', ')}.\nCurrent: Load 1 ${f(values.current1, 3)} A, Load 2 ${f(values.current2, 3)} A. Alarm: ${values.alarm}.`;
}

/* ---------------- delivery ---------------- */
async function deliver(sub, { subject, text, html, attachments }) {
  if (sub.channel === 'email') {
    if (!mailer) throw new Error('Email is not set up on the server');
    await mailer.sendMail({
      from: process.env.MAIL_FROM || process.env.SMTP_USER,
      to: sub.target, subject, text, html, attachments,
    });
  } else if (sub.channel === 'sms') {
    if (!twilioClient || !SMS_FROM) throw new Error('SMS is not set up on the server');
    await twilioClient.messages.create({ from: SMS_FROM, to: sub.target, body: text });
  } else if (sub.channel === 'whatsapp') {
    if (!twilioClient || !WA_FROM) throw new Error('WhatsApp is not set up on the server');
    await twilioClient.messages.create({ from: 'whatsapp:' + WA_FROM, to: 'whatsapp:' + sub.target, body: text });
  }
}

async function sendWelcome(sub) {
  const l = runtime.getLatest(sub.ws);
  let text = `Smart Energy: connected. You will get readings every ${intervalLabel(sub.intervalMin)}` +
    `${sub.alerts ? ' and an instant alert if an alarm or trip happens' : ''}, until you remove this.`;
  if (l) text += `\nRight now: ${f(l.voltage, 1)} V, Load 1 ${l.status1} ${f(l.current1, 3)} A, Load 2 ${l.status2} ${f(l.current2, 3)} A, Alarm ${l.alarm}`;
  const unsub = `${BASE_URL}/unsubscribe/${sub.token}`;
  const payload = { subject: 'Smart Energy: connected', text };
  if (sub.channel === 'email') {
    payload.text += `\n\nStop these emails: ${unsub}`;
    payload.html = `<div style="font-family:Segoe UI,Arial,sans-serif"><h2>&#9889; Smart Energy: connected</h2><p>${text.replace(/\n/g, '<br>')}</p><p style="font-size:12px;color:#888"><a href="${unsub}">Stop these emails</a></p></div>`;
  }
  await deliver(sub, payload);
}

async function sendDigest(sub, to) {
  const from = sub.lastSentAt || sub.createdAt;        // period = since last report (or since connected)
  const rows = await Reading.find({ ws: sub.ws, createdAt: { $gt: from, $lte: to } }).sort({ createdAt: 1 }).limit(20000).lean();
  const sum = summarise(rows);
  const payload = { subject: 'Smart Energy report', text: shortText(sub.ws, sum, from, to) };
  if (sub.channel === 'email') {
    const unsub = `${BASE_URL}/unsubscribe/${sub.token}`;
    payload.html = emailHtml(sub.ws, sum, from, to, unsub);
    payload.text += `\n\nStop these emails: ${unsub}`;
    if (rows.length) {
      const stamp = to.toISOString().slice(0, 16).replace(/[:T]/g, '-');
      payload.attachments = [{ filename: `readings_${stamp}.csv`, content: toCsv(rows) }];
    }
  }
  await deliver(sub, payload);
}

// sends one report now; returns true on success
async function runDigest(sub) {
  const to = new Date();
  sub.lastAttemptAt = to;
  try {
    await sendDigest(sub, to);
    sub.lastSentAt = to;
    sub.lastError = '';
  } catch (e) {
    sub.lastError = errText(e);
    console.error(`Report to ${sub.channel}:${sub.target} failed: ${sub.lastError}`);
  }
  await sub.save();
  return !sub.lastError;
}

/* ---------------- scheduler + instant alerts ---------------- */
let busy = false;
async function tickDue() {
  if (busy) return;
  busy = true;
  try {
    const subs = await Subscription.find({});
    const now = Date.now();
    for (const sub of subs) {
      const base = new Date(sub.lastAttemptAt || sub.lastSentAt || sub.createdAt).getTime();
      if (now - base >= sub.intervalMin * 60 * 1000) await runDigest(sub);
    }
  } catch (e) { console.error('Notifier error:', e.message); }
  finally { busy = false; }
}

// sends one text to every recipient that has instant alerts switched on
// (only the recipients of THIS workspace)
async function broadcast(ws, text) {
  const subs = await Subscription.find({ ws, alerts: true });
  for (const sub of subs) {
    try {
      await deliver(sub, { subject: 'ALERT: Smart Energy', text, html: `<p><b>${text.replace(/\n/g, '<br>')}</b></p>` });
    } catch (e) { console.error(`Alert to ${sub.channel}:${sub.target} failed: ${errText(e)}`); }
  }
}

async function onAlert(ws, { values, trippedNow }) {
  try {
    const subs = await Subscription.find({ ws, alerts: true });
    const text = alertText(values, trippedNow);
    for (const sub of subs) {
      try {
        await deliver(sub, { subject: 'ALERT: Smart Energy alarm', text, html: `<p><b>${text.replace(/\n/g, '<br>')}</b></p>` });
      } catch (e) { console.error(`Alert to ${sub.channel}:${sub.target} failed: ${errText(e)}`); }
    }
  } catch (e) { console.error('Alert error:', e.message); }
}

function start() {
  const a = available();
  console.log(`Notifications: email ${a.email ? 'ready' : 'off'}, SMS ${a.sms ? 'ready' : 'off'}, WhatsApp ${a.whatsapp ? 'ready' : 'off'}`);
  setInterval(tickDue, CHECK_EVERY_MS);
  runtime.events.on('alert', onAlert);
}

module.exports = {
  start, broadcast, available, sendWelcome, runDigest, normalizePhone, intervalLabel, errText,
  summarise, shortText, alertText,
};
