
(() => {
  const itemPrefix = 'forma_cart_item:';
  const legacyKey = 'forma_cart';

  function validQuantity(value) {
    const quantity = Number(value);
    return Number.isInteger(quantity) && quantity > 0
      ? Math.min(99, quantity)
      : 0;
  }

  function migrateLegacyCart() {
    const legacy = localStorage.getItem(legacyKey);
    if (!legacy) return;

    try {
      const entries = JSON.parse(legacy);
      if (Array.isArray(entries)) {
        for (const entry of entries) {
          const productId = Number(entry?.productId);
          const quantity = validQuantity(entry?.quantity);
          if (!Number.isInteger(productId) || productId <= 0 || !quantity) continue;
          const key = `${itemPrefix}${productId}`;
          const previous = validQuantity(localStorage.getItem(key));
          localStorage.setItem(key, String(Math.min(99, previous + quantity)));
        }
      }
    } catch {
      // Повреждённая старая корзина просто удаляется.
    }
    localStorage.removeItem(legacyKey);
  }

  function itemKeys() {
    const keys = [];
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key?.startsWith(itemPrefix)) keys.push(key);
    }
    return keys;
  }

  function readCart() {
    try {
      migrateLegacyCart();
      return itemKeys().flatMap(key => {
        const productId = Number(key.slice(itemPrefix.length));
        const quantity = validQuantity(localStorage.getItem(key));
        if (!Number.isInteger(productId) || productId <= 0 || !quantity) return [];
        return [{ productId, quantity }];
      });
    } catch {
      return [];
    }
  }

  function notifyChange() {
    updateHeader();
    window.dispatchEvent(new CustomEvent('forma-cart-change'));
  }

  function updateHeader() {
    const totalItems = readCart().reduce((total, item) => total + item.quantity, 0);
    document.querySelectorAll('[data-cart-count]').forEach(badge => {
      badge.textContent = String(totalItems);
      badge.setAttribute('aria-label', `Товаров в корзине: ${totalItems}`);
    });
  }

  function add(productId) {
    const id = Number(productId);
    if (!Number.isInteger(id) || id <= 0) return false;
    const key = `${itemPrefix}${id}`;
    const quantity = validQuantity(localStorage.getItem(key));
    if (quantity >= 99) return false;
    localStorage.setItem(key, String(quantity + 1));
    notifyChange();
    return true;
  }

  function setQuantity(productId, quantity) {
    const id = Number(productId);
    const value = Number(quantity);
    if (!Number.isInteger(id) || id <= 0 || !Number.isInteger(value)) return;
    localStorage.setItem(`${itemPrefix}${id}`, String(Math.min(99, Math.max(1, value))));
    notifyChange();
  }

  function remove(productId) {
    const id = Number(productId);
    if (!Number.isInteger(id) || id <= 0) return;
    localStorage.removeItem(`${itemPrefix}${id}`);
    notifyChange();
  }

  function clear() {
    for (const key of itemKeys()) localStorage.removeItem(key);
    localStorage.removeItem(legacyKey);
    notifyChange();
  }

  function consume(orderedItems) {
    for (const ordered of orderedItems) {
      const id = Number(ordered.productId);
      const count = validQuantity(ordered.quantity);
      if (!Number.isInteger(id) || id <= 0 || !count) continue;
      const key = `${itemPrefix}${id}`;
      const remaining = validQuantity(localStorage.getItem(key)) - count;
      if (remaining > 0) localStorage.setItem(key, String(remaining));
      else localStorage.removeItem(key);
    }
    notifyChange();
  }

  window.FormaCart = { read: readCart, add, setQuantity, remove, clear, consume };
  window.addEventListener('storage', event => {
    if (event.key !== null && event.key !== legacyKey && !event.key.startsWith(itemPrefix)) return;
    updateHeader();
    window.dispatchEvent(new CustomEvent('forma-cart-change'));
  });
  updateHeader();
})();
