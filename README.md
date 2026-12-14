# Hotel Terranova

Hotel Terranova combina un sitio público, una demostración de la operación hotelera y un módulo de personal con servidor propio. Las cuentas, los turnos y la actividad del equipo se guardan en SQLite. Recepción, caja de huéspedes, habitaciones, inventario y el gestor web aún usan datos de demostración en memoria.

## Ejecutar y verificar

```sh
npm ci
npm run dev
npm test
npm run lint
npm run build
```

### Piloto de personal con Cloudflare Pages y Supabase

1. Crea el proyecto Supabase **terranova-pruebas** en el plan Free. Mantén habilitada la Data API, deshabilita el registro público en Authentication y aplica la [migración de personal](supabase/migrations/20261209123000_team.sql). Las tablas del equipo quedan en un esquema privado. Pages invoca un procedimiento con permisos de servidor y el procedimiento autoriza cada operación por sesión y perfil.
2. Vincula la primera cuenta después de crear su identidad con correo verificado en **Authentication → Users**. En SQL Editor, reemplaza los valores marcados por el UUID de esa cuenta, el nombre y el usuario que usará en Terranova. La operación solo se admite con el directorio vacío y no recibe la contraseña.

   ```sql
   select public.terranova_team(
     'bootstrap_admin',
     null,
     jsonb_build_object(
       'authId', 'UUID_DE_LA_IDENTIDAD',
       'name', 'Administración Terranova',
       'username', 'administrador'
     )
   );
   ```

3. En la configuración **Preview** de Cloudflare Pages, agrega `SUPABASE_URL` y `SUPABASE_PUBLISHABLE_KEY`. Guarda `SUPABASE_SECRET_KEY` en el almacén de secretos de Pages. Usa los valores del proyecto de pruebas. La aplicación de navegador se autentica por la API del mismo sitio con una cookie protegida. La API devuelve un error de configuración si faltan los valores.
4. Compila con `npm run build` y carpeta de salida `dist`. Las funciones en `functions/api` atienden solo las rutas `/api`. Valida con tres perfiles ficticios el alta, la activación, la baja con revocación, los turnos individuales y la bitácora. La aplicación crea las identidades de personal con alias reservados y usa el nombre de usuario de Terranova; el administrador entrega la clave temporal por un canal privado.
5. Antes de configurar producción, verifica el piloto, confirma el respaldo y ensaya una restauración separada. Las copias recuperables deben cubrir los datos de la aplicación y el vínculo con Supabase Auth. Mantén las credenciales y configuraciones de ambos entornos en sus respectivos paneles.

La prueba local de la migración ejecuta PostgreSQL en memoria con un esquema mínimo simulado de Supabase Auth. Las pruebas del intermediario HTTP usan respuestas simuladas. El piloto alojado deberá validar la configuración efectiva de Auth, Data API y Pages antes de incorporar datos reales.

### Recuperar el acceso del personal

- **Empleado:** en el ingreso, elige **Olvidé mi contraseña**, escribe tu usuario y comunícate con Administración. La pantalla responde igual exista o no la cuenta. La solicitud no cambia tu contraseña ni cierra sesiones. Al recibir la contraseña temporal, ingresa y crea una personal.
- **Administración:** en **Equipo → Personal** aparecen las solicitudes pendientes. Cualquier visitante puede enviar una con un usuario ajeno, así que confirma la identidad de la persona antes de actuar. Usa **Editar**, asigna una nueva contraseña temporal y entrégala por un canal privado. La solicitud se cierra solo cuando el restablecimiento termina bien; si aparece un error, repítelo.
- Nadie puede restablecer su propia contraseña desde **Personal**. Si la única cuenta de Administración pierde el acceso, este flujo no la recupera; conviene mantener una segunda cuenta de Administración.

#### Actualizar Supabase antes de desplegar

Aplica en el SQL Editor de Supabase, una sola vez y después de la migración de personal, la [migración de recuperación de acceso](supabase/migrations/20261209223200_staff_password_recovery.sql). Aplica la migración antes de desplegar Pages para habilitar las solicitudes y el restablecimiento desde Personal. El servidor local crea su tabla al iniciar.

### Caja y folios

Con una cuenta de Administración o Recepción sobre Pages y Supabase, **Caja del día** guarda turnos y folios en PostgreSQL. La demostración estática y el servidor local con SQLite conservan la vista anterior, rotulada **Demostración local**.

**Caja al iniciar y cerrar sesión (Recepción):** al ingresar se abre Caja y, si no hay turno abierto, pide contar el fondo y abrirlo («Ahora no» lo deja para después). **Cerrar sesión** con un turno propio abierto lleva a Caja y pide el arqueo: al guardarlo se cierran el turno y la sesión. Sin turno propio se sale directo. Solo se puede salir sin arqueo si hay solicitudes que Administración aún no decide (el servidor no admite el cierre) o si Caja no responde; en ambos casos el turno sigue abierto. El control es de la pantalla: cerrar el navegador o dejar vencer la sesión (8 horas) no hace el arqueo, y se retoma en el siguiente ingreso. Administración y Aseo no cambian.

**Instalación:** aplica una sola vez la [migración de caja](supabase/migrations/20261209235500_cash_folios.sql), después de la migración de personal y antes de desplegar Pages. Si falta, Caja muestra un error.

Después aplica una sola vez la [migración de devoluciones](supabase/migrations/20261210003000_cash_refunds.sql), también antes de desplegar Pages: la versión nueva usa `terranova_cash_v2` y sin ella Caja muestra un error.

**Buscar cuentas:** en **Cuentas de estadía** y al elegir cuenta para cobrar o devolver puedes buscar por referencia o huésped en todo el historial, incluidas las cerradas (para cobrar solo se ofrecen las abiertas). El texto se busca tal cual, sin comodines, y muestra hasta 50 coincidencias.

