# Cómo enseñar el sistema desde la consola de AWS

Selecciona **Estados Unidos (Norte de Virginia), us-east-1**. La pila se llama **facturacion-servicios-lab**. CloudFormation creó los recursos a partir de una plantilla. Puedes inspeccionar cada recurso en su propia consola y explicar qué ocurre cuando alguien emite o cobra una factura.

## Abrir el sistema y mostrar el ISR

1. En **CloudFormation → Pilas → facturacion-servicios-lab → Salidas**, localiza `Url`, `Database` e `IdentityDatabase`. Las dos últimas salidas identifican las dos instancias PostgreSQL del proyecto.
2. En **RDS → Bases de datos**, comprueba que esas dos instancias figuren como **Disponible** antes de probar operaciones de la aplicación.
3. Abre `Url` e inicia sesión con Cognito. En la versión con este cambio, **Facturas y pagos** muestra la columna **ISR retenido**. Pulsa **Ver** en una factura y compara el importe del listado con el del comprobante.
4. En el folio histórico 5, una unidad de $105.00 tuvo $16.80 de IVA y $4.20 de ISR retenido en el ejercicio. El total fue $117.60. Puedes comprobar los importes abriendo el comprobante. Los abonos posteriores afectan al saldo.

## Ver las tablas PostgreSQL desde AWS

1. Abre **RDS → Bases de datos** y selecciona la instancia identificada por `Database`. En sus opciones de conexión, busca **CloudShell** y el comando de conexión con **psql**. En **Conectividad y seguridad** puedes ver el endpoint y el puerto 5432.
2. La instancia es privada. Usa una sesión autorizada que alcance la VPC de la pila. Si la consola pide elegir un entorno CloudShell VPC, en **CloudFormation → Recursos** están los identificadores físicos de `Vpc`, `SubnetA` y `AppGroup`. El acceso depende de los permisos del Learner Lab. El editor SQL de Aurora requiere Data API y un clúster Aurora.
3. En el comando que muestra AWS, usa la base **facturacion**, el usuario autorizado **facturacion_app** y la conexión TLS con verificación del certificado regional. En **Secrets Manager**, el recurso `AppSecret` de la pila corresponde a esa cuenta. Introduce la contraseña en el prompt privado cuando la solicite psql.
4. Cuando veas el prompt de PostgreSQL, ejecuta estas consultas de lectura:

```sql
SELECT current_database();
SELECT tablename
FROM pg_catalog.pg_tables
WHERE schemaname = 'public'
ORDER BY tablename;
```

En **facturacion** aparecen 14 tablas del proyecto. Las siguientes consultas muestran el número de clientes y los importes de los últimos diez folios. El acceso a la columna de retención con el usuario de aplicación requiere que se haya aplicado el permiso incluido en esta versión.

```sql
SELECT count(cliente_id) AS clientes_guardados FROM public.clientes;
SELECT folio, fecha, retencion AS isr_retenido, total, estado
FROM public.facturas ORDER BY folio DESC LIMIT 10;
```

5. Para enseñar la segunda base, abre **la otra instancia**, identificada por `IdentityDatabase`. Conéctate a su propio endpoint con la base **identidades** y el usuario de lectura **identidad_lectura** (`IdentityAppSecret`). Repite la consulta a `pg_catalog.pg_tables`. Encontrarás **usuarios_roles** y **migraciones**. Para salir de psql, escribe `\q`.

## Encontrar los demás recursos

