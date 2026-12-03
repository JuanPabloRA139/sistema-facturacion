# Consultar las bases con DataGrip

Las dos bases PostgreSQL (facturación e identidades) son privadas: no tienen dirección pública y nadie puede conectarse a ellas desde Internet. Para consultarlas, el proyecto incluye un **bastión de administración**, una máquina EC2 mínima dentro de la misma red. DataGrip se conecta por SSH al bastión con la llave del laboratorio, y el bastión reenvía la conexión a la base.

```
DataGrip (tu PC) ──SSH, llave labsuser.pem──► Bastión ──PostgreSQL 5432──► Facturación / Identidades
```

El bastión está limitado a esa función:

- Solo acepta SSH con la llave; las contraseñas están desactivadas.
- Solo puede abrir conexiones al puerto 5432 de las dos bases. No reenvía a ningún otro destino y no tiene salida general a Internet.
- No tiene rol IAM y exige IMDSv2.
- Está en su propia subred. Las subredes de las bases y de las Lambdas siguen sin ruta a Internet.

Las consultas se hacen con el usuario **`consulta_lectura`**. Puede leer todas las tablas, pero no puede insertar, modificar, borrar ni ejecutar procedimientos, y cada consulta se corta a los 60 segundos. Su contraseña está en Secrets Manager.

DynamoDB no necesita el bastión: DataGrip se conecta directo con tus credenciales de AWS.

## 1. Antes de empezar

1. Inicia el laboratorio de AWS Academy.
2. En **AWS Details**, presiona **Download PEM** y guarda `labsuser.pem` en tu computadora, por ejemplo en `C:\Users\<tu usuario>\.ssh\labsuser.pem`. No lo compartas ni lo subas a ningún repositorio.
3. En CloudShell, dentro de la carpeta del proyecto, ejecuta:

   ```bash
   bash infra/bastion.sh encender
   ```

   Enciende las dos bases (si estaban apagadas) y el bastión. Tarda de 3 a 10 minutos, y al terminar muestra los datos de conexión.
4. Obtén la contraseña del usuario de lectura:

   ```bash
   bash infra/bastion.sh clave
   ```

`bash infra/bastion.sh datos` vuelve a mostrar los datos sin cambiar nada.

## 2. Conexión a Facturación

1. En DataGrip: **File → New → Data Source → PostgreSQL**.
2. Pestaña **General**:
   - **Host:** el valor de *Facturación* que mostró `bastion.sh`, que termina en `.rds.amazonaws.com`. Cópialo tal cual: el bastión solo acepta ese nombre, no una IP.
   - **Port:** `5432`
   - **Authentication:** User & Password
   - **User:** `consulta_lectura`
   - **Password:** la que mostró `bash infra/bastion.sh clave`. Marca *Save password* si quieres.
   - **Database:** `facturacion`
3. Pestaña **SSH/SSL**:
   - Marca **Use SSH tunnel** y presiona **…** para crear la configuración SSH:
     - **Host:** la IP del bastión.
     - **Port:** `22`
     - **Username:** `ec2-user`
     - **Authentication type:** Key pair
     - **Private key file:** tu `labsuser.pem`
     - **Passphrase:** vacía
   - Presiona **Test Connection** en esa ventana. La primera vez DataGrip pregunta si confías en la huella del servidor; acéptala.
   - Marca **Use SSL** y elige **Mode: require**.
4. Si aparece **Download missing driver files**, descárgalos.
5. Presiona **Test Connection** y luego **OK**.

## 3. Conexión a Identidades

Duplica la conexión anterior (clic derecho → **Duplicate**) y cambia solo:

- **Host:** el valor de *Identidades*.
- **Database:** `identidades`

Usa el mismo usuario, la misma contraseña y la misma configuración SSH.

## 4. Conexión a DynamoDB (auditoría)

