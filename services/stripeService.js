const Stripe = require('stripe');
const { ApiError } = require('../middleware/errorHandler');

let stripeClient;
let stripeSecretInUse;

const getStripeClient = () => {
  const secretKey = process.env.STRIPE_SECRET_KEY;
  if (!secretKey || !secretKey.startsWith('sk_test_')) {
    throw new ApiError(503, 'Stripe test payments are not configured', 'PAYMENTS_NOT_CONFIGURED');
  }
  if (!stripeClient || stripeSecretInUse !== secretKey) {
    stripeClient = new Stripe(secretKey);
    stripeSecretInUse = secretKey;
  }
  return stripeClient;
};

const getCurrency = () => {
  const currency = (process.env.STRIPE_CURRENCY || 'egp').trim().toLowerCase();
  if (!/^[a-z]{3}$/.test(currency)) {
    throw new ApiError(500, 'Stripe currency configuration is invalid', 'PAYMENT_CONFIGURATION_ERROR');
  }
  return currency;
};

const zeroDecimalCurrencies = new Set([
  'bif', 'clp', 'djf', 'gnf', 'jpy', 'kmf', 'krw', 'mga',
  'pyg', 'rwf', 'ugx', 'vnd', 'vuv', 'xaf', 'xof', 'xpf',
]);

const toMinorUnits = (amount, currency) => {
  const minorAmount = Math.round(Number(amount) * (zeroDecimalCurrencies.has(currency) ? 1 : 100));
  if (!Number.isSafeInteger(minorAmount) || minorAmount < 1) {
    throw new ApiError(400, 'A product price cannot be charged in the configured currency', 'INVALID_PAYMENT_AMOUNT');
  }
  return minorAmount;
};

const fromMinorUnits = (amount, currency) => amount / (zeroDecimalCurrencies.has(currency) ? 1 : 100);

const getFrontendBaseUrl = () => {
  const configuredUrl = (process.env.FRONTEND_URL || 'http://localhost:5173').split(',')[0].trim();
  try {
    const parsedUrl = new URL(configuredUrl);
    if (!['http:', 'https:'].includes(parsedUrl.protocol)) throw new Error('Unsupported protocol');
    return parsedUrl.toString().replace(/\/$/, '');
  } catch {
    throw new ApiError(500, 'Frontend URL configuration is invalid', 'PAYMENT_CONFIGURATION_ERROR');
  }
};

const createCheckoutSession = async (order, attempt = 1) => {
  const stripe = getStripeClient();
  const currency = order.currency || getCurrency();
  const frontendUrl = getFrontendBaseUrl();
  const orderId = order._id.toString();
  const lineItems = order.products.map((item) => ({
    price_data: {
      currency,
      unit_amount: toMinorUnits(item.price, currency),
      product_data: { name: item.name },
    },
    quantity: item.quantity,
  }));
  const lineItemsAmount = lineItems.reduce((sum, item) => sum + item.price_data.unit_amount * item.quantity, 0);
  if (lineItemsAmount !== order.totalAmountMinor) {
    throw new ApiError(409, 'Order amount no longer matches its payment items', 'PAYMENT_AMOUNT_MISMATCH');
  }

  try {
    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      line_items: lineItems,
      client_reference_id: orderId,
      metadata: { orderId },
      payment_intent_data: { metadata: { orderId } },
      success_url: `${frontendUrl}/checkout?payment=success&order_id=${encodeURIComponent(orderId)}&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${frontendUrl}/checkout?payment=cancelled&order_id=${encodeURIComponent(orderId)}`,
    }, {
      idempotencyKey: `store-order-${orderId}-checkout-${attempt}`,
    });
    if (!session.url) throw new Error('Checkout URL missing');
    return session;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    console.error('Stripe Checkout Session creation failed:', error.type || 'StripeError');
    throw new ApiError(502, 'Could not start secure payment. Please try again.', 'CHECKOUT_SESSION_FAILED');
  }
};

const retrieveCheckoutSession = async (sessionId) => {
  try {
    return await getStripeClient().checkout.sessions.retrieve(sessionId);
  } catch (error) {
    console.error('Stripe Checkout Session lookup failed:', error.type || 'StripeError');
    throw new ApiError(502, 'Could not check payment status with Stripe', 'CHECKOUT_SESSION_LOOKUP_FAILED');
  }
};

const expireCheckoutSession = async (sessionId) => {
  const session = await retrieveCheckoutSession(sessionId);
  if (session.status !== 'open') return session;
  try {
    return await getStripeClient().checkout.sessions.expire(sessionId);
  } catch (error) {
    console.error('Stripe Checkout Session expiration failed:', error.type || 'StripeError');
    throw new ApiError(502, 'Could not close the pending Checkout Session', 'CHECKOUT_SESSION_EXPIRATION_FAILED');
  }
};

const refundOrderPayment = async (order) => {
  let paymentIntentId = order.paymentIntentId;
  if (!paymentIntentId && order.stripeSessionId) {
    const session = await retrieveCheckoutSession(order.stripeSessionId);
    paymentIntentId = typeof session.payment_intent === 'string'
      ? session.payment_intent
      : session.payment_intent?.id;
  }
  if (!paymentIntentId) throw new ApiError(409, 'Payment intent is unavailable for this order', 'PAYMENT_INTENT_NOT_FOUND');

  try {
    return await getStripeClient().refunds.create({
      payment_intent: paymentIntentId,
      metadata: { orderId: order._id.toString() },
    }, {
      idempotencyKey: `store-order-${order._id.toString()}-full-refund`,
    });
  } catch (error) {
    console.error('Stripe refund failed:', error.type || 'StripeError');
    throw new ApiError(502, 'Stripe could not process the refund. The order was not cancelled.', 'REFUND_FAILED');
  }
};

const constructWebhookEvent = (rawBody, signature) => {
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!webhookSecret) throw new ApiError(503, 'Stripe webhook is not configured', 'PAYMENTS_NOT_CONFIGURED');
  if (!signature || !Buffer.isBuffer(rawBody)) {
    throw new ApiError(400, 'Invalid Stripe webhook signature', 'INVALID_WEBHOOK_SIGNATURE');
  }
  try {
    return getStripeClient().webhooks.constructEvent(rawBody, signature, webhookSecret);
  } catch {
    throw new ApiError(400, 'Invalid Stripe webhook signature', 'INVALID_WEBHOOK_SIGNATURE');
  }
};

module.exports = {
  getStripeClient,
  getCurrency,
  toMinorUnits,
  fromMinorUnits,
  createCheckoutSession,
  retrieveCheckoutSession,
  expireCheckoutSession,
  refundOrderPayment,
  constructWebhookEvent,
};
