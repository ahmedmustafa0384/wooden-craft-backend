const { Router } = require('express');
const router = Router();
const {isAdmin,isAuth} = require('../middleware/auth.js');
const { getAllUsers, getById, editeUser, changePassword, deleteUser, login, register } = require('../controller/user')
const validate = require('../middleware/validate');
const { ApiError } = require('../middleware/errorHandler');

router.get("/",isAdmin, getAllUsers);
const canAccessUser = (req, res, next) => {
    if (req.user.role === 'admin' || req.user.id === req.params.id) return next();
    return next(new ApiError(403, 'Access denied', 'FORBIDDEN'));
};

router.get("/:id", validate.userId, isAuth, canAccessUser, getById);
router.put("/:id", validate.userId, validate.profile, isAuth, canAccessUser, editeUser);
router.put("/:id/password", validate.userId, validate.password, isAuth, canAccessUser, changePassword);
router.delete("/:id", validate.userId, isAuth, canAccessUser, deleteUser);
router.post("/login", validate.login, login);
router.post("/register", validate.register, register);


module.exports = router;
