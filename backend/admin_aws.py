"""Inicialización privada. Esta Lambda carece de ruta HTTP."""
import json
import os
from contextlib import closing
from pathlib import Path
from uuid import UUID
import boto3
from backend.rds import conectar
from backend.identidades import guardar_rol

SCRIPTS = ["01_catalogo","02_catalogo_base","02_datos_catalogo","03_facturacion","04_procedimientos","06_operaciones","08_auditoria"]
SQL_DIR = Path(__file__).resolve().parents[1] / "database"


def usuario_lectura(cur):
    """Cuenta para consultas de administración desde DataGrip, a través del bastión.
    Solo puede leer tablas: no ejecuta procedimientos ni modifica datos."""
    secreto = os.environ.get("CONSULTA_SECRET")
    if not secreto:
        return
    clave = json.loads(boto3.client("secretsmanager").get_secret_value(SecretId=secreto)["SecretString"])["password"]
    cur.execute("SELECT 1 FROM pg_roles WHERE rolname='consulta_lectura'")
    if not cur.fetchone():
        cur.execute("CREATE ROLE consulta_lectura LOGIN CONNECTION LIMIT 5")
    cur.execute("SELECT quote_literal(%s::text)", (clave,))
    cur.execute("ALTER ROLE consulta_lectura PASSWORD " + cur.fetchone()[0])
    cur.execute("ALTER ROLE consulta_lectura SET default_transaction_read_only = on")
    cur.execute("ALTER ROLE consulta_lectura SET statement_timeout = '60s'")
    cur.execute("GRANT USAGE ON SCHEMA public TO consulta_lectura")
    cur.execute("GRANT SELECT ON ALL TABLES IN SCHEMA public TO consulta_lectura")


def autorizar(db, cur, usuario, rol):
    if rol not in ("administrador", "operador", "auditor"):
        raise ValueError("Rol desconocido")
    cur.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))", (usuario,))
    guardar_rol(cur, usuario, rol)
    # Clientes ficticios de práctica para las cuentas que facturan. Solo la primera vez.
    cur.execute("SELECT sembrar_clientes_muestra(%s)", (usuario,))
    with closing(conectar("IDENTITY_MASTER_SECRET", identidad=True)) as identidad:
        with closing(identidad.cursor()) as destino:
            guardar_rol(destino, usuario, rol)
        identidad.commit()
    db.commit()
    return {"autorizado": True}


def inicializar_directorio(origen):
    with closing(conectar("IDENTITY_MASTER_SECRET", identidad=True)) as identidad, closing(identidad.cursor()) as cur:
        cur.execute((SQL_DIR / "09_identidades.sql").read_text(encoding="utf-8-sig"))
        cur.execute("SELECT 1 FROM pg_roles WHERE rolname='identidad_lectura'")
        if not cur.fetchone():
            cur.execute("CREATE ROLE identidad_lectura LOGIN")
        secreto = boto3.client("secretsmanager").get_secret_value(SecretId=os.environ["IDENTITY_SECRET"])
        cur.execute("SELECT quote_literal(%s::text)", (json.loads(secreto["SecretString"])["password"],))
        cur.execute("ALTER ROLE identidad_lectura PASSWORD " + cur.fetchone()[0])
        cur.execute("GRANT USAGE ON SCHEMA public TO identidad_lectura")
        cur.execute("GRANT SELECT ON usuarios_roles TO identidad_lectura")
        usuario_lectura(cur)
        cur.execute("""INSERT INTO migraciones VALUES ('directorio_inicial')
                       ON CONFLICT DO NOTHING RETURNING nombre""")
        if cur.fetchone():
            origen.execute("SELECT usuario_id,rol FROM usuarios_roles")
            for usuario, rol in origen.fetchall():
                cur.execute("""INSERT INTO usuarios_roles VALUES (%s,%s)
                               ON CONFLICT (usuario_id) DO NOTHING""", (usuario, rol))
        identidad.commit()


def handler(event, context):
    with closing(conectar("MASTER_SECRET")) as db, closing(db.cursor()) as cur:
        if event.get("accion") == "autorizar":
            return autorizar(db, cur, str(UUID(event["sub"])), event["rol"])
        if event.get("accion")!="inicializar":
            raise ValueError("Operación desconocida")
        # Los scripts también se pueden ejecutar por separado. En un despliegue
        # se confirma todo junto: esquema, propietarios y permisos de la API.
        for nombre in SCRIPTS:
            sql = (SQL_DIR / (nombre + ".sql")).read_text(encoding="utf-8-sig").strip()
            if not (sql.startswith("BEGIN;") and sql.endswith("COMMIT;")):
                raise ValueError("El script de esquema debe declarar su transacción")
            cur.execute(sql.removeprefix("BEGIN;").removesuffix("COMMIT;"))
        cur.execute("SELECT 1 FROM pg_roles WHERE rolname='facturacion_app'")
        if not cur.fetchone(): cur.execute("CREATE ROLE facturacion_app LOGIN")
        secreto=json.loads(boto3.client("secretsmanager").get_secret_value(SecretId=os.environ["DB_SECRET"])["SecretString"])
        cur.execute("SELECT quote_literal(%s::text)",(secreto["password"],))
        literal=cur.fetchone()[0]
        cur.execute("ALTER ROLE facturacion_app PASSWORD "+literal)
        cur.execute((SQL_DIR / "10_permisos_runtime.sql").read_text(encoding="utf-8-sig"))
        usuario_lectura(cur)
        cur.execute("""SELECT (SELECT count(*) FROM servicios), (SELECT count(*) FROM caracteristicas),
                       (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
                        WHERE n.nspname='public' AND p.prokind='p')""")
        servicios, caracteristicas, procedimientos = cur.fetchone()
        db.commit()
        inicializar_directorio(cur)
        return {"directorio":"aplicado","esquema":"aplicado","servicios":servicios,"caracteristicas":caracteristicas,
                "procedimientos":procedimientos}
