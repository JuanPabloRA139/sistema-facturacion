# Sistema de facturación y servicios

## Iniciar el sistema

Descarga o clona el proyecto. En Windows, ejecuta `INICIAR.cmd`. También puedes iniciar el panel con `python -B servidor.py --abrir` desde la carpeta del proyecto con Python 3.10 o posterior. La ventana de inicio muestra las claves temporales. Los datos de práctica se guardan en SQLite, en `datos-locales/`.

## Emitir la primera factura

1. Entra como operador y selecciona el cliente de muestra.
2. Agrega una unidad del primer servicio. En una base nueva, el subtotal es $105.00 y el total es $117.60.
3. Confirma la factura y abre su folio. Registra un pago de $50.00 con la referencia `PAGO-01`. El saldo debe quedar en $67.60. Si repites el pago con la misma referencia e importe, el saldo se conserva.

En el ejemplo, el IVA es $16.80 y el ISR retenido es $4.20. El resumen, el listado de **Facturas y pagos** y el comprobante muestran el ISR. El listado y el comprobante usan el importe guardado al emitir la factura.

Las tarifas, las tasas y los datos son de práctica. La validación del RFC comprueba su formato y fecha. Consulta [el recorrido por la consola de AWS](docs/recorrido-consola-aws.md) para localizar los recursos y las tablas PostgreSQL del proyecto.

## Cambios de esta versión

### Versión 1.3 · 2 de diciembre de 2026

- **Clientes:** cada cliente se puede editar, desactivar o eliminar desde su fila. Un cliente con facturas no se elimina: se desactiva, conserva su historial y deja de aparecer al facturar. El listado tiene buscador.
- **Nueva factura:** un buscador filtra los clientes activos por nombre o RFC.
- **Facturas y pagos:** el listado se filtra por cliente o folio, estado y rango de fechas, y se descarga en CSV. El comprobante muestra los pagos registrados con fecha y referencia, permite cancelar la factura (administrador, si no tiene pagos) e imprimirla o guardarla en PDF.
- **Catálogo:** el administrador agrega servicios y características, y programa el IVA y la retención de ISR desde una fecha de hoy en adelante. Las facturas ya emitidas conservan sus tasas. Las tasas por defecto siguen en 16 % de IVA y 4 % de ISR.
- **Reportes:** historial de cierres generados. Saldos, auditoría y cierres se descargan en CSV. La auditoría registra los cambios de tasas.
- **Mensajes:** cada operación confirma qué se hizo, por ejemplo «Factura 8 emitida a Restaurante El Fogón por $117.60 MXN (incluye IVA de $16.80 y retención de ISR de $4.20)». En AWS los errores de la base de datos se traducen a mensajes claros.
- **Apariencia:** el panel usa una paleta azul.
- **Base de datos:** las tablas viven en sus scripts de esquema y los procedimientos almacenados en `04_procedimientos.sql` y `06_operaciones.sql`. El administrador de usuarios sigue fuera del panel: las altas y los roles se gestionan con `infra/` por seguridad.

### Versión 1.2

- **Clientes:** la pantalla muestra el listado de clientes guardados y cuántos hay. El alta acepta solo el nombre, solo el RFC o ambos; el RFC se valida si se captura. Cada cuenta que factura recibe clientes ficticios de ejemplo.
- **Catálogo:** las características se pueden asignar y también quitar. Una tabla muestra cada servicio con su precio y sus características, y al agregar un concepto a una factura se indica qué incluye el servicio.
- **Facturas y pagos:** el listado muestra cliente, subtotal, IVA, ISR retenido, total, saldo pendiente y estado. El comprobante presenta los conceptos y los importes en tablas y permite pasar directo a registrar un pago.
- **Reportes:** cada consulta explica qué muestra. Saldos incluye el cliente y un resumen de lo pendiente; la auditoría describe el movimiento, sobre qué factura o servicio y la hora local; el cierre indica el periodo y el importe neto.

Al actualizar una pila existente con `infra/desplegar.sh`, la inicialización conserva los datos: permite clientes sin nombre o sin RFC, agrega los procedimientos `consultar_panel` y `quitar_caracteristicas` y siembra los clientes de ejemplo una sola vez por cuenta. La versión 1.3 agrega las columnas `clientes.activo`, `pagos.registrado` y `cierres.generado`, y los procedimientos `editar_cliente`, `cambiar_estado_cliente`, `eliminar_cliente`, `crear_servicio`, `crear_caracteristica`, `listar_cierres` y `registrar_tasas`. La versión local migra su base SQLite automáticamente al iniciar.

