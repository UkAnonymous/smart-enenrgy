const mongoose = require('mongoose');

// Alerts and management events: anomalies, trips, load shedding, remote actions...
// resolvedAt empty = still active.
const eventSchema = new mongoose.Schema(
  {
    ws: { type: mongoose.Schema.Types.ObjectId, required: true },   // workspace this row belongs to
    type: { type: String, required: true },
    severity: { type: String, enum: ['info', 'warning', 'critical'], default: 'warning' },
    load: { type: Number, default: 0 },      // 0 = whole system, 1 / 2 = that load
    message: { type: String, required: true },
    value: Number,
    threshold: Number,
    startedAt: { type: Date, default: Date.now },
    resolvedAt: Date,
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);
eventSchema.index({ ws: 1, startedAt: -1 });
eventSchema.index({ ws: 1, resolvedAt: 1 });

module.exports = mongoose.model('Event', eventSchema);
