/**
 * Periodic sweeper that releases expired temporary seat holds safely and broadcasts
 * seat availability changes over Socket.io.
 */
export function startHoldExpiryJob(holdService, intervalMs = 5000) {
  let running = false;

  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await holdService.releaseExpiredHolds();
    } catch (error) {
      console.error('Hold expiry sweeper error:', error.message);
    } finally {
      running = false;
    }
  };

  const timer = setInterval(tick, intervalMs);
  if (typeof timer.unref === 'function') {
    timer.unref();
  }

  return {
    stop() {
      clearInterval(timer);
    },
    runNow: tick,
  };
}
