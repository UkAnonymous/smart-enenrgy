const mongoose = require('mongoose');

// One document (key 'main') holding all editable settings: tariff, limits, load management.
const settingSchema = new mongoose.Schema({
  ws: { type: mongoose.Schema.Types.ObjectId, required: true },
  key: { type: String, required: true },
  value: mongoose.Schema.Types.Mixed,
});

settingSchema.index({ ws: 1, key: 1 }, { unique: true });

module.exports = mongoose.model('Setting', settingSchema);
