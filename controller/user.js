const User = require('../module/user');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { ApiError } = require('../middleware/errorHandler');

const publicUser = (user) => {
    if (!user) return user;
    const result = user.toObject ? user.toObject() : { ...user };
    delete result.password;
    return result;
};

const getAllUsers = async (req, res, next) => {
    try {
        const users = await User.find().select('-password');
        return res.status(200).json(users);
    } catch (error) {
        return next(error);
    }
};

const getById = async (req, res, next) => {
    try {
        const user = await User.findById(req.params.id).select('-password');
        if (!user) throw new ApiError(404, 'User not found', 'NOT_FOUND');
        return res.status(200).json({ user: publicUser(user) });
    } catch (error) {
        return next(error);
    }
};

const editeUser = async (req, res, next) => {
    try {
        const updates = {};
        if (req.body.name !== undefined) updates.name = req.body.name.trim();
        if (req.body.email !== undefined) updates.email = req.body.email.trim().toLowerCase();
        if (req.body.role !== undefined) {
            if (req.user.role !== 'admin') throw new ApiError(403, 'Only admins can change account roles', 'FORBIDDEN');
            updates.role = req.body.role;
        }
        if (!Object.keys(updates).length) throw new ApiError(400, 'Name or email is required', 'VALIDATION_ERROR');
        const user = await User.findByIdAndUpdate(req.params.id, updates, { new: true, runValidators: true }).select('-password');
        if (!user) throw new ApiError(404, 'User not found', 'NOT_FOUND');
        return res.status(200).json({ user: publicUser(user) });
    } catch (error) {
        return next(error);
    }
};

const changePassword = async (req, res, next) => {
    try {
        if (req.user.id === req.params.id) {
            const currentPasswordMatches = await bcrypt.compare(req.body.currentPassword || '', req.user.password);
            if (!currentPasswordMatches) throw new ApiError(401, 'Current password is incorrect', 'UNAUTHENTICATED');
        }
        const hashedPassword = await bcrypt.hash(req.body.password, 10);
        const user = await User.findByIdAndUpdate(req.params.id, { password: hashedPassword }, { new: true }).select('-password');
        if (!user) throw new ApiError(404, 'User not found', 'NOT_FOUND');
        return res.status(200).json({ user: publicUser(user) });
    } catch (error) {
        return next(error);
    }
};

const deleteUser = async (req, res, next) => {
    try {
        const user = await User.findByIdAndDelete(req.params.id).select('-password');
        if (!user) throw new ApiError(404, 'User not found', 'NOT_FOUND');
        return res.status(200).json({ user: publicUser(user) });
    } catch (error) {
        return next(error);
    }
};

const login = async (req, res, next) => {
    try {
        const user = await User.findOne({ email: req.body.email.trim().toLowerCase() });
        const isMatch = user && await bcrypt.compare(req.body.password, user.password);
        if (!isMatch) throw new ApiError(401, 'Invalid email or password', 'UNAUTHENTICATED');
        const token = jwt.sign({ id: user._id, role: user.role }, process.env.JWT_SECRET, { expiresIn: '10d' });
        return res.status(200).json({
            token,
            user: { name: user.name, email: user.email, role: user.role, _id: user._id },
        });
    } catch (error) {
        return next(error);
    }
};

const register = async (req, res, next) => {
    try {
        const email = req.body.email.trim().toLowerCase();
        if (await User.exists({ email })) throw new ApiError(409, 'User already exists', 'DUPLICATE_RESOURCE');
        const hashedPassword = await bcrypt.hash(req.body.password, 10);
        const user = await User.create({ name: req.body.name.trim(), email, password: hashedPassword });
        return res.status(201).json({ user: publicUser(user) });
    } catch (error) {
        return next(error);
    }
};

module.exports = { getAllUsers, getById, editeUser, changePassword, deleteUser, login, register };
