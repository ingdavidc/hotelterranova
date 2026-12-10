// Forma permitida del contenido web. La usan el gateway (al guardar) y la página (al mostrar).

// Solo rutas locales (/archivo) o https, sin comillas, paréntesis, espacios ni barras invertidas.
export const isSafeImageUrl = value => typeof value === 'string' && value.length <= 500
  && /^(\/(?!\/)|https:\/\/)[A-Za-z0-9\-._~:/?#@!$&*+,;=%]*$/.test(value);

function shape(value, keys, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).some(key => !keys.includes(key))) {
    throw new Error(label + ': los campos no son válidos.');
  }
  return value;
}

function text(value, label, max, min = 0) {
  if (typeof value !== 'string' || value.length > max || value.trim().length < min
    // eslint-disable-next-line no-control-regex
    || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value)) {
    throw new Error(label + ': escribe entre ' + min + ' y ' + max + ' caracteres.');
  }
  return value;
}

function list(value, label, max, min = 0) {
  if (!Array.isArray(value) || value.length < min || value.length > max) {
    throw new Error(label + ': admite entre ' + min + ' y ' + max + ' elementos.');
  }
  return value;
}

function image(value, label) {
  if (value !== '' && !isSafeImageUrl(value)) {
    throw new Error(label + ': usa una ruta local (/foto.jpg) o una dirección https sin espacios ni comillas.');
  }
  return value;
}

export function validateSiteContent(content) {
  const { heroContent, aboutContent, publicRooms, services } =
    shape(content, ['heroContent', 'aboutContent', 'publicRooms', 'services'], 'Contenido');
  const hero = shape(heroContent, ['title', 'subtitle', 'backgroundImage'], 'Sección principal');
  const about = shape(aboutContent, ['subtitle', 'title', 'paragraphs', 'buttonText'], 'Sobre nosotros');
  return {
    heroContent: {
      title: text(hero.title, 'Título principal', 120, 1),
      subtitle: text(hero.subtitle, 'Subtítulo principal', 300),
      backgroundImage: image(hero.backgroundImage, 'Imagen de fondo'),
    },
    aboutContent: {
      subtitle: text(about.subtitle, 'Subtítulo', 80),
      title: text(about.title, 'Título', 160, 1),
      paragraphs: list(about.paragraphs, 'Párrafos', 4).map(item => text(item, 'Párrafo', 800)),
      buttonText: text(about.buttonText ?? '', 'Texto del botón', 60),
    },
    publicRooms: list(publicRooms, 'Habitaciones', 12).map(item => {
      const room = shape(item, ['id', 'title', 'price', 'description', 'images', 'isPopular'], 'Habitación');
      if (typeof room.isPopular !== 'boolean') throw new Error('Habitación: el destacado no es válido.');
      return {
        id: text(room.id, 'Identificador', 40, 1),
        title: text(room.title, 'Nombre de la habitación', 80, 1),
        price: text(room.price, 'Precio', 60),
        description: text(room.description, 'Descripción', 500),
        images: list(room.images, 'Fotos', 8).map(url => image(url, 'Foto')),
        isPopular: room.isPopular,
      };
    }),
    services: list(services, 'Servicios', 16).map(item => {
      const service = shape(item, ['id', 'title', 'description', 'icon'], 'Servicio');
      return {
        id: text(service.id, 'Identificador', 40, 1),
        title: text(service.title, 'Título del servicio', 80, 1),
        description: text(service.description, 'Descripción del servicio', 300),
        icon: text(service.icon, 'Icono', 40, 1),
      };
    }),
  };
}
