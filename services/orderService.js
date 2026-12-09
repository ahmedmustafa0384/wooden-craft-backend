const mongoose = require('mongoose');
const Order = require('../module/order');
const User = require('../module/user');
const Product = require('../module/product');
const StripeWebhookEvent = require('../module/stripeWebhookEvent');
const inventoryService = require('./inventoryService');
const stripeService = require('./stripeService');
const { ApiError } = require('../middleware/errorHandler');

const historyEntry = (status, updatedBy, note) => ({
  status,
  updatedAt: new Date(),
  updatedBy: String(updatedBy || 'system'),
  note: (note || '').slice(0, 500),
});

const withTransaction = async (work) => {
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      result = await work(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
};

const recordStripeEvent = async (event) => {
  try {
    await StripeWebhookEvent.create({ eventId: event.id, type: event.type });
    return true;
  } catch (error) {
    if (error.code === 11000) return false;
    throw error;
  }
};

const assertOrderOwner = (order, user) => {
  if (user.role !== 'admin' && String(order.userId) !== String(user.id)) {
    throw new ApiError(403, 'Access denied', 'FORBIDDEN');
  }
};

const serializeProducts = (products = []) => products.map((item) => {
  const product = item.productId && item.productId._id ? item.productId : null;
  const productId = product ? product._id : item.productId;
  const name = item.name || product?.title || 'Unknown Product';
  return {
    ...(item.toObject ? item.toObject() : item),
    productId,
    name,
    productTitle: name,
    price: item.price ?? product?.price ?? null,
    image: item.image || product?.image || '',
  };
});

const listAllOrders = async () => {
  const [orders, totalOrders, revenue] = await Promise.all([
    Order.find().sort({ createdAt: -1 })
      .populate({ path: 'userId', select: 'name' })
      .populate({ path: 'products.productId', select: 'title price image' }),
    Order.countDocuments(),
    Order.aggregate([
      { $match: { paymentStatus: 'paid' } },
      { $group: { _id: null, totalRevenue: { $sum: '$totalPrice' } } },
    ]),
  ]);
  return {
    totalOrders,
    totalRevenue: revenue[0]?.totalRevenue || 0,
    orders: orders.map((order) => {
      const products = serializeProducts(order.products);
      return {
        ...order.toObject(),
        userName: order.userId?.name || 'Unknown User',
        userId: order.userId?._id || order.userId,
        products,
        productsCount: products.reduce((count, item) => count + (item.quantity || 0), 0),
      };
    }),
  };
};

const listOrdersForUser = async ({ userId, user }) => {
  if (user.role !== 'admin' && String(userId) !== String(user.id)) {
    throw new ApiError(403, 'Access denied', 'FORBIDDEN');
  }
  const orders = await Order.find({ userId }).sort({ createdAt: -1 })
    .populate({ path: 'products.productId', select: 'title price image' });
  return orders.map((order) => ({
    ...order.toObject(),
    products: serializeProducts(order.products),
  }));
};

const getDashboardCounts = async () => {
  const [orders, users, products] = await Promise.all([
    Order.countDocuments(),
    User.countDocuments(),
    Product.countDocuments(),
  ]);
  return { orders, users, products };
};

const finalizeUnpaidOrder = async (orderId, { paymentStatus, updatedBy = 'system', note, sessionId, allowCreating = false } = {}) => {
  return withTransaction(async (session) => {
    const filter = {
      _id: orderId,
      status: 'pending',
      paymentStatus: { $in: allowCreating ? ['creating', 'pending', 'failed', 'expired', null] : ['pending', 'failed', 'expired', null] },
      inventoryReleased: { $ne: true },
    };
    if (sessionId) filter.stripeSessionId = sessionId;

    const order = await Order.findOneAndUpdate(
      filter,
      {
        $set: { status: 'cancelled', paymentStatus: paymentStatus || 'cancelled' },
        $push: { statusHistory: historyEntry('cancelled', updatedBy, note || 'Unpaid order cancelled; reserved inventory released.') },
      },
      { new: true, session },
    );
    if (!order) return Order.findById(orderId).session(session);
    await inventoryService.releaseOrderInventory(order._id, session);
    return Order.findById(order._id).session(session);
  });
};

const finalizePaymentSetupFailure = async (orderId, reason) => finalizeUnpaidOrder(orderId, {
  paymentStatus: 'failed',
  note: `Payment setup failed: ${reason}`,
  allowCreating: true,
});

const createOrder = async ({ body, user }) => {
  stripeService.getStripeClient();
  const currency = stripeService.getCurrency();
  const { fullName, products, address, phone, city, postalCode } = body;
  if (!fullName || !address || !phone || !city || !postalCode || !Array.isArray(products) || products.length === 0) {
    throw new ApiError(400, 'All shipping details and at least one product are required', 'VALIDATION_ERROR');
  }

  const quantities = new Map();
  for (const item of products) {
    if (!item || !mongoose.Types.ObjectId.isValid(item.productId) || !Number.isSafeInteger(item.quantity) || item.quantity < 1) {
      throw new ApiError(400, 'Each product needs a valid productId and positive integer quantity', 'VALIDATION_ERROR');
    }
    const productId = String(item.productId);
    quantities.set(productId, (quantities.get(productId) || 0) + item.quantity);
    if (quantities.get(productId) > 1000) throw new ApiError(400, 'Requested quantity is too large', 'VALIDATION_ERROR');
  }

  const reservation = await inventoryService.reserveInventory(quantities, currency);
  let order;
  let checkoutSession;
  try {
    order = await Order.create({
      userId: user.id,
      products: reservation.products,
      fullName,
      address,
      phone,
      city,
      postalCode,
      totalPrice: reservation.totalPrice,
      totalAmountMinor: reservation.totalAmountMinor,
      currency,
      paymentStatus: 'creating',
      paymentAttempt: 1,
      paymentAttemptStartedAt: new Date(),
      inventoryReleased: false,
      status: 'pending',
      statusHistory: [historyEntry('pending', user.id, 'Order created and inventory reserved.')],
    });
    checkoutSession = await stripeService.createCheckoutSession(order, 1);
    const readyOrder = await Order.findOneAndUpdate(
      { _id: order._id, status: 'pending', paymentStatus: 'creating', inventoryReleased: { $ne: true } },
      { $set: { stripeSessionId: checkoutSession.id, stripeCheckoutUrl: checkoutSession.url, paymentStatus: 'pending' } },
      { new: true },
    );
    if (!readyOrder) throw new ApiError(500, 'Unable to save Checkout Session', 'CHECKOUT_SESSION_FAILED');
    return { order: readyOrder, checkoutUrl: checkoutSession.url };
  } catch (error) {
    if (checkoutSession?.id) {
      try {
        await stripeService.expireCheckoutSession(checkoutSession.id);
      } catch {
        console.error('Unable to expire an unused Stripe Checkout Session');
      }
    }
    if (order) {
      try {
        await finalizePaymentSetupFailure(order._id, error.message);
      } catch (releaseError) {
        console.error('Unable to finalize an order after Checkout setup failure:', releaseError.message);
      }
    } else {
      try {
        await inventoryService.restoreInventoryLines(reservation.reserved);
      } catch {
        throw new ApiError(500, 'Unable to restore inventory after payment setup failure', 'INVENTORY_ROLLBACK_FAILED');
      }
    }
    throw error;
  }
};

const getPaymentStatus = async ({ orderId, user }) => {
  const order = await Order.findById(orderId).select(
    'userId status paymentStatus totalPrice currency stripeCheckoutUrl',
  );
  if (!order) throw new ApiError(404, 'Order not found', 'NOT_FOUND');
  assertOrderOwner(order, user);
  return {
    orderId: order._id,
    status: order.status,
    paymentStatus: order.paymentStatus,
    totalPrice: order.totalPrice,
    currency: order.currency,
    checkoutUrl: order.paymentStatus === 'pending' ? order.stripeCheckoutUrl : null,
  };
};

const retryCheckout = async ({ orderId, user }) => {
  stripeService.getStripeClient();
  const order = await Order.findById(orderId);
  if (!order) throw new ApiError(404, 'Order not found', 'NOT_FOUND');
  assertOrderOwner(order, user);
  if (order.status !== 'pending') throw new ApiError(409, 'This order is no longer awaiting payment', 'ORDER_NOT_PAYABLE');
  if (order.paymentStatus === 'paid') throw new ApiError(409, 'This order has already been paid', 'PAYMENT_ALREADY_COMPLETED');

  if (order.paymentStatus === 'pending' && order.stripeSessionId) {
    const existingSession = await stripeService.retrieveCheckoutSession(order.stripeSessionId);
    if (existingSession.status === 'open') {
      return { orderId: order._id, checkoutUrl: existingSession.url, paymentStatus: 'pending' };
    }
    if (existingSession.status === 'complete') {
      if (existingSession.payment_status === 'paid') {
        await markOrderPaid(order, existingSession, 'stripe-reconciliation');
        return { orderId: order._id, checkoutUrl: null, paymentStatus: 'paid' };
      }
      throw new ApiError(409, 'Payment is processing. Refresh the order status shortly.', 'PAYMENT_PROCESSING');
    }
    await finalizeUnpaidOrder(order._id, {
      paymentStatus: 'expired',
      sessionId: existingSession.id,
      note: 'Checkout Session expired; reserved inventory released.',
    });
    throw new ApiError(409, 'Payment session expired; the order was cancelled and inventory restored. Start a new order.', 'ORDER_EXPIRED');
  }

  if (!['failed', 'expired'].includes(order.paymentStatus)) {
    throw new ApiError(409, 'A payment attempt is already in progress', 'PAYMENT_PROCESSING');
  }
  if (order.paymentStatus === 'expired' || order.inventoryReleased) {
    throw new ApiError(409, 'This unpaid order has been cancelled. Start a new order.', 'ORDER_EXPIRED');
  }

  const nextAttempt = order.paymentAttempt + (order.stripeSessionId ? 1 : 0);
  const claim = await Order.findOneAndUpdate(
    { _id: order._id, paymentStatus: 'failed', paymentAttempt: order.paymentAttempt, inventoryReleased: { $ne: true } },
    { $set: { paymentStatus: 'creating', paymentAttempt: nextAttempt, paymentAttemptStartedAt: new Date() } },
    { new: true },
  );
  if (!claim) throw new ApiError(409, 'A payment attempt is already in progress', 'PAYMENT_PROCESSING');

  try {
    const session = await stripeService.createCheckoutSession(claim, claim.paymentAttempt);
    const updatedOrder = await Order.findOneAndUpdate(
      { _id: claim._id, status: 'pending', paymentAttempt: claim.paymentAttempt, paymentStatus: 'creating', inventoryReleased: { $ne: true } },
      { $set: { stripeSessionId: session.id, stripeCheckoutUrl: session.url, paymentStatus: 'pending' } },
      { new: true },
    );
    if (!updatedOrder) throw new ApiError(409, 'Could not attach Checkout Session to the order', 'CHECKOUT_SESSION_FAILED');
    return {
      orderId: updatedOrder._id,
      checkoutUrl: updatedOrder.stripeCheckoutUrl,
      totalPrice: updatedOrder.totalPrice,
      currency: updatedOrder.currency,
      paymentStatus: updatedOrder.paymentStatus,
    };
  } catch (error) {
    await Order.updateOne(
      { _id: claim._id, paymentAttempt: claim.paymentAttempt, paymentStatus: 'creating' },
      { $set: { paymentStatus: 'failed' } },
    );
    throw error;
  }
};

const markOrderPaid = async (order, stripeSession, updatedBy = 'stripe') => {
  const paymentIntentId = typeof stripeSession.payment_intent === 'string'
    ? stripeSession.payment_intent
    : stripeSession.payment_intent?.id;

  if (stripeSession.currency !== order.currency || stripeSession.amount_total !== order.totalAmountMinor ||
      stripeService.toMinorUnits(order.totalPrice, order.currency) !== order.totalAmountMinor) {
    throw new ApiError(409, 'Stripe amount or currency did not match its order', 'PAYMENT_AMOUNT_MISMATCH');
  }

  if (order.paymentStatus === 'refunded') return order;
  if (order.status === 'cancelled' || order.inventoryReleased) {
    await stripeService.refundOrderPayment({ ...order.toObject(), paymentIntentId });
    return withTransaction(async (session) => {
      const refunded = await Order.findOneAndUpdate(
        { _id: order._id, status: 'cancelled', inventoryReleased: true, paymentStatus: { $ne: 'refunded' } },
        {
          $set: { status: 'refunded', paymentStatus: 'refunded', paymentIntentId, paidAt: new Date() },
          $push: { statusHistory: historyEntry('refunded', 'stripe', 'Late payment was automatically refunded.') },
        },
        { new: true, session },
      );
      return refunded || Order.findById(order._id).session(session);
    });
  }

  return withTransaction(async (session) => {
    const paid = await Order.findOneAndUpdate(
      { _id: order._id, stripeSessionId: stripeSession.id, status: 'pending', paymentStatus: { $ne: 'paid' }, inventoryReleased: { $ne: true } },
      {
        $set: { status: 'paid', paymentStatus: 'paid', paymentIntentId, paidAt: new Date() },
        $push: { statusHistory: historyEntry('paid', updatedBy, 'Stripe confirmed payment.') },
      },
      { new: true, session },
    );
    if (paid) return paid;
    const current = await Order.findById(order._id).session(session);
    if (current?.paymentStatus === 'paid') return current;
    if (current?.inventoryReleased || current?.status === 'cancelled') return current;
    throw new ApiError(409, 'Order is no longer payable', 'ORDER_NOT_PAYABLE');
  });
};

const finalizeExpiredOrder = async (orderId, sessionId, updatedBy = 'stripe', note = 'Payment session expired; reserved inventory released.') => withTransaction(async (session) => {
  const filter = {
    _id: orderId,
    status: 'pending',
      paymentStatus: { $in: ['creating', 'pending', 'failed', 'expired', null] },
    inventoryReleased: { $ne: true },
  };
  if (sessionId) filter.stripeSessionId = sessionId;
  const cancelled = await Order.findOneAndUpdate(
    filter,
    {
      $set: { status: 'cancelled', paymentStatus: 'expired' },
      $push: { statusHistory: historyEntry('cancelled', updatedBy, note) },
    },
    { new: true, session },
  );
  if (!cancelled) return Order.findById(orderId).session(session);
  await inventoryService.releaseOrderInventory(cancelled._id, session);
  return Order.findById(cancelled._id).session(session);
});

const cancelPendingOrder = async (order, user) => {
  if (order.paymentStatus === 'creating') {
    throw new ApiError(409, 'Checkout is still being created. Try cancelling again shortly.', 'PAYMENT_PROCESSING');
  }
  if (order.paymentStatus === 'pending' && order.stripeSessionId) {
    const session = await stripeService.expireCheckoutSession(order.stripeSessionId);
    if (session.payment_status === 'paid') {
      const paidOrder = await markOrderPaid(order, session, 'stripe-reconciliation');
      return cancelPaidOrder(paidOrder, user);
    }
    if (session.status !== 'expired') {
      throw new ApiError(409, 'Payment is still processing; the order cannot be cancelled yet.', 'PAYMENT_PROCESSING');
    }
  }

  if (order.paymentStatus === 'failed' || order.paymentStatus === 'expired') {
    const cancelledOrder = await finalizeUnpaidOrder(order._id, {
      paymentStatus: 'cancelled',
      updatedBy: user.id,
      sessionId: order.stripeSessionId,
      note: 'Cancelled before fulfillment; inventory restored.',
    });
    if (cancelledOrder?.status === 'cancelled') return cancelledOrder;
    throw new ApiError(409, 'Order state changed; refresh and try again.', 'ORDER_STATE_CONFLICT');
  }

  const cancelled = await withTransaction(async (dbSession) => {
    const cancelFilter = {
      _id: order._id,
      status: 'pending',
      paymentStatus: { $in: ['pending', null] },
      inventoryReleased: { $ne: true },
    };
    if (order.stripeSessionId) cancelFilter.stripeSessionId = order.stripeSessionId;
    const changed = await Order.findOneAndUpdate(
      cancelFilter,
      {
        $set: { status: 'cancelled', paymentStatus: 'cancelled' },
        $push: { statusHistory: historyEntry('cancelled', user.id, 'Cancelled before fulfillment; inventory restored.') },
      },
      { new: true, session: dbSession },
    );
    if (!changed) return Order.findById(order._id).session(dbSession);
    await inventoryService.releaseOrderInventory(changed._id, dbSession);
    return Order.findById(changed._id).session(dbSession);
  });

  if (cancelled?.status === 'cancelled' || cancelled?.status === 'refunded') return cancelled;
  if (cancelled?.status === 'paid') return cancelPaidOrder(cancelled, user);
  throw new ApiError(409, 'Order state changed; refresh and try again.', 'ORDER_STATE_CONFLICT');
};

const cancelPaidOrder = async (order, user) => {
  if (order.status === 'refunded' || order.paymentStatus === 'refunded') return order;
  if (order.status !== 'paid' || order.paymentStatus !== 'paid') {
    throw new ApiError(409, 'Only paid, unprocessed orders can be cancelled by the customer.', 'ORDER_NOT_CANCELLABLE');
  }

  const refund = await stripeService.refundOrderPayment(order);
  return withTransaction(async (session) => {
    const refunded = await Order.findOneAndUpdate(
      { _id: order._id, status: 'paid', paymentStatus: 'paid', inventoryReleased: { $ne: true } },
      {
        $set: { status: 'refunded', paymentStatus: 'refunded', inventoryReleased: false },
        $push: { statusHistory: historyEntry('refunded', user.id, `Stripe refund ${refund.id} issued; inventory restored.`) },
      },
      { new: true, session },
    );
    if (refunded) {
      await inventoryService.releaseOrderInventory(refunded._id, session);
      return Order.findById(refunded._id).session(session);
    }
    const current = await Order.findById(order._id).session(session);
    if (current?.status === 'refunded') return current;
    throw new ApiError(409, 'Order state changed while refund was processing', 'ORDER_STATE_CONFLICT');
  });
};

const cancelOrder = async ({ orderId, user }) => {
  let order = await Order.findById(orderId);
  if (!order) throw new ApiError(404, 'Order not found', 'NOT_FOUND');
  assertOrderOwner(order, user);
  if (order.status === 'cancelled' || order.status === 'refunded') return order;
  if (order.status === 'pending') return cancelPendingOrder(order, user);
  if (order.status === 'paid') return cancelPaidOrder(order, user);
  throw new ApiError(409, 'Only pending or paid orders before processing can be cancelled.', 'ORDER_NOT_CANCELLABLE');
};

const transitionOrderStatus = async ({ orderId, status, updatedBy, note }) => {
  const normalizedStatus = status === 'completed' ? 'delivered' : status;
  const order = await Order.findById(orderId);
  if (!order) throw new ApiError(404, 'Order not found', 'NOT_FOUND');
  if (normalizedStatus === 'cancelled') return cancelOrder({ orderId, user: { id: updatedBy, role: 'admin' } });
  const allowedNext = {
    paid: ['processing'],
    processing: ['shipped'],
    shipped: ['delivered'],
  };
  if (!allowedNext[order.status]?.includes(normalizedStatus)) {
    throw new ApiError(409, `Cannot transition an order from ${order.status} to ${normalizedStatus}`, 'INVALID_ORDER_TRANSITION');
  }
  const updated = await Order.findOneAndUpdate(
    { _id: order._id, status: order.status },
    {
      $set: { status: normalizedStatus },
      $push: { statusHistory: historyEntry(normalizedStatus, updatedBy, note || `Order moved to ${normalizedStatus}.`) },
    },
    { new: true, runValidators: true },
  );
  if (!updated) throw new ApiError(409, 'Order state changed; refresh and try again.', 'ORDER_STATE_CONFLICT');
  return updated;
};

const processStripeEvent = async (event) => {
  const supportedEvents = new Set([
    'checkout.session.completed',
    'checkout.session.async_payment_succeeded',
    'checkout.session.async_payment_failed',
    'checkout.session.expired',
  ]);
  if (!supportedEvents.has(event.type)) return { ignored: true };
  if (await StripeWebhookEvent.exists({ eventId: event.id })) return { duplicate: true };

  const session = event.data.object;
  const orderId = session.metadata?.orderId || session.client_reference_id;
  if (!mongoose.Types.ObjectId.isValid(orderId)) {
    await recordStripeEvent(event);
    return { ignored: true };
  }
  const order = await Order.findById(orderId);
  if (!order) throw new ApiError(503, 'Order for Stripe event is not available yet', 'ORDER_NOT_READY');

  if (order.stripeSessionId === session.id) {
    const succeeded = event.type === 'checkout.session.async_payment_succeeded' ||
      (event.type === 'checkout.session.completed' && session.payment_status === 'paid');
    if (succeeded) {
      await markOrderPaid(order, session);
    } else if (event.type === 'checkout.session.async_payment_failed') {
      await Order.updateOne(
        { _id: order._id, status: 'pending', stripeSessionId: session.id, paymentStatus: 'pending' },
        { $set: { paymentStatus: 'failed' } },
      );
    } else if (event.type === 'checkout.session.expired') {
      await finalizeExpiredOrder(order._id, session.id);
    }
  }

  await recordStripeEvent(event);
  return { processed: true };
};

const cleanupStalePendingOrders = async ({ now = new Date(), limit = 100 } = {}) => {
  const cutoff = new Date(now.getTime() - 30 * 60 * 1000);
  const staleOrders = await Order.find({
    status: 'pending',
    paymentStatus: { $in: ['creating', 'pending', 'failed', null] },
    $or: [
      { paymentAttemptStartedAt: { $lte: cutoff } },
      { paymentAttemptStartedAt: { $exists: false }, createdAt: { $lte: cutoff } },
    ],
    inventoryReleased: { $ne: true },
  }).sort({ paymentAttemptStartedAt: 1 }).limit(limit);

  let finalizedCount = 0;
  for (const order of staleOrders) {
    try {
      if (order.paymentStatus === 'failed' || !order.stripeSessionId) {
        const finalized = await finalizeExpiredOrder(order._id, order.stripeSessionId, 'system', 'Unpaid reservation exceeded 30 minutes; inventory released.');
        if (finalized?.inventoryReleased) finalizedCount += 1;
        continue;
      }

      let checkoutSession = await stripeService.retrieveCheckoutSession(order.stripeSessionId);
      if (checkoutSession.payment_status === 'paid') {
        await markOrderPaid(order, checkoutSession);
        continue;
      }
      if (checkoutSession.status === 'open') checkoutSession = await stripeService.expireCheckoutSession(order.stripeSessionId);
      if (checkoutSession.status === 'expired') {
        const finalized = await finalizeExpiredOrder(order._id, checkoutSession.id, 'system', 'Checkout expired after 30 minutes; inventory released.');
        if (finalized?.inventoryReleased) finalizedCount += 1;
      }
    } catch (error) {
      console.error('Pending order cleanup failed:', error.code || 'CLEANUP_ERROR');
    }
  }
  return { scanned: staleOrders.length, finalized: finalizedCount };
};

module.exports = {
  listAllOrders,
  listOrdersForUser,
  getDashboardCounts,
  createOrder,
  getPaymentStatus,
  retryCheckout,
  cancelOrder,
  transitionOrderStatus,
  processStripeEvent,
  cleanupStalePendingOrders,
};
