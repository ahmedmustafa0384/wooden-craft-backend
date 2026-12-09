const orderService = require('../services/orderService');

const INTERVAL_MS = 15 * 60 * 1000;
let timer;
let isRunning = false;

const runOrderCleanup = async () => {
  if (isRunning) return;
  isRunning = true;
  try {
    const result = await orderService.cleanupStalePendingOrders();
    if (result.finalized > 0) {
      console.log(`Scheduled order cleanup released inventory for ${result.finalized} order(s).`);
    }
  } catch (error) {
    console.error('Scheduled order cleanup failed:', error.code || 'CLEANUP_ERROR');
  } finally {
    isRunning = false;
  }
};

const startOrderCleanup = () => {
  if (timer) return timer;
  timer = setInterval(runOrderCleanup, INTERVAL_MS);
  timer.unref?.();
  void runOrderCleanup();
  return timer;
};

const stopOrderCleanup = () => {
  if (timer) clearInterval(timer);
  timer = undefined;
};

module.exports = { startOrderCleanup, stopOrderCleanup, runOrderCleanup, INTERVAL_MS };
