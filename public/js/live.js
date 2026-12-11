// Live updates: numbers, bulbs, badges, charts, status pill. Polls /api/latest every second.
const POLL_MS = 1000, MAX_POINTS = 30;
const statusEl = document.getElementById('status');
const badgeClass = (v) => (v === 'ON' || v === 'NORMAL' ? 'on' : v === 'OFF' ? 'off' : v === 'REMOTE_OFF' ? 'remote' : 'alarm');
const charts = [];
const timeLabel = (d) => new Date(d).toLocaleTimeString();

function setStatus(text, cls) {
  if (statusEl) statusEl.innerHTML = `<span class="dot ${cls || ''}"></span>${text}`;
}

/* ---------- charts ---------- */
function makeChart(canvas) {
  const m = window.METRICS[canvas.dataset.metric];
  const mini = !!canvas.dataset.mini;
  const grid = { color: 'rgba(255,255,255,.06)' };
  const chart = new Chart(canvas, {
    type: 'line',
    data: { labels: [], datasets: m.series.map((s) => ({
      label: `${s.name} (${m.unit})`, data: [], borderColor: s.color,
      backgroundColor: s.color + '22', fill: mini || m.series.length === 1,
      tension: 0.35, pointRadius: 0, borderWidth: 2.5 })) },
    options: {
      responsive: true, maintainAspectRatio: false, animation: false,
      interaction: { mode: 'index', intersect: false },
      scales: mini ? { x: { display: false }, y: { display: false } }
                   : { x: { ticks: { color: '#8b97b1', maxTicksLimit: 8 }, grid },
                       y: { ticks: { color: '#8b97b1' }, grid } },
      plugins: { legend: { display: !mini, labels: { color: '#e8edf7' } }, tooltip: { enabled: !mini } },
    },
  });
  charts.push({ chart, m });
}

function pushPoint(label, d) {
  charts.forEach(({ chart, m }) => {
    chart.data.labels.push(label);
    m.series.forEach((s, i) => chart.data.datasets[i].data.push(Number(d[s.field])));
    if (chart.data.labels.length > MAX_POINTS) {
      chart.data.labels.shift();
      chart.data.datasets.forEach((ds) => ds.data.shift());
    }
    chart.update();
  });
}

async function initCharts() {
  if (!window.Chart) return;
  document.querySelectorAll('canvas[data-metric]').forEach(makeChart);
  if (!charts.length) return;
  // pre-fill with this user's most recent stored readings
  try {
    const r = await fetch('/api/history?limit=' + MAX_POINTS, { cache: 'no-store' });
    if (r.ok) (await r.json()).reverse().forEach((row) => pushPoint(timeLabel(row.createdAt), row));
  } catch (e) { /* ignore */ }
}

/* ---------- bulbs: tap for details ---------- */
document.querySelectorAll('.bulbcard').forEach((card) => {
  card.addEventListener('click', (ev) => {
    if (ev.target.closest('[data-ctl]')) return;   // control buttons must not flip the card
    card.classList.toggle('open');
    const b = card.querySelector('.bulb');
    b.classList.remove('poke'); void b.offsetWidth; b.classList.add('poke');
  });
});

/* ---------- remote control buttons ---------- */
function toast(text, kind) {
  let box = document.getElementById('toasts');
  if (!box) { box = document.createElement('div'); box.id = 'toasts'; document.body.appendChild(box); }
  const t = document.createElement('div');
  t.className = 'toast ' + (kind || '');
  t.textContent = text;
  box.appendChild(t);
  setTimeout(() => t.remove(), 5000);
}

document.addEventListener('click', async (ev) => {
  const btn = ev.target.closest('[data-ctl]');
  if (!btn) return;
  ev.preventDefault();
  const load = btn.dataset.load, action = btn.dataset.action;
  const what = load === 'all' ? 'the whole system (both loads)' : `Load ${load}`;
  if (action === 'off' && !confirm(`Turn OFF ${what} now?`)) return;
  btn.disabled = true;
  toast('Sending command...');
  try {
    const r = await fetch('/api/control', { method: 'POST', body: new URLSearchParams({ load, action }) });
    const d = await r.json();
    if (r.status === 401) { window.location = '/login'; return; }
    toast(d.ok ? d.message : (d.error || 'Failed'), d.ok ? (d.confirmed ? 'ok' : 'wait') : 'bad');
  } catch (e) {
    toast('Server not reachable', 'bad');
  }
  btn.disabled = false;
});

