const { Router } = require('express');
const router = Router();
const { getAllOrders, createOrder, cancelOrder, editOrderStatus, Dashboard, getOrdersByUser, getOrderPaymentStatus, createRetryCheckoutSession } = require('../controller/order');
const { isAdmin, isAuth } = require('../middleware/auth.js');
const validate = require('../middleware/validate');
const { ApiError } = require('../middleware/errorHandler');

router.get('/', isAdmin, getAllOrders);
router.post('/', validate.order, isAuth, createOrder);
router.put('/:id/status', validate.orderStatus, isAdmin, editOrderStatus);
router.post('/:id/cancel', validate.orderId, isAuth, cancelOrder);
router.get('/:id/payment-status', validate.orderId, isAuth, getOrderPaymentStatus);
router.post('/:id/checkout-session', validate.orderId, isAuth, createRetryCheckoutSession);
router.get('/dashboard', isAdmin, Dashboard)
router.get('/user/:userId', validate.orderUserId, isAuth, (req, res, next) => {
    if (req.user.role === 'admin' || req.user.id === req.params.userId) return next();
    return next(new ApiError(403, 'Access denied', 'FORBIDDEN'));
}, getOrdersByUser);

module.exports = router;
