process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'integration-test-only-secret';
process.env.STRIPE_SECRET_KEY = 'sk_test_integration';
process.env.STRIPE_CURRENCY = 'egp';

jest.mock('../module/user', () => ({ findById: jest.fn() }));
jest.mock('../module/category', () => ({
  findOne: jest.fn(),
  create: jest.fn(),
  findByIdAndUpdate: jest.fn(),
  findByIdAndDelete: jest.fn(),
}));
jest.mock('../module/product', () => ({
  find: jest.fn(),
  findOneAndUpdate: jest.fn(),
  bulkWrite: jest.fn(),
}));
jest.mock('../module/order', () => ({
  create: jest.fn(),
  findByIdAndUpdate: jest.fn(),
  findOneAndUpdate: jest.fn(),
  findById: jest.fn(),
}));
jest.mock('../services/stripeService', () => ({
  getStripeClient: jest.fn(() => ({})),
  getCurrency: jest.fn(() => 'egp'),
  toMinorUnits: jest.fn((amount) => Math.round(Number(amount) * 100)),
  fromMinorUnits: jest.fn((amount) => Number(amount) / 100),
  createCheckoutSession: jest.fn(async () => ({
    id: 'cs_test_integration',
    url: 'https://checkout.stripe.test/session',
  })),
  retrieveCheckoutSession: jest.fn(),
  expireCheckoutSession: jest.fn(),
  refundOrderPayment: jest.fn(),
  constructWebhookEvent: jest.fn(),
}));

const request = require('supertest');
const jwt = require('jsonwebtoken');
const User = require('../module/user');
const Category = require('../module/category');
const Product = require('../module/product');
const Order = require('../module/order');
const { createCheckoutSession } = require('../services/stripeService');
const { app } = require('../index');

const ownerId = '64b000000000000000000001';
const otherUserId = '64b000000000000000000002';
const productId = '64b000000000000000000003';
const orderId = '64b000000000000000000004';
const tokenFor = (id) => jwt.sign({ id }, process.env.JWT_SECRET, { expiresIn: '5m' });

const owner = { _id: ownerId, id: ownerId, role: 'user', email: 'owner@example.test', password: 'not-a-real-hash' };
let savedOrder;

beforeEach(() => {
  savedOrder = null;
  User.findById.mockResolvedValue(owner);
  Category.findOne.mockResolvedValue(null);
  Category.create.mockResolvedValue({ _id: '64b000000000000000000005', name: 'Lighting' });
  Product.findOneAndUpdate.mockResolvedValue({
    _id: productId,
    title: 'Desk Lamp',
    price: 12.5,
    image: 'https://images.example.test/lamp.png',
    stockQuantity: 8,
  });
  Product.bulkWrite.mockResolvedValue({ acknowledged: true });
  Order.create.mockImplementation(async (document) => {
    savedOrder = { _id: orderId, ...document };
    return savedOrder;
  });
  Order.findOneAndUpdate.mockImplementation(async (filter, update) => ({
    ...savedOrder,
    _id: filter._id,
    ...(update.$set || update),
  }));
  createCheckoutSession.mockResolvedValue({
    id: 'cs_test_integration',
    url: 'https://checkout.stripe.test/session',
  });
});

describe('authorization integration', () => {
  test('a user cannot read another account or its orders', async () => {
    const token = tokenFor(ownerId);

    const userResponse = await request(app)
      .get(`/users/${otherUserId}`)
      .set('Authorization', `Bearer ${token}`);
    const ordersResponse = await request(app)
      .get(`/orders/user/${otherUserId}`)
      .set('Authorization', `Bearer ${token}`);

    expect(userResponse.status).toBe(403);
    expect(userResponse.body.code).toBe('FORBIDDEN');
    expect(ordersResponse.status).toBe(403);
    expect(ordersResponse.body.code).toBe('FORBIDDEN');
  });

  test('a user cannot modify another account', async () => {
    const response = await request(app)
      .put(`/users/${otherUserId}`)
      .set('Authorization', `Bearer ${tokenFor(ownerId)}`)
      .send({ name: 'Changed Name', email: 'changed@example.test' });

    expect(response.status).toBe(403);
    expect(response.body.code).toBe('FORBIDDEN');
  });

  test('a non-admin cannot create or delete categories', async () => {
    const token = tokenFor(ownerId);
    const createResponse = await request(app)
      .post('/categories')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Lighting' });
    const deleteResponse = await request(app)
      .delete('/categories/64b000000000000000000005')
      .set('Authorization', `Bearer ${token}`);

    expect(createResponse.status).toBe(403);
    expect(deleteResponse.status).toBe(403);
    expect(Category.create).not.toHaveBeenCalled();
    expect(Category.findByIdAndDelete).not.toHaveBeenCalled();
  });
});

describe('order pricing and inventory integration', () => {
  test('ignores client-supplied prices and calculates the Checkout Session from database prices', async () => {
    const databaseProduct = {
      _id: productId,
      title: 'Desk Lamp',
      price: 12.5,
      image: 'https://images.example.test/lamp.png',
      stockQuantity: 10,
    };
    Product.find.mockReturnValue({ select: jest.fn().mockResolvedValue([databaseProduct]) });

    const response = await request(app)
      .post('/orders')
      .set('Authorization', `Bearer ${tokenFor(ownerId)}`)
      .send({
        fullName: 'Test Buyer',
        address: '10 Example Street',
        city: 'Cairo',
        postalCode: '11511',
        phone: '01234567890',
        products: [{ productId, quantity: 2, price: 0.01 }],
        totalPrice: 0.02,
      });

    expect(response.status).toBe(201);
    expect(response.body.totalPrice).toBe(25);
    expect(response.body.checkoutUrl).toBe('https://checkout.stripe.test/session');
    expect(Order.create).toHaveBeenCalledWith(expect.objectContaining({
      totalPrice: 25,
      totalAmountMinor: 2500,
      products: [expect.objectContaining({ name: 'Desk Lamp', price: 12.5, quantity: 2 })],
    }));
    expect(createCheckoutSession).toHaveBeenCalledWith(
      expect.objectContaining({ totalAmountMinor: 2500, totalPrice: 25 }),
      1,
    );
    expect(Product.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: productId, stockQuantity: { $gte: 2 } },
      { $inc: { stockQuantity: -2 } },
      expect.objectContaining({ new: true }),
    );
  });

  test('rejects an order when requested quantity exceeds available stock', async () => {
    Product.find.mockReturnValue({
      select: jest.fn().mockResolvedValue([{
        _id: productId,
        title: 'Desk Lamp',
        price: 12.5,
        image: 'https://images.example.test/lamp.png',
        stockQuantity: 1,
      }]),
    });

    const response = await request(app)
      .post('/orders')
      .set('Authorization', `Bearer ${tokenFor(ownerId)}`)
      .send({
        fullName: 'Test Buyer',
        address: '10 Example Street',
        city: 'Cairo',
        postalCode: '11511',
        phone: '01234567890',
        products: [{ productId, quantity: 2 }],
      });

    expect(response.status).toBe(409);
    expect(response.body.code).toBe('INSUFFICIENT_STOCK');
    expect(response.body.details.unavailable[0]).toEqual(expect.objectContaining({ available: 1, requested: 2 }));
    expect(Product.findOneAndUpdate).not.toHaveBeenCalled();
    expect(Order.create).not.toHaveBeenCalled();
  });
});