**Cobros, saldos y devoluciones:** en la interfaz, el folio se llama **Cuenta de estadía**. Al abrir Caja, con o sin turno, se ven los **Cobros del día** (hora de Bogotá; Recepción sus turnos, Administración todos) y los **Saldos pendientes del hotel**. **Pago a proveedor** es solo en efectivo y se descuenta cuando Administración lo confirma. Una devolución se solicita desde la cuenta, sobre un cobro original y por su mismo medio: de **saldo a favor** o como **ajuste de un cargo** (descuenta el cargo y devuelve el valor; el saldo no cambia, por eso se admite en cuentas cerradas). Administración la confirma, con comprobante si es electrónica; el sistema solo registra, no mueve dinero. Las solicitudes pendientes impiden cerrar el turno donde se pidieron.

**Datos de ejemplo:** el servidor inicia en modo `example`. La pantalla muestra **MODO EJEMPLO**, y cada turno, folio, movimiento y reporte CSV queda marcado como ejemplo. El navegador no puede cambiar el modo.

**Paso futuro a datos reales** (solo cuando el titular lo autorice): cierra el turno abierto y ejecuta en SQL Editor `update terranova.cash_config set mode = 'real';`. Los registros de ejemplo se conservan, dejan de mostrarse y no pueden recibir cargos ni pagos reales. El cambio no borra nada ni afecta cuentas o credenciales.

**Uso:**

- Hay una sola caja física y un turno abierto a la vez. Se abre con el efectivo contado. Recepción opera y consulta solo sus turnos; Administración revisa todos y puede cerrar cualquiera.
- Efectivo esperado = fondo inicial + pagos en efectivo + entradas de fondo − egresos, retiros y devoluciones en efectivo confirmados. Tarjeta y transferencia o billetera se informan aparte. Las entradas de fondo las registra Administración.
- Un egreso o retiro a caja fuerte queda pendiente hasta que Administración confirma la entrega o lo rechaza. El cierre exige decidir los pendientes y justificar cualquier diferencia. Un turno cerrado no se modifica.
- Los folios se crean a mano con una referencia de reserva o estadía y se comparten entre Recepción y Administración. Un anticipo queda a favor y se descuenta de los cargos posteriores. Un pago admite de 1 a 10 medios y no puede superar el saldo. El folio se liquida con saldo cero.
- Cada operación lleva un identificador único. Un reintento después de un fallo de conexión reutiliza su identificador dentro de la misma pestaña, incluso tras recargar. Si cambias de pestaña o dispositivo, consulta los movimientos antes de repetir la operación.

**Límites de esta fase:** no hay integración con las reservas, habitaciones ni consumos de la demostración; tampoco anulaciones, correcciones (salvo el ajuste ligado a una devolución), reclamos, procesamiento de pagos ni facturación DIAN. Un anticipo mayor que los cargos deja el folio abierto. No escribas datos de tarjetas. Los listados muestran hasta 100 folios, 30 turnos y 30 solicitudes; el detalle de un folio, sus últimos 500 movimientos.

**Rollback de devoluciones y búsqueda (a `c4698b4`):** antes de volver atrás, Administración debe confirmar o rechazar **todas las devoluciones pendientes**. La versión anterior no las muestra ni permite decidirlas, y la base seguiría impidiendo cerrar su turno. Después revierte el commit y vuelve a desplegar Pages. No deshagas la migración: las devoluciones confirmadas siguen contando en saldos y arqueo. Si ya volviste atrás con pendientes, despliega otra vez la versión nueva, decídelas y repite el rollback.

**Retirar toda la Caja:** deja las tablas `terranova.cash_*` en la base; no es necesario borrar datos. Para bloquear además el acceso: `revoke execute on function public.terranova_cash(text, text, jsonb) from service_role;` y `revoke execute on function public.terranova_cash_v2(text, text, jsonb) from service_role;`.

### Reservas y disponibilidad

PostgreSQL en Supabase es la fuente de verdad de habitaciones y reservas. Las pantallas se describen en «Operación integrada»; las habitaciones de la demostración no son datos operativos.

**Instalación:** aplica una sola vez la [migración de reservas](supabase/migrations/20261210010000_reservations.sql), después de las migraciones de personal y de caja y antes de desplegar Pages. No crea habitaciones ni reservas.

**Endpoints.** Todos exigen la sesión del personal. Los `POST` y `PATCH` exigen además el mismo origen, JSON y un `requestId` (UUID) nuevo por cada operación. Los valores van en pesos colombianos enteros.

| Endpoint | Perfil | Datos |
| --- | --- | --- |
| `GET /api/rooms` | Administración, Recepción | Catálogo completo, incluidas las inactivas. |
| `POST /api/rooms` | Administración | `requestId`, `code`, `category`, `capacity` (1 a 20), `nightlyRate`. |
| `PATCH /api/rooms/{id}` | Administración | `requestId`, `category`, `capacity`, `nightlyRate`, `active` (se envían todos). El código no cambia. |
| `GET /api/availability?checkIn=AAAA-MM-DD&checkOut=AAAA-MM-DD&guests=N` | Administración, Recepción | Habitaciones libres con capacidad suficiente, tarifa por noche y total. |
| `GET /api/reservations?from=AAAA-MM-DD&to=AAAA-MM-DD&status=` | Administración, Recepción | Estadías con alguna noche en el rango (máximo 366 días). `status` es opcional: `confirmed` o `cancelled`. Devuelve hasta 200; `truncated: true` pide acortar el rango. |
| `POST /api/reservations` | Administración, Recepción | `requestId`, `roomId`, `checkIn`, `checkOut`, `guests`, `guestName`, `expectedNightlyRate`. |
| `POST /api/reservations/{id}/cancel` | Administración, Recepción | `requestId`, `reason` (5 a 200 caracteres). |

**Reglas:**

