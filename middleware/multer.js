const multer = require('multer');
const crypto = require('crypto');
const { ApiError } = require('./errorHandler');

const allowedImageTypes = new Map([
    ['image/jpeg', '.jpg'],
    ['image/png', '.png'],
    ['image/webp', '.webp'],
    ['image/gif', '.gif'],
]);

const storage = multer.diskStorage({
    filename: function (req, file, cb) {
        cb(null, `${crypto.randomUUID()}${allowedImageTypes.get(file.mimetype) || ''}`)
    }
});

const upload = multer({
    storage,
    limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 20, fieldSize: 10 * 1024 },
    fileFilter(req, file, cb) {
        if (!allowedImageTypes.has(file.mimetype)) {
            return cb(new ApiError(400, 'Only JPEG, PNG, WebP, and GIF images are allowed', 'INVALID_FILE_TYPE'));
        }
        return cb(null, true);
    },
});

module.exports = upload;
