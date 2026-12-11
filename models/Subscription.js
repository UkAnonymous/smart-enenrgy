const mongoose = require('mongoose');

// One recipient (email / SMS number / WhatsApp number) added by a user.
// createdAt = when it was connected. Removing it deletes the document = reports stop.
const subscriptionSchema = new mongoose.Schema(
  {
    ws: { type: mongoose.Schema.Types.ObjectId, required: true },   // workspace this row belongs to
    user: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
    channel: { type: String, enum: ['email', 'sms', 'whatsapp'], required: true },
    target: { type: String, required: true },          // email address or +E.164 phone number
    intervalMin: { type: Number, default: 60 },        // report every N minutes
    alerts: { type: Boolean, default: true },          // instant message on alarm / trip
    token: { type: String, required: true, unique: true }, // for the unsubscribe link
    lastSentAt: Date,        // end of the last successful report period
    lastAttemptAt: Date,
    lastError: { type: String, default: '' },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Subscription', subscriptionSchema);
