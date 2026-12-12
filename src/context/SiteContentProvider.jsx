import { useCallback, useEffect, useState } from 'react';
import { SiteContentContext } from './SiteContentContext.js';
import { staffRequest } from '../admin/staffApi.js';
import { validateSiteContent } from '../siteContentSchema.js';
import { isRoomService, siteContact } from '../siteCatalog.js';

export const SiteContentProvider = ({ children }) => {
  const [heroContent, setHeroContent] = useState({
    title: 'Descubre el Corazón\nde Saravena',
    subtitle: 'Confort, elegancia y la mejor atención en la puerta de entrada al piedemonte llanero de Arauca.',
    backgroundImage: '/hotel.jpg'
  });

  const [aboutContent, setAboutContent] = useState({
    subtitle: 'Bienvenidos a Terranova',
    title: 'Un oasis de tranquilidad en el departamento de Arauca',
    paragraphs: [
      'Diseñado pensando en la comodidad del viajero moderno y de negocios. El Hotel Terranova se erige como la opción más prestigiosa en Saravena, combinando una arquitectura moderna con el cálido servicio que caracteriza a nuestra región.',
      'Ya sea que nos visite por negocios o para explorar la riqueza natural del piedemonte llanero, nuestras instalaciones están preparadas para hacer de su estancia una experiencia inolvidable.'
    ],
    buttonText: 'Conoce nuestra historia'
  });

  // Descripción, fotos y destacado por categoría. Nombre, tarifa y servicios salen de Habitaciones.
  const [publicRooms, setPublicRooms] = useState([]);

  // Solo servicios generales del hotel. Aire, jacuzzi, ventilador y desayuno salen de Habitaciones.
  const [services, setServices] = useState([
    { id: 'srv-wifi', title: 'Wi-Fi de Alta Velocidad', description: 'Conexión inalámbrica durante tu estadía.', icon: 'Wifi' },
    { id: 'srv-parking', title: 'Parqueadero', description: 'Espacio para tu vehículo mientras te hospedas.', icon: 'Car' },
    { id: 'srv-terrace', title: 'Terraza', description: 'Un espacio al aire libre para descansar.', icon: 'Sun' }
  ]);

  // Catálogo real y contacto. Si no cargan, la web lo dice: no hay datos de muestra que los sustituyan.
  const [catalog, setCatalog] = useState({ state: 'loading', rooms: [] });
  const [contact, setContact] = useState(() => siteContact());
  const refreshCatalog = useCallback(async () => {
    const [rooms, assistant] = await Promise.allSettled([
      staffRequest('/public/catalog'), staffRequest('/public/assistant'),
    ]);
    setCatalog(rooms.status === 'fulfilled' && Array.isArray(rooms.value.rooms)
      ? { state: 'ready', rooms: rooms.value.rooms } : { state: 'error', rooms: [] });
    if (assistant.status === 'fulfilled') setContact(siteContact(assistant.value.settings));
  }, []);

  // Publicación: `published` guarda la versión del servidor sobre la que se está editando.
  const [published, setPublished] = useState({ state: 'loading', version: 0, mode: null, error: '' });
  const [dirty, setDirty] = useState(false);

  // Sin fila publicada (o si falla la carga) se conserva el diseño base.
  const load = useCallback(async (isCurrent = () => true) => {
    try {
      const data = await staffRequest('/public/content');
      if (!isCurrent()) return;
      if (data.content) {
        const content = validateSiteContent(data.content);
        setHeroContent(content.heroContent);
        setAboutContent(content.aboutContent);
        setPublicRooms(content.publicRooms);
        setServices(content.services);
      }
      setDirty(false);
      setPublished({ state: 'ready', version: data.version, mode: data.example ? 'example' : 'real', error: '' });
    } catch (error) {
      if (!isCurrent()) return;
      setPublished({ state: error.status === 404 ? 'demo' : 'error', version: 0, mode: null, error: error.message });
    }
  }, []);

  useEffect(() => {
    let current = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load(() => current);
    return () => { current = false; };
  }, [load]);

  /** Guardado explícito. El servidor rechaza si otra sesión publicó antes. */
  const publish = async () => {
    const content = validateSiteContent({
      heroContent, aboutContent,
      // Sin precio propio ni filas de foto vacías: la tarifa es siempre la de Habitaciones.
      publicRooms: publicRooms.map(room => ({ ...room, price: '', images: room.images.filter(Boolean) })),
      services: services.filter(service => !isRoomService(service.title)),
    });
    const data = await staffRequest('/site-content', {
      method: 'POST', body: { mode: published.mode, version: published.version, content },
    });
    setPublished(current => ({ ...current, version: data.version }));
    setServices(content.services);
    setDirty(false);
  };

  const edit = setter => value => { setDirty(true); setter(value); };

  // Funciones CRUD para Habitaciones
  const addPublicRoom = (newRoom) => edit(setPublicRooms)([...publicRooms, { ...newRoom, id: Date.now().toString() }]);
  const updatePublicRoom = (id, updatedRoom) => edit(setPublicRooms)(publicRooms.map(r => r.id === id ? { ...r, ...updatedRoom } : r));
  const deletePublicRoom = (id) => edit(setPublicRooms)(publicRooms.filter(r => r.id !== id));

  // Funciones CRUD para Servicios
  const addService = (newService) => edit(setServices)([...services, { ...newService, id: Date.now().toString() }]);
  const updateService = (id, updatedService) => edit(setServices)(services.map(s => s.id === id ? { ...s, ...updatedService } : s));
  const deleteService = (id) => edit(setServices)(services.filter(s => s.id !== id));

  return (
    <SiteContentContext.Provider value={{
      heroContent, setHeroContent: edit(setHeroContent),
      aboutContent, setAboutContent: edit(setAboutContent),
      publicRooms, addPublicRoom, updatePublicRoom, deletePublicRoom,
      services, addService, updateService, deleteService,
      catalog, contact, refreshCatalog,
      published, dirty, publish, reload: () => load()
    }}>
      {children}
    </SiteContentContext.Provider>
  );
};
