# Hotel Terranova · Asistente de WhatsApp con IA

Atiende por WhatsApp preguntas sobre habitaciones, tarifas, horarios, servicios, ubicación, pagos y políticas. Registra **solicitudes de reserva** y **quejas** con un número `TNV-…` para que recepción las atienda desde el panel. **Nunca confirma una reserva**: solo recepción lo hace.

Basado en el bot de ROYOTA. Usa solo servicios gratuitos: Baileys (WhatsApp Web), Gemini (nivel gratuito de Google AI Studio), Firestore (plan Spark) y Render Free.

> Baileys no es oficial: WhatsApp puede restringir el número. No lo use para envíos masivos.

## 1. Datos del hotel
**Habitaciones y tarifas:** el bot las lee en vivo del sitio del hotel (`HOTEL_SITE_URL`, por defecto `https://hotelterranova.pages.dev`), con la misma consulta pública de disponibilidad que usa la web. Solo lee; nunca escribe en el sistema del hotel. Un cambio en **Administración → Habitaciones** le llega en máximo 5 minutos. Muestra categoría, capacidad, tarifa "desde" y servicios, nunca cupos. Si el sitio no responde, conserva la última lectura buena; si nunca la tuvo, remite a recepción. Nunca presenta datos del modo ejemplo como reales.

**Contacto, horarios, servicios, pagos y políticas:** se editan en el panel del hotel, **Administración → Asistente WhatsApp**. El bot los lee de `/api/public/assistant` (solo GET) y le llegan en máximo 5 minutos. Cuando el panel tiene datos guardados, mandan sobre `data/hotel.json`, incluso un campo vacío: el bot remite a recepción. Mientras el panel no tenga nada guardado o no responda, rige `data/hotel.json`; lo que siga diciendo `[COMPLETAR]` no se muestra.

Opcional: los mismos campos en el documento `hotel/facts` de Firestore reemplazan los del archivo sin volver a desplegar (tarda hasta 5 minutos).

## 2. Probar en su equipo
```
npm install
npm test
```
Copie `.env.example` como `.env`, ponga una `ADMIN_TOKEN` y ejecute `npm start`. Abra `http://localhost:3000/admin`, entre con esa clave y escanee el QR con el WhatsApp del hotel (Dispositivos vinculados).

## 3. Publicar en Render Free
1. El bot vive en la carpeta `bot/` del repositorio del hotel (el `.gitignore` excluye claves y sesiones; el repositorio es público: nunca suba valores reales).
2. En Render: **New → Blueprint** y elija el repositorio del hotel. El `render.yaml` de la raíz crea el servicio en plan Free desde `bot/`, solo redespliega cuando cambia `bot/` y pide `HOTEL_BOT_TOKEN` y `GEMINI_API_KEY`.
3. Sin `FIREBASE_SERVICE_ACCOUNT`, cada reinicio de Render borra la sesión de WhatsApp: el QR vuelve a aparecer en **Conexión WhatsApp** del panel y hay que escanearlo de nuevo. Con Firestore (plan Spark) la sesión se conserva.
4. Configure un monitor gratuito (ej. UptimeRobot) que consulte `https://<su-servicio>.onrender.com/health` cada 5 minutos: Render Free se duerme tras 15 minutos sin tráfico.
5. Escanee el QR desde **Conexión WhatsApp** en el panel del hotel (o en `/admin` del bot).