1. En AWS Academy, abre **AWS Details → AWS CLI: Show** y copia el bloque completo en `C:\Users\<tu usuario>\.aws\credentials`, debajo de `[default]`. Incluye `aws_session_token`. Estas credenciales vencen al terminar la sesión del laboratorio; vuelve a copiarlas en cada sesión.
2. En DataGrip: **File → New → Data Source → Amazon DynamoDB**.
3. Configúrala con:
   - **Region:** `us-east-1`
   - **Authentication:** AWS Profile
   - **Profile:** `default`
4. El nombre de la tabla aparece en `bash infra/bastion.sh datos`. Se consulta con PartiQL:

   ```sql
   SELECT * FROM "nombre-de-la-tabla" WHERE entidad = 'FACTURA#1'
   ```

## 5. Consultas de ejemplo

En **Facturación**:

```sql
-- Facturas con su cliente, saldo pendiente y estado
SELECT f.folio, f.fecha, coalesce(c.nombre, c.rfc) AS cliente, f.subtotal, f.iva, f.retencion, f.total,
       f.total - coalesce((SELECT sum(p.importe) FROM pagos p WHERE p.folio = f.folio), 0) AS saldo,
       f.estado
FROM facturas f JOIN clientes c USING (cliente_id)
ORDER BY f.folio DESC;

-- Clientes por responsable
SELECT responsable, count(*) AS clientes FROM clientes GROUP BY responsable;

-- Servicios con sus características
SELECT s.servicio_id, s.nombre, s.precio, string_agg(ca.nombre, ', ' ORDER BY ca.nombre) AS caracteristicas
FROM servicios s
LEFT JOIN caracteristicas_servicio cs ON cs.servicio_id = s.servicio_id
LEFT JOIN caracteristicas ca ON ca.caracteristica_id = cs.caracteristica_id
GROUP BY s.servicio_id ORDER BY s.servicio_id;

-- Cierres de periodo generados
SELECT * FROM cierres ORDER BY 1;
```

En **Identidades**:

```sql
SELECT usuario_id, rol FROM usuarios_roles ORDER BY rol;
```

## 6. Al terminar

```bash
bash infra/bastion.sh apagar        # Apaga el bastión; conserva su IP y tu configuración de DataGrip
bash infra/bastion.sh apagar-todo   # Apaga también las dos bases para no generar cargos
```

El bastión apagado casi no genera costo. Cuando lo vuelvas a encender, tu configuración de DataGrip sigue funcionando porque la IP es fija.

## Problemas frecuentes

| Síntoma | Causa y solución |
|---|---|
| DataGrip no conecta por SSH | El bastión está apagado: `bash infra/bastion.sh encender`. Si desplegaste con `ORIGEN_SSH`, revisa que tu IP actual esté dentro de ese rango. |
| SSH conecta, pero PostgreSQL responde *administratively prohibited* | El *Host* de la pestaña General no es exactamente el endpoint de RDS. Cópialo de `bash infra/bastion.sh datos`. |
| *Connection refused* o tiempo agotado en el puerto 5432 | La base está apagada o encendiéndose: `bash infra/bastion.sh encender`. |
| DataGrip avisa que la huella del servidor cambió | Un despliegue nuevo reemplazó el bastión por una imagen más reciente de Amazon Linux. La IP es la misma; acepta la huella nueva. |
| *cannot execute … in a read-only transaction* o *permission denied* | Es lo esperado: `consulta_lectura` solo puede leer. Los cambios se hacen desde el panel. |
| DynamoDB pide credenciales o las rechaza | Venció la sesión del laboratorio. Vuelve a copiar el bloque de **AWS CLI: Show**. |

## Revisión de seguridad

`python3 infra/comprobar_seguridad.py` reconoce el bastión como acceso autorizado. Verifica que:

- A las bases solo entren la API y el bastión, y únicamente por el puerto 5432.
- Las bases sigan sin acceso público.
- Las subredes privadas no tengan ruta a Internet.
- El bastión solo acepte SSH, solo salga hacia PostgreSQL y no tenga rol IAM.
