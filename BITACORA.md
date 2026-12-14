# Bitácora técnica de Corporativo Hotel Terranova

## 2026-12-14 · Reporte de huéspedes para TRA y SIRE

- **Tarea y rama** · reporte-huespedes en claude/reporte-huespedes, sobre 908ea03. Pedido del dueño.
- **Archivos** · supabase/migrations/20261215120000_guest_reports.sql, supabase/guest-reports-migration.test.js, functions/_shared/team-gateway.js y su prueba, src/admin/GuestReports.jsx, reportStatus.js y su prueba, roles.js y su prueba, AdminRoutes.jsx, AdminLayout.jsx, operations.css y README.md.
- **Cambio** · Pantalla para completar nombres, apellidos, nacionalidad, nacimiento, residencia, procedencia y destino, ver qué falta y marcar lo reportado en TRA y SIRE (entrada y salida). Avisa si los datos cambian después de reportar. La ficha de ingreso no se toca y quitar una marca conserva el historial.
- **Pendiente** · Envío automático de la TRA: RNT activo y token del hotel. Archivo del SIRE: el manual oficial no se pudo leer desde aquí, así que el formato, los códigos y el plazo exacto quedan sin confirmar.
- **Pruebas** · npm test, npm run lint, npm run build, git diff --check y recorrido en Edge con datos ficticios.
- **Publicación** · En cualquier orden. Sin la migración, la pantalla nueva muestra que falta aplicarla y lo demás sigue igual.
- **Reversión** · git revert del commit oculta la pantalla. La migración puede quedar aplicada.

## 2026-12-14 · Crédito «Powered by» DC Telemática

- **Tarea y rama** · Pedido del dueño durante extender-cambiar, en la misma rama.
- **Archivos** · src/PoweredBy.jsx, public/dc-telematica-dark.png y dc-telematica-light.png, src/App.jsx, index.css, src/admin/AdminLayout.jsx, PanelSession.jsx y admin.css.
- **Cambio** · Crédito con enlace a www.dctelematica.com en pestaña nueva en el pie del sitio (logo para fondo oscuro), el pie del panel y el ingreso (logo para fondo claro). No va en el menú verde: el rojo de la marca quedaba en 3:1. No se imprime.
- **Pruebas** · Las de la entrega anterior y revisión visual en computador y celular.
- **Reversión** · git revert del commit.

## 2026-12-14 · Extender la estadía y cambiar de habitación

- **Tarea y rama** · extender-cambiar en claude/extender-cambiar, sobre 78ae7a4. Pedido del dueño.
- **Archivos** · supabase/migrations/20261215000000_stay_changes.sql, supabase/stay-changes-migration.test.js, functions/_shared/team-gateway.js y su prueba, src/admin/StayChangeDialog.jsx, Reception.jsx, receptionHotel.js, StaffAudit.jsx, operations.css y README.md.
- **Cambio** · Extender suma noches al valor acordado, con adicionales, desayuno y acompañantes, sin pisar otra reserva, y pone al día una estadía vencida. Cambiar mueve al huésped a una habitación limpia, libre y con cupo; la anterior pasa a aseo. Cobrar la diferencia de tarifa es opcional y el motivo es obligatorio. Ambos quedan en Actividad del equipo. El ajuste por una habitación más barata no es automático.
- **Integridad** · La reserva sigue protegida: solo terranova_stay_changes puede mover fecha, habitación y total, dentro de su transacción.
- **Pruebas** · npm test, npm run lint, npm run build, git diff --check y recorrido en Edge con datos ficticios.
- **Publicación** · En cualquier orden: sin la migración los botones no aparecen. Exige las migraciones de salida a la 1 p. m. y de madrugada.
- **Reversión** · git revert del commit oculta los botones. La migración puede quedar aplicada.

## 2026-12-14 · Huésped sin reserva que llega de madrugada

- **Tarea y rama** · llegada-madrugada en claude/llegada-madrugada, sobre 5b1220c. Regla del dueño: si llega a las 3 a. m. paga una noche y sale ese mismo día a la 1 p. m.
- **Archivos** · supabase/migrations/20261214233000_dawn_arrival.sql, supabase/late-checkout-migration.test.js, src/admin/receptionHotel.js y su prueba, Reception.jsx y README.md.
- **Cambio** · Una llegada directa antes de las 6 a. m. cuenta la noche en curso, también en ratos y acompañantes. La habitación que dejó un huésped esa madrugada se puede volver a ocupar. La hora límite está en terranova.arrival_at, confirmada por el dueño.
- **Pruebas** · npm test, npm run lint, npm run build, git diff --check y recorrido en Edge con datos ficticios.
- **Publicación** · Primero el código y después la migración, que exige la de salida a la 1 p. m.
- **Reversión** · git revert del commit. En Supabase basta redefinir terranova.arrival_at con intervalo de 0 horas.

