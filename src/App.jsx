import { useState, useEffect } from 'react';
import { MapPin, ChevronRight, Menu, X, Star, Users, Lock, ChevronLeft, MessageCircle } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useSiteContent } from './context/SiteContentContext.js';
import { serviceIcons } from './serviceIcons';
import BookingBar from './BookingBar.jsx';
import { isSafeImageUrl } from './siteContentSchema.js';
import { isRoomService, roomCards, roomServices } from './siteCatalog.js';

// Helper component para renderizar iconos dinámicamente desde un string
const DynamicIcon = ({ name, size, className }) => {
  const IconComponent = Object.hasOwn(serviceIcons, name) ? serviceIcons[name].icon : Star;
  return <IconComponent size={size} className={className} />;
};

export default function App() {
  const [isScrolled, setIsScrolled] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [selectedGalleryRoom, setSelectedGalleryRoom] = useState(null);
  const [currentImageIndex, setCurrentImageIndex] = useState(0);

  // Consumimos los datos del CMS
  const { heroContent, aboutContent, publicRooms, services, catalog, contact, refreshCatalog } = useSiteContent();
  // Habitaciones, tarifas y sus servicios vienen del panel; el CMS solo agrega textos y fotos.
  const rooms = roomCards(catalog.rooms, publicRooms);
  const allServices = [...roomServices(catalog.rooms), ...services.filter(service => !isRoomService(service.title))];

  useEffect(() => { refreshCatalog(); }, [refreshCatalog]);

  useEffect(() => {
    const handleScroll = () => {
      setIsScrolled(window.scrollY > 50);
    };
    window.addEventListener('scroll', handleScroll);
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  const goToBooking = () => {
    setIsMobileMenuOpen(false);
    document.getElementById('reservar')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    document.getElementById('booking-check-in')?.focus({ preventScroll: true });
  };

  const openGallery = (room) => {
    const images = (room.images || []).filter(isSafeImageUrl);
    if (!images.length) return;
    room = { ...room, images };
    setSelectedGalleryRoom(room);
    setCurrentImageIndex(0);
  };

  const nextImage = () => {
    if (selectedGalleryRoom && selectedGalleryRoom.images) {
      setCurrentImageIndex((prev) => (prev + 1) % selectedGalleryRoom.images.length);
    }
  };

  const prevImage = () => {
    if (selectedGalleryRoom && selectedGalleryRoom.images) {
      setCurrentImageIndex((prev) => (prev - 1 + selectedGalleryRoom.images.length) % selectedGalleryRoom.images.length);
    }
  };

  return (
    <div className="app-container">
      {/* HEADER */}
      <header className={`header ${isScrolled ? 'header--scrolled' : ''}`}>
        <div className="header__content">
          <div className="header__logo">
            <img src="/logo.png" alt="Hotel Terranova Logo" className="logo-img" />
          </div>
          <nav className="header__nav">
            <a href="#el-hotel" className="nav-link">El Hotel</a>
            <a href="#habitaciones" className="nav-link">Habitaciones</a>
            <a href="#servicios" className="nav-link">Servicios</a>
            <a href="#contacto" className="nav-link">Contacto</a>
            <button type="button" className="btn btn--primary header__btn" onClick={goToBooking}>Reservar</button>
          </nav>
          <button className="header__menu-btn" onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}>
            {isMobileMenuOpen ? <X size={28} /> : <Menu size={28} />}
          </button>
        </div>
        {isMobileMenuOpen && (
          <div className="header__mobile-nav">
            <a href="#el-hotel" className="mobile-nav-link" onClick={() => setIsMobileMenuOpen(false)}>El Hotel</a>
            <a href="#habitaciones" className="mobile-nav-link" onClick={() => setIsMobileMenuOpen(false)}>Habitaciones</a>
            <a href="#servicios" className="mobile-nav-link" onClick={() => setIsMobileMenuOpen(false)}>Servicios</a>
            <button type="button" className="btn btn--primary btn--mobile" onClick={goToBooking}>Reservar Ahora</button>
          </div>
        )}
      </header>

      {/* HERO SECTION */}
      <section className="hero">
        <div className="hero__background" style={{ backgroundImage: `url("${isSafeImageUrl(heroContent.backgroundImage) ? heroContent.backgroundImage : '/hotel.jpg'}")` }}>
          <div className="hero__overlay"></div>
        </div>
        <div className="hero__content">
          <div className="hero__stars">
            <Star size={20} className="star-icon" fill="currentColor" />
            <Star size={20} className="star-icon" fill="currentColor" />
            <Star size={20} className="star-icon" fill="currentColor" />
          </div>
          <h1 className="hero__title" style={{ whiteSpace: 'pre-line' }}>{heroContent.title}</h1>
          <p className="hero__subtitle">
            {heroContent.subtitle}
          </p>
        </div>

        {/* BOOKING BAR */}
        <BookingBar />
      </section>

      {/* ABOUT SECTION */}
      <section id="el-hotel" className="section about">
        <div className="about__container">
          <div className="about__text">
            <span className="section-subtitle">{aboutContent.subtitle}</span>
            <h2 className="section-title">{aboutContent.title}</h2>
            {aboutContent.paragraphs.map((p, index) => (
              <p key={index} className="section-desc">{p}</p>
            ))}
            <button className="btn-text">
              {aboutContent.buttonText || 'Conoce nuestra historia'} <ChevronRight size={18} />
            </button>
          </div>
          <div className="about__image-wrapper">
            <div className="about__image-accent"></div>
            <img src="https://images.unsplash.com/photo-1582719478250-c89cae4dc85b?ixlib=rb-4.0.3&auto=format&fit=crop&w=800&q=80" alt="Recepción Hotel Terranova" className="about__image" />
          </div>
        </div>
      </section>

      {/* ROOMS SECTION */}
      <section id="habitaciones" className="section rooms bg-light">
        <div className="rooms__container">
          <div className="section-header text-center">
            <span className="section-subtitle">Nuestros Espacios</span>
            <h2 className="section-title">Habitaciones</h2>
          </div>
          {rooms.length === 0 && (
            <p className="text-center" role="status" style={{ marginTop: '2rem' }}>
              {catalog.state === 'loading' ? 'Cargando habitaciones…'
                : 'En este momento no podemos mostrar las habitaciones. Escríbenos por WhatsApp o consulta en Recepción.'}
            </p>
          )}
          <div className="rooms__grid">
            {rooms.map(room => (
              <div key={room.id} className={`room-card ${room.isPopular ? 'room-card--featured' : ''}`}>
                {room.isPopular && <div className="room-card__badge">Más Popular</div>}
                <div className="room-card__image-wrapper" onClick={() => openGallery(room)} style={{cursor: 'pointer'}}>
                  <img src={room.images?.find(isSafeImageUrl) || '/hotel.jpg'} alt={room.title} className="room-card__image" />
                  <button type="button" className="room-card__price" style={{ border: 0, cursor: 'pointer' }}
                    onClick={event => { event.stopPropagation(); goToBooking(); }}>{room.price}</button>
                </div>
                <div className="room-card__content">
                  <h3 className="room-card__title">{room.title}</h3>
                  {room.description && <p className="room-card__desc">{room.description}</p>}
                  <ul className="room-card__facts">
                    {room.capacity && <li><Users size={18} aria-hidden="true" /> <span>{room.capacity === 1 ? 'Para 1 huésped' : 'Hasta ' + room.capacity + ' huéspedes'}</span></li>}
                    {room.services.map(service => (
                      <li key={service.id}>
                        <DynamicIcon name={service.icon} size={18} />
                        <span><strong>{service.title}.</strong> {service.description}</span>
                      </li>
                    ))}
                  </ul>
                  {room.images.some(isSafeImageUrl) && (
                    <button type="button" className="btn-text" onClick={() => openGallery(room)}>Ver fotos ({room.images.filter(isSafeImageUrl).length}) <ChevronRight size={18} /></button>
                  )}
                  <button type="button" className="btn btn--outline btn--full" onClick={goToBooking}>Consultar disponibilidad</button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* SERVICES SECTION */}
      <section id="servicios" className="section services bg-dark text-light">
        <div className="services__container">
          <div className="services__header">
            <div>
              <span className="section-subtitle color-primary">Comodidades</span>
              <h2 className="section-title">Pensado para tu confort</h2>
            </div>
            <p className="services__header-desc">
              En Saravena el clima exige los mejores estándares. Por eso nuestras instalaciones están dotadas para que no te falte nada.
            </p>
          </div>
          <div className="services__grid">
            {allServices.map(service => (
              <div key={service.id} className="service-card">
                <DynamicIcon name={service.icon} size={40} className="service-card__icon" />
                <h3 className="service-card__title">{service.title}</h3>
                <p className="service-card__desc">{service.description}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* FOOTER */}
      <footer id="contacto" className="footer">
        <div className="footer__container">
          <div className="footer__brand">
            <div className="footer__logo-text">
              <span className="footer__logo-title">Terranova</span>
              <span className="footer__logo-subtitle">HOTEL</span>
            </div>
            <p className="footer__desc">
              El refugio perfecto en Saravena, Arauca. Donde la elegancia moderna se encuentra con la belleza del piedemonte llanero.
            </p>
          </div>
          <div className="footer__contact">
            <h4 className="footer__title">Contacto</h4>
            <ul className="footer__list">
              <li>
                <MapPin className="footer__icon" size={18} />
                <span>{contact.address && <>{contact.address}<br/></>}{contact.city}<br/>Arauca, Colombia</span>
              </li>
              {contact.tel && <li><a href={'tel:' + contact.tel}>{contact.phone}</a></li>}
              {contact.checkIn && <li>Llegada: {contact.checkIn}</li>}
              {contact.checkOut && <li>Salida: {contact.checkOut}</li>}
            </ul>
          </div>
          <div className="footer__links">
            <h4 className="footer__title">Enlaces Rápidos</h4>
            <ul className="footer__list">
              <li><a href="#el-hotel">Sobre Nosotros</a></li>
              <li><a href="#habitaciones">Habitaciones</a></li>
              <li><a href="#servicios">Servicios</a></li>
              <li><a href="#">Políticas de Cancelación</a></li>
            </ul>
          </div>
          <div className="footer__newsletter">
            <h4 className="footer__title">Boletín</h4>
            <p>Suscríbete para recibir ofertas exclusivas.</p>
            <div className="newsletter-form">
              <input type="email" placeholder="Tu correo electrónico" />
              <button><ChevronRight size={20} /></button>
            </div>
          </div>
        </div>
        <div className="footer__bottom">
          <p>&copy; {new Date().getFullYear()} Hotel Terranova Saravena. Todos los derechos reservados.</p>
          <div className="footer__socials" style={{ alignItems: 'center' }}>
            <Link to="/admin" style={{ color: 'var(--color-primary)', marginRight: '1rem', fontWeight: '600', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <Lock size={16} /> Panel Admin
            </Link>
            <a href="#">Facebook</a>
            <a href="#">Instagram</a>
          </div>
        </div>
      </footer>

      {/* MODAL DE GALERÍA DE HABITACIONES */}
      {selectedGalleryRoom && selectedGalleryRoom.images && (
        <div className="gallery-modal">
          <button className="gallery-modal-close" onClick={() => setSelectedGalleryRoom(null)}>
            <X size={32} />
          </button>
          
          <div className="gallery-modal-content">
            <button className="gallery-nav-btn prev-btn" onClick={prevImage}><ChevronLeft size={36} /></button>
            <div className="gallery-image-container">
              <img src={selectedGalleryRoom.images[currentImageIndex]} alt={`Foto ${currentImageIndex + 1} de ${selectedGalleryRoom.title}`} />
              <div className="gallery-counter">{currentImageIndex + 1} / {selectedGalleryRoom.images.length}</div>
              <h3 className="gallery-title">{selectedGalleryRoom.title}</h3>
            </div>
            <button className="gallery-nav-btn next-btn" onClick={nextImage}><ChevronRight size={36} /></button>
          </div>
        </div>
      )}
      {/* FLOATING SOCIAL BAR */}
      <div className="floating-social-bar">
        <a href="https://wa.me/573126906961" target="_blank" rel="noreferrer" className="social-btn whatsapp-btn" title="WhatsApp">
          <MessageCircle size={24} />
        </a>
        <a href="#" target="_blank" rel="noreferrer" className="social-btn facebook-btn" title="Facebook">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z"></path></svg>
        </a>
        <a href="#" target="_blank" rel="noreferrer" className="social-btn instagram-btn" title="Instagram">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="2" y="2" width="20" height="20" rx="5" ry="5"></rect><path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z"></path><line x1="17.5" y1="6.5" x2="17.51" y2="6.5"></line></svg>
        </a>
        <a href={contact.mapUrl} target="_blank" rel="noreferrer" className="social-btn location-btn" title="Ubicación">
          <MapPin size={24} />
        </a>
      </div>
    </div>
  );
}
