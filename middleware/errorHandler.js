class ApiError extends Error {
  constructor(status, message, code, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const notFoundHandler = (req, res, next) => {
  next(new ApiError(404, `Route ${req.method} ${req.originalUrl} was not found`, "NOT_FOUND"));
};

const errorHandler = (error, req, res, next) => {
  if (res.headersSent) return next(error);

  let status = Number(error.status || error.statusCode) || 500;
  let code = error.code || (status >= 500 ? "INTERNAL_SERVER_ERROR" : "REQUEST_ERROR");
  let message = status >= 500 ? "An unexpected server error occurred" : error.message;
  let details = error.details;

  if (error.name === "ValidationError") {
    status = 400;
    code = "VALIDATION_ERROR";
    message = "Request validation failed";
    details = Object.values(error.errors || {}).map(({ path, message: reason }) => ({ field: path, message: reason }));
  } else if (error.name === "CastError" || error.type === "entity.parse.failed") {
    status = 400;
    code = "INVALID_REQUEST";
    message = "The request contains invalid data";
  } else if (error.code === 11000) {
    status = 409;
    code = "DUPLICATE_RESOURCE";
    message = "A record with these details already exists";
  } else if (error.name === "MulterError") {
    status = error.code === "LIMIT_FILE_SIZE" ? 413 : 400;
    code = error.code || "INVALID_FILE";
    message = error.code === "LIMIT_FILE_SIZE" ? "Image exceeds the 5 MB upload limit" : "Invalid image upload";
  } else if (error.code === "INVALID_FILE_TYPE") {
    status = 400;
    code = "INVALID_FILE_TYPE";
    message = "Only JPEG, PNG, WebP, and GIF images are allowed";
  } else if (error.message === "Origin not allowed by CORS") {
    status = 403;
    code = "CORS_ORIGIN_DENIED";
    message = "This origin is not allowed";
  }

  const payload = { message, code };
  if (details) payload.details = details;
  if (process.env.NODE_ENV !== "production" && status >= 500) {
    console.error("Unhandled request error:", error.message);
  }
  return res.status(status).json(payload);
};

module.exports = { ApiError, notFoundHandler, errorHandler };