- La noche de salida no se ocupa: una llegada puede coincidir con la salida anterior. Cada estadía tiene de 1 a 90 noches y su salida debe ser posterior a hoy (hora de Bogotá); así se pueden cargar las estadías en curso.
- Cada habitación admite una sola reserva activa por noche. La base lo garantiza con una clave única por habitación y noche, incluso ante confirmaciones simultáneas.
- Hay una sola tarifa base por habitación, sin impuestos ni temporadas. Si `expectedNightlyRate` ya no coincide, la confirmación se rechaza (409) y hay que cotizar de nuevo. La reserva conserva el precio confirmado.
- Reintenta una operación fallida con el mismo `requestId` y los mismos datos: no se duplica. Reutilizarlo con otros datos devuelve 409.
- Cancelar libera las noches y conserva la reserva con responsable, fecha y motivo. Las reservas no se editan ni se eliminan. Esta fase solo registra cancelaciones, así que un cambio de fechas, habitación o precio todavía no tiene flujo.
- Desactivar una habitación o cambiar su capacidad no modifica las reservas ya confirmadas.

**Carga inicial:** con la sesión de Administración, crea cada habitación real con `POST /api/rooms`. Después, registra las reservas vigentes y futuras al precio del catálogo con `POST /api/reservations`. Las reservas pactadas a otro precio necesitan un flujo de carga autorizado en una entrega posterior, y esta fase no las registra. No hay importación desde Excel.

Ejemplo con datos ficticios, desde la consola del navegador con la sesión iniciada en el sitio:

```js
await fetch('/api/rooms', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ requestId: crypto.randomUUID(), code: 'F-101', category: 'Ficticia doble', capacity: 2, nightlyRate: 150000 }),
}).then(response => response.json());
```

Todos los `POST` y `PATCH` de habitaciones y reservas envían además `mode` (`example` o `real`), igual al modo de Caja.

**Límites de la API de reservas:** sin tarifas por temporada, acceso público, WhatsApp ni IA. El ingreso, la salida y los cobros están en la operación integrada.

**Rollback:** revierte el commit y vuelve a desplegar Pages. Deja las tablas en la base. Para bloquear además el acceso: `revoke execute on function public.terranova_reservations(text, text, jsonb) from service_role;`.

#### Servicios de la habitación

En **Habitaciones**, Administración marca en «Nueva habitación» o «Editar» los servicios de cada una: **Ventilador**, **Aire acondicionado** y **Jacuzzi**, en cualquier combinación. Se muestran en el catálogo, la disponibilidad de hoy, la consulta por fechas y la lista de habitaciones del ingreso directo. El aforo y la tarifa base se editan por separado. Las combinaciones de servicios se muestran en la consulta pública cuando está instalada su migración.

En la API, `POST /api/rooms` y `PATCH /api/rooms/{id}` aceptan `amenities`, una lista con `fan`, `air_conditioning` o `jacuzzi`. Si se omite, se conserva lo guardado; `[]` quita todos. `GET /api/rooms` y `GET /api/availability` la devuelven por habitación.

**Instalación:** aplica una sola vez [servicios de habitación](supabase/migrations/20261210040000_room_amenities.sql), después de [recepción](supabase/migrations/20261210030000_reception.sql). Las habitaciones existentes quedan sin servicios. Hasta aplicarla, el panel funciona como antes y no muestra las casillas.

**Rollback:** revierte el commit y vuelve a desplegar Pages; la base puede quedarse como está, porque omitir `amenities` conserva los datos. Para retirar también el cambio del RPC, conservando la columna:

```sql
begin;
drop function public.terranova_reservations(text, text, jsonb);
alter function terranova.reservations_core(text, text, jsonb) rename to terranova_reservations;
alter function terranova.terranova_reservations(text, text, jsonb) set schema public;
grant execute on function public.terranova_reservations(text, text, jsonb) to service_role;
commit;
```

### Operación integrada (con sesión del personal)

Reservas, estadías, consumos, inventario, aseo y Caja usan la misma base. Un cobro hecho en la salida aparece en la Caja del día.

**Instalación:** en este orden y una sola vez cada una: personal, Caja, devoluciones, [reservas](supabase/migrations/20261210010000_reservations.sql) y [operación](supabase/migrations/20261210020000_operations.sql). Después despliega Pages. Ninguna crea habitaciones, productos ni reservas, ni copia datos de la demostración.

**Recorrido:**

1. Administración crea las habitaciones (**Habitaciones**) y los productos o servicios (**Inventario**).
2. Recepción consulta disponibilidad y reserva en **Llegadas**. Si hay anticipo, usa **Abrir cuenta para anticipo** y lo registra en Caja.
3. **Registrar ingreso** carga el hospedaje en la cuenta de la reserva (la del anticipo, si ya se abrió) y permite cobrar en ese momento todo lo que falte. Exige que la habitación esté en servicio, libre y limpia. No agregues el hospedaje a mano en esa cuenta. Un hospedaje mayor de $1.000.000.000 se carga en varias líneas y se cobra desde Caja.

   Cada reserva queda vinculada a su cuenta. La referencia suele ser `R-<reserva>`; si una cuenta manual ya la usa, se agrega un sufijo (`R-<reserva>-2`) y la manual no se toca. La cuenta de una reserva vigente solo se cierra al registrar la salida. Para cancelar una reserva, su saldo debe estar en cero y sin devoluciones pendientes: devuelve primero los anticipos en Caja. Después de cancelar, la cuenta se puede cerrar.
4. En **Estadías y salidas** se agregan consumos, pendientes o pagados al momento. El precio y las existencias salen del inventario.
5. **Registrar salida** cobra el saldo (requiere un turno de caja propio, o ser Administración), cierra la cuenta y deja la habitación pendiente de aseo, todo en una sola operación.
6. Aseo la marca limpia. Solo ve habitaciones y su estado, sin huéspedes ni dinero.

**Modo ejemplo:** Caja inicia en `example`; todo lo creado queda marcado así y no se ve en modo `real`. Los registros de ejemplo se conservan en la base. Para operar de verdad, cierra el turno y cambia `terranova.cash_config.mode` a `real`.

**Sin sesión** el panel sigue mostrando la demostración local. Con sesión, un fallo de red, permisos o migraciones muestra un error y no usa datos locales.

