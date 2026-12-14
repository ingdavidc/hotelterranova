import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useSiteContent } from '../context/SiteContentContext.js';
import { Plus, Trash2, Save, Type, BedDouble, Star, Image as ImageIcon, Info } from 'lucide-react';
import { serviceIcons } from '../serviceIcons';
import { EmptyState, SectionHeading } from './ui.jsx';
import { isRoomService, orphanRooms, roomCards, roomServices } from '../siteCatalog.js';

function PublishBar() {
  const { published, dirty, publish, reload, refreshCatalog } = useSiteContent();
  const [status, setStatus] = useState({ busy: false, notice: '', error: '' });

  const save = async () => {
    setStatus({ busy: true, notice: '', error: '' });
    try {
      await publish();
      setStatus({ busy: false, notice: 'Cambios publicados.', error: '' });
    } catch (error) {
      setStatus({ busy: false, notice: '', error: error.message });
    }
  };

  if (published.state === 'demo') {
    return <p className="mode-note" role="note">Demostración local: los cambios solo se ven en esta pestaña y no se guardan.</p>;
  }
  return (
    <div className={`publish-bar ${dirty ? 'is-dirty' : ''}`}>
      <div className="publish-status">
        <strong>Publicación del sitio</strong>
        {published.mode === 'example' && <p><strong>MODO EJEMPLO.</strong> Publicas el contenido del modo de pruebas.</p>}
        {published.state === 'loading' && <p role="status">Cargando contenido publicado…</p>}
        {published.state === 'error' && <p className="text-red" role="alert">No se pudo cargar el contenido publicado: {published.error}</p>}
        {dirty && <p>Tienes cambios sin publicar.</p>}
        {status.notice && !dirty && <p className="text-green" role="status">{status.notice}</p>}
        {status.error && <p className="text-red" role="alert">{status.error}</p>}
      </div>
      <div className="staff-controls">
        <button type="button" className="admin-btn admin-btn-primary" onClick={save}
          disabled={status.busy || !dirty || published.state !== 'ready'}>
          <Save size={16} aria-hidden="true" /> {status.busy ? 'Guardando…' : 'Guardar y publicar'}
        </button>
        <button type="button" className="admin-btn" disabled={status.busy} onClick={() => {
          setStatus({ busy: false, notice: '', error: '' });
          reload();
          refreshCatalog();
        }}>{dirty ? 'Descartar y recargar' : 'Recargar'}</button>
      </div>
    </div>
  );
}

function CatalogStatus({ catalog }) {
  if (catalog.state === 'loading') return <p role="status">Cargando Habitaciones…</p>;
  if (catalog.state === 'error') return <p className="text-red" role="alert">No se pudieron cargar los datos de Habitaciones. Usa «Recargar».</p>;
  return catalog.rooms.length === 0 && (
    <EmptyState icon={BedDouble} title="No hay habitaciones publicadas">Regístralas o publícalas en Habitaciones y aparecerán aquí y en la web.</EmptyState>
  );
}

const TABS = [
  ['general', 'Textos Generales', Type],
  ['rooms', 'Habitaciones Públicas', BedDouble],
  ['services', 'Servicios', Star],
];