| Qué quieres mostrar | Dónde entrar y qué señalar |
|---|---|
| Las tres Lambdas | **CloudFormation → Recursos**. Abre el ID físico de **Web**, **Api** o **Admin**. En **Lambda → Código** puedes ver el punto de entrada o handler. Web entrega el panel, Api procesa las operaciones y Admin inicializa las bases y gestiona asignaciones de rol. |
| Las rutas HTTPS | Localiza **Http** en la pila y abre la API en **API Gateway → Rutas**. Los GET entregan el panel y sus archivos. El POST a `/api/{accion}` pasa por el autorizador JWT. |
| Los usuarios que inician sesión | Copia **UserPool** de Salidas. Ve a **Cognito → Grupos de usuarios → tu grupo → Usuarios**. Ahí está la cuenta. El rol de la aplicación se consulta en la base de identidades. |
| La auditoría funcional | Copia **AuditTable** de Salidas. Abre **DynamoDB → Tablas → esa tabla → Explorar elementos**. Para leer los eventos recientes puedes consultar el índice `historial` con `listado = recientes`. |
| Los registros técnicos | **Lambda → función Api → Monitorización → Ver registros en CloudWatch**. Elige un flujo reciente para ver cuándo se ejecutó la función y si reportó errores. |
| El paquete de la aplicación | En **CloudFormation → Parámetros**, copia **ArtifactBucket** y **ArtifactKey**. Abre ese bucket en **S3** y localiza el objeto ZIP indicado. |
| La red y los permisos | En **CloudFormation → Recursos** busca **Vpc**, **AppGroup** y **DBGroup**. En las reglas de entrada de DBGroup verás el puerto 5432 desde AppGroup. En **Lambda → Configuración → Permisos** aparece el rol de ejecución usado por cada función. |
| Las credenciales de conexión | Desde **CloudFormation → Recursos**, localiza **AppSecret**, **IdentityAppSecret**, **MasterSecret** e **IdentityMasterSecret**. Para la exposición basta con enseñar los nombres y el uso de cada secreto. |

Al terminar la demostración, detén las dos instancias del proyecto en RDS, espera a que ambas indiquen **Detención temporal / stopped** y después pulsa **End Lab**.

## Aplicar esta versión en la pila existente

Estos pasos corresponden al despliegue. Para una presentación de la versión ya instalada basta el recorrido de consulta anterior.

1. En **CloudFormation → facturacion-servicios-lab → Recursos**, identifica las dos RDS que conservarás. Programa la actualización con la base disponible. El script de despliegue del proyecto arranca las dos RDS si las encuentra detenidas.
2. Antes de publicar el nuevo backend, conéctate a **facturacion** como propietario autorizado y ejecuta `GRANT SELECT (retencion) ON public.facturas TO facturacion_app;`. El permiso también está incorporado en el SQL de inicialización. Adelantar este paso permite que el historial funcione durante el cambio de versión.
3. En **CloudShell de us-east-1**, sube el archivo fuente `Facturacion-ISR.zip` con **Acciones → Cargar archivo**. Usa el entorno habitual de despliegue con acceso a S3, a las dependencias y al certificado de RDS. Extrae el ZIP en una carpeta nueva y ejecuta:

```bash
directorio=$(mktemp -d)
unzip -q Facturacion-ISR.zip -d "$directorio"
cd "$directorio/entrega-isr"
bash infra/desplegar.sh
```

4. El script construye el paquete de Lambda y actualiza **facturacion-servicios-lab** en us-east-1. En **CloudFormation → Eventos**, verifica **UPDATE_COMPLETE** y espera a que el script confirme la inicialización. Abre el panel desde **Salidas → Url** y comprueba el mismo folio en el historial y en el comprobante. El importe de ISR debe coincidir.

## Referencias de AWS

- [Opciones de conexión desde la consola de RDS y CloudShell](https://aws.amazon.com/es/about-aws/whats-new/2026/02/amazon-rds-provides-enhanced-console-experience/)
- [Conexión a PostgreSQL en RDS](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_ConnectToPostgreSQLInstance.html)
- [Selección de VPC, subred y grupo de seguridad en CloudShell](https://docs.aws.amazon.com/cloudshell/latest/userguide/creating-vpc-environment.html)
- [Requisitos del editor de consultas de Aurora](https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/query-editor.html)