**Límites:** la facturación y la mensajería no hacen parte de este flujo. No hay cambio de habitación, extensión de estadía ni anulación de consumos (el dinero se corrige con devoluciones en Caja). Una salida anticipada libera las noches restantes y mantiene el cargo completo hasta que se ajuste. La salida cobra con un solo medio; para pagos mixtos, registra los abonos en Caja antes.

**Rollback:** revierte el commit y vuelve a desplegar Pages. Conserva las tablas. Para bloquear el acceso: `revoke execute on function public.terranova_operations(text, text, jsonb) from service_role;`.

### Recepción completa (ficha, inventario, PIN y comprobante)

Con sesión, **Llegadas** y **Estadías y salidas** usan la misma pantalla de Recepción de la demostración, guardando en la base. Donde difiera de la sección anterior, vale esta.

**Instalación:** aplica una sola vez [recepción](supabase/migrations/20261210030000_reception.sql), después de [web pública](supabase/migrations/20261210021000_public_site.sql), y luego despliega Pages. No modifica datos existentes; agrega la columna `agreed_total` a las reservas y ajusta la restricción del total para admitir la tarifa acordada. Sin ella, estas dos pantallas muestran un error al cargar sus datos o al guardar.

- **Llegadas:** llegada directa (habitación limpia y fecha de salida) o desde una reserva vigente. Registra titular, documento, procedencia, motivo, WhatsApp, acompañantes (hasta la capacidad de la habitación), controles, llaves y otros. La reserva, el ingreso, la ficha y el cobro se guardan juntos o no se guarda nada. Debajo siguen las solicitudes web, las reservas pendientes y **Nueva reserva**.
- **PIN WiFi:** el servidor genera 6 dígitos por ingreso. Se ve en la estadía, se imprime en el comprobante y se comparte con el botón **WhatsApp**, que abre el mensaje para que el personal lo envíe. En modo real, el MikroTik del hotel consulta `GET /api/wifi/pins` cada 10 segundos con su propia clave, crea el PIN en el portal al ingresar y lo borra con sus sesiones al salir. Permite 3 equipos a la vez (perfil `Huespedes`). El programa del router está en [mikrotik/pines-wifi.rsc](mikrotik/pines-wifi.rsc) y solo toca usuarios con la marca `auto-terranova`. Requiere [la migración de wifi](supabase/migrations/20261214150000_wifi_pins.sql).
- **Bienvenida:** al registrar el ingreso en modo real, la base deja en la cola del bot un mensaje para el celular del titular con habitación, salida, red, PIN y los servicios de **Asistente WhatsApp**. Es uno por estadía, aparece en la Bandeja y se descarta si el huésped sale antes de enviarse.
- **Consumos:** lista con productos del inventario (descuentan existencias) o líneas manuales, cargadas a la habitación o pagadas al momento.
- **Salida:** exige marcar como devuelto todo lo entregado y cobra el saldo. La base rechaza la salida sin esa devolución, también por la ruta anterior.
- **Estadías anteriores:** aparecen como «Sin ficha de ingreso» y registran su salida normalmente.
- **Acceso:** documentos, teléfonos y PIN solo los consultan Administración y Recepción.

**Monto del hospedaje:** en una llegada directa es editable y corresponde al total acordado por toda la estadía; se sugiere la tarifa del catálogo por las noches y vuelve a la sugerencia si cambian la habitación o la fecha. Ese total es el que se carga y, si se cobra, el que entra a Caja. La tarifa por noche de la reserva conserva el precio de catálogo como referencia. Una llegada desde reserva mantiene su tarifa pactada y descuenta los anticipos. Los consumos con pago inmediato se marcan «Cobrado al registrar»; los pagos posteriores abonan el saldo de la cuenta y no marcan consumos.

**Diferencias con la demostración:** el hospedaje puede quedar pendiente en la cuenta; un total superior a $1.000.000.000 no se cobra al ingresar, se abona en Caja; Nequi, Daviplata, Bancolombia y PSE se registran en Caja como transferencia, con su nombre en la referencia; cobrar exige un turno de caja; la cuenta muestra cargos, pagado y saldo, y la marca de consumo indica solo el cobro hecho al registrarlo (no se actualiza con devoluciones). No hay facturación.

**Verificación de Recepción:** revisa la llegada directa y desde reserva, ficha y acompañantes tras recargar, PIN y comprobante, inventario entregado y devuelto, consumos, cobros en Caja y entrega a Aseo.

**Rollback:** antes de restaurar la versión anterior, completa las salidas de las estadías abiertas que tienen controles, llaves u otros elementos entregados. La interfaz anterior no registra su devolución. Conserva la migración y las fichas. Después revierte el commit y vuelve a desplegar Pages.

### Web pública conectada

**Instalación:** en este orden y una sola vez cada una: [personal](supabase/migrations/20261209123000_team.sql), [recuperación de acceso](supabase/migrations/20261209223200_staff_password_recovery.sql), [Caja](supabase/migrations/20261209235500_cash_folios.sql), [devoluciones](supabase/migrations/20261210003000_cash_refunds.sql), [reservas](supabase/migrations/20261210010000_reservations.sql), [operación](supabase/migrations/20261210020000_operations.sql) y [web pública](supabase/migrations/20261210021000_public_site.sql). Después despliega Pages. No requiere variables nuevas. La migración de reservas cambió antes de publicarse (ahora define `terranova.free_rooms`): si una base de pruebas ya tenía la versión anterior, recréala.

