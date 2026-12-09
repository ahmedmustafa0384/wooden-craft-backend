const orderService = require('../services/orderService');

const getAllOrders = async (req, res, next) => {
  try {
    const data = await orderService.listAllOrders();
    return res.status(200).json({ message: 'All orders fetched successfully', data });
  } catch (error) {
    return next(error);
  }
};

const createOrder = async (req, res, next) => {
  try {
    const result = await orderService.createOrder({ body: req.body, user: req.user });
    return res.status(201).json({
      orderId: result.order._id,
      status: result.order.status,
      paymentStatus: result.order.paymentStatus,
      totalPrice: result.order.totalPrice,
      currency: result.order.currency,
      checkoutUrl: result.checkoutUrl,
    });
  } catch (error) {
    return next(error);
  }
};

const cancelOrder = async (req, res, next) => {
  try {
    const order = await orderService.cancelOrder({ orderId: req.params.id, user: req.user });
    return res.status(200).json({ message: 'Order cancellation processed', order });
  } catch (error) {
    return next(error);
  }
};

const editOrderStatus = async (req, res, next) => {
  try {
    const order = await orderService.transitionOrderStatus({
      orderId: req.params.id,
      status: req.body.status,
      note: req.body.note,
      updatedBy: req.user.id,
    });
    return res.status(200).json({ message: 'Order status updated successfully', order });
  } catch (error) {
    return next(error);
  }
};

const Dashboard = async (req, res, next) => {
  try {
    return res.status(200).json(await orderService.getDashboardCounts());
  } catch (error) {
    return next(error);
  }
};

const getOrdersByUser = async (req, res, next) => {
  try {
    const orders = await orderService.listOrdersForUser({ userId: req.params.userId, user: req.user });
    return res.status(200).json({ orders });
  } catch (error) {
    return next(error);
  }
};

const getOrderPaymentStatus = async (req, res, next) => {
  try {
    const result = await orderService.getPaymentStatus({ orderId: req.params.id, user: req.user });
    return res.status(200).json(result);
  } catch (error) {
    return next(error);
  }
};

const createRetryCheckoutSession = async (req, res, next) => {
  try {
    const result = await orderService.retryCheckout({ orderId: req.params.id, user: req.user });
    return res.status(200).json(result);
  } catch (error) {
    return next(error);
  }
};

module.exports = {
  getAllOrders,
  createOrder,
  cancelOrder,
  editOrderStatus,
  Dashboard,
  getOrdersByUser,
  getOrderPaymentStatus,
  createRetryCheckoutSession,
};
