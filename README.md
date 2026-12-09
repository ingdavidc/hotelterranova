# Hotel Terranova

Aplicación React y Vite con el sitio público del hotel y un panel de demostración para recepción, habitaciones y aseo, inventario y gestión de contenidos. Los datos operativos viven en la memoria del navegador y se reinician al recargar. Utiliza datos ficticios.

## Ejecutar y verificar

```sh
npm ci
npm run dev
npm test
npm run lint
npm run build
```

Abre `/admin` y elige un perfil de demostración. En **Estadías y salidas**, usa una habitación ocupada de la demo y registra en el mismo carrito un producto pagado y otro pendiente. Comprueba que ambos aparezcan en la liquidación y que se descuente el stock de los dos. **Caja del día** muestra el primer importe como cobrado. La liquidación muestra el segundo como saldo. Si una línea excede las existencias o cambia su precio, el lote se rechaza y el carrito queda disponible para corregirlo.

La demo cobra todo el hospedaje al ingreso. La salida liquida únicamente los consumos pendientes, guarda el método y la referencia cuando aplica y deja la habitación pendiente de aseo. El tablero calcula los ingresos por día en la zona horaria de Bogotá.

## Perfiles y módulos

| Perfil | Funciones en el hotel | Módulos del panel |
| --- | --- | --- |
| Administración | Supervisar ocupación e ingresos, configurar habitaciones, controlar inventario y gestionar el sitio web. | Tablero, Habitaciones, Inventario, Gestor web y acceso a todos los módulos operativos. |
| Recepción | Registrar ingresos, verificar habitaciones listas, atender al huésped durante la estadía, registrar consumos, emitir comprobantes y liquidar salidas. | Llegadas, Estadías y salidas, Disponibilidad de solo lectura y Caja del día. |
| Personal de aseo | Priorizar habitaciones sucias, coordinar el acceso a las ocupadas con recepción y actualizar el estado de limpieza. | Aseo pendiente y Estado de habitaciones. Ambas vistas muestran número, categoría, ocupación y limpieza. |

Para comprobar el cambio de turno, registra una salida con Recepción. En **Personal de aseo**, la habitación libre aparece en **Aseo pendiente**. Márcala limpia y vuelve a **Recepción → Disponibilidad**. La habitación mostrará **Lista para ingreso** y podrá seleccionarse en **Llegadas**.

La preferencia de perfil se conserva en la pestaña. Los enlaces y las rutas del panel se ajustan al perfil seleccionado. Las cuentas de usuario y los permisos en servidor forman parte de la siguiente fase.

## Auditoría funcional

| Área | Estado y brecha principal |
| --- | --- |
| Recepción | Registro de ingresos, salidas, acompañantes, objetos entregados y comprobantes. Falta conservar el historial de estadías y ordenar las llegadas y salidas por fecha. |
| Caja | El hospedaje se registra al ingreso, los consumos se cobran al guardar o al cerrar y el tablero informa la jornada de Bogotá. Faltan anticipos, pagos divididos, reversos y cierre por turno. |
| Habitaciones y aseo | Estados de ocupación, aseo y mantenimiento, con bloqueo de ingreso para habitaciones sucias. El selector manual de ocupación aún puede eludir el flujo de recepción. Faltan tareas de aseo con responsable y tiempos. |
| Inventario | Catálogo de productos y servicios, ajustes manuales de stock y descuento validado en el carrito. Faltan un historial de movimientos y trazabilidad de compras, pérdidas y devoluciones. |
| Sitio y reservas | Catálogo público, galería y CMS de demostración. La barra de disponibilidad es visual y todavía carece de flujo de solicitud o confirmación de reserva. |
| Datos y acceso | Estado en memoria y tres perfiles de demostración con módulos y rutas asignados. Faltan autenticación, permisos en servidor, almacenamiento, auditoría y copias recuperables. |
| Diseño y entrega | Navegación adaptable, diálogos con teclado, carga diferida del panel, comprobación estática y pruebas unitarias. Falta integrar estas verificaciones en CI y automatizar el recorrido de navegador. |

## Próximas entregas

1. **Datos y acceso por rol.** Incorporar un backend transaccional con migraciones, sesiones y permisos separados para Administración, Recepción y Personal de aseo. Comprobar que los datos de prueba sobrevivan a una recarga, que cada perfil solo opere dentro de sus funciones y que sea posible restaurar un respaldo.
2. **Reservas y disponibilidad.** Unificar categorías, habitaciones físicas y tarifas. Crear calendario, solicitudes web, confirmación y cancelación. Verificar que dos solicitudes simultáneas contra la última unidad produzcan una sola confirmación.
3. **Caja y estadías.** Crear folios con cargos y cobros separados, anticipos, cobros divididos, reversos auditados, cierres por turno y exportación. Verificar que cada cierre concilie el saldo de estadías con los totales por medio de pago.
4. **Aseo, mantenimiento e inventario.** Dar prioridad a las salidas de hoy y a las llegadas próximas. Registrar responsable, hora y cambios de estado. Mantener un historial de entradas, salidas y ajustes de inventario con motivo y operador.
5. **Venta directa y control de calidad.** Publicar disponibilidad cuando el calendario sea confiable, ajustar la confirmación al huésped y medir las conversiones. Incorporar CI, pruebas de navegador, métricas de errores y validación de las integraciones requeridas antes de operar con clientes.