## Consultar las bases con DataGrip

Las bases de RDS son privadas. Para consultarlas, la pila incluye un bastión de administración: una EC2 mínima con IP fija a la que DataGrip se conecta por SSH con la llave `labsuser.pem` del laboratorio. Desde ahí solo puede llegar al puerto 5432 de las dos bases. Las consultas usan el usuario `consulta_lectura`, que solo puede leer.

```bash
bash infra/bastion.sh encender   # Enciende bases y bastión, y muestra los datos de conexión
bash infra/bastion.sh clave      # Contraseña de consulta_lectura
bash infra/bastion.sh apagar     # Apaga el bastión (apagar-todo también apaga las bases)
```

La configuración paso a paso de DataGrip, incluida DynamoDB, está en [docs/datagrip.md](docs/datagrip.md). Al desplegar, `LLAVE_BASTION=nombre` usa otro par de llaves en lugar de `vockey`, y `ORIGEN_SSH=203.0.113.7/32` limita el SSH a una sola IP.

## Reparto del equipo

| Integrante | Responsabilidad | Qué puede mostrar |
|---|---|---|
| Dahi | Interfaz del operador | Preparar el borrador, revisar los conceptos y volver desde la confirmación. |
| Juan Pablo | Backend | Seguir el alta de un cliente y comprobar qué pasa si cambia el total al emitir. |
| Mauricio | Base de datos | Seguir un folio y verificar que cancelar la misma factura dos veces produce una sola reversión. |
| Martín | Pruebas y despliegue | Reproducir el recorrido de una factura y medir la consulta de un comprobante. |

Cada integrante parte de `main`, registra su cambio con su cuenta y abre una solicitud de revisión con la prueba que realizó.

## Pruebas

Desde la carpeta del proyecto:

```console
python -B -m unittest discover -s tests -v
node --test tests/panel.test.cjs tests/rfc.test.cjs
```

Los archivos de `database/` incluyen el esquema local y los procedimientos de PostgreSQL. En Windows, `PROBAR-FACTURACION.cmd` prepara PostgreSQL embebido y ejecuta el recorrido transaccional. Para comprobar también el directorio y los permisos efectivos, ejecuta en PowerShell desde la raíz del proyecto:

```powershell
$motor = Join-Path $env:LOCALAPPDATA 'FacturacionServicios/pruebas-pg-0.5.10'
$node = Join-Path $motor 'node_modules/.bin/node.cmd'
& $node tests/probar-directorio.cjs $motor
& $node tests/probar-permisos.cjs $motor
& $node tests/probar-saldos.cjs $motor
```

Para ejecutar también las pruebas HTTP locales en PowerShell, usa `$env:PRUEBA_CON_RED='1'` antes de invocar unittest. El recorrido visual reproducible usa una API en memoria y acepta la ruta al ejecutable de Edge o Chrome mediante `node tests/probar-panel.cjs "RUTA_AL_NAVEGADOR"`.

## Entrega y evidencias

- [Modelo de datos, contexto C4 y arquitectura en AWS](docs/arquitectura.md)
- [Contrato de las diecinueve operaciones de la API](docs/openapi.json)
- [Despliegue y operación en AWS Academy](docs/conexion-aws.md)
- [Permisos de las funciones y credenciales de presentación](docs/seguridad-despliegue.md)
- [Evidencia funcional del 21 de noviembre en AWS](docs/evidencias/verificacion-aws.md)
- [Auditoría funcional del 27 de noviembre y cambios de esta candidata](docs/auditoria-funcional-2026-11-27.pdf)

Para comprobar la paginación desde el panel, entra en Reportes, abre la cartera de saldos y utiliza Siguiente cuando queden folios. La API documenta también el modo de consulta anterior para mantener compatibilidad con los clientes existentes. La primera ejecución local de esta candidata separa el motivo de las cancelaciones antiguas de la bitácora mostrada en el panel; al trabajar con datos que deban conservarse, respáldalos antes de actualizar.
