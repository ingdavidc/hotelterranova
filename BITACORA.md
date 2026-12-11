# Bitácora técnica de Corporativo Hotel Terranova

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