## 2026-12-14 · Salida a la 1 p. m. y cobro del día de más

- **Tarea y rama** · salida-una-pm en claude/salida-una-pm, sobre 5ccbf47. Regla del dueño: sin importar la hora de llegada se entrega a la 1 p. m.; si se pasa, cuenta otro día.
- **Archivos** · supabase/migrations/20261214230000_late_checkout.sql, supabase/late-checkout-migration.test.js, src/admin/receptionHotel.js y su prueba, Reception.jsx, HotelOperations.jsx, StaffAudit.jsx y README.md.
- **Cambio** · Una reserva admite el ingreso hasta la 1 p. m. del día de salida. Al salir después se suma un día por cada 1 p. m. transcurrida, con hospedaje, adicionales por noche y personas, sin desayuno. Recepción puede no cobrarlo con un motivo, que queda en Actividad del equipo.
- **Pruebas** · npm test, npm run lint, npm run build, git diff --check y recorrido en Edge con datos ficticios.
- **Pendiente** · Huésped sin reserva que llega de madrugada: su salida sigue siendo desde el día siguiente. La regla no avisa si otra reserva espera la habitación.
- **Publicación** · Primero el código, que funciona igual sin la migración, y después la migración en Supabase. Al revés, una salida posterior a la 1 p. m. no se puede registrar hasta publicar el código.
- **Reversión** · git revert del commit y, en Supabase, borrar public.terranova_reception y devolver terranova.reception_rates a public con ese nombre y permiso de service_role.

## 2026-12-14 · Auditoría general y correcciones

- **Tarea y rama** · auditoria en claude/auditoria, sobre bba074b. Pedido del dueño.
- **Archivos** · supabase/migrations/20261214210000_audit_fixes.sql y su prueba, functions/_shared/team-gateway.js, login-guard.test.js y team-gateway.test.js, bot/src/hotel-link.js, vite.config.js, .gitignore, package-lock.json, index.html, src/ErrorBoundary.jsx, Root.jsx, App.jsx, BookingBar.jsx, siteCatalog.js y su prueba, index.css, src/admin/receptionHotel.js, Reception.jsx, HotelOperations.jsx y README.md.
- **Seguridad** · Límite de intentos de ingreso y cambio de clave por origen y cuenta. El servidor de desarrollo deja de exponerse a la red local. Dependencias del panel sin avisos conocidos en npm audit. En el bot quedan 8 moderados, cuyo arreglo exige una versión mayor de firebase-admin.
- **Integridad** · Una habitación cuyo huésped debió salir antes de hoy y sigue registrado no se ofrece para hoy. Los mensajes del personal sin enviar por más de 24 horas se marcan como fallidos. El bot limpia caracteres que el panel rechazaba.
- **Interfaz** · Aviso de salidas vencidas y de noches no cobradas. Pantalla de respaldo ante fallos. Se retiran enlaces sin destino y el boletín que no guardaba nada. El botón de WhatsApp de la web abre el 312 403 6909, confirmado por el dueño. Políticas desde los ajustes del asistente y foto real de la fachada.
- **Pruebas** · npm test, npm run lint, npm run build, pruebas del bot, git diff --check y recorrido en Edge con datos ficticios. Sin verificar: WhatsApp, Gemini y límite de ingreso en el entorno real.
- **Pendiente** · Extender estadía y cambiar habitación, llegada después de medianoche, Turnstile, RNT en la web y retención de datos personales.
- **Publicación** · Migración en Supabase y después el código. Al revés el código también funciona, sin límite de ingreso.
- **Reversión** · git revert del commit. La migración puede quedar aplicada.

## 2026-12-14 · Elegir qué habitaciones se publican en la web

- **Tarea y rama** · habitaciones-web en claude/habitaciones-web, sobre 3b26467. Pedido del dueño: la casilla «Reserva en línea» solo existía en la demostración y no tenía efecto.
- **Archivos** · supabase/migrations/20261214180000_room_web.sql, supabase/room-web-migration.test.js, functions/_shared/team-gateway.js y bot-gateway.test.js, src/admin/HotelOperations.jsx, SiteManager.jsx, operations.css y README.md.
- **Cambio** · Columna rooms.web_visible, publicada por defecto. Casilla por habitación con guardado inmediato (PATCH /api/rooms/:id/web, solo Administración). La web, el catálogo y el bot solo cuentan las publicadas. Recepción no cambia y puede confirmar una solicitud en una oculta.
- **Pruebas** · npm test, npm run lint, npm run build, git diff --check y recorrido en Edge con datos ficticios.
- **Publicación** · Migración en Supabase y después el código. Al revés también es seguro: la casilla no aparece.
- **Reversión** · git revert del commit. Para publicar todo de nuevo: update terranova.rooms set web_visible = true where not web_visible.

## 2026-12-14 · Habitaciones agrupadas por piso

