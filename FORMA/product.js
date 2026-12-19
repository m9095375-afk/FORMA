
(async () => {
  const storeDetails = {
    elektrosila: { name: 'Электросила', address: 'Московский проспект, 141А' },
    galeria: { name: 'Галерея', address: 'Лиговский проспект, 30А' },
    okhta: { name: 'Охта Молл', address: 'Брантовская дорога, 3, строение 1' },
    piterland: { name: 'Питерлэнд', address: 'Приморский проспект, 72' },
    leto: { name: 'Лето', address: 'Пулковское шоссе, 25, корпус 1, литера А' },
  };

  const formatPrice = price => `${Number(price).toLocaleString('ru-RU')} ₽`;
  const requestedId = Number(new URLSearchParams(window.location.search).get('item'));
  let products;
  try {
    products = await window.FORMA_PRODUCTS_READY;
  } catch {
    document.querySelector('.detail-layout').textContent = 'Не удалось загрузить список товаров. Обновите страницу.';
    return;
  }
  const product = products.find(item => item.id === requestedId);

  function setText(selector, value) {
    document.querySelectorAll(selector).forEach(element => {
      element.textContent = value;
    });
  }

  if (!product) {
    document.querySelector('.detail-layout').innerHTML = '<p>Товар не найден. <a href="catalog.html">Вернуться в каталог</a>.</p>';
    return;
  }

  document.title = `${product.name} — FORMA`;
  setText('[data-product-name]', product.name);
  setText('[data-product-category]', product.categoryName);
  setText('[data-product-sku]', `Артикул ${product.sku}`);
  setText('[data-product-description]', product.description);
  setText('[data-product-price]', formatPrice(product.price));
  setText('[data-product-dimensions]', product.dimensions);
  setText('[data-product-material]', product.material);

  const image = document.querySelector('[data-product-image]');
  image.src = product.image;
  image.alt = `${product.name} — мебель IKEA`;
  image.addEventListener('error', () => {
    image.removeAttribute('src');
    image.parentElement.classList.add('image-unavailable');
    image.parentElement.textContent = product.name;
  }, { once: true });

  const storeList = document.querySelector('[data-product-stores]');
  storeList.replaceChildren(...product.stores.map(storeId => {
    const store = storeDetails[storeId];
    const item = document.createElement('li');
    const link = document.createElement('a');
    link.href = `contacts.html#store-${storeId}`;
    link.textContent = `${store.name} — ${store.address}`;
    item.append(link);
    return item;
  }));

  const addButton = document.querySelector('[data-add-to-cart]');
  const cartMessage = document.querySelector('[data-cart-message]');
  addButton.disabled = false;
  addButton.addEventListener('click', () => {
    cartMessage.textContent = '';
    cartMessage.classList.remove('is-success');
    const added = window.FormaCart.add(product.id);
    cartMessage.textContent = added
      ? `${product.name} добавлен в корзину.`
      : 'В корзине уже максимальное количество этого товара: 99.';
    cartMessage.classList.toggle('is-success', added);
  });
})();
