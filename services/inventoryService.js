const Product = require('../module/product');
const Order = require('../module/order');
const { ApiError } = require('../middleware/errorHandler');
const { toMinorUnits, fromMinorUnits } = require('./stripeService');

const restoreInventoryLines = async (lines, session) => {
  if (!lines.length) return;
  const writes = lines.map(({ productId, quantity }) => ({
    updateOne: {
      filter: { _id: productId },
      update: { $inc: { stockQuantity: quantity } },
    },
  }));
  await Product.bulkWrite(writes, session ? { session, ordered: true } : { ordered: true });
};

const reserveInventory = async (quantities, currency) => {
  const productIds = [...quantities.keys()];
  const catalog = await Product.find({ _id: { $in: productIds } })
    .select('title price image stockQuantity');
  const catalogById = new Map(catalog.map((product) => [String(product._id), product]));
  const unavailable = [];

  for (const [productId, quantity] of quantities) {
    const product = catalogById.get(productId);
    if (!product || !Number.isFinite(product.stockQuantity) || product.stockQuantity < quantity) {
      unavailable.push({
        productId,
        name: product?.title || 'Product unavailable',
        available: product?.stockQuantity ?? 0,
        requested: quantity,
      });
    }
  }
  if (unavailable.length) {
    throw new ApiError(409, 'Some products are unavailable in the requested quantities. Update your cart and try again.', 'INSUFFICIENT_STOCK', { unavailable });
  }

  const reserved = [];
  const products = [];
  let totalAmountMinor = 0;
  try {
    for (const [productId, quantity] of quantities) {
      const product = catalogById.get(productId);
      const updatedProduct = await Product.findOneAndUpdate(
        { _id: product._id, stockQuantity: { $gte: quantity } },
        { $inc: { stockQuantity: -quantity } },
        { new: true, projection: 'title price image stockQuantity' },
      );
      if (!updatedProduct) {
        const latestProduct = await Product.findById(product._id).select('title stockQuantity');
        throw new ApiError(409, 'Stock changed while your order was being placed. Update your cart and try again.', 'INSUFFICIENT_STOCK', {
          unavailable: [{
            productId,
            name: latestProduct?.title || product.title,
            available: latestProduct?.stockQuantity ?? 0,
            requested: quantity,
          }],
        });
      }

      reserved.push({ productId: product._id, quantity });
      const unitAmountMinor = toMinorUnits(updatedProduct.price, currency);
      totalAmountMinor += unitAmountMinor * quantity;
      products.push({
        productId: product._id,
        quantity,
        name: updatedProduct.title,
        price: fromMinorUnits(unitAmountMinor, currency),
        image: updatedProduct.image,
      });
    }
  } catch (error) {
    try {
      await restoreInventoryLines(reserved);
    } catch {
      throw new ApiError(500, 'Unable to restore inventory after reservation failure', 'INVENTORY_ROLLBACK_FAILED');
    }
    throw error;
  }

  return { products, reserved, totalAmountMinor, totalPrice: fromMinorUnits(totalAmountMinor, currency) };
};

const releaseOrderInventory = async (orderId, session) => {
  const order = await Order.findOneAndUpdate(
    { _id: orderId, inventoryReleased: { $ne: true } },
    { $set: { inventoryReleased: true } },
    { new: true, session },
  );
  if (!order) return false;
  await restoreInventoryLines(order.products, session);
  return true;
};

module.exports = { reserveInventory, restoreInventoryLines, releaseOrderInventory };