- **Tarea y rama** · pisos en claude/pisos, sobre ad5e3c7. Pedido del dueño: las que empiezan por 2 son segundo piso, por 3 tercero, y así.
- **Archivos** · src/admin/floors.js y su prueba, RoomState.jsx (FloorList y FloorOptions), HotelOperations.jsx, Housekeeping.jsx, RoomsManager.jsx, Dashboard.jsx, Reception.jsx, StayRequests.jsx, operations.css y README.md.
- **Cambio** · Tablero, Habitaciones, Disponibilidad, Aseo, Estadías y salidas, Nueva reserva, solicitudes web y la lista de la llegada muestran encabezado por piso y orden por número. El piso se calcula del código; no cambia la base. Las reservas pendientes siguen por fecha.
- **Pruebas** · npm test, npm run lint, npm run build, git diff --check y recorrido en Edge con datos ficticios, también en ancho de celular.
- **Reversión** · git revert del commit.

## 2026-12-14 · PIN de wifi automático y bienvenida por WhatsApp

- **Tarea y rama** · wifi-pines en claude/wifi-pines, sobre a110227. Pedido del dueño.
- **Archivos** · supabase/migrations/20261214150000_wifi_pins.sql, supabase/wifi-migration.test.js, functions/_shared/team-gateway.js y bot-gateway.test.js, mikrotik/pines-wifi.rsc, bot/src/hotel-link.js, bot/src/whatsapp/bot.js, bot/src/bot/personal.js y sus pruebas, src/admin/Reception.jsx, README.md y bot/README.md.
- **Cambio** · El MikroTik (hEX, RouterOS 6.49.13, portal ya existente) pregunta cada 10 segundos por los PIN de estadías reales abiertas. Crea los nuevos en el perfil Huespedes, con 3 equipos a la vez, y al salir borra usuario, cookies y sesiones. No usa Tailscale ni puertos abiertos. El ingreso deja una bienvenida en la cola del bot. El nombre de la red pasa a HOTEL TERRANOVA.
- **Seguridad** · La clave del router es propia, solo lee PIN activos y en la base queda su huella. RouterOS no valida el certificado HTTPS en esta consulta.
- **Límites** · Sin internet se conservan los PIN activos y los cambios esperan. Los PIN fijos que ya existían en el router no se tocan y siguen sirviendo.
- **Pruebas** · npm test, npm run lint, npm run build, bot: npm test, git diff --check. En el router: alta y baja reales con PIN de prueba, también desde la tarea programada; los 526 usuarios previos quedaron iguales. Sin verificar con un ingreso real, un equipo conectado ni el envío por WhatsApp.
- **Publicación** · Migración, código (6c69b63) y tarea terranova-pines del router, instalados el 2026-12-14. El programa comprueba los números con tonum: la expresión regular daba error de sintaxis al instalarlo por SSH.
- **Reversión** · Desactivar la tarea terranova-pines del router y borrar los usuarios auto-terranova; git revert del commit. La migración puede quedarse; para frenar las bienvenidas, quitar el disparador stay_record_welcome.

## 2026-12-14 · El bot ofrece el rato de 3 horas

- **Tarea y rama** · bot-ratos en claude/bot-ratos, sobre 392f71f. Pedido del dueño.
- **Archivos** · bot/src/bot/short-stay.js y su prueba, pipeline.js, ai.js, bot/src/hotel-link.js, server.js, bot/README.md, functions/_shared/team-gateway.js y su prueba, src/admin/ServicePrices.jsx, supabase/migrations/20261214120000_bot_prices.sql y supabase/service-prices-migration.test.js.
- **Cambio** · Si preguntan por el rato o por horas, el bot da el valor vigente de Precios, suma los acompañantes y advierte el cobro de estadía completa. Toma hora y personas y deja el chat a Recepción para confirmar. La respuesta se arma sin IA. Los precios viajan por /api/bot con la clave del bot; no se publican en la web.
- **Límites** · No crea ni aparta la reserva: el rato se registra al llegar. Solo informa falta de cupo si no queda habitación libre esa noche. Si falta el precio o la migración, pasa el chat a Recepción.
- **Pruebas** · npm test, npm run lint, npm run build, bot: npm test, git diff --check. Sin verificar con WhatsApp ni Gemini reales.
- **Publicación** · Migración en el editor SQL de Supabase y después el código. Al revés también es seguro.
- **Reversión** · git revert del commit. La función nueva puede quedarse.

## 2026-12-14 · Precios únicos, rato de 3 horas y acompañantes

