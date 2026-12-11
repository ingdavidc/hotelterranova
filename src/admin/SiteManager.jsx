import { useState } from 'react';
import { useSiteContent } from '../context/SiteContentContext.js';
import { Plus, Trash2, Save, Type, BedDouble, Star, Image as ImageIcon, Info } from 'lucide-react';
import { serviceIcons } from '../serviceIcons';
import { EmptyState, SectionHeading } from './ui.jsx';

function PublishBar() {
  const { published, dirty, publish, reload } = useSiteContent();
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
        }}>{dirty ? 'Descartar y recargar' : 'Recargar'}</button>
      </div>
    </div>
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
    services, addService, updateService, deleteService
  } = useSiteContent();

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
            <SectionHeading icon={BedDouble} title="Habitaciones Mostradas en la Web">
              <button type="button" className="admin-btn admin-btn-primary" onClick={() => addPublicRoom({title: 'Nueva Habitación', price: '$0', description: '', images: ['', '', ''], isPopular: false})}><Plus size={16} aria-hidden="true" /> Añadir Habitación</button>
            </SectionHeading>
            {publicRooms.length === 0 && (
              <EmptyState icon={BedDouble} title="No hay habitaciones en la web">Usa «Añadir Habitación» para crear la primera tarjeta.</EmptyState>
            )}
            <div className="editor-list">
              {publicRooms.map(room => (
                <article key={room.id} className="editor-card">
                  <div className="card-top">
                    <h3>{room.title || 'Habitación sin nombre'}</h3>
                    {room.isPopular && <span className="tag is-warn">Más Popular</span>}
                  </div>
                  <div className="form-group">
                    <label htmlFor={`web-room-title-${room.id}`}>Nombre de la Habitación</label>
                    <input id={`web-room-title-${room.id}`} type="text" className="admin-input" value={room.title} onChange={(e) => updatePublicRoom(room.id, {title: e.target.value})} />
                  </div>
                  <div className="form-group">
                    <label htmlFor={`web-room-description-${room.id}`}>Descripción</label>
                    <textarea id={`web-room-description-${room.id}`} className="admin-input" rows="2" value={room.description} onChange={(e) => updatePublicRoom(room.id, {description: e.target.value})}></textarea>
                  </div>
                  <div className="gallery-box">
                    <div className="card-top items-center">
                      <h4>Galería de Imágenes (Mínimo 3)</h4>
                      <button type="button" className="admin-btn" onClick={() => {
                        const newImages = [...(room.images || [])];
                        newImages.push('');
                        updatePublicRoom(room.id, {images: newImages});
                      }}><Plus size={14} aria-hidden="true" /> Añadir otra foto</button>
                    </div>
                    {room.images && room.images.map((img, idx) => (
                      <div key={idx} className="gallery-row">
                        <input
                          type="text"
                          className="admin-input"
                          aria-label={`Imagen ${idx + 1} de ${room.title}`}
                          placeholder="Ruta de la imagen (Ej. /gallery-1.jpeg)"
                          value={img}
                          onChange={(e) => {
                            const newImages = [...room.images];
                            newImages[idx] = e.target.value;
                            updatePublicRoom(room.id, {images: newImages});
                          }}
                        />
                        {room.images.length > 3 && (
                          <button type="button" className="icon-btn" aria-label={`Quitar imagen ${idx + 1} de ${room.title}`} onClick={() => {
                            const newImages = room.images.filter((_, i) => i !== idx);
                            updatePublicRoom(room.id, {images: newImages});
                          }}><Trash2 size={18} aria-hidden="true" /></button>
                        )}
                      </div>
                    ))}
                  </div>

                  <div className="card-top items-center">
                    <label className="check-line">
                      <input type="checkbox" checked={room.isPopular} onChange={(e) => updatePublicRoom(room.id, {isPopular: e.target.checked})} />
                      Destacar (Más Popular)
                    </label>
                    <button type="button" className="admin-btn admin-btn-remove" onClick={() => deletePublicRoom(room.id)}><Trash2 size={16} aria-hidden="true" /> Eliminar</button>
                  </div>
                </article>
              ))}
            </div>
          </section>
        )}

        {activeTab === 'services' && (
          <section className="admin-panel">
            <SectionHeading icon={Star} title="Servicios y Comodidades">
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
