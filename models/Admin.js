const mongoose = require('mongoose');

// Collection "admins" in the smart_arduino database.
// Every admin owns one workspace (its id = this document's _id).
const adminSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true },
  },
  { timestamps: true, collection: 'admins' }
);

module.exports = mongoose.model('Admin', adminSchema);
