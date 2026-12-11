// Columns for the History table and CSV
module.exports = [
  { key: 'voltage',  label: 'Supply Voltage (V)',    dec: 2 },
  { key: 'current1', label: 'Load 1 Current (A)',    dec: 3 },
  { key: 'current2', label: 'Load 2 Current (A)',    dec: 3 },
  { key: 'power1',   label: 'Load 1 Power (VA)',     dec: 2 },
  { key: 'power2',   label: 'Load 2 Power (VA)',     dec: 2 },
  { key: 'energy1',  label: 'Load 1 Energy (kWh)',   dec: 6 },
  { key: 'energy2',  label: 'Load 2 Energy (kWh)',   dec: 6 },
  { key: 'status1',  label: 'Load 1 Status' },
  { key: 'status2',  label: 'Load 2 Status' },
  { key: 'alarm',    label: 'Alarm' },
];
