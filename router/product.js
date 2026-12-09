const { Router } = require('express');
const router = Router();
const upload = require('../middleware/multer.js');
const cleanupUpload = require('../middleware/cleanupUpload');
const {isAdmin,isAuth} = require('../middleware/auth.js');
const validate = require('../middleware/validate');

const { getAllProducts, getById, editeProduct, deleteProduct, createProduct, updateProductRating } = require('../controller/product')
router.get("/", validate.productsQuery, getAllProducts);
router.get("/:id", validate.productId, getById);
router.put("/:id", validate.productId, isAdmin, upload.single('image'), cleanupUpload, validate.productUpdate, editeProduct);
router.delete("/:id", validate.productId, isAdmin, deleteProduct);
router.post('/', isAdmin, upload.single('image'), cleanupUpload, validate.productCreate, createProduct);
router.patch("/:id/rating", validate.rating, isAuth, updateProductRating);

module.exports = router;