- **Tarea y rama** · precios-ratos en claude/precios-ratos, sobre 89d171c. Pedido del dueño, con tres reglas confirmadas: el acompañante se cobra por noche, se cobra siempre (también al llegar) y los adicionales del rato valen lo mismo que una noche.
- **Archivos** · supabase/migrations/20261214090000_service_prices.sql y su prueba, functions/_shared/team-gateway.js, src/admin (ServicePrices, CompanionDialog, Reception, receptionHotel, HotelOperations, amenities, roles, AdminLayout, AdminRoutes), src/BookingBar.jsx, bot/src/bot (booking, live-rooms, replies, ai), README.md.
- **Cambio** · Pantalla Precios con un valor por servicio para todo el hotel; se retiran de cada habitación. La tarifa cubre a una persona y cada acompañante se suma por noche en llegada directa, reservas, web y bot. Estadías y salidas permite agregar un acompañante después del ingreso. La llegada directa admite rato de 3 horas: pasado ese tiempo, la salida agrega la diferencia hasta la tarifa completa, según el reloj del servidor.
- **Límites** · El rato necesita la habitación libre esa noche y no tiene minutos de tolerancia. Una reserva conserva lo cotizado: solo paga quien supera las personas reservadas. Respeta la capacidad de la habitación. El bot no ofrece ratos.
- **Datos** · La migración toma como precio inicial el valor más repetido entre las habitaciones. Rato y acompañante empiezan sin valor y nada cambia hasta que Administración los defina.
- **Pruebas** · npm test, npm run lint, npm run build, bot: npm test, git diff --check. La migración se probó con y sin las migraciones públicas opcionales. Recorrido local en Edge con el gateway y PGlite: precios, rato con acompañante, acompañante posterior, rato vencido, dos salidas cobradas y consulta web. La base fue ficticia y Gemini no se probó.
- **Publicación** · Primero la migración en el editor SQL de Supabase y después el código.
- **Reversión** · Vaciar Rato y Acompañante en Precios detiene los cobros nuevos. Para volver el código, git revert del commit; antes, registrar la salida de los ratos activos, porque la versión anterior no envía el recargo. La migración se conserva.

## 2026-12-12 · Sonido y aviso de reservas nuevas en todo el panel

- **Tarea y rama** · aviso-reservas en claude/aviso-reservas, sobre dc6a118. Pedido del dueño.
- **Archivos** · src/admin/reservationAlerts.js y su prueba, ReservationAlerts.jsx, AdminLayout.jsx, StayRequests.jsx, staffApi.js, admin.css, README.md.
- **Cambio** · Con sesión de Recepción o Administración, el panel consulta cada 20 s las solicitudes pendientes (bot y web). Suena una vez por cada llegada y deja una franja con enlace, un contador en el menú y otro en el título de la pestaña hasta que se decidan. Llegadas recarga su lista cuando entra una solicitud.
- **Límites** · El navegador no permite sonar hasta el primer clic: la franja lo indica y el aviso pendiente suena entonces. Requiere el panel abierto y la sesión vigente (ocho horas). En segundo plano el navegador puede espaciar la consulta a cerca de un minuto. Tres fallos seguidos muestran una advertencia.
- **Pruebas** · npm test, npm run lint, npm run build, git diff --check. Recorrido local en Edge con el gateway y PGlite: sonido bloqueado y desbloqueado, llegada del bot y de la web, sin repetición, autorización, móvil y caída del servicio. Se comprobó que el sonido se genera, no su volumen en parlantes.
- **Publicación** · Solo código, sin migraciones ni cambios del bot.
- **Reversión** · git revert del commit en main y push.

## 2026-12-12 · La web muestra lo registrado en Habitaciones

