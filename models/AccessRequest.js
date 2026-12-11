const mongoose = require('mongoose');

// "Please let me see this admin's dashboard." Created when someone signs up as a delegate.
// The admin gets an email with Approve / Deny buttons. Only the SHA-256 of the email token is stored.
const accessRequestSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    admin: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', required: true, index: true },
    status: { type: String, enum: ['pending', 'approved', 'denied', 'revoked'], default: 'pending' },
    tokenHash: { type: String, index: true },     // cleared as soon as the admin decides
    tokenExpires: Date,                            // the email link stops working after this
    decidedAt: Date,
    accessUntil: Date,                             // empty = until the admin revokes
    controlLoads: { type: [Number], default: [] }, // loads this delegate may switch OFF / release (admin decides)
    lastSentAt: Date,
    sentCount: { type: Number, default: 0 },
  },
  { timestamps: true, collection: 'accessrequests' }
);

module.exports = mongoose.model('AccessRequest', accessRequestSchema);
