// «Не вимикати екран» через Screen Wake Lock API.
// Браузер сам знімає блокування, коли вкладка ховається; повертаємо його, коли вона знову видима.

export function createWakeLock(onChange) {
  const supported = typeof navigator !== 'undefined' && 'wakeLock' in navigator;
  let sentinel = null;
  let wanted = false;

  async function acquire() {
    if (!supported || sentinel) return;
    try {
      sentinel = await navigator.wakeLock.request('screen');
      sentinel.addEventListener('release', () => {
        sentinel = null;
        onChange();
      });
    } catch {
      sentinel = null; // напр., вкладка не видима або заборонено налаштуваннями
    }
    onChange();
  }

  async function release() {
    const s = sentinel;
    sentinel = null;
    await s?.release();
    onChange();
  }

  if (supported) {
    document.addEventListener('visibilitychange', () => {
      if (wanted && document.visibilityState === 'visible') acquire();
    });
  }

  return {
    supported,
    get active() {
      return sentinel !== null;
    },
    async set(on) {
      wanted = Boolean(on);
      if (wanted) await acquire();
      else await release();
    },
  };
}
