const fs = require("fs/promises");

const cleanupUpload = (req, res, next) => {
  if (req.file?.path) {
    const cleanup = () => fs.unlink(req.file.path).catch(() => {});
    res.once("finish", cleanup);
    res.once("close", cleanup);
  }
  return next();
};

module.exports = cleanupUpload;