/* ---------- live tick ---------- */
async function tick() {
  try {
    const r = await fetch('/api/latest', { cache: 'no-store' });
    if (r.status === 401) { window.location = '/login'; return; }
    const d = await r.json();
    if (!r.ok) {
      const sr = d.serial || {};
      setStatus(sr.connected ? `Connected to ${sr.port} - waiting for data...` : (sr.error || 'Arduino not connected'), 'wait');
      return;
    }

    document.querySelectorAll('[data-live]').forEach((el) => {
      el.textContent = Number(d[el.dataset.live]).toFixed(Number(el.dataset.dec));
    });

    document.querySelectorAll('[data-text]').forEach((el) => {
      const v = d[el.dataset.text];
      el.textContent = String(v).replace('_', ' ');
      el.className = 'badge ' + (el.classList.contains('sm') ? 'sm ' : '') + badgeClass(v);
      if (el.dataset.text === 'alarm') {
        const card = el.closest('.card');
        if (card) card.classList.toggle('alert', v !== 'NORMAL');
      }
    });

    document.querySelectorAll('[data-bulb]').forEach((el) => {
      if (!el.dataset.bulb) return;
      const on = d[el.dataset.bulb] === 'ON';
      const was = el.classList.contains('on');
      el.classList.toggle('on', on);
      el.classList.toggle('off', !on);
      if (on && !was) { el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 900); }
      const card = el.closest('.card');
      if (card && card.classList.contains('bulbcard')) card.classList.toggle('lit', on);
    });
    // metric-page cards that own a small bulb
    document.querySelectorAll('.card:has(.bulb.small)').forEach((card) => {
      const b = card.querySelector('.bulb');
      if (b) card.classList.toggle('lit', b.classList.contains('on'));
    });

    pushPoint(timeLabel(Date.now()), d);

    const fresh = Date.now() - new Date(d.timestamp).getTime() < 5000;
    const src = d.serial.demo ? 'Live demo data (no hardware linked to this account)' : `Live from Arduino (${d.serial.port})`;
    setStatus(fresh ? src : 'No recent data - check Arduino connection', fresh ? '' : 'wait');
  } catch (e) {
    setStatus('Server not reachable', 'wait');
  }
}

initCharts().then(() => { tick(); setInterval(tick, POLL_MS); });

/* ---------- energy / cost / alerts (polled every 5 s) ---------- */
async function loadSummary() {
  try {
    const r = await fetch('/api/summary', { cache: 'no-store' });
    if (!r.ok) return;
    const d = await r.json();
    const set = (k, v) => document.querySelectorAll(`[data-sum="${k}"]`).forEach((el) => { el.textContent = v; });
    set('todayKwh', d.energy.today.total.toFixed(4));
    set('todayL1', d.energy.today.e1.toFixed(4));
    set('todayL2', d.energy.today.e2.toFixed(4));
    set('todayCost', d.energy.today.cost.toFixed(2));
    set('monthKwh', d.energy.month.total.toFixed(3));
    set('monthCost', d.energy.month.cost.toFixed(2));
    set('currency', d.tariff.currency);
    set('rate', d.tariff.rate);

    const badgeEl = document.getElementById('alertBadge');
    if (badgeEl) { badgeEl.textContent = d.alerts.length; badgeEl.hidden = d.alerts.length === 0; }

    const list = document.getElementById('alertList');
    if (list) {
      list.innerHTML = '';
      if (!d.alerts.length) {
        const ok = document.createElement('div');
        ok.className = 'alertrow ok';
        ok.textContent = '✓ All clear';
        list.appendChild(ok);
      }
      d.alerts.forEach((a) => {
        const row = document.createElement('div');
        row.className = 'alertrow sev-' + a.severity;
        row.textContent = a.message;
        list.appendChild(row);
      });
    }
  } catch (e) { /* ignore */ }
}
loadSummary();
setInterval(loadSummary, 5000);
