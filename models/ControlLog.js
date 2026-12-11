const mongoose = require('mongoose');

// Audit trail: who switched what from the website, and whether the Arduino confirmed it.
const controlLogSchema = new mongoose.Schema(
  {
    ws: { type: mongoose.Schema.Types.ObjectId, required: true },   // workspace this row belongs to
    userName: String,
    userEmail: String,
    load: String,        // '1' | '2' | 'all'
    action: String,      // 'off' | 'allow'
    command: String,     // what was sent to the Arduino, e.g. OFF1
    confirmed: Boolean,  // did the next Arduino reading show the new state?
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

module.exports = mongoose.model('ControlLog', controlLogSchema);
