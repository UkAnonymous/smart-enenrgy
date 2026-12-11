const { SerialPort, ReadlineParser } = require('serialport');

const BAUD_RATE = Number(process.env.BAUD_RATE) || 9600;
const REQUIRED = ['voltage', 'current1', 'current2', 'power1', 'power2',
                  'energy1', 'energy2', 'status1', 'status2', 'alarm'];

// The physical Arduino belongs to ONE workspace (the device owner, see services/runtime.js).
// This module only talks to the hardware and hands every complete reading to the sink.
let sink = null;
let state = {};          // values collected from the current block of lines
let serial = { connected: false, port: null, error: null };
let reconnectTimer = null;
let activePort = null;   // the open serial port (used to send commands)
let reportedLimits = null; // alarm limits the Arduino says it is using ("Limits:" line)
let lastReply = null;      // last ACK / ERR line the Arduino answered to a command

/* ---------- Parser for your Serial format ----------
   Supply Voltage: 1.01 V
   Load 1 Current: 0.125 A
   Load 2 Current: 0.138 A
   Load 1 Power (apparent): 0.13 VA
   Load 2 Power (apparent): 0.14 VA
   Load 1 Energy: 0.000000 kWh
   Load 2 Energy: 0.000000 kWh
   Load 1 Status: OFF
   Load 2 Status: OFF
   Alarm: NORMAL          <- last line of each block = reading complete */
const NUM = '(-?\\d+(?:\\.\\d+)?)';
function parseLine(line) {
  line = line.trim();
  if (!line) return null;
  let m;
  if (/^(ACK|ERR)\b/.test(line)) {
    lastReply = line;
    if (/^ERR/.test(line)) console.warn('Arduino replied: ' + line);
    return null;
  }
  if ((m = line.match(new RegExp('^Supply Voltage\\s*:\\s*' + NUM, 'i')))) state.voltage = parseFloat(m[1]);
  else if ((m = line.match(new RegExp('^Load\\s*([12])\\s*Current\\s*:\\s*' + NUM, 'i')))) state['current' + m[1]] = parseFloat(m[2]);
  else if ((m = line.match(new RegExp('^Load\\s*([12])\\s*Power[^:]*:\\s*' + NUM, 'i')))) state['power' + m[1]] = parseFloat(m[2]);
  else if ((m = line.match(new RegExp('^Load\\s*([12])\\s*Energy\\s*:\\s*' + NUM, 'i')))) state['energy' + m[1]] = parseFloat(m[2]);
  else if ((m = line.match(/^Load\s*([12])\s*Status\s*:\s*(\S+)/i))) state['status' + m[1]] = m[2].toUpperCase();
  else if ((m = line.match(/^Limits\s*:/i))) {
    const lim = {};
    for (const k of ['VH', 'VL', 'VM', 'OC']) {
      const x = line.match(new RegExp(k + '\\s*=\\s*' + NUM, 'i'));
      if (x) lim[k] = parseFloat(x[1]);
    }
    reportedLimits = lim;
  }
  else if ((m = line.match(/^Alarm\s*:\s*(.+)$/i))) {
    state.alarm = m[1].trim().toUpperCase();
    if (REQUIRED.every((k) => k in state)) return { ...state };
  }
  return null;
}

function handleValues(values) {
  if (sink) Promise.resolve(sink(values)).catch((e) => console.error('Reading handling failed:', e.message));
}

/* ---------- Port detection ---------- */
async function findPort() {
  const wanted = (process.env.SERIAL_PORT || 'auto').trim();
  if (wanted.toLowerCase() !== 'auto') return wanted;
  const ports = await SerialPort.list();
  const looksLikeArduino = (p) =>
    /arduino|wch|ch340|ch910|cp210|silicon labs|ftdi|usb serial|usb-serial/i
      .test(`${p.manufacturer || ''} ${p.friendlyName || ''} ${p.pnpId || ''}`);
  const found = ports.find(looksLikeArduino) || ports.find((p) => p.vendorId);
  return found ? found.path : null;
}

/* ---------- Connect + auto reconnect ---------- */
function scheduleReconnect() {
  if (reconnectTimer) return;
  reconnectTimer = setTimeout(() => { reconnectTimer = null; connect(); }, 3000);
}

async function connect() {
  let path;
  try { path = await findPort(); } catch (e) { path = null; }
  if (!path) {
    serial = { connected: false, port: null, error: 'No Arduino found. Plug in the USB cable.' };
    console.log(serial.error + ' Retrying...');
    return scheduleReconnect();
  }

  const port = new SerialPort({ path, baudRate: BAUD_RATE, autoOpen: false });
  port.open((err) => {
    if (err) {
      serial = { connected: false, port: path, error: `Cannot open ${path}: ${err.message}` };
      console.error(serial.error + '\n(Close Arduino IDE Serial Monitor / other programs using the port.) Retrying...');
      return scheduleReconnect();
    }
    serial = { connected: true, port: path, error: null };
    activePort = port;
    state = {};
    reportedLimits = null;   // the board resets when the port opens
    console.log(`Serial connected: ${path} @ ${BAUD_RATE}`);
  });

  port.on('close', () => {
    if (activePort === port) activePort = null;
    if (serial.connected) console.log('Serial disconnected. Reconnecting...');
    serial = { connected: false, port: path, error: 'Arduino disconnected' };
    scheduleReconnect();
  });
  port.on('error', (e) => console.error('Serial error:', e.message));

  const parser = port.pipe(new ReadlineParser({ delimiter: '\n' }));
  parser.on('data', (line) => {
    const values = parseLine(line);
    if (values) handleValues(values);
  });
}

// Sends one command line (e.g. OFF1) to the Arduino
function sendCommand(cmd) {
  return new Promise((resolve, reject) => {
    if (!activePort || !activePort.isOpen) return reject(new Error('Arduino is not connected'));
    activePort.write(cmd + '\n', (err) => {
      if (err) return reject(err);
      activePort.drain((e) => (e ? reject(e) : resolve()));
    });
  });
}

module.exports = {
  sendCommand,
  setSink: (fn) => { sink = fn; },
  start: connect,
  parseLine,
  getSerialStatus: () => serial,
  getReportedLimits: () => reportedLimits,
  getLastReply: () => lastReply,
};
