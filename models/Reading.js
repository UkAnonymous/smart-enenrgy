const mongoose = require('mongoose');

const readingSchema = new mongoose.Schema(
  {
    ws: { type: mongoose.Schema.Types.ObjectId, required: true },   // workspace this row belongs to
    voltage: Number,
    current1: Number, current2: Number,
    power1: Number,   power2: Number,
    energy1: Number,  energy2: Number,
    status1: String,  status2: String,
    alarm: String,
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);
readingSchema.index({ ws: 1, createdAt: -1 });

module.exports = mongoose.model('Reading', readingSchema);
