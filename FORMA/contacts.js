
(() => {
  const mapElement = document.querySelector('#store-map');
  if (!mapElement || !window.L) return;

  const showrooms = [
    {
      id: 'elektrosila',
      name: 'FORMA — Электросила',
      address: 'Московский проспект, 141А',
      phone: '+7 (812) 000-00-01',
      phoneLink: '+78120000001',
      latitude: 59.8792,
      longitude: 30.3200,
    },
    {
      id: 'galeria',
      name: 'FORMA — Галерея',
      address: 'Лиговский проспект, 30А',
      phone: '+7 (812) 000-00-02',
      phoneLink: '+78120000002',
      latitude: 59.927485,
      longitude: 30.360746,
    },
    {
      id: 'okhta',
      name: 'FORMA — Охта Молл',
      address: 'Брантовская дорога, 3, строение 1',
      phone: '+7 (812) 000-00-03',
      phoneLink: '+78120000003',
      latitude: 59.94017,
      longitude: 30.4171033,
    },
    {
      id: 'piterland',
      name: 'FORMA — Питерлэнд',
      address: 'Приморский проспект, 72',
      phone: '+7 (812) 000-00-04',
      phoneLink: '+78120000004',
      latitude: 59.982103,
      longitude: 30.211237,
    },
    {
      id: 'leto',
      name: 'FORMA — Лето',
      address: 'Пулковское шоссе, 25, корпус 1, литера А',
      phone: '+7 (812) 000-00-05',
      phoneLink: '+78120000005',
      latitude: 59.819807,
      longitude: 30.317252,
    },
  ];

  const map = L.map(mapElement, { scrollWheelZoom: false });
  map.attributionControl.setPrefix(false);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  }).addTo(map);

  const markers = showrooms.map(showroom => {
    const marker = L.marker([showroom.latitude, showroom.longitude]).addTo(map);
    marker.bindPopup(`
      <strong>${showroom.name}</strong><br>
      ${showroom.address}<br>
      <a href="tel:${showroom.phoneLink}">${showroom.phone}</a>
    `);
    return { id: showroom.id, marker, showroom };
  });

  const markerGroup = L.featureGroup(markers.map(item => item.marker));
  const selectedStoreId = window.location.hash.replace('#store-', '');
  const selectedStore = markers.find(item => item.id === selectedStoreId);
  requestAnimationFrame(() => {
    map.invalidateSize({ pan: false });
    if (selectedStore) {
      map.setView(selectedStore.marker.getLatLng(), 15);
      selectedStore.marker.openPopup();
    } else {
      map.fitBounds(markerGroup.getBounds().pad(0.12), { maxZoom: 12 });
    }
  });

  const mapLink = document.querySelector('[data-open-map]');
  if (mapLink) mapLink.href = 'https://www.openstreetmap.org/#map=11/59.93/30.36';
})();
