import test from 'node:test';
import assert from 'node:assert/strict';
import {
  catalogFromAvailability, isRoomService, orphanRooms, roomCards, roomServices, siteContact,
} from './siteCatalog.js';

const option = (amenities, extraPrices, nightlyRate = 80000, category = 'Ficticia sencilla') =>
  ({ category, nightlyRate, amenities, extraPrices });
const { rooms } = catalogFromAvailability({ example: false, currency: 'COP', rateOptions: [
  option(['fan', 'air_conditioning'], {}),
  option(['fan', 'air_conditioning', 'jacuzzi'], { jacuzzi: 50000, breakfast: 12000, air_conditioning: 20000 }, 90000),
] });

test('el respaldo resume las opciones de una categoría sin perder precios ni diferencias', () => {
  assert.deepEqual(rooms, [{
    category: 'Ficticia sencilla', capacity: null, nightlyRateFrom: 80000,
    amenities: ['fan', 'air_conditioning', 'jacuzzi'], sharedAmenities: ['fan', 'air_conditioning'],
    extraPrices: { jacuzzi: 50000, breakfast: 12000, air_conditioning: 20000 }, sharedExtras: [],
    unpriced: ['air_conditioning'],
  }]);
  assert.deepEqual(catalogFromAvailability({ categories: [{ category: 'A', nightlyRateFrom: 1 }] }).rooms[0].amenities, []);
});

test('los servicios muestran el precio del catálogo y solo lo que existe', () => {
  const text = Object.fromEntries(roomServices(rooms).map(service => [service.key, service.description.replace(/\s/g, ' ')]));
  assert.equal(text.fan, 'Incluido en todas las habitaciones.');
  assert.equal(text.air_conditioning, 'Opcional, desde $ 20.000 por habitación por noche. Según la habitación.');
  assert.equal(text.breakfast, 'Opcional, desde $ 12.000 por huésped por noche. Según la habitación.');
  const plain = { amenities: ['jacuzzi'], sharedAmenities: ['jacuzzi'], extraPrices: {}, sharedExtras: [] };
  assert.deepEqual(roomServices([plain]).map(service => [service.key, service.description]),
    [['jacuzzi', 'Según la habitación. Consulta el valor en Recepción.']]);
  assert.deepEqual(roomServices([]), []);
});

test('las tarjetas salen de las categorías; el gestor solo aporta texto, fotos y destacado', () => {
  const content = [
    { id: '1', title: 'FICTICIA  Sencílla', price: '$1', description: 'Texto propio', images: ['/a.jpg'], isPopular: true },
    { id: '2', title: 'Suite inexistente', price: '$2', description: '', images: [], isPopular: false },
  ];
  const [card, ...others] = roomCards(rooms, content);
  assert.equal(others.length, 0);
  assert.equal(card.title, 'Ficticia sencilla');
  assert.equal(card.price.replace(/\s/g, ' '), 'Desde $ 80.000 por noche');
  assert.equal(card.description, 'Texto propio');
  assert.ok(card.isPopular);
  assert.deepEqual(card.unpriced, ['Aire acondicionado']);
  assert.deepEqual(orphanRooms(rooms, content).map(room => room.id), ['2']);
});

test('reconoce los servicios que ya salen de Habitaciones', () => {
  for (const title of ['Aire Acondicionado', 'Desayuno opcional', 'JACUZZI']) assert.ok(isRoomService(title), title);
  for (const title of ['Wi-Fi de Alta Velocidad', 'Parqueadero', 'Terraza']) assert.ok(!isRoomService(title), title);
});

test('el contacto sale de la ficha y lo que falta se omite', () => {
  const contact = siteContact({ receptionPhone: '300 000 0000', address: 'Calle Ficticia # 1', city: 'Saravena' });
  assert.equal(contact.tel, '+573000000000');
  assert.ok(contact.mapUrl.endsWith(encodeURIComponent('Hotel Terranova, Calle Ficticia # 1, Saravena')));
  const policies = siteContact({ policies: { cancellation: ' Un día antes ' } });
  assert.deepEqual([policies.cancellation, policies.reservation, siteContact(null).cancellation], ['Un día antes', '', '']);
  assert.deepEqual([siteContact(null).tel, siteContact().phone, siteContact().address], ['', '', '']);
});
