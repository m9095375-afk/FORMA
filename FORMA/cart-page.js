
(async () => {
  let products;
  try {
    products = await window.FORMA_PRODUCTS_READY;
  } catch {
    document.querySelector('[data-cart-empty-note]').textContent = 'Не удалось загрузить каталог. Обновите страницу.';
    return;
  }
  const productById = new Map(products.map(product => [product.id, product]));
  const itemList = document.querySelector('#cart-items');
  const quantityTotal = document.querySelector('[data-cart-quantity]');
  const priceTotal = document.querySelector('[data-cart-total]');
  const checkoutForm = document.querySelector('[data-checkout-form]');
  const emptyNote = document.querySelector('[data-cart-empty-note]');
  const orderResult = document.querySelector('[data-order-result]');
  const submitButton = checkoutForm.querySelector('[type="submit"]');
  const formatPrice = value => `${Number(value).toLocaleString('ru-RU')} ₽`;
  let orderSubmitting = false;

  function createCartItem(cartItem, product) {
    const row = document.createElement('article');
    row.className = 'cart-item';

    const imageLink = document.createElement('a');
    imageLink.className = 'cart-item-image';
    imageLink.href = `product.html?item=${product.id}`;
    const image = document.createElement('img');
    image.src = product.image;
    image.alt = product.name;
    imageLink.append(image);

    const info = document.createElement('div');
    info.className = 'cart-item-info';
    const category = document.createElement('p');
    category.className = 'eyebrow';
    category.textContent = product.categoryName;
    const title = document.createElement('h2');
    const titleLink = document.createElement('a');
    titleLink.href = imageLink.href;
    titleLink.textContent = product.name;
    title.append(titleLink);
    const unitPrice = document.createElement('p');
    unitPrice.className = 'cart-item-unit-price';
    unitPrice.textContent = `${formatPrice(product.price)} за штуку`;
    const linePrice = document.createElement('strong');
    linePrice.className = 'cart-item-line-price';
    linePrice.textContent = formatPrice(product.price * cartItem.quantity);
    info.append(category, title, unitPrice, linePrice);

    const actions = document.createElement('div');
    actions.className = 'cart-item-actions';
    const quantityControl = document.createElement('div');
    quantityControl.className = 'quantity-control';
    const decrease = document.createElement('button');
    decrease.type = 'button';
    decrease.textContent = '−';
    decrease.setAttribute('aria-label', `Уменьшить количество ${product.name}`);
    decrease.disabled = cartItem.quantity <= 1;
    decrease.addEventListener('click', () => window.FormaCart.setQuantity(product.id, cartItem.quantity - 1));
    const quantity = document.createElement('span');
    quantity.textContent = String(cartItem.quantity);
    const increase = document.createElement('button');
    increase.type = 'button';
    increase.textContent = '+';
    increase.setAttribute('aria-label', `Увеличить количество ${product.name}`);
    increase.disabled = cartItem.quantity >= 99;
    increase.addEventListener('click', () => window.FormaCart.setQuantity(product.id, cartItem.quantity + 1));
    quantityControl.append(decrease, quantity, increase);

    const remove = document.createElement('button');
    remove.className = 'cart-remove';
    remove.type = 'button';
    remove.textContent = 'Убрать';
    remove.setAttribute('aria-label', `Убрать ${product.name} из корзины`);
    remove.addEventListener('click', () => window.FormaCart.remove(product.id));
    actions.append(quantityControl, remove);

    row.append(imageLink, info, actions);
    return row;
  }

  function renderCart() {
    const items = window.FormaCart.read()
      .map(item => ({ ...item, product: productById.get(item.productId) }))
      .filter(item => item.product);
    const totalQuantity = items.reduce((sum, item) => sum + item.quantity, 0);
    const totalPrice = items.reduce((sum, item) => sum + item.product.price * item.quantity, 0);

    itemList.replaceChildren(...items.map(item => createCartItem(item, item.product)));
    quantityTotal.textContent = String(totalQuantity);
    priceTotal.textContent = formatPrice(totalPrice);
    checkoutForm.hidden = items.length === 0;
    emptyNote.hidden = items.length > 0;
  }

  window.addEventListener('forma-cart-change', renderCart);
  renderCart();

  checkoutForm.addEventListener('submit', async event => {
    event.preventDefault();
    if (orderSubmitting) return;
    if (!checkoutForm.reportValidity()) return;

    const cartItems = window.FormaCart.read();
    if (!cartItems.length) return;

    const formData = new FormData(checkoutForm);
    const customerName = String(formData.get('name')).trim();
    if (customerName.length < 2 || customerName.length > 80) {
      orderResult.textContent = 'Введите имя длиной от 2 до 80 символов.';
      return;
    }
    orderSubmitting = true;
    submitButton.disabled = true;
    submitButton.textContent = 'Оформляем…';
    orderResult.textContent = '';
    orderResult.classList.remove('is-success');

    try {
      const response = await fetch('/api/orders', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: customerName,
          email: String(formData.get('email')).trim().toLowerCase(),
          phone: String(formData.get('phone')).trim(),
          items: cartItems,
          consent: formData.get('consent') === 'on',
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Не удалось оформить заказ.');

      window.FormaCart.consume(cartItems);
      checkoutForm.reset();
      orderResult.textContent = `Заказ № ${result.order.id} оформлен. Товаров: ${result.order.quantity}. Сумма: ${formatPrice(result.order.total)}.`;
      orderResult.classList.add('is-success');
    } catch (error) {
      orderResult.textContent = error.message || 'Не удалось связаться с сервером. Запустите сайт командой python server.py.';
      if (error.message === 'Войдите в аккаунт, чтобы оформить заказ.') {
        document.querySelector('[data-auth-open]')?.click();
      }
    } finally {
      orderSubmitting = false;
      submitButton.disabled = false;
      submitButton.textContent = 'Заказать';
    }
  });
})();