- **Disponibilidad:** el formulario y los botones **Reservar** de la portada consultan el mismo catálogo que Recepción. Solo muestra categorías, servicios y precios de las habitaciones marcadas **En servicio** con noches libres, nunca cuántas quedan (migración [sin cupos](supabase/migrations/20261211060000_public_no_counts.sql)). El bot de WhatsApp usa esta misma consulta. En modo `example` se rotula **Disponibilidad de ejemplo**.
- **Solicitudes:** el visitante deja nombre y un teléfono o correo y recibe una referencia. No ocupa habitación, no cobra y no envía mensajes. En **Llegadas → Solicitudes desde la web**, Recepción o Administración contacta a la persona y confirma en una habitación libre de esa categoría (crea la reserva normal y la vincula) o la rechaza.
- **Abuso:** máximo 5 solicitudes por origen y 60 en total por hora. Se guarda una huella de la IP, no la IP. Sin verificación anti-robots alguien podría agotar el cupo total y bloquear solicitudes legítimas durante esa hora: activa Turnstile (abajo).

### Seguridad de Pages: cabeceras y Turnstile

- **Cabeceras:** [public/_headers](public/_headers) aplica en Pages las mismas cabeceras que el servidor local (CSP, sin incrustación en iframes, `nosniff`, `Referrer-Policy`). Comprueba tras desplegar: `curl -I https://<sitio>/admin`.
- **Salida a la 1 p. m.:** con la migración [de salida](supabase/migrations/20261214230000_late_checkout.sql), una reserva admite el ingreso hasta la 1 p. m. de su día de salida. Cada 1 p. m. que pasa suma un día al liquidar (hospedaje, adicionales por noche y personas; el desayuno no). Para no cobrarlo hay que escribir el motivo, visible en **Actividad del equipo**.
- **Llegada de madrugada sin reserva:** con la migración [de madrugada](supabase/migrations/20261214233000_dawn_arrival.sql), quien llega antes de las 6 a. m. ocupa la noche en curso: por una noche sale ese mismo día a la 1 p. m.
- **Extender y cambiar de habitación:** en **Estadías y salidas**, con la migración [de cambios](supabase/migrations/20261215000000_stay_changes.sql). Extender cobra cada noche con las condiciones acordadas. Cambiar exige motivo, permite cobrar la diferencia de tarifa y deja la habitación anterior en aseo. Las dos acciones se ven en **Actividad del equipo**.
- **Reporte de huéspedes (TRA y SIRE):** con la migración [de reportes](supabase/migrations/20261215120000_guest_reports.sql), Recepción y Administración completan los datos de cada huésped, ven qué falta y marcan lo reportado. No modifica la ficha de ingreso ni envía nada a MinCIT o Migración Colombia. Faltan el envío automático de la TRA (requiere RNT activo y token) y el archivo del SIRE (requiere confirmar el formato en el manual oficial).
- **Límite de intentos de ingreso:** con la migración [de auditoría](supabase/migrations/20261214210000_audit_fixes.sql), en 15 minutos se admiten 8 intentos por origen y cuenta, 40 por origen y 60 por cuenta. Se guardan huellas, no la IP ni el usuario. Sin la migración el ingreso sigue funcionando, pero sin este límite.
- **Servidor de desarrollo:** `npm run dev` solo atiende a este equipo. Para probar desde un celular de la misma red usa `npm run dev -- --host`.
- **Turnstile (anti-robots, gratuito):** protege **Ingresar**, **Olvidé mi contraseña** y **Enviar solicitud**. Se activa solo cuando existen las dos variables: `TURNSTILE_SITE_KEY` (pública) y `TURNSTILE_SECRET_KEY` (en el almacén de secretos de Pages). Créalas en Cloudflare → Turnstile → Add widget, con el dominio del sitio (`hotelterranova.pages.dev`) y modo **Managed**. Para pruebas, Cloudflare publica claves que siempre aprueban (`1x00000000000000000000AA` / `1x0000000000000000000000000000000AA`). Sin ellas todo funciona como antes. Con ellas, el gateway valida el token con Cloudflare (incluido el dominio) antes de consultar Supabase; si Cloudflare no responde, devuelve 503 y no deja pasar. En `*.pages.dev` no hay reglas WAF de límite de peticiones; por eso se usa Turnstile.
- **Rollback de Turnstile:** borra `TURNSTILE_SECRET_KEY` o `TURNSTILE_SITE_KEY` y vuelve a desplegar; no requiere revertir código.
- **La web sale del panel:** `GET /api/public/catalog` resume por categoría las habitaciones **En servicio** (migración [catálogo](supabase/migrations/20261212150000_public_catalog.sql)): capacidad, tarifa desde, servicios y precios de adicionales, sin números de habitación ni cantidades. La página y el Gestor web muestran esos datos sin copiarlos, así que un cambio en Habitaciones se ve al recargar. Ventilador, aire, jacuzzi y desayuno no se escriben a mano: un servicio general con ese nombre no se publica. Los textos del gestor se unen por nombre de categoría; si la categoría cambia de nombre, aparecen aparte para eliminarlos. Sin la migración se deduce de la disponibilidad de una noche lejana, sin capacidad. Dirección, teléfono y horarios del pie salen del **Asistente WhatsApp**. Si algo no carga, la web lo dice y no muestra datos de muestra.
- **Gestor web:** los cambios se ven en otras sesiones solo después de **Guardar y publicar** (solo Administración; al recargar la página). Cada modo tiene su propio contenido. Si nadie ha publicado o falla la carga, se muestra el diseño base. Las fotos son rutas locales o direcciones `https`; no se suben archivos. El gestor solo edita descripción, fotos y destacado de cada categoría, y los servicios generales del hotel. La edición se habilita cuando termina de cargar el contenido publicado.

**Pendiente:** **Llegadas** muestra a Recepción y Administración las últimas 10 solicitudes decididas (referencia, contacto, resultado y reserva creada), sin acciones. No hay consulta pública del estado de una solicitud, borrado programado de datos de contacto ni textos de política de tratamiento de datos. Defínelos antes de recibir datos reales. El boletín, las redes y los datos de contacto del pie siguen siendo de muestra.

**Rollback:** revierte el commit y vuelve a desplegar Pages. Conserva las tablas. Para bloquear el acceso: `revoke execute on function public.terranova_site(text, text, jsonb) from service_role;`.

