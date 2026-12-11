// A virtual Arduino. Accounts that do not own the physical device (normal users, extra admins) get
// their own simulated live feed, so every workspace has fresh, private data.
// It speaks the same language as the real board: same fields, same statuses, same OFFx / ALLOWx commands.
const TICK_MS = 2000;

function create({ onValues, energy = { e1: 0, e2: 0 } }) {
  const phase = Math.random() * Math.PI * 2;
  const base = { 1: 0.26 + Math.random() * 0.12, 2: 0.16 + Math.random() * 0.1 };   // A
  const sw = { 1: true, 2: true };          // "physical switches"
  const remote = { 1: false, 2: false };    // switched OFF from the website
  let e = { ...energy };
  let timer = null;

  const status = (n) => (remote[n] ? 'REMOTE_OFF' : sw[n] ? 'ON' : 'OFF');
  const noise = (a) => (Math.random() - 0.5) * 2 * a;

  function tick() {
    const t = Date.now();
    const voltage = 230 + 3 * Math.sin(t / 60000 + phase) + noise(0.6);
    const out = { voltage: +voltage.toFixed(2), alarm: 'NORMAL' };
    for (const n of [1, 2]) {
      const running = sw[n] && !remote[n];
      const swing = 1 + 0.25 * Math.sin(t / 45000 + phase + n);
      const current = running ? Math.max(0.01, base[n] * swing + noise(0.01)) : 0;
      const power = voltage * current;                                  // VA
      e['e' + n] += (power / 1000) * (TICK_MS / 3600000);               // kWh
      out['current' + n] = +current.toFixed(3);
      out['power' + n] = +power.toFixed(2);
      out['energy' + n] = +e['e' + n].toFixed(6);
      out['status' + n] = status(n);
    }
    onValues(out);
  }

  return {
    start() { if (!timer) { tick(); timer = setInterval(tick, TICK_MS); timer.unref(); } },
    stop() { if (timer) { clearInterval(timer); timer = null; } },
    get running() { return !!timer; },
    command(cmd) {
      const m = /^(OFF|ALLOW)(1|2|ALL)$/.exec(String(cmd));
      if (!m) return Promise.reject(new Error('Unknown command'));
      const loads = m[2] === 'ALL' ? [1, 2] : [Number(m[2])];
      loads.forEach((n) => { remote[n] = m[1] === 'OFF'; });
      return Promise.resolve();
    },
  };
}

module.exports = { create };