## Panel del hotel (Bandeja y QR)
Con `HOTEL_BOT_TOKEN` (la misma clave que `TERRANOVA_BOT_TOKEN` en Cloudflare Pages), el bot se enlaza con el panel del hotel (`src/hotel-link.js`):
- Cada mensaje de un huésped aparece en **Operación → Bandeja WhatsApp**. Si Recepción toma el chat, el bot deja de responder ahí hasta que lo devuelvan. Antes de enviar cada respuesta, el panel la autoriza.
- Las respuestas que Recepción escribe en la bandeja las envía el bot en segundos y quedan como «Enviado».
- Al registrar una reserva o queja, si el huésped pide hablar con una persona o si pregunta un dato que el hotel no ha cargado, el chat queda «Espera a Recepción» y el bot calla ahí hasta que lo devuelvan. El aviso sale después de enviar la respuesta (`ctx.handoff`), porque el panel no autoriza respuestas del bot en un chat que ya espera a Recepción.
- **Reservas propuestas:** con el panel enlazado, el bot consulta el cupo y el precio de las fechas pedidas, los ofrece, pide el nombre y deja la reserva lista (`src/bot/booking.js`, operación `propose`). Recepción la autoriza con un botón en **Bandeja WhatsApp → Reservas por autorizar** y el huésped recibe la confirmación en su chat. El bot nunca crea la reserva. La IA solo extrae fechas, personas y servicios: cupo, precio y totales salen del servidor, y el nombre no se envía a la IA. Si el panel falla, los datos quedan como solicitud `TNV-…` y el chat espera a Recepción. Requiere la migración `20261212130000_bot_proposals.sql`.
- **Tono:** escribe corto, de corrido y sin negritas ni listas; muestra «escribiendo…» entre 1,5 y 6 segundos. No se anuncia como asistente virtual, pero si le preguntan lo dice y ofrece pasar el chat a Recepción. Nunca lo niega. El texto de las instrucciones está en `buildInstructions` (`src/bot/ai.js`) y las respuestas sin IA en `src/bot/replies.js`.
- Cada 4 segundos el bot informa su estado y, si hace falta, el código QR: se escanea en **Administración → Conexión WhatsApp**, donde también se puede reiniciar la conexión o cambiar de número.
- **Prueba local:** `HOTEL_SITE_URL` acepta también `http://localhost` o `http://127.0.0.1` (con puerto), solo para probar contra un panel que corre en el mismo equipo. Cualquier otra dirección debe ser https.
- **Huésped conocido:** si el número coincide con el teléfono de una ficha de ingreso, el panel devuelve su nombre, sus visitas anteriores y, si está alojado, su habitación, fechas y clave Wi-Fi. El bot saluda por el nombre, le da a quien vuelve la bienvenida de nuevo y responde la clave Wi-Fi y su fecha de salida (`src/bot/personal.js`). Estas respuestas se arman sin IA: el nombre, la habitación y la clave nunca se envían a Gemini.
- Si el panel no responde, el bot sigue atendiendo y lo registra en el log.

## Operación
- **Panel `/admin`**: estado de WhatsApp y QR, solicitudes y respuesta al huésped por WhatsApp con cambio de estado.
- **Reiniciar conexión**: si el estado no está en `connected`. Si otro servidor abre la misma sesión (código 440, por ejemplo dos instancias durante un despliegue), el bot se detiene en vez de expulsarse con la otra sin fin: deje una sola instancia y pulse Reiniciar.
- **Cerrar sesión** (borra la vinculación): `POST /api/whatsapp/logout` con `{"confirm":"CERRAR SESION"}`. Un cierre desde el teléfono detiene el bot pero no borra nada.
- **Rato de 3 horas:** si preguntan por el rato o por horas, el bot da el valor de la pantalla Precios (`src/bot/short-stay.js`, operación `prices`), suma acompañantes, pregunta hora y personas y deja el chat a Recepción para confirmar. No pasa por la IA ni aparta la habitación. Sin precio o sin conexión, atiende Recepción. Requiere la migración `20261214120000_bot_prices.sql`.
- **Bienvenida automática:** al registrar un ingreso, el panel deja un mensaje en la cola que el bot ya envía. Antes de escribir comprueba que el celular tenga WhatsApp; si no, queda como fallido en la Bandeja. Requiere la migración `20261214150000_wifi_pins.sql`.
- **Avisos a recepción**: con `STAFF_WHATSAPP`, cada nueva reserva o queja llega a ese número.

## Cómo funciona
`src/whatsapp/bot.js` recibe el mensaje → `src/bot/abuse.js` (antispam) → `src/bot/pipeline.js`: atajos sin IA, limpieza de datos sensibles, datos del hotel, IA (`src/bot/ai.js`) o respaldo sin IA (`src/bot/replies.js`), registro de solicitudes (`src/bot/cases.js`), validación de la respuesta y memoria de 15 minutos. Los envíos de recepción pasan por `src/outbox.js` con reintentos. La sesión de WhatsApp se respalda en Firestore (`src/whatsapp/session-backup.js`).

## Colecciones en Firestore
`cases`, `outbox`, `support_blocks`, `wa_session`, `bot_telemetry`, `hotel` (opcional). Las reglas de Firestore deben negar todo acceso desde clientes: solo el servidor las usa.