### Servicios por habitación en la consulta pública

**Uso:** los servicios marcados en **Habitaciones** (ventilador, aire acondicionado, jacuzzi) aparecen en la disponibilidad pública. Cada opción reúne las habitaciones libres con la misma categoría y exactamente los mismos servicios, con su cantidad y su tarifa mínima; las que no tienen ninguno marcado figuran como **Sin servicios indicados**. En **Llegadas → Solicitudes desde la web** se ven los servicios solicitados y solo se ofrecen habitaciones que coincidan. La base rechaza confirmar en otra combinación.

**Instalación:** aplica una sola vez [servicios públicos](supabase/migrations/20261210194000_public_room_amenities.sql), después de [web pública](supabase/migrations/20261210021000_public_site.sql) y [servicios por habitación](supabase/migrations/20261210040000_room_amenities.sql), y luego despliega Pages. No siembra ni modifica datos. Sin la migración, la consulta pública sigue mostrando solo categorías.

**Limitaciones:** la solicitud no aparta la habitación. Si cambian los servicios o se ocupan las habitaciones que coincidían, no se puede confirmar con otra combinación: restablece los servicios, o rechaza la solicitud y pide una nueva. Las solicitudes sin preferencia (incluidas las anteriores) admiten cualquier habitación de la categoría. La lista de últimas decididas no muestra los servicios.

**Rollback:** revierte el commit y vuelve a desplegar Pages. Conserva la migración: las solicitudes sin preferencia funcionan igual. Las que ya tienen preferencia siguen exigiendo una habitación que coincida, aunque la pantalla anterior no la muestre.

### Desayuno y otros adicionales de habitación

- **Pisos.** El panel agrupa las habitaciones por piso según su número: 201 es segundo piso, 305 tercero, 1002 décimo. Los códigos sin número van en «Otras habitaciones». No hay que configurarlo.
- **Publicar en la web.** Casilla de cada habitación en **Habitaciones**, solo para Administración. Al desmarcarla, la habitación deja de contar en el catálogo, la disponibilidad y las solicitudes de la web, y en lo que ofrece el bot. Recepción la sigue viendo y reservando. Una categoría sale de la web cuando no le queda ninguna publicada. Requiere [la migración](supabase/migrations/20261214180000_room_web.sql); sin ella la casilla no aparece.
- En **Precios** (`/admin/prices`), Administración fija un solo importe para todas las habitaciones: rato de 3 horas, acompañante, aire acondicionado, jacuzzi y desayuno. Requiere [la migración de precios](supabase/migrations/20261214090000_service_prices.sql); `rooms.extra_prices` queda sin uso.
- **Acompañantes.** La tarifa cubre a una persona. Con valor definido, cada persona adicional se suma por noche en reservas, llegadas, web y bot. **Estadías y salidas → Acompañante** registra a quien entra después y lo carga a la cuenta por las noches restantes, para cobrarlo en la salida.
- **Rato de 3 horas.** Casilla de la llegada directa. Ocupa la noche de hoy. Si la salida se registra pasadas las 3 horas, se suma la diferencia hasta la tarifa completa de la habitación. El bot de WhatsApp informa este valor y pasa el chat a Recepción para confirmar; requiere [la migración de precios del bot](supabase/migrations/20261214120000_bot_prices.sql). La web no lo publica.
- Los importes son enteros en COP. El ventilador está incluido cuando la habitación lo tiene. Aire acondicionado y jacuzzi se cobran por habitación y por noche, y requieren que la instalación esté marcada. El desayuno se cobra por huésped y por noche. Dejar el importe vacío desactiva el adicional para nuevas cotizaciones.
- **Ver disponibilidad** agrupa las opciones por categoría, servicios, tarifa base y recargos. El huésped elige los adicionales y ve el importe total antes de enviar la solicitud. La solicitud conserva su desglose. Recepción puede confirmar una habitación compatible al precio cotizado o a una tarifa base menor.
- **Recepción** puede elegir adicionales al reservar o registrar una llegada directa. La API limita la edición de precios a Administración. Al ingresar, Caja registra un cargo por cada adicional de la reserva. Los anticipos se descuentan del saldo de hospedaje y adicionales juntos.

**Instalación.** Aplica [la migración de recargos](supabase/migrations/20261210224500_room_extras.sql) después de la migración de servicios públicos y antes de publicar Pages. Los modos, registros y precios base existentes se conservan. Las tarifas nuevas quedan sin configurar hasta que Administración las guarde. Tras publicar, comprueba la tarifa real y la configuración del contenido del sitio sin registrar una venta de prueba.

**Reversión.** Antes de activar adicionales, revierte el commit de la mejora para restaurar la interfaz anterior y conserva la migración. Si existen solicitudes pendientes o reservas sin ingresar con adicionales, conserva el flujo nuevo de Recepción hasta que se procesen. La versión anterior del formulario desconoce esos importes al cobrar. Conserva todos los cargos, cotizaciones y registros.

### Bot de WhatsApp (carpeta bot/)

El bot (Baileys y Gemini) está en [bot/](bot/README.md), con su propio `package.json` y sus pruebas (`cd bot && npm ci && npm test`). No forma parte del build de Pages ni de `npm test` y `npm run lint` de la raíz. Se publica en Render Free con el [render.yaml](render.yaml) de la raíz (`rootDir: bot`), que solo redespliega cuando cambia `bot/`. Se enlaza con el panel por `POST /api/bot` usando `TERRANOVA_BOT_TOKEN` en Pages y el mismo valor como `HOTEL_BOT_TOKEN` en Render.

### Asistente de WhatsApp (datos que responde)

**Administración → Asistente WhatsApp** (requiere sesión real) edita lo que el bot de WhatsApp dice a los huéspedes: teléfono de recepción, dirección, ciudad, cómo llegar, horas de entrada y salida, servicios, medios de pago y las políticas de reserva, cancelación, niños, mascotas y fumar. Un campo vacío no se inventa: el bot remite a recepción. Las habitaciones y tarifas no se editan aquí; el bot las lee de la consulta pública de disponibilidad.

