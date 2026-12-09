const Product = require("../module/product");
const Category = require("../module/category");
const { ApiError } = require("../middleware/errorHandler");
const {
  uploudImgage,
  deleteImage,
  updateImage,
} = require("../middleware/cloudinary");

const getAllProducts = async (req, res, next) => {
  try {
    const page = Number(req.query.page || 1);
    const limit = Number(req.query.limit || 12);
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
    const { category, sort } = req.query;
    const query = {};

    if (search) query.$text = { $search: search };
    if (category) query.category = category;

    const sortSpec = sort === "price_asc"
      ? { price: 1, _id: 1 }
      : sort === "price_desc"
        ? { price: -1, _id: 1 }
        : { createdAt: -1, _id: -1 };
    const [products, totalProducts] = await Promise.all([
      Product.find(query).populate("category").sort(sortSpec).skip((page - 1) * limit).limit(limit),
      Product.countDocuments(query),
    ]);

    return res.status(200).json({
      page,
      limit,
      totalPages: Math.ceil(totalProducts / limit),
      totalProducts,
      totalProduct: totalProducts,
      products,
    });
  } catch (error) {
    return next(error);
  }
};

const getById = async (req, res, next) => {
  try {
    const product = await Product.findById(req.params.id).populate("category");
    if (!product) throw new ApiError(404, "Product not found", "NOT_FOUND");
    return res.status(200).json({ product });
  } catch (error) {
    return next(error);
  }
};

const createProduct = async (req, res, next) => {
  try {
    const { title, description, price, category, stockQuantity, delivery } = req.body;
    const categoryExists = await Category.findById(category);
    if (!categoryExists) throw new ApiError(400, "Invalid category ID", "VALIDATION_ERROR");

    const cloudinaryResult = await uploudImgage(req.file);
    if (!cloudinaryResult?.secure_url || !cloudinaryResult?.public_id) {
      throw new ApiError(502, "Image upload failed", "IMAGE_UPLOAD_FAILED");
    }
    const product = await Product.create({
      title: title.trim(),
      description: description.trim(),
      price: Number(price),
      category,
      stockQuantity: Number(stockQuantity),
      delivery: delivery.trim(),
      image: cloudinaryResult.secure_url,
      imgid: cloudinaryResult.public_id,
    });
    return res.status(201).json({ product });
  } catch (error) {
    return next(error);
  }
};

const editeProduct = async (req, res, next) => {
  try {
    const product = await Product.findById(req.params.id);
    if (!product) throw new ApiError(404, "Product not found", "NOT_FOUND");

    const updates = {};
    for (const field of ["title", "description", "delivery"]) {
      if (req.body[field] !== undefined) updates[field] = req.body[field].trim();
    }
    for (const field of ["price", "stockQuantity"]) {
      if (req.body[field] !== undefined) updates[field] = Number(req.body[field]);
    }
    if (req.body.category !== undefined) {
      const categoryExists = await Category.findById(req.body.category);
      if (!categoryExists) throw new ApiError(400, "Invalid category ID", "VALIDATION_ERROR");
      updates.category = req.body.category;
    }
    if (req.file) {
      const cloudinaryResult = await updateImage(req.file, product.imgid);
      if (!cloudinaryResult?.secure_url) throw new ApiError(502, "Image upload failed", "IMAGE_UPLOAD_FAILED");
      updates.image = cloudinaryResult.secure_url;
      if (cloudinaryResult.public_id) updates.imgid = cloudinaryResult.public_id;
    }
    if (!Object.keys(updates).length) throw new ApiError(400, "No product fields provided", "VALIDATION_ERROR");

    const updatedProduct = await Product.findByIdAndUpdate(
      req.params.id,
      { $set: updates },
      { new: true, runValidators: true },
    ).populate("category");
    return res.status(200).json({ product: updatedProduct });
  } catch (error) {
    return next(error);
  }
};

const deleteProduct = async (req, res, next) => {
  try {
    const product = await Product.findById(req.params.id);
    if (!product) throw new ApiError(404, "Product not found", "NOT_FOUND");
    if (product.imgid) await deleteImage(product.imgid);
    await Product.findByIdAndDelete(req.params.id);
    return res.status(200).json({ message: "Product deleted successfully" });
  } catch (error) {
    return next(error);
  }
};

const updateProductRating = async (req, res, next) => {
  try {
    const rating = Number(req.body.rating);
    const updatedProduct = await Product.findByIdAndUpdate(
      req.params.id,
      [{
        $set: {
          rating: {
            $round: [{
              $divide: [
                { $add: [{ $multiply: [{ $ifNull: ["$rating", 0] }, { $ifNull: ["$ratingCount", 0] }] }, rating] },
                { $add: [{ $ifNull: ["$ratingCount", 0] }, 1] },
              ],
            }, 1],
          },
          ratingCount: { $add: [{ $ifNull: ["$ratingCount", 0] }, 1] },
        },
      }],
      { new: true },
    );
    if (!updatedProduct) throw new ApiError(404, "Product not found", "NOT_FOUND");
    return res.status(200).json({ product: updatedProduct });
  } catch (error) {
    return next(error);
  }
};

module.exports = {
  getAllProducts,
  getById,
  editeProduct,
  deleteProduct,
  createProduct,
  updateProductRating,
};
