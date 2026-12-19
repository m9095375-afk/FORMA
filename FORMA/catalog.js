
const productsPromise = fetch('products.json').then(response => {
  if (!response.ok) throw new Error('Не удалось загрузить список товаров.');
  return response.json();
});
if (typeof window !== 'undefined') window.FORMA_PRODUCTS_READY = productsPromise;

(() => {
  if (typeof document === "undefined") return;

  const grid = document.querySelector('#catalog-grid');
  if (!grid) return;

  productsPromise.then(products => {
    const categoryFilter = document.querySelector('#category-filter');
    const sortSelect = document.querySelector('#sort-products');
    const count = document.querySelector('#catalog-count');

    const formatPrice = price => `${Number(price).toLocaleString('ru-RU')} ₽`;

    function createCard(product) {
      const link = document.createElement('a');
      link.className = 'catalog-card';
      link.href = `product.html?item=${product.id}`;
      link.setAttribute('aria-label', `${product.name}, ${formatPrice(product.price)}`);

      const imageFrame = document.createElement('div');
      imageFrame.className = 'catalog-card-image';
      const image = document.createElement('img');
      image.src = product.image;
      image.alt = `${product.name} — мебель IKEA`;
      image.loading = 'lazy';
      image.onerror = () => {
        image.remove();
        imageFrame.classList.add('image-unavailable');
        imageFrame.textContent = product.name;
      };
      imageFrame.append(image);

      const category = document.createElement('span');
      category.className = 'catalog-card-category';
      category.textContent = product.categoryName;
      const name = document.createElement('h2');
      name.textContent = product.name;
      const price = document.createElement('p');
      price.className = 'catalog-card-price';
      price.textContent = formatPrice(product.price);

      link.append(imageFrame, category, name, price);
      return link;
    }

    function render(products) {
      const selectedCategory = categoryFilter.value;
      const sortMode = sortSelect.value;
      const visibleProducts = products
        .filter(product => selectedCategory === 'all' || product.category === selectedCategory)
        .sort((first, second) => {
          if (sortMode === 'price-asc') return first.price - second.price;
          if (sortMode === 'price-desc') return second.price - first.price;
          if (sortMode === 'name-asc') return first.name.localeCompare(second.name, 'ru');
          return second.popularity - first.popularity;
        });

      grid.replaceChildren(...visibleProducts.map(createCard));
      count.textContent = `Найдено товаров: ${visibleProducts.length}`;
    }

    categoryFilter.addEventListener('change', () => render(products));
    sortSelect.addEventListener('change', () => render(products));
    render(products);
  }).catch(() => {
    const count = document.querySelector('#catalog-count');
    if (count) count.textContent = 'Не удалось загрузить товары.';
  });
})();