- Aplica `supabase/migrations/20261211010000_assistant.sql` después de la migración de equipo. Crea una sola fila privada y el RPC `public.terranova_assistant` (solo `service_role`).
- `GET /api/public/assistant` es pública y solo devuelve `{ version, settings }`, sin autor ni fechas internas. La usa el bot, que vive fuera de este repositorio.
- `GET /api/assistant` y `POST /api/assistant` exigen Administración con contraseña personalizada y mismo origen. El guardado envía la versión cargada; si otra sesión guardó antes, responde 409 y conserva el borrador en pantalla.
- `src/assistantSchema.js` valida en el navegador y en Pages: campos permitidos, longitudes, listas sin repetidos. El RPC vuelve a comprobar la forma y el tamaño (16 KiB).

### Bandeja de WhatsApp y enlace del bot

El bot de WhatsApp (Baileys) corre aparte, en Render, y se comunica con el sistema por `POST /api/bot`. Se identifica con `Authorization: Bearer <TERRANOVA_BOT_TOKEN>`, una clave de al menos 32 caracteres que se carga igual en Cloudflare Pages y en Render. Sin esa clave, el enlace responde 503. El bot solo toca conversaciones y el estado de la conexión: nunca habitaciones, tarifas, reservas ni caja.

- Aplica en orden `supabase/migrations/20261210011000_conversations.sql` (bandeja, de `codex/whatsapp-vista-previa`) y `supabase/migrations/20261211020000_whatsapp_bot.sql`. Ambas requieren equipo y caja (`cash_time`).
- Operaciones del bot: `sync` (latido cada pocos segundos con el estado y el QR; recibe la orden pendiente y la cola de respuestas de Recepción, y confirma los envíos), `inbound` (mensaje del huésped; crea o reutiliza la conversación y descarta repetidos por id de WhatsApp), `reply` (solo se autoriza si el bot conserva la conversación en la misma revisión) y `escalate` (deja el chat en espera de Recepción).
- Personal: `GET /api/inbox` y `POST /api/inbox` (`claim`, `reply`, `transfer`, `return`) para Recepción y Administración. Al tomar una conversación el bot deja de responder en ese chat hasta que se devuelva.
- `GET /api/whatsapp-link` muestra el estado de la conexión. El QR solo lo ve Administración y solo si el bot dio señal de vida en el último minuto. `POST /api/whatsapp-link` con `restart`, o con `logout` y `confirm: "CAMBIAR NUMERO"`, deja una orden que el bot ejecuta en su siguiente latido. Solo Administración.
- Pantallas (requieren sesión real): **Operación → Bandeja WhatsApp** (`/admin/inbox`, Recepción y Administración) se actualiza cada 5 segundos, avisa si hay chats en espera o si WhatsApp está desconectado, y permite tomar, responder, transferir y devolver al bot. **Administración → Conexión WhatsApp** (`/admin/whatsapp`) muestra el estado, el número vinculado y el QR para escanear (se renueva cada 3 segundos), con **Reiniciar conexión** y **Cambiar de número** (pide escribir CAMBIAR NUMERO). El QR se dibuja en el navegador con la librería `qrcode`.
- Atención personalizada: con cada mensaje, `inbound` devuelve al bot el huésped cuya ficha de ingreso (modo vigente) tiene el mismo teléfono completo: nombre, número de visitas anteriores y, si está alojado, habitación, categoría, fechas y la red y el PIN Wi-Fi. Nunca documentos, procedencia, acompañantes ni pagos. Aprobado por el dueño, incluido el PIN Wi-Fi: quien escriba desde ese número lo recibe.
- Aviso de reservas: con el panel abierto en cualquier pantalla, Recepción y Administración oyen un sonido y ven una franja cuando llega una reserva del bot o una solicitud de la web. Consulta cada 20 segundos. Tras abrir o recargar la página hace falta un clic para que el navegador permita el sonido.
- Los números de teléfono y mensajes de los huéspedes quedan en la base del hotel. El historial no se borra (triggers de la bandeja).

### Abrir el panel de personal

Requiere Node.js 24.16 o posterior dentro de la rama 24. Crea la primera cuenta de Administración en una base vacía con una contraseña de al menos 6 caracteres. En PowerShell 7 escribe la contraseña cuando se abra el campo enmascarado.

```powershell
Read-Host 'Contraseña inicial' -MaskInput | npm run staff:bootstrap -- administrador "Administración Terranova"
npm start
```

Abre `http://127.0.0.1:4173/admin`. En el menú **Equipo** encontrarás **Personal**, **Turnos del equipo** y **Actividad del equipo**. Las contraseñas temporales (alta y restablecimiento) y las personales (primer cambio y **Mi cuenta**) deben tener entre 6 y 128 caracteres. El primer inicio de cada persona creada desde **Personal** exige cambiar su contraseña temporal y no habilita sus turnos hasta hacerlo. Administración puede desactivar o reactivar la cuenta y restablecer la contraseña temporal. Un cambio de perfil, desactivación o restablecimiento revoca sesiones existentes. Recepción y Aseo pueden consultar **Mis turnos** y actualizar su contraseña en **Mi cuenta**.

Por defecto, la base se guarda en `%LOCALAPPDATA%\Terranova\terranova.sqlite` en Windows y en `$XDG_DATA_HOME/Terranova/terranova.sqlite` o `~/.local/share/Terranova/terranova.sqlite` en otros sistemas. `TERRANOVA_DB_PATH` permite especificar una base distinta para pruebas. Para respaldar localmente, detén el servidor y copia la base a una ubicación protegida. El alojamiento estático usa la demostración y requiere un servicio de aplicación y almacenamiento persistente para ofrecer el módulo por internet.

### Probar la operación de demostración

