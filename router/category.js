const {
  createCategory,
  editCategory,
  getAllCategories,
  deleteCategory,
} = require("../controller/category");
const { Router } = require("express");
const { isAdmin } = require("../middleware/auth.js");
const validate = require("../middleware/validate");
const router = Router();
router.post("/", validate.category, isAdmin, createCategory);
router.get("/", getAllCategories);
router.put("/:id", validate.categoryId, validate.category, isAdmin, editCategory);
router.delete("/:id", validate.categoryId, isAdmin, deleteCategory);
module.exports = router;
