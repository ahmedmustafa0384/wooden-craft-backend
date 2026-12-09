const Category = require("../module/category");
const { ApiError } = require("../middleware/errorHandler");

const createCategory = async (req, res, next) => {
  try {
    const name = req.body.name.trim();

    const existingCategory = await Category.findOne({ name });
    if (existingCategory) {
      throw new ApiError(409, "Category already exists", "DUPLICATE_RESOURCE");
    }

    const category = await Category.create({ name });
    res
      .status(201)
      .json({ message: "Category created successfully", category });
  } catch (error) {
    return next(error);
  }
};

const getAllCategories = async (req, res, next) => {
  try {
    const categories = await Category.find().sort({ name: 1 });
    res.status(200).json({ categories });
  } catch (error) {
    return next(error);
  }
};

const editCategory = async (req, res, next) => {
  try {
    const category = await Category.findByIdAndUpdate(
      req.params.id,
      { name: req.body.name.trim() },
      { new: true, runValidators: true }
    );
    if (!category) throw new ApiError(404, "Category not found", "NOT_FOUND");
    return res.status(200).json({ message: "Category updated successfully", category });
  } catch (error) {
    return next(error);
  }
};

const deleteCategory = async (req, res, next) => {
  const { id } = req.params;
  try {
    const category = await Category.findByIdAndDelete(id);
    if (!category) throw new ApiError(404, "Category not found", "NOT_FOUND");
    res.status(200).json({ message: "Category deleted successfully" });
  } catch (error) {
    return next(error);
  }
};

module.exports = {
  createCategory,
  getAllCategories,
  editCategory,
  deleteCategory,
};
