// Page definitions. Edit units / colors / decimals here.
module.exports = {
  voltage: { label: 'Voltage', icon: '⚡', unit: 'V', dec: 2,
    series: [{ field: 'voltage', name: 'Supply Voltage', color: '#38bdf8' }] },
  current: { label: 'Current', icon: '〰️', unit: 'A', dec: 3,
    series: [{ field: 'current1', name: 'Load 1', color: '#f472b6', status: 'status1' },
             { field: 'current2', name: 'Load 2', color: '#fb923c', status: 'status2' }] },
  power: { label: 'Power', icon: '🔌', unit: 'VA', dec: 2,
    series: [{ field: 'power1', name: 'Load 1 (apparent)', color: '#facc15' },
             { field: 'power2', name: 'Load 2 (apparent)', color: '#a3e635' }] },
  load: { label: 'Load', icon: '💡', type: 'status' },
  energy: { label: 'Energy', icon: '🔋', unit: 'kWh', dec: 6,
    series: [{ field: 'energy1', name: 'Load 1', color: '#4ade80' },
             { field: 'energy2', name: 'Load 2', color: '#2dd4bf' }] },
};
