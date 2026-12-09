const cors = require("cors");
const dotenv = require("dotenv");
const express = require("express");
const morgin = require("morgan");
const helmet = require("helmet");
const { rateLimit } = require("express-rate-limit");
const { ApiError, notFoundHandler, errorHandler } = require("./middleware/errorHandler");
const { handleStripeWebhook } = require("./controller/payment");
const { startOrderCleanup } = require("./jobs/orderCleanup");

const app = express();
dotenv.config();
app.use(helmet());

const allowedOrigins = (process.env.FRONTEND_URL || "http://localhost:5173")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);
app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
    return callback(new Error("Origin not allowed by CORS"));
  },
}));

app.post("/webhooks/stripe", express.raw({ type: "application/json" }), handleStripeWebhook);

app.use(express.urlencoded({ extended: true, limit: "10kb" }));
app.use(express.json({ limit: "10kb" }));

app.use(morgin("dev"));
const userRouter = require("./router/user");
const productRouter = require("./router/product");
const checkoutRouter = require("./router/order");
const categoryRouter = require("./router/category");
app.use("/categories", categoryRouter);
const authRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  handler: (req, res, next) => next(new ApiError(429, "Too many authentication attempts. Please try again later.", "RATE_LIMITED")),
});
app.use("/users/login", authRateLimit);
app.use("/users/register", authRateLimit);
app.use("/users", userRouter);
app.use("/products", productRouter);
app.use("/orders", checkoutRouter);
app.use(notFoundHandler);
app.use(errorHandler);

// db require
const dbConnection = require("./db/mongoConfige");
const PORT = process.env.PORT || 3000;

const startServer = async () => {
  await dbConnection();
  startOrderCleanup();
  return app.listen(PORT, () => {
    console.log(`Server is running on port ${PORT}`);
  });
};

if (require.main === module) {
  startServer().catch((error) => {
    console.error("Server startup failed because the database connection is unavailable.");
    process.exit(1);
  });
}

module.exports = { app, startServer };
