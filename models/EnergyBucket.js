const mongoose = require('mongoose');

// Energy used (kWh) per hour and per day, updated while readings arrive.
// Makes daily / monthly history and cost fast, even with millions of readings.
const bucketSchema = new mongoose.Schema({
  ws: { type: mongoose.Schema.Types.ObjectId, required: true },
  kind: { type: String, enum: ['hour', 'day'], required: true },
  key: { type: String, required: true },     // day: 2026-12-05   hour: 2026-12-05 14
  e1: { type: Number, default: 0 },
  e2: { type: Number, default: 0 },
});
bucketSchema.index({ ws: 1, kind: 1, key: 1 }, { unique: true });

module.exports = mongoose.model('EnergyBucket', bucketSchema);
