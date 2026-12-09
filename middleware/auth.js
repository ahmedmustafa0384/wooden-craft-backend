const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const User = require('../module/user');
const { ApiError } = require('./errorHandler');

const authenticate = (adminOnly = false) => async (req, res, next) => {
    const authorization = req.headers.authorization || '';
    const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : null;
    if (!token) return next(new ApiError(401, 'Authorization token required', 'UNAUTHENTICATED'));

    let decoded;
    try {
        decoded = jwt.verify(token, process.env.JWT_SECRET);
    } catch {
        return next(new ApiError(401, 'Invalid or expired token', 'UNAUTHENTICATED'));
    }
    if (!decoded?.id || !mongoose.Types.ObjectId.isValid(decoded.id)) {
        return next(new ApiError(401, 'Invalid or expired token', 'UNAUTHENTICATED'));
    }

    try {
        const user = await User.findById(decoded.id);
        if (!user) return next(new ApiError(401, 'Invalid or expired token', 'UNAUTHENTICATED'));
        if (adminOnly && user.role !== 'admin') return next(new ApiError(403, 'Admin access required', 'FORBIDDEN'));
        req.user = user;
        return next();
    } catch (error) {
        return next(error);
    }
};

module.exports = { isAuth: authenticate(false), isAdmin: authenticate(true) };
