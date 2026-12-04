BEGIN;
CREATE TABLE IF NOT EXISTS usuarios_roles (
    usuario_id text PRIMARY KEY,
    rol text NOT NULL CHECK (rol IN ('operador','administrador','auditor'))
);
CREATE TABLE IF NOT EXISTS clientes (
    cliente_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    responsable text NOT NULL REFERENCES usuarios_roles,
    nombre text,
    rfc varchar(13),
    UNIQUE (responsable,rfc),
    CONSTRAINT clientes_nombre_o_rfc CHECK (nombre IS NOT NULL OR rfc IS NOT NULL)
);
-- Las pilas anteriores exigían nombre y RFC. Desde esta versión basta uno de los dos.
ALTER TABLE clientes ALTER COLUMN nombre DROP NOT NULL;
ALTER TABLE clientes ALTER COLUMN rfc DROP NOT NULL;
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                   WHERE conrelid='clientes'::regclass AND conname='clientes_nombre_o_rfc') THEN
        ALTER TABLE clientes ADD CONSTRAINT clientes_nombre_o_rfc CHECK (nombre IS NOT NULL OR rfc IS NOT NULL);
    END IF;
END $$;
-- Sin RFC, el nombre identifica al cliente dentro de la cartera de su responsable.
CREATE UNIQUE INDEX IF NOT EXISTS clientes_nombre_sin_rfc ON clientes(responsable,lower(nombre)) WHERE rfc IS NULL;
CREATE TABLE IF NOT EXISTS impuestos_historico (
    desde date PRIMARY KEY,
    iva numeric(5,4) NOT NULL CHECK (iva BETWEEN 0 AND 1),
    retencion numeric(5,4) NOT NULL CHECK (retencion BETWEEN 0 AND 1)
);
INSERT INTO impuestos_historico VALUES ('2000-01-01',0.16,0.04) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS series_factura (
    serie text PRIMARY KEY,
    ultimo bigint NOT NULL CHECK (ultimo >= 0)
);
INSERT INTO series_factura VALUES ('A',0) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS facturas (
    folio bigint PRIMARY KEY,
    usuario_id text NOT NULL REFERENCES usuarios_roles,
    cliente_id bigint NOT NULL REFERENCES clientes,
    clave uuid NOT NULL,
    conceptos_solicitados jsonb NOT NULL,
    fecha date NOT NULL DEFAULT CURRENT_DATE,
    vence date NOT NULL DEFAULT (CURRENT_DATE+30),
    estado text NOT NULL DEFAULT 'emitida' CHECK (estado IN ('emitida','parcial','pagada','cancelada')),
    subtotal numeric(16,2) NOT NULL,
    descuento numeric(16,2) NOT NULL,
    iva numeric(16,2) NOT NULL,
    retencion numeric(16,2) NOT NULL,
    total numeric(16,2) NOT NULL,
    UNIQUE (usuario_id,clave)
);
CREATE TABLE IF NOT EXISTS detalle_factura (
    folio bigint REFERENCES facturas,
    renglon integer NOT NULL,
    servicio_id integer NOT NULL REFERENCES servicios,
    descripcion text NOT NULL,
    precio numeric(12,2) NOT NULL,
    cantidad integer NOT NULL CHECK (cantidad BETWEEN 1 AND 999),
    PRIMARY KEY (folio,renglon)
);
CREATE TABLE IF NOT EXISTS pagos (
    pago_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    folio bigint NOT NULL REFERENCES facturas,
    referencia text NOT NULL,
    importe numeric(16,2) NOT NULL CHECK (importe>0),
    UNIQUE (folio,referencia)
);

-- Tablas de operaciones (antes en 06_operaciones.sql, que ahora contiene solo
-- procedimientos, funciones y disparadores).
CREATE TABLE IF NOT EXISTS reversiones (
    folio bigint PRIMARY KEY REFERENCES facturas,
    fecha date NOT NULL DEFAULT CURRENT_DATE,
    actor text NOT NULL REFERENCES usuarios_roles,
    motivo text NOT NULL,
    importe numeric(16,2) NOT NULL CHECK (importe <= 0)
);
CREATE TABLE IF NOT EXISTS cierres (
    inicio date NOT NULL, fin date NOT NULL, neto numeric(18,2) NOT NULL,
    actor text NOT NULL REFERENCES usuarios_roles, PRIMARY KEY (inicio,fin)
);
CREATE TABLE IF NOT EXISTS auditoria_tarifas (
    evento bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    servicio_id integer NOT NULL REFERENCES servicios,
    actor text NOT NULL REFERENCES usuarios_roles,
    creado timestamptz NOT NULL DEFAULT now(),
    anterior numeric(12,2) NOT NULL, nuevo numeric(12,2) NOT NULL
);
CREATE INDEX IF NOT EXISTS facturas_usuario_folio ON facturas(usuario_id,folio);
CREATE INDEX IF NOT EXISTS facturas_fecha ON facturas(fecha);
CREATE INDEX IF NOT EXISTS reversiones_fecha ON reversiones(fecha);
CREATE INDEX IF NOT EXISTS saldos_vencimiento ON facturas(vence,folio) WHERE estado IN ('emitida','parcial');


