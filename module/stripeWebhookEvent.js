const mongoose = require('mongoose');

const stripeWebhookEventSchema = new mongoose.Schema({
  eventId: { type: String, required: true, unique: true },
  type: { type: String, required: true },
  processedAt: { type: Date, default: Date.now },
}, { collection: 'stripeWebhookEvents' });

module.exports = mongoose.model('StripeWebhookEvent', stripeWebhookEventSchema);