export default function SiteManager() {
  const {
    published,
    heroContent, setHeroContent,
    aboutContent, setAboutContent,
    publicRooms, addPublicRoom, updatePublicRoom, deletePublicRoom,
    services, addService, updateService, deleteService,
    catalog, refreshCatalog
  } = useSiteContent();

  // Al volver desde Habitaciones se consulta de nuevo lo que quedó registrado.
  useEffect(() => { refreshCatalog(); }, [refreshCatalog]);

  // La categoría es el vínculo: la primera edición crea sus textos con ese nombre.
  const editRoom = (room, change) => (room.content
    ? updatePublicRoom(room.content.id, change)
    : addPublicRoom({ title: room.title, price: '', description: '', images: [], isPopular: false, ...change }));

  const [activeTab, setActiveTab] = useState('general');

  const handleHeroChange = (e) => {
    setHeroContent({ ...heroContent, [e.target.name]: e.target.value });
  };

  const handleAboutChange = (e) => {
    setAboutContent({ ...aboutContent, [e.target.name]: e.target.value });
  };

  const handleParagraphChange = (index, value) => {
    const newParagraphs = [...aboutContent.paragraphs];
    newParagraphs[index] = value;
    setAboutContent({ ...aboutContent, paragraphs: newParagraphs });
  };

  return (
    <div className="admin-sitemanager">
      <PublishBar />
      <div className="admin-tabs">
        {TABS.map(([id, label, Icon]) => (
          <button type="button" key={id} className={`admin-tab ${activeTab === id ? 'active' : ''}`}
            aria-pressed={activeTab === id} onClick={() => setActiveTab(id)}>
            <Icon size={18} aria-hidden="true" /> {label}
          </button>
        ))}
      </div>

      {/* Sin edición hasta recibir lo publicado: la carga inicial sobrescribiría los cambios. */}
      <fieldset className="editor" disabled={published.state === 'loading'}>
        {activeTab === 'general' && (
          <div className="editor-grid">
            <section className="admin-panel">
              <SectionHeading icon={ImageIcon} title="Sección Principal (Hero)" />
              <div className="form-group">
                <label htmlFor="hero-title">Título Principal</label>
                <textarea id="hero-title" name="title" className="admin-input" rows="2" value={heroContent.title} onChange={handleHeroChange}></textarea>
              </div>
              <div className="form-group">
                <label htmlFor="hero-subtitle">Subtítulo</label>
                <textarea id="hero-subtitle" name="subtitle" className="admin-input" rows="2" value={heroContent.subtitle} onChange={handleHeroChange}></textarea>
              </div>
              <div className="form-group">
                <label htmlFor="hero-image">Imagen de Fondo (Ruta)</label>
                <input id="hero-image" type="text" name="backgroundImage" className="admin-input" value={heroContent.backgroundImage} onChange={handleHeroChange} />
              </div>
            </section>

            <section className="admin-panel">
              <SectionHeading icon={Info} title={'Sección "Sobre Nosotros"'} />
              <div className="form-group">
                <label htmlFor="about-subtitle">Subtítulo Pequeño</label>
                <input id="about-subtitle" type="text" name="subtitle" className="admin-input" value={aboutContent.subtitle} onChange={handleAboutChange} />
              </div>
              <div className="form-group">
                <label htmlFor="about-title">Título</label>
                <input id="about-title" type="text" name="title" className="admin-input" value={aboutContent.title} onChange={handleAboutChange} />
              </div>
              <div className="form-group">
                <label htmlFor="about-paragraph-1">Párrafo 1</label>
                <textarea id="about-paragraph-1" className="admin-input" rows="3" value={aboutContent.paragraphs[0]} onChange={(e) => handleParagraphChange(0, e.target.value)}></textarea>
              </div>
              <div className="form-group">
                <label htmlFor="about-paragraph-2">Párrafo 2</label>
                <textarea id="about-paragraph-2" className="admin-input" rows="3" value={aboutContent.paragraphs[1]} onChange={(e) => handleParagraphChange(1, e.target.value)}></textarea>
              </div>
            </section>
          </div>
        )}

        {activeTab === 'rooms' && (
          <section className="admin-panel">
            <SectionHeading icon={BedDouble} title="Habitaciones Mostradas en la Web"
              description="La web muestra las categorías con alguna habitación en servicio y publicada. En Habitaciones eliges cuáles publicar; aquí agregas descripción y fotos.">
              <Link className="admin-btn" to="/admin/rooms"><BedDouble size={16} aria-hidden="true" /> Ir a Habitaciones</Link>
            </SectionHeading>
            <CatalogStatus catalog={catalog} />
            <div className="editor-list">
              {roomCards(catalog.rooms, publicRooms).map(room => (
                <article key={room.id} className="editor-card">
                  <div className="card-top">
                    <h3>{room.title}</h3>
                    {room.isPopular && <span className="tag is-warn">Más Popular</span>}
                  </div>
                  <p><strong>{room.price}</strong>{room.capacity && (room.capacity === 1 ? ' · 1 huésped' : ' · hasta ' + room.capacity + ' huéspedes')}</p>
                  <ul className="catalog-facts">
                    {room.services.map(service => <li key={service.id}><strong>{service.title}.</strong> {service.description}</li>)}
                  </ul>
                  {room.unpriced.length > 0 && (
                    <p className="mode-note" role="note">Hay habitaciones de esta categoría sin precio de {room.unpriced.join(' ni ').toLowerCase()}. Complétalo en Habitaciones.</p>
                  )}
                  <div className="form-group">
                    <label htmlFor={`web-room-description-${room.id}`}>Descripción</label>
                    <textarea id={`web-room-description-${room.id}`} className="admin-input" rows="2" maxLength={500} value={room.description} onChange={(e) => editRoom(room, {description: e.target.value})}></textarea>
                  </div>
                  <div className="gallery-box">
                    <div className="card-top items-center">
                      <h4>Galería de Imágenes</h4>
                      <button type="button" className="admin-btn" disabled={room.images.length >= 8}
                        onClick={() => editRoom(room, {images: [...room.images, '']})}><Plus size={14} aria-hidden="true" /> Añadir foto</button>
                    </div>
                    {room.images.length === 0 && <p className="text-gray">Sin fotos propias: la web muestra la fachada del hotel.</p>}
                    {room.images.map((img, idx) => (
                      <div key={idx} className="gallery-row">
                        <input type="text" className="admin-input" aria-label={`Imagen ${idx + 1} de ${room.title}`}
                          placeholder="Ruta de la imagen (Ej. /gallery-1.jpeg)" value={img}
                          onChange={(e) => editRoom(room, {images: room.images.map((old, i) => (i === idx ? e.target.value : old))})} />
                        <button type="button" className="icon-btn" aria-label={`Quitar imagen ${idx + 1} de ${room.title}`}
                          onClick={() => editRoom(room, {images: room.images.filter((_, i) => i !== idx)})}><Trash2 size={18} aria-hidden="true" /></button>
                      </div>
                    ))}
                  </div>
                  <label className="check-line">
                    <input type="checkbox" checked={room.isPopular} onChange={(e) => editRoom(room, {isPopular: e.target.checked})} />
                    Destacar (Más Popular)
                  </label>
                </article>
              ))}
              {catalog.state === 'ready' && orphanRooms(catalog.rooms, publicRooms).map(room => (
                <article key={room.id} className="editor-card">
                  <h3>{room.title}</h3>
                  <p className="text-gray">No se muestra en la web: ninguna habitación en servicio y publicada tiene esta categoría. Si la vuelves a publicar, se usarán estos textos y fotos.</p>
                  <button type="button" className="admin-btn admin-btn-remove" onClick={() => deletePublicRoom(room.id)}><Trash2 size={16} aria-hidden="true" /> Eliminar textos y fotos</button>
                </article>
              ))}
            </div>
          </section>
        )}

        {activeTab === 'services' && (
          <section className="admin-panel">
            <SectionHeading icon={BedDouble} title="Servicios de las habitaciones"
              description="Salen de Habitaciones con el precio vigente. Para cambiarlos, edita la habitación.">
              <Link className="admin-btn" to="/admin/rooms"><BedDouble size={16} aria-hidden="true" /> Ir a Habitaciones</Link>
            </SectionHeading>
            <CatalogStatus catalog={catalog} />
            <div className="editor-list">
              {roomServices(catalog.rooms).map(service => (
                <article key={service.id} className="editor-card">
                  <h3>{service.title}</h3>
                  <p>{service.description}</p>
                </article>
              ))}
            </div>
          </section>
        )}

        {activeTab === 'services' && (
          <section className="admin-panel">
            <SectionHeading icon={Star} title="Servicios generales del hotel"
              description="Los que no dependen de una habitación: Wi-Fi, parqueadero, zonas comunes.">
              <button type="button" className="admin-btn admin-btn-primary" onClick={() => addService({title: 'Nuevo Servicio', description: '', icon: 'Star'})}><Plus size={16} aria-hidden="true" /> Añadir Servicio</button>
            </SectionHeading>
            {services.length === 0 && (
              <EmptyState icon={Star} title="No hay servicios en la web">Usa «Añadir Servicio» para crear el primero.</EmptyState>
            )}
            <div className="editor-list">
              {services.map(service => (
                <article key={service.id} className="editor-card">
                  <div className="card-top">
                    <h3>{service.title || 'Servicio sin título'}</h3>
                  </div>
                  {isRoomService(service.title) && (
                    <p className="mode-note" role="note">Este servicio ya sale de Habitaciones con su precio. Esta tarjeta no se muestra en la web.</p>
                  )}
                  <div className="form-group">
                    <label htmlFor={`service-title-${service.id}`}>Título del Servicio</label>
                    <input id={`service-title-${service.id}`} type="text" className="admin-input" value={service.title} onChange={(e) => updateService(service.id, {title: e.target.value})} />
                  </div>
                  <div className="form-group">
                    <label htmlFor={`service-icon-${service.id}`}>Icono del servicio</label>
                    <select id={`service-icon-${service.id}`} className="admin-select"
                      value={Object.hasOwn(serviceIcons, service.icon) ? service.icon : 'Star'}
                      onChange={(e) => updateService(service.id, { icon: e.target.value })}>
                      {Object.entries(serviceIcons).map(([name, { label }]) => (
                        <option key={name} value={name}>{label}</option>
                      ))}
                    </select>
                  </div>
                  <div className="form-group">
                    <label htmlFor={`service-description-${service.id}`}>Descripción</label>
                    <input id={`service-description-${service.id}`} type="text" className="admin-input" value={service.description} onChange={(e) => updateService(service.id, {description: e.target.value})} />
                  </div>
                  <button type="button" className="admin-btn admin-btn-remove" onClick={() => deleteService(service.id)}><Trash2 size={16} aria-hidden="true" /> Eliminar</button>
                </article>
              ))}
            </div>
          </section>
        )}
      </fieldset>
    </div>
  );
}
