const stripeService = require('../services/stripeService');
const orderService = require('../services/orderService');

const handleStripeWebhook = async (req, res, next) => {
  try {
    const event = stripeService.constructWebhookEvent(req.body, req.headers['stripe-signature']);
    await orderService.processStripeEvent(event);
    return res.status(200).json({ received: true });
  } catch (error) {
    return next(error);
  }
};

module.exports = { handleStripeWebhook };
