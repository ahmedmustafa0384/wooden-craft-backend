const mongoose = require("mongoose");
const { ApiError } = require("./errorHandler");

const reject = (message, details = []) => {
  throw new ApiError(400, message, "VALIDATION_ERROR", details);
};
const isText = (value, min = 1, max = 500) => typeof value === "string" && value.trim().length >= min && value.trim().length <= max;
const isEmail = (value) => typeof value === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 254;
const isObjectId = (value) => mongoose.Types.ObjectId.isValid(value);
const isPassword = (value) => typeof value === "string" && value.length >= 6 && /[a-z]/.test(value) && /[A-Z]/.test(value) && /[0-9]/.test(value);

const validate = (validator) => (req, res, next) => {
  try {
    validator(req);
    return next();
  } catch (error) {
    return next(error);
  }
};

const validators = {
  userId: validate((req) => { if (!isObjectId(req.params.id)) reject("Invalid user ID"); }),
  login: validate(({ body }) => {
    if (!isEmail(body.email) || typeof body.password !== "string" || !body.password) reject("Valid email and password are required");
  }),
  register: validate(({ body }) => {
    if (!isText(body.name, 2, 80) || !isEmail(body.email) || !isPassword(body.password)) {
      reject("Name, valid email, and a password with at least 6 characters including uppercase, lowercase, and a number are required");
    }
  }),
  profile: validate(({ body }) => {
    if (body.name !== undefined && !isText(body.name, 2, 80)) reject("Name must be 2 to 80 characters");
    if (body.email !== undefined && !isEmail(body.email)) reject("A valid email is required");
    if (body.role !== undefined && !["user", "admin"].includes(body.role)) reject("Role must be user or admin");
    if (body.name === undefined && body.email === undefined) reject("Name or email is required");
  }),
  password: validate(({ body }) => { if (!isPassword(body.password)) reject("Password must be at least 6 characters and include uppercase, lowercase, and a number"); }),
  productId: validate(({ params }) => { if (!isObjectId(params.id)) reject("Invalid product ID"); }),
  productsQuery: validate(({ query }) => {
    const page = query.page === undefined ? 1 : Number(query.page);
    const limit = query.limit === undefined ? 12 : Number(query.limit);
    if (!Number.isInteger(page) || page < 1 || !Number.isInteger(limit) || limit < 1 || limit > 100) reject("page must be positive and limit must be between 1 and 100");
    if (query.search !== undefined && (typeof query.search !== "string" || query.search.trim().length > 100)) reject("Search must be at most 100 characters");
    if (query.sort !== undefined && !["price_asc", "price_desc", "newest"].includes(query.sort)) reject("Unsupported product sort order");
    if (query.category !== undefined && !isObjectId(query.category)) reject("Invalid category ID");
  }),
  productCreate: validate(({ body, file }) => {
    if (!file) reject("Product image is required");
    if (!isText(body.title, 2, 120) || !isText(body.description, 5, 5000)) reject("Title and description are required");
    if (!Number.isFinite(Number(body.price)) || Number(body.price) <= 0) reject("Price must be greater than zero");
    if (body.stockQuantity === undefined || body.stockQuantity === "" || !Number.isInteger(Number(body.stockQuantity)) || Number(body.stockQuantity) < 0) reject("Stock quantity must be a non-negative integer");
    if (!isObjectId(body.category) || !isText(body.delivery, 1, 100)) reject("A valid category and delivery estimate are required");
  }),
  productUpdate: validate(({ params, body }) => {
    if (!isObjectId(params.id)) reject("Invalid product ID");
    if (body.title !== undefined && !isText(body.title, 2, 120)) reject("Title must be 2 to 120 characters");
    if (body.description !== undefined && !isText(body.description, 5, 5000)) reject("Description must be 5 to 5000 characters");
    if (body.price !== undefined && (!Number.isFinite(Number(body.price)) || Number(body.price) <= 0)) reject("Price must be greater than zero");
    if (body.stockQuantity !== undefined && (!Number.isInteger(Number(body.stockQuantity)) || Number(body.stockQuantity) < 0)) reject("Stock quantity must be a non-negative integer");
    if (body.category !== undefined && !isObjectId(body.category)) reject("Invalid category ID");
    if (body.delivery !== undefined && !isText(body.delivery, 1, 100)) reject("Delivery estimate is invalid");
  }),
  rating: validate(({ params, body }) => {
    if (!isObjectId(params.id)) reject("Invalid product ID");
    if (!Number.isFinite(Number(body.rating)) || Number(body.rating) < 0.5 || Number(body.rating) > 5 || Number(body.rating) * 2 % 1 !== 0) reject("Rating must be between 0.5 and 5 in half-star increments");
  }),
  order: validate(({ body }) => {
    if (!isText(body.fullName, 2, 100) || !isText(body.address, 5, 300) || !isText(body.city, 2, 100) || !isText(body.postalCode, 2, 20) || !isText(body.phone, 7, 30)) reject("Valid shipping details are required");
    if (!Array.isArray(body.products) || body.products.length < 1 || body.products.length > 50) reject("Order must contain 1 to 50 product lines");
    for (const item of body.products) {
      if (!item || !isObjectId(item.productId) || !Number.isSafeInteger(item.quantity) || item.quantity < 1 || item.quantity > 1000) reject("Each product needs a valid ID and quantity from 1 to 1000");
    }
  }),
  orderId: validate(({ params }) => { if (!isObjectId(params.id)) reject("Invalid order ID"); }),
  orderUserId: validate(({ params }) => { if (!isObjectId(params.userId)) reject("Invalid user ID"); }),
  orderStatus: validate(({ params, body }) => {
    if (!isObjectId(params.id)) reject("Invalid order ID");
    if (!["pending", "processing", "shipped", "delivered", "completed", "cancelled"].includes(body.status)) reject("Unsupported order status");
    if (body.note !== undefined && !isText(body.note, 0, 500)) reject("Status note must be at most 500 characters");
  }),
  category: validate(({ body }) => { if (!isText(body.name, 2, 80)) reject("Category name must be 2 to 80 characters"); }),
  categoryId: validate(({ params }) => { if (!isObjectId(params.id)) reject("Invalid category ID"); }),
};

module.exports = validators;
