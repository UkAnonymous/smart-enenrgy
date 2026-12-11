const mongoose = require('mongoose');

// Collection "users" in the smart_arduino database.
//   kind 'normal'   : an independent account with its OWN workspace (own data, own settings)
//   kind 'delegate' : a stand-in for an admin. Has no data of its own; after the admin approves the
//                     request (AccessRequest) it sees that admin's workspace until access expires / is revoked.
const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true },
    kind: { type: String, enum: ['normal', 'delegate'], default: 'normal' },
  },
  { timestamps: true, collection: 'users' }
);

module.exports = mongoose.model('User', userSchema);