- **Tarea y rama** · web-catalogo en claude/web-catalogo, sobre f0f064e. Pedido del dueño: Gestor web y Habitaciones deben coincidir.
- **Causa** · Nunca se había publicado contenido y la web mostraba textos de muestra del código: tres habitaciones inexistentes con sus fotos de banco, servicios sin precio y un contacto inventado.
- **Archivos** · supabase/migrations/20261212150000_public_catalog.sql y su prueba; functions/_shared/team-gateway.js y site-gateway.test.js; src/siteCatalog.js y su prueba, App.jsx, SiteContentProvider.jsx, serviceIcons.js, index.css, admin/SiteManager.jsx, admin/operations.css; package.json (incluye src/*.test.js); README.
- **Cambio** · GET /api/public/catalog resume las habitaciones en servicio. Nombre, capacidad, tarifa, servicios y adicionales de la web y del Gestor salen de ahí en solo lectura. El Gestor edita descripción, fotos, destacado y servicios generales, y avisa si falta un precio. El pie usa la ficha del Asistente.
- **Pruebas** · npm test, npm run lint, npm run build y git diff --check. Chrome con el gateway real, PGlite y datos ficticios, con y sin la migración: web, Gestor, publicación, cambio de tarifa y 390 px.
- **Pendiente** · Publicar con autorización y pegar la migración en Supabase; el orden no importa. A 390 px la web sigue midiendo 403 px de ancho, igual que antes del cambio. Siguen siendo de muestra la foto de «El Hotel», el boletín y los enlaces de Facebook e Instagram.
- **Reversión** · git revert del commit. La migración es de solo lectura y puede quedarse.

## 2026-12-12 · Recepción empieza y termina su sesión en Caja

- **Tarea y rama** · caja-sesion en claude/caja-sesion, sobre 945ccdf; integrada sobre 5f83d3c. Pedido del dueño.
- **Archivos** · src/admin: PanelSession, AdminLayout, AdminRoutes, CashDesk, OperationalCashDesk, cashSession.js y su prueba. README.
- **Cambio** · Al ingresar, Recepción va a Caja y se le ofrece abrir el turno. Al cerrar sesión con turno propio, Caja pide el arqueo y después cierra turno y sesión. Reutiliza shift_open y shift_close: diferencias, justificación y pendientes los sigue validando el servidor. Sin migración.
- **Pruebas** · npm test, npm run lint, npm run build y git diff --check. Chrome con el gateway real, todas las migraciones en PGlite y datos ficticios: ingreso desde /admin y desde otra ruta, recarga, diferencia sin justificar, arqueo guardado, sin turno, turno ajeno, solicitud pendiente, Caja caída y Administración. A 390 px se comprobó el aviso de solicitud pendiente.
- **Pendiente** · Publicar con autorización. No se probó con cuentas reales.
- **Reversión** · git revert del commit. No toca datos.

## 2026-12-12 · El bot propone reservas y Recepción las autoriza

- **Tarea y rama** · bot-reservas en claude/bot-reservas, sobre 945ccdf. Pedido del dueño.
- **Archivos** · supabase/migrations/20261212130000_bot_proposals.sql y su prueba, functions/_shared/team-gateway.js, src/admin/BotProposals.jsx, Inbox.jsx y StayRequests.jsx, bot/src/bot/booking.js, pipeline.js, ai.js, live-rooms.js, bot/src/hotel-link.js, server.js y pruebas.
- **Cambio** · El bot cotiza las fechas del huésped, ofrece con precio total, pide el nombre y crea una solicitud pendiente ligada al chat (terranova_proposals, operación propose con la clave del bot). La Bandeja muestra «Reservas por autorizar» con una habitación sugerida. Autorizar usa el request_confirm existente. Un disparador deja en cola el aviso al huésped en la misma transacción; el motivo de un rechazo no se envía.
- **Límites** · No cobra ni pide anticipo. Una propuesta no aparta la habitación hasta que se autoriza. Cinco solicitudes por teléfono cada hora.
- **Pruebas** · npm test, npm run lint, npm run build, git diff --check y bot: npm test. Recorrido local con el enlace real, PGlite y Edge: pregunta, oferta, nombre, autorización y aviso. La IA se simuló; falta probar con Gemini y WhatsApp reales.
- **Publicación** · Primero la migración en el editor SQL de Supabase y después el código. Si el código sale antes, el bot pasa las reservas a Recepción como hasta ahora.
- **Reversión** · git revert del commit. La migración es aditiva y puede quedarse.

## 2026-12-12 · El bot conversa con tono natural y pasa a Recepción lo que no sabe

- **Tarea y rama** · bot-natural en claude/bot-natural, sobre 2ecdd38. Instrucciones redactadas por el dueño, con tres ajustes aceptados: dice la verdad si preguntan si es un bot, no afirma cupo y escala de verdad cuando falta un dato.
- **Archivos** · bot/src/bot (ai, pipeline, replies, personal), bot/src/whatsapp (bot, typing), bot/src/server.js, bot/tests y bot/README.md.
- **Cambio** · Nuevas instrucciones y respuestas fijas sin negritas. Tema missing_info. Pausa con «escribiendo…». Se rechazan borradores de la IA que nieguen ser un bot o afirmen disponibilidad, y una promesa de «te aviso» siempre deja el chat en espera de Recepción.
- **Corrección** · El aviso a Recepción salía antes de enviar la respuesta. El panel cambiaba la revisión y podía bloquear ese mensaje, así que el huésped podía quedarse sin la confirmación de su solicitud. Ahora se avisa después de enviar, con tres intentos.
- **Pruebas** · bot: npm test. Raíz: npm test y npm run lint. git diff --check. Sin verificar con un WhatsApp vinculado ni con Gemini real.
- **Reversión** · git revert del commit en main y push; Render vuelve a desplegar.

## 2026-12-11 · «Reiniciar conexión» fallaba en producción

- **Tarea y rama** · orden-reinicio en claude/orden-reinicio, sobre 01f6679.
- **Archivos** · supabase/migrations/20261211220000_whatsapp_command_where.sql, supabase/safeupdate.test.js y supabase/whatsapp-bot-migration.test.js.
- **Causa** · El comando de terranova_whatsapp actualizaba bot_link sin WHERE. La API de Supabase rechaza esas sentencias (pg-safeupdate) y PGlite no, por lo que las pruebas no lo detectaban. El código de error no se vio en los registros de Supabase: es la causa más probable por el texto mostrado y el único caso del repositorio.
- **Cambio** · Se recrea la función con `where id`. Una prueba revisa el texto de todas las migraciones.
- **Producción** · Pegar la migración en el editor SQL de Supabase. No requiere volver a desplegar Pages ni el bot.
- **Reversión** · git revert del commit. La función corregida puede quedarse.

## 2026-12-11 · El bot de WhatsApp entra al repositorio en bot/

- **Tarea y rama** · bot-en-repo en claude/bot-en-repo, sobre 3939bbc. Pedido del dueño: usar este repositorio en lugar de uno nuevo.
- **Cambio** · git subtree trae el bot (main 9c45b8d del repo local, con su historial) a bot/. render.yaml pasa a la raíz con rootDir bot y buildFilter bot/**, para que los cambios del sitio no reinicien el bot. eslint ignora bot/ (CommonJS con sus propias pruebas). El repositorio es público: se revisó el historial del bot sin .env, sesiones, claves ni datos personales.
- **Pruebas** · raíz: npm test, npm run lint, npm run build; bot: npm ci y npm test; git diff --check.
- **Reversión** · git revert del commit de configuración y del merge del subtree (git revert -m 1 <sha>) en main y push. Si Render ya está creado, suspender el servicio.

## 2026-12-11 · Publicación del Asistente, la Bandeja y la conexión de WhatsApp

- **Tarea y rama** · publicar-bot en claude/publicar-bot, sobre e68a6e2. Orden del dueño: desplegar y probar después en línea desde el hotel.
- **Cambio** · Se llevaron a main los commits del Asistente (70bf8b2, d6485ba) y de la Bandeja, la conexión por QR y el huésped conocido (4a60e0d..de8aee8), sin cambios de código. Conflictos solo en README y bitácora (se conservaron ambas partes); AGENTS.md sigue fuera de main como en e1c9741.
- **Pruebas** · npm ci, npm test (188/188), npm run lint, npm run build, npx wrangler pages functions build y git diff --check. La CSP de public/_headers ya admite el QR (img-src data:).
- **Producción** · Pages funciona antes de la base: hasta aplicar el SQL, Bandeja, Conexión WhatsApp y Asistente responden 503 y el resto del sitio sigue igual. Aplicar en el editor SQL de Supabase, en este orden y en una sola transacción: 20261210011000_conversations.sql, 20261211010000_assistant.sql y 20261211020000_whatsapp_bot.sql. Luego cargar TERRANOVA_BOT_TOKEN en Cloudflare Pages (Producción) y volver a desplegar.
- **Reversión** · git revert de los commits de esta publicación en main y push. Las tablas nuevas pueden quedarse: sin el gateway nadie las usa.

## 2026-12-11 · Protección pública: cabeceras, Turnstile y disponibilidad sin cupos

- **Tarea y rama** · proteccion-publica en claude/proteccion-publica, sobre c7bdd53. Pedido del dueño tras la auditoría del 10 de diciembre.
- **Archivos** · public/_headers, src/humanCheck.js, src/HumanCheck.jsx, src/admin/PanelSession.jsx, src/BookingBar.jsx, functions/_shared/team-gateway.js, supabase/migrations/20261211060000_public_no_counts.sql, pruebas (pages-headers, human-check, public-no-counts) y README.
- **Cambio** · Pages sirve el sitio y el panel con CSP, X-Frame-Options DENY, nosniff, Referrer-Policy y Permissions-Policy (antes sin cabeceras: el panel podía incrustarse en otro sitio). Turnstile opcional en ingreso, recuperación y solicitudes públicas: activo solo con TURNSTILE_SITE_KEY y TURNSTILE_SECRET_KEY; el gateway lo valida antes de Supabase y el token nunca llega a la base. La consulta pública ya no publica el número de habitaciones libres (categories, options y rateOptions sin `available`); solo aparecen habitaciones En servicio. La web dejó de mostrar «N disponible(s)».
- **Pruebas** · npm test (149/149), npm run lint, npm run build (dist/_headers publicado) y git diff --check. Pruebas nuevas: cabeceras, Turnstile inactivo sin las dos claves, 403 sin token o con rechazo sin consultar Supabase, dominio ajeno 403, Cloudflare caído 503, token sin reenviarse a Supabase, y SQL con todas las migraciones: sin cupos y sin habitaciones fuera de servicio.
- **No verificado** · widget de Turnstile en navegador con claves reales o de prueba (requiere crear el widget en Cloudflare) y cabeceras en producción.
- **Producción** · aplicar la migración 20261211060000 (aditiva, sin datos) antes o junto con el despliegue; el sitio funciona con o sin ella. Crear el widget de Turnstile y cargar las dos variables cuando el dueño lo apruebe.
- **Reversión** · git revert del commit en la rama. La migración no guarda datos y puede quedarse; para quitarla: `drop function public.terranova_site(text, text, jsonb); drop function terranova.without_counts(jsonb); alter function terranova.site_rates(text, text, jsonb) set schema public; alter function public.site_rates(text, text, jsonb) rename to terranova_site;` y repetir el revoke/grant a service_role. Turnstile se desactiva quitando una de sus variables.

## 2026-12-11 · Huésped conocido para el bot de WhatsApp

- **Tarea y rama** · `bot-personal` en `codex/bandeja-bot`, sobre `8e11ef9`.
- **Archivos** · `supabase/migrations/20261211020000_whatsapp_bot.sql` (aún no aplicada en ningún entorno), `supabase/bot-guest-migration.test.js`, `supabase/whatsapp-bot-migration.test.js` y `README.md`.
- **Cambio** · `terranova.bot_guest` busca por indicativo y número de la ficha del titular en el modo vigente. `inbound` agrega `guest` con nombre, visitas anteriores y estadía vigente (habitación, categoría, fechas, red y PIN Wi-Fi). Solo lectura: no expone documentos, procedencia, acompañantes ni pagos. La migración ahora requiere `reception`.
- **Pruebas** · `npm test` (172/172), `npm run lint` y prueba de contrato de punta a punta con el cliente del bot (6/6).
- **Pendiente** · Verificar con datos reales en la prueba local. El PIN se entrega a quien escriba desde el número registrado: riesgo aceptado por el dueño.
- **Rollback local** · `git revert de6025f0f7ab80b5873d657276065fbd1828c6ef` en `codex/bandeja-bot`.

## 2026-12-11 · Pantallas de la bandeja y de la conexión de WhatsApp

- **Tarea y rama** · `bandeja-pantallas` en `codex/bandeja-bot`, sobre `5e23aa9`. Entrega 2b de 3.
- **Archivos** · `src/admin/Inbox.jsx` (adaptado de `965c9bc` sin simulación ni piloto Meta), `src/admin/inbox.css`, `src/admin/WhatsAppLink.jsx`, `src/admin/roles.js`, `src/admin/roles.test.js`, `src/admin/AdminRoutes.jsx`, `src/admin/AdminLayout.jsx`, `package.json` y `package-lock.json` (`qrcode` ^1.5.4), `README.md` y `AGENTS.md`.
- **Cambio** · Bandeja WhatsApp para Recepción y Administración: consulta cada 5 s, con pausa al ocultar la pestaña o tras 5 min de inactividad, aviso de chats en espera y de desconexión, y acciones de tomar, responder, transferir y devolver con requestId estable. Conexión WhatsApp solo para Administración: estado, número, última señal, QR dibujado en el navegador (cada 3 s), reinicio y cambio de número con confirmación escrita en `AdminDialog`.
- **Pruebas** · `npm test` (168/168, nueva prueba de permisos de las dos rutas), `npm run lint`, `npm run build` con salida temporal y `git diff --cached --check`.
- **Pendiente** · Verificación en navegador (URL directa, recarga, teclado y móvil) con un backend: se hará en la prueba local de punta a punta junto con el bot (entrega 2c). Producción con autorización.
- **Rollback local** · `git revert 67d5fcd508b630961ace1167570b9b8d2962acc7` en `codex/bandeja-bot`.

## 2026-12-11 · Bandeja y enlace del bot de WhatsApp (base de datos y API)

- **Tarea y rama** · `bandeja-bot` en `codex/bandeja-bot`, sobre `d6485ba` (asistente-whatsapp sobre el rediseño). Entrega 2a de 3.
- **Archivos** · `supabase/migrations/20261210011000_conversations.sql` y `supabase/conversations-migration.test.js` (traídos sin cambios de `965c9bc`), `supabase/migrations/20261211020000_whatsapp_bot.sql`, `supabase/whatsapp-bot-migration.test.js`, `functions/_shared/team-gateway.js`, `functions/_shared/bot-gateway.test.js`, `README.md` y `AGENTS.md`.
- **Cambio** · Conversaciones de canal con clave de chat y teléfono, mensajes de hasta 4.096 caracteres, estados `sent` y `failed` y deduplicación por id de WhatsApp. La tabla `bot_link` guarda el estado, el QR y las órdenes de reinicio o cambio de número. El RPC `terranova_bot` (`sync`, `inbound`, `reply`, `escalate`) se usa solo desde `/api/bot`, con `TERRANOVA_BOT_TOKEN` y comparación en tiempo constante. El RPC `terranova_whatsapp` ofrece estado y QR (el QR solo para Administración y con latido de menos de 1 minuto) y órdenes con confirmación. Rutas `/api/inbox` y `/api/whatsapp-link` con sesión y mismo origen.
- **Pruebas** · `npm test` (167/167, incluidas 9 de la migración del enlace, 11 de la bandeja y 3 del gateway del bot), `npm run lint` y `git diff --cached --check`.
- **Pendiente** · 2b: pantallas Bandeja y Conexión WhatsApp con QR. 2c: cliente del enlace en el bot. Prueba local de punta a punta. Aplicar las migraciones y publicar en producción requiere autorización. La migración de la bandeja lleva una fecha anterior a las ya aplicadas: aplicarla a mano, en orden, antes de `whatsapp_bot`.
- **Rollback local** · `git revert 4a60e0d979760af6cba0f25adf0dbd33d91e3ab6` en `codex/bandeja-bot`. Si las migraciones se aplicaron, conservar las tablas y el historial: los triggers impiden borrarlo.

## 2026-12-11 · Pantalla del Asistente de WhatsApp

- **Tarea y rama** · `asistente-whatsapp` en `codex/asistente-whatsapp`, sobre `2d857bc` (rediseño del panel, sin publicar).
- **Archivos** · `supabase/migrations/20261211010000_assistant.sql`, `supabase/assistant-migration.test.js`, `src/assistantSchema.js`, `src/admin/AssistantSettings.jsx`, `functions/_shared/team-gateway.js`, `functions/_shared/assistant-gateway.test.js`, `src/admin/roles.js`, `src/admin/roles.test.js`, `src/admin/AdminRoutes.jsx`, `src/admin/AdminLayout.jsx`, `README.md` y `AGENTS.md`.
- **Cambio** · Administración edita contacto, horarios, servicios, medios de pago y políticas que responde el bot de WhatsApp externo. Una fila privada con versión, RPC `terranova_assistant` solo para `service_role`, lectura pública `GET /api/public/assistant` sin autor ni sesión, y ficha y guardado con sesión de Administración, mismo origen y control de versión (409 conserva el borrador). Validación compartida en `src/assistantSchema.js` y comprobación de forma y tamaño en SQL. Sin cambios en otros módulos ni en la lógica de habitaciones.
- **Pruebas** · `npm test` (144/144, incluidas 7 de la migración en PGlite, 3 del gateway y 1 de permisos), `npm run lint` y `npm run build` con salida temporal. `git diff --cached --check`.
- **Pendiente** · Verificación visual en navegador con sesión real: la pantalla necesita Pages y Supabase, y el servidor Node local no tiene la ruta. Aplicar la migración y publicar en producción requiere autorización del dueño. El bot debe pasar a leer `GET /api/public/assistant`, con prioridad sobre su `data/hotel.json`.
- **Rollback local** · `git revert 70bf8b2b3741ba721f572450b90d58b1321d557b` en `codex/asistente-whatsapp`. Si la migración llega a aplicarse, conservar la tabla y sus datos; retirar la pantalla no los borra.

## 2026-12-10 · Rediseño integral del panel

## 2026-12-10 · Recargos por servicios de habitación

- **Tarea y rama** · recargos-servicios en codex/recargos-servicios, sobre 3d83fe1.
- **Archivos** · BookingBar, estilos y catálogo web, Habitaciones, Llegadas, Solicitudes web, adaptación de Recepción, gateway de Pages y migración 20261210224500_room_extras.sql con pruebas.
- **Cambio** · Administración edita precios por habitación. Recepción y la web seleccionan adicionales. La base comprueba la tarifa unitaria y el total, conserva el precio confirmado y genera los cargos al ingresar. Ventilador incluido cuando está disponible, desayuno por huésped y por noche, aire y jacuzzi por habitación y por noche.
- **Pruebas** · npm test (143/143), npm run lint, npm run build, Wrangler Pages Functions build y git diff --check. Navegador local con PGlite y registros ficticios. Se verificaron precios distintos en disponibilidad, navegación de teclado y vista de 390 px, edición por Administración, acceso y selección por Recepción, confirmación de la cotización original tras editar el precio y cargos separados en Caja.
- **Producción** · La consulta del 10 al 11 de diciembre mostró una opción con ventilador y aire a 80.000 COP de tarifa base en modo real. La migración nueva y el despliegue requieren autorización. La base no incluye valores reales de recargos.
- **Reversión** · Aplica git revert al commit de la rama antes de publicar. En producción conserva la migración y los registros. Si ya existen solicitudes pendientes o reservas sin ingresar con adicionales, mantén el flujo de Recepción hasta procesarlas o preparar una corrección compatible.

## 2026-12-11 · Integración de recargos en el panel rediseñado

- **Tarea** · publicar-recargos sobre e1c9741. Se integró f69501c en Habitaciones, Llegadas y Solicitudes web, conservando las tarjetas y estilos del rediseño.
- **Pruebas** · npm test (143/143), npm run lint, npm run build, compilación de Pages Functions y git diff --cached --check.
- **Despliegue** · aplicar primero la migración aditiva con comprobación de registros y modo real. Administración configura los importes por habitación.
