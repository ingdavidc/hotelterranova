# Hotel Terranova

Aplicación React y Vite con el sitio público del hotel y un panel de demostración para recepción, habitaciones y aseo, inventario y gestión de contenidos. Los datos operativos viven en la memoria del navegador y se reinician al recargar. Utiliza datos ficticios.

## Ejecutar y verificar

```sh
npm ci
npm run dev
node --test src/admin/*.test.js
npm run lint
npm run build
```

Abre `/admin/reception` para probar el panel. Usa una habitación ocupada de la demo y registra en el mismo carrito un producto pagado y otro pendiente. Comprueba que ambos aparezcan en la liquidación, que se descuente el stock de los dos y que el tablero muestre el primer importe como cobrado y el segundo como saldo. Si una línea excede las existencias o cambia su precio, el lote se rechaza y el carrito queda disponible para corregirlo.

La demo cobra todo el hospedaje al ingreso. La salida liquida únicamente los consumos pendientes, guarda el método y la referencia cuando aplica y deja la habitación pendiente de aseo. El tablero calcula los ingresos por día en la zona horaria de Bogotá.