Abre `/admin` y elige un perfil de demostración. En **Estadías y salidas**, usa una habitación ocupada de la demo y registra en el mismo carrito un producto pagado y otro pendiente. Comprueba que ambos aparezcan en la liquidación y que se descuente el stock de los dos. **Caja del día** muestra el primer importe como cobrado. La liquidación muestra el segundo como saldo. Si una línea excede las existencias o cambia su precio, el lote se rechaza y el carrito queda disponible para corregirlo.

La demo cobra todo el hospedaje al ingreso. La salida liquida únicamente los consumos pendientes, guarda el método y la referencia cuando aplica y deja la habitación pendiente de aseo. El tablero calcula los ingresos por día en la zona horaria de Bogotá.

## Perfiles y módulos

| Perfil | Funciones en el hotel | Módulos del panel |
| --- | --- | --- |
| Administración | Gestionar cuentas, cambios de perfil, turnos y actividad del equipo. Supervisar ocupación e ingresos, configurar habitaciones y controlar inventario. | Personal, Turnos del equipo, Actividad del equipo, Tablero, Habitaciones, Inventario y Gestor web. |
| Recepción | Registrar ingresos, verificar habitaciones listas, atender la estadía, registrar consumos, emitir comprobantes y liquidar salidas. | Llegadas, Estadías y salidas, Disponibilidad de solo lectura, Caja del día, Mis turnos y Mi cuenta. |
| Personal de aseo | Priorizar habitaciones sucias, coordinar el acceso a las ocupadas con recepción y actualizar la limpieza. | Aseo pendiente, Estado de habitaciones, Mis turnos y Mi cuenta. |

Para comprobar el cambio de turno, registra una salida con Recepción. En **Personal de aseo**, la habitación libre aparece en **Aseo pendiente**. Márcala limpia y vuelve a **Recepción → Disponibilidad**. La habitación mostrará **Lista para ingreso** y podrá seleccionarse en **Llegadas**.

En la demostración estática la preferencia de perfil se conserva en la pestaña. En el servidor, el menú usa el perfil de la cuenta autenticada. La API limita el directorio, la programación y la bitácora a Administración. Cada empleado recibe únicamente sus turnos.

## Auditoría funcional

| Área | Estado y brecha principal |
| --- | --- |
| Recepción | Registro de ingresos, salidas, acompañantes, objetos entregados y comprobantes. Falta conservar el historial de estadías y ordenar las llegadas y salidas por fecha. |
| Caja | El hospedaje se registra al ingreso, los consumos se cobran al guardar o al cerrar y el tablero informa la jornada de Bogotá. Faltan anticipos, pagos divididos, reversos y cierre por turno. |
| Habitaciones y aseo | Estados de ocupación, aseo y mantenimiento, con bloqueo de ingreso para habitaciones sucias. El selector manual de ocupación aún puede eludir el flujo de recepción. Faltan tareas de aseo con responsable y tiempos. |
| Inventario | Catálogo de productos y servicios, ajustes manuales de stock y descuento validado en el carrito. Faltan un historial de movimientos y trazabilidad de compras, pérdidas y devoluciones. |
| Sitio y reservas | Catálogo público, galería y CMS de demostración. El backend de habitaciones, disponibilidad, reservas y cancelaciones está en Supabase y todavía no tiene pantalla. Falta la interfaz de recepción, un flujo público de solicitud y la carga de reservas pactadas a otro precio. La barra de disponibilidad del sitio sigue siendo visual. |
| Datos y acceso | Cuentas individuales, perfiles autorizados en el servidor para personal, almacenamiento persistente de personal y turnos, y bitácora del equipo. La operación hotelera sigue en memoria. |
| Diseño y entrega | Navegación adaptable, diálogos con teclado, carga diferida del panel, comprobación estática y pruebas unitarias. Falta integrar estas verificaciones en CI y automatizar el recorrido de navegador. |

## Plan funcional del PMS

La investigación prioriza cuentas individuales, bitácora, planificación de cobertura y asignación de tareas por habitación. La entrega de personal cubre altas, perfiles, bajas reversibles, turnos nocturnos, conflictos de horario y consulta individual. [Cloudbeds sobre gestión de usuarios](https://myfrontdesk.cloudbeds.com/hc/en-us/articles/221793248-Add-edit-or-disable-users-and-user-s-activity-log) · [Cornell sobre planificación de personal hotelero](https://ecommons.cornell.edu/bitstream/handle/1813/71191/Thompson_2004_Workforce_scheduling.pdf?sequence=1#page=4)

| Orden | Área | Entrega y comprobación |
| --- | --- | --- |
| 1 | Reservas y disponibilidad | Calendario compartido, categorías y tarifas, estados de reserva, cancelación y asignación. Dos confirmaciones simultáneas para la última unidad deben producir una sola reserva. |
| 2 | Estadías, folios y caja | Conservar historial por huésped y habitación, registrar anticipos y consumos, liquidar saldos, revertir con motivo y conciliar cierres por turno y medio de pago. [Cierre diario de Cloudbeds](https://myfrontdesk.cloudbeds.com/hc/en-us/articles/31030047512347-Night-Audit-in-Cloudbeds-PMS-Overview-and-Key-Features) |
| 3 | Aseo y mantenimiento | Asignar habitaciones a empleados en turno, registrar inicio, fin e inspección, reportar incidencias y bloquear habitaciones fuera de servicio. Preparar la cola con salidas próximas y carga de trabajo. [Tareas de habitaciones en Oracle OPERA Cloud](https://docs.oracle.com/en/industries/hospitality/opera-cloud/26.2/ocsuh/t_tasksheets_managing_task_sheets.htm) |
| 4 | Inventario y dirección | Registrar compras, consumos y ajustes con responsable, avisar por mínimos y medir ocupación, ingresos y disponibilidad con datos conciliados. |
| 5 | Publicación e integraciones | Conectar reservas directas y canales a la disponibilidad central, verificar las integraciones de registro y facturación que correspondan y aplicar permisos por operación. Probar restauración de respaldos y el recorrido completo con datos ficticios antes de incorporar datos reales. |