-- Clientes desactivados: conservan su historial, pero ya no se pueden facturar.
ALTER TABLE clientes ADD COLUMN IF NOT EXISTS activo boolean NOT NULL DEFAULT true;
-- Momento de registro de pagos y cierres. Los anteriores a esta versión quedan sin fecha.
ALTER TABLE pagos ADD COLUMN IF NOT EXISTS registrado timestamptz;
ALTER TABLE pagos ALTER COLUMN registrado SET DEFAULT now();
ALTER TABLE cierres ADD COLUMN IF NOT EXISTS generado timestamptz;
ALTER TABLE cierres ALTER COLUMN generado SET DEFAULT now();

-- Clientes ficticios de práctica. Cada cuenta que factura recibe una sola vez uno
-- de tres grupos, en orden de alta, para que el administrador no vea nombres
-- repetidos. Mantener en sincronía con CLIENTES_MUESTRA en backend/local.py.
CREATE TABLE IF NOT EXISTS clientes_muestra (
    usuario_id text PRIMARY KEY REFERENCES usuarios_roles,
    grupo integer NOT NULL CHECK (grupo BETWEEN 0 AND 2)
);
CREATE OR REPLACE FUNCTION sembrar_clientes_muestra(p_usuario text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE asignado integer;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM usuarios_roles
                   WHERE usuario_id=p_usuario AND rol IN ('administrador','operador')) THEN
        RETURN;
    END IF;
    PERFORM pg_advisory_xact_lock(19041, 2);
    IF EXISTS (SELECT 1 FROM clientes_muestra WHERE usuario_id=p_usuario) THEN RETURN; END IF;
    SELECT count(*) % 3 INTO asignado FROM clientes_muestra;
    INSERT INTO clientes_muestra VALUES (p_usuario, asignado);
    INSERT INTO clientes(responsable,nombre,rfc)
    SELECT p_usuario, m.nombre, m.rfc FROM (VALUES
        (0,'Papelería Los Pinos','PLP150312AB1'),(0,'Taller Mecánico Hernández','TMH180725QX4'),
        (0,'Clínica Dental Sonrisa Plena','CDS200110KJ7'),(0,'Restaurante El Fogón','REF170905LM2'),
        (0,'María Fernanda López Ruiz','LORM850614HG3'),(0,'Constructora Valle Alto','CVA120228RT9'),
        (0,'Farmacia San Rafael','FSR160101TK0'),(0,'Venta de mostrador',NULL),
        (1,'Distribuidora del Norte','DNO190430PX5'),(1,'Agencia de Viajes Horizonte','AVH210707WD3'),
        (1,'Jorge Alberto Castillo Pérez','CAPJ790321NB8'),(1,'Despacho Contable Ríos','DCR140918UV6'),
        (1,'Panadería La Espiga','PLE110503GH2'),(1,'Gimnasio Fuerza Total','GFT220815MN4'),
        (1,'Ana Sofía Martínez Gómez','MAGA920227SD1'),(1,'Cliente eventual',NULL),
        (2,'Ferretería El Tornillo','FET130622BC7'),(2,'Laboratorio de Análisis Vida','LAV180114EF3'),
        (2,'Luis Enrique Ramírez Soto','RASL880909JK5'),(2,'Escuela de Idiomas Global','EIG100830LP8'),
        (2,'Hotel Mirador del Lago','HML160417QR2'),(2,'Transportes Rápidos del Bajío','TRB190226ST9'),
        (2,'Carolina Jiménez Vargas','JIVC950712WX4'),(2,'Público en general (mostrador)',NULL)
    ) AS m(grupo,nombre,rfc)
    WHERE m.grupo=asignado
    ON CONFLICT DO NOTHING;
END $$;
DO $$
DECLARE cuenta text;
BEGIN
    FOR cuenta IN SELECT usuario_id FROM usuarios_roles WHERE rol IN ('administrador','operador')
                  ORDER BY rol='administrador' DESC, usuario_id LOOP
        PERFORM sembrar_clientes_muestra(cuenta);
    END LOOP;
END $$;
COMMIT;
