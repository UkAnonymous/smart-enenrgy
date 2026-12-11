// Run: npm run ports   -> shows all serial ports so you can find your Arduino
const { SerialPort } = require('serialport');
SerialPort.list().then((ports) => {
  if (!ports.length) return console.log('No serial ports found. Plug in the Arduino.');
  ports.forEach((p) => console.log(p.path, '-', p.manufacturer || p.friendlyName || 'unknown'));
});
