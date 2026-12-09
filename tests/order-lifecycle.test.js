process.env.NODE_ENV = 'test';

jest.mock('../module/order', () => ({ findById: jest.fn(), findOneAndUpdate: jest.fn() }));
jest.mock('../module/user', () => ({ countDocuments: jest.fn() }));
jest.mock('../module/product', () => ({ bulkWrite: jest.fn() }));
jest.mock('../module/stripeWebhookEvent', () => ({ exists: jest.fn(), create: jest.fn() }));
jest.mock('../services/stripeService', () => ({
  getStripeClient: jest.fn(() => ({})),
  getCurrency: jest.fn(() => 'egp'),
  toMinorUnits: jest.fn((amount) => Math.round(Number(amount) * 100)),
  fromMinorUnits: jest.fn((amount) => Number(amount) / 100),
  expireCheckoutSession: jest.fn(),
  refundOrderPayment: jest.fn(),
  retrieveCheckoutSession: jest.fn(),
}));

const mongoose = require('mongoose');
const Order = require('../module/order');
const StripeWebhookEvent = require('../module/stripeWebhookEvent');
const Product = require('../module/product');
const stripeService = require('../services/stripeService');
const orderService = require('../services/orderService');

const orderId = '64b000000000000000000010';
const userId = '64b000000000000000000011';
let fakeOrder;
let processedEvents;

const queryFor = (value) => ({
  session: jest.fn().mockResolvedValue(value),
  then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); },
});

const transactionSession = {
  withTransaction: jest.fn(async (callback) => callback()),
  endSession: jest.fn(async () => {}),
};

beforeEach(() => {
  jest.clearAllMocks();
  fakeOrder = {
    _id: orderId,
    userId,
    status: 'pending',
    paymentStatus: 'pending',
    stripeSessionId: 'cs_test_lifecycle',
    paymentIntentId: 'pi_test_lifecycle',
    inventoryReleased: false,
    products: [{ productId: '64b000000000000000000012', quantity: 3 }],
    statusHistory: [],
    toObject() { return { ...this }; },
  };
  processedEvents = new Set();
  StripeWebhookEvent.exists.mockImplementation(async ({ eventId }) => processedEvents.has(eventId));
  StripeWebhookEvent.create.mockImplementation(async ({ eventId }) => {
    processedEvents.add(eventId);
    return { eventId };
  });
  Order.findById.mockImplementation(() => queryFor(fakeOrder));
  Order.findOneAndUpdate.mockImplementation(async (filter, update) => {
    if (filter.status && filter.status !== fakeOrder.status) return null;
    if (filter.paymentStatus && typeof filter.paymentStatus === 'string' && filter.paymentStatus !== fakeOrder.paymentStatus) return null;
    if (filter.inventoryReleased?.$ne === true && fakeOrder.inventoryReleased) return null;
    if (filter.stripeSessionId && filter.stripeSessionId !== fakeOrder.stripeSessionId) return null;
    Object.assign(fakeOrder, update.$set || {});
    if (update.$push?.statusHistory) fakeOrder.statusHistory.push(update.$push.statusHistory);
    return fakeOrder;
  });
  Product.bulkWrite.mockResolvedValue({ acknowledged: true });
  stripeService.expireCheckoutSession.mockResolvedValue({ status: 'expired', payment_status: 'unpaid' });
  jest.spyOn(mongoose, 'startSession').mockResolvedValue(transactionSession);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('order lifecycle and inventory release', () => {
  test('cancelling an unpaid order releases inventory once and appends history', async () => {
    const cancelled = await orderService.cancelOrder({ orderId, user: { id: userId, role: 'user' } });

    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.paymentStatus).toBe('cancelled');
    expect(cancelled.inventoryReleased).toBe(true);
    expect(cancelled.statusHistory.at(-1)).toEqual(expect.objectContaining({ status: 'cancelled', updatedBy: userId }));
    expect(Product.bulkWrite).toHaveBeenCalledTimes(1);
    expect(Product.bulkWrite).toHaveBeenCalledWith([
      { updateOne: { filter: { _id: fakeOrder.products[0].productId }, update: { $inc: { stockQuantity: 3 } } } },
    ], expect.objectContaining({ session: transactionSession, ordered: true }));

    await orderService.cancelOrder({ orderId, user: { id: userId, role: 'user' } });
    expect(Product.bulkWrite).toHaveBeenCalledTimes(1);
  });

  test('cancelling a paid, unprocessed order refunds and releases stock once', async () => {
    fakeOrder.status = 'paid';
    fakeOrder.paymentStatus = 'paid';
    stripeService.refundOrderPayment.mockResolvedValue({ id: 're_test_lifecycle' });

    const refunded = await orderService.cancelOrder({ orderId, user: { id: userId, role: 'user' } });

    expect(stripeService.refundOrderPayment).toHaveBeenCalledTimes(1);
    expect(refunded.status).toBe('refunded');
    expect(refunded.paymentStatus).toBe('refunded');
    expect(refunded.inventoryReleased).toBe(true);
    expect(refunded.statusHistory.at(-1).status).toBe('refunded');
    expect(Product.bulkWrite).toHaveBeenCalledTimes(1);

    await orderService.cancelOrder({ orderId, user: { id: userId, role: 'user' } });
    expect(stripeService.refundOrderPayment).toHaveBeenCalledTimes(1);
    expect(Product.bulkWrite).toHaveBeenCalledTimes(1);
  });

  test('admin lifecycle transitions require the next valid state', async () => {
    fakeOrder.status = 'paid';
    fakeOrder.paymentStatus = 'paid';

    const processing = await orderService.transitionOrderStatus({
      orderId,
      status: 'processing',
      updatedBy: '64b000000000000000000099',
      note: 'Packed for fulfillment',
    });
    expect(processing.status).toBe('processing');
    expect(processing.statusHistory.at(-1)).toEqual(expect.objectContaining({ status: 'processing', note: 'Packed for fulfillment' }));

    await expect(orderService.transitionOrderStatus({ orderId, status: 'delivered', updatedBy: userId }))
      .rejects.toMatchObject({ code: 'INVALID_ORDER_TRANSITION' });
  });

  test('a repeated Stripe expiry event returns reserved stock only once', async () => {
    const event = {
      id: 'evt_expired_lifecycle',
      type: 'checkout.session.expired',
      data: {
        object: {
          id: 'cs_test_lifecycle',
          metadata: { orderId },
          client_reference_id: orderId,
          payment_status: 'unpaid',
        },
      },
    };

    await orderService.processStripeEvent(event);
    await orderService.processStripeEvent(event);

    expect(fakeOrder.status).toBe('cancelled');
    expect(fakeOrder.paymentStatus).toBe('expired');
    expect(fakeOrder.inventoryReleased).toBe(true);
    expect(Product.bulkWrite).toHaveBeenCalledTimes(1);
    expect(StripeWebhookEvent.create).toHaveBeenCalledTimes(1);
  });
});
