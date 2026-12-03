"""Operaciones de facturación. Importes en centavos y tasas en puntos básicos."""
import json
import sqlite3
from datetime import date, timedelta
from pathlib import Path
from backend.servicios import ejecutar

ROOT = Path(__file__).resolve().parents[1]
ROLES = {"admin": "administrador", "operador": "operador", "operador2": "operador", "auditor": "auditor"}

# Clientes ficticios de práctica. Cada cuenta que factura recibe un grupo distinto
# para que el administrador no vea nombres repetidos. Mantener en sincronía con
# sembrar_clientes_muestra en database/03_facturacion.sql.
CLIENTES_MUESTRA = (
    (("Papelería Los Pinos", "PLP150312AB1"), ("Taller Mecánico Hernández", "TMH180725QX4"),
     ("Clínica Dental Sonrisa Plena", "CDS200110KJ7"), ("Restaurante El Fogón", "REF170905LM2"),
     ("María Fernanda López Ruiz", "LORM850614HG3"), ("Constructora Valle Alto", "CVA120228RT9"),
     ("Farmacia San Rafael", "FSR160101TK0"), ("Venta de mostrador", None)),
    (("Distribuidora del Norte", "DNO190430PX5"), ("Agencia de Viajes Horizonte", "AVH210707WD3"),
     ("Jorge Alberto Castillo Pérez", "CAPJ790321NB8"), ("Despacho Contable Ríos", "DCR140918UV6"),
     ("Panadería La Espiga", "PLE110503GH2"), ("Gimnasio Fuerza Total", "GFT220815MN4"),
     ("Ana Sofía Martínez Gómez", "MAGA920227SD1"), ("Cliente eventual", None)),
    (("Ferretería El Tornillo", "FET130622BC7"), ("Laboratorio de Análisis Vida", "LAV180114EF3"),
     ("Luis Enrique Ramírez Soto", "RASL880909JK5"), ("Escuela de Idiomas Global", "EIG100830LP8"),
     ("Hotel Mirador del Lago", "HML160417QR2"), ("Transportes Rápidos del Bajío", "TRB190226ST9"),
     ("Carolina Jiménez Vargas", "JIVC950712WX4"), ("Público en general (mostrador)", None)),
)
GRUPO_MUESTRA = {"admin": 0, "operador": 1, "operador2": 2}

ESQUEMA_CLIENTES = """CREATE TABLE {tabla}(id INTEGER PRIMARY KEY,nombre TEXT,rfc TEXT,
    usuario TEXT NOT NULL REFERENCES usuarios_roles, activo INTEGER NOT NULL DEFAULT 1, UNIQUE(usuario,rfc),
    CHECK(nombre IS NOT NULL OR rfc IS NOT NULL))"""

def conectar(ruta):
    db = sqlite3.connect(ruta, timeout=5)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys=ON")
    return db

def inicializar_catalogo(db):
    db.executescript((ROOT / "database/02_catalogo_base.sql").read_text(encoding="utf-8"))
    db.execute("""INSERT INTO caracteristicas(id,nombre)
                  SELECT numero,nombre FROM semilla_caracteristicas WHERE true
                  ON CONFLICT(id) DO UPDATE SET nombre=excluded.nombre
                  WHERE caracteristicas.nombre='Opción ' || excluded.id""")
    familias_anteriores = ("Consultoría", "Soporte", "Diseño", "Mantenimiento", "Capacitación")
    for numero, nombre, caracteristica in db.execute(
            "SELECT numero,nombre,caracteristica FROM semilla_servicios ORDER BY numero"):
        nueva = db.execute("""INSERT INTO servicios(id,nombre,precio) VALUES(?,?,?)
                              ON CONFLICT(id) DO NOTHING""", (numero, nombre, 10000 + numero * 500))
        if nueva.rowcount:
            db.execute("INSERT INTO caracteristicas_servicio VALUES(?,?)", (numero, caracteristica))
        else:
            familia = familias_anteriores[(numero - 1) % len(familias_anteriores)]
            anterior = f"{familia} · nivel {(numero - 1) // len(familias_anteriores) + 1}"
            db.execute("UPDATE servicios SET nombre=? WHERE id=? AND nombre=?", (nombre, numero, anterior))
    db.execute("DROP TABLE semilla_servicios")
    db.execute("DROP TABLE semilla_caracteristicas")

def migrar_clientes(db):
    """Las bases anteriores exigían nombre y RFC. SQLite solo puede relajar
    NOT NULL reconstruyendo la tabla; los identificadores se conservan."""
    columnas = {fila[1]: fila[3] for fila in db.execute("PRAGMA table_info(clientes)")}
    if not columnas or not (columnas.get("nombre") or columnas.get("rfc")):
        return
    db.commit()
    db.execute("PRAGMA foreign_keys=OFF")
    try:
        db.executescript("BEGIN;" + ESQUEMA_CLIENTES.format(tabla="clientes_nueva") + """;
            INSERT INTO clientes_nueva(id,nombre,rfc,usuario) SELECT id,nombre,rfc,usuario FROM clientes;
            DROP TABLE clientes;
            ALTER TABLE clientes_nueva RENAME TO clientes;""")
        if db.execute("PRAGMA foreign_key_check").fetchall():
            raise sqlite3.IntegrityError("La migración de clientes dejó referencias inválidas.")
        db.commit()
    except BaseException:
        db.rollback()
        raise
    finally:
        db.execute("PRAGMA foreign_keys=ON")

def sembrar_clientes(db):
    for usuario, grupo in GRUPO_MUESTRA.items():
        db.execute("INSERT OR IGNORE INTO clientes(nombre,rfc,usuario) VALUES(?,?,?)",
                   ("Cliente de muestra", "XAXX010101000", usuario))
        db.executemany("INSERT OR IGNORE INTO clientes(nombre,rfc,usuario) VALUES(?,?,?)",
                       [(nombre, rfc, usuario) for nombre, rfc in CLIENTES_MUESTRA[grupo]])

def agregar_columna(db, tabla, columna, definicion):
    if columna not in {fila[1] for fila in db.execute(f"PRAGMA table_info({tabla})")}:
        db.execute(f"ALTER TABLE {tabla} ADD COLUMN {columna} {definicion}")

def inicializar(db):
    migrar_clientes(db)
    db.executescript((ROOT / "database/local.sql").read_text(encoding="utf-8"))
    # Columnas agregadas en esta versión a bases locales creadas antes.
    agregar_columna(db, "clientes", "activo", "INTEGER NOT NULL DEFAULT 1")
    agregar_columna(db, "pagos", "registrado", "TEXT")
    inicializar_catalogo(db)
    # La versión anterior guardaba el motivo en el evento visible. Copiarlo antes
    # de limpiar ese campo conserva el texto y su vínculo con el folio y el actor.
    db.execute("""INSERT INTO motivos_cancelacion(evento,motivo)
                  SELECT id,detalle FROM auditoria WHERE accion='cancelación' AND detalle<>''
                  ON CONFLICT(evento) DO NOTHING""")
    db.execute("""UPDATE auditoria SET detalle='' WHERE accion='cancelación' AND detalle<>''
                  AND EXISTS (SELECT 1 FROM motivos_cancelacion m
                              WHERE m.evento=auditoria.id AND m.motivo=auditoria.detalle)""")
    db.executemany("INSERT OR IGNORE INTO usuarios_roles VALUES(?,?)", ROLES.items())
    db.execute("INSERT OR IGNORE INTO impuestos_historico VALUES('2000-01-01',1600,400)")
    sembrar_clientes(db)
    db.commit()

def exigir(condicion, mensaje):
    if not condicion:
        raise ValueError(mensaje)

def numero(valor, minimo=1, maximo=10**9):
    exigir(type(valor) is int and minimo <= valor <= maximo, "Número fuera de rango.")
    return valor

def texto(valor, longitud):
    exigir(isinstance(valor,str) and 0 < len(valor.strip()) <= longitud, "Texto vacío o demasiado largo.")
    return valor.strip()

def filas(db, sql, args=()):
    return [dict(fila) for fila in db.execute(sql,args)]

def evento(db,u,accion,entidad,detalle=""):
    return db.execute("INSERT INTO auditoria(usuario,accion,entidad,detalle) VALUES(?,?,?,?)",
                      (u,accion,str(entidad),detalle)).lastrowid

def visible(db, u, fid):
    f = db.execute("SELECT * FROM facturas WHERE id=? AND (usuario=? OR ?)",(numero(fid),u,ROLES[u]!="operador")).fetchone()
    exigir(f is not None,"Factura no disponible.")
    return dict(f)

def pagado(db,fid):
    return db.execute("SELECT coalesce(sum(importe),0) FROM pagos WHERE factura=?",(fid,)).fetchone()[0]

def comprobante(db,u,fid):
    f = visible(db,u,fid)
    f.pop("solicitud"); f.pop("clave")
    f["conceptos"] = filas(db,"SELECT nombre,precio,cantidad FROM detalle_factura WHERE factura=?",(fid,))
    f["cliente_nombre"], f["rfc"] = db.execute("SELECT nombre,rfc FROM clientes WHERE id=?",(f["cliente"],)).fetchone()
    f["pagos"] = filas(db,"SELECT referencia,importe,registrado FROM pagos WHERE factura=? ORDER BY id",(fid,))
    f["pagado"] = pagado(db,fid)
    f["saldo"] = 0 if f["estado"]=="cancelada" else f["total"]-f["pagado"]
    return f

def descuento(subtotal,unidades):
    return (subtotal*5+50)//100 if unidades>=10 else 0

def calcular(db, subtotal, unidades, fecha):
    iva,ret = db.execute("SELECT iva,retencion FROM impuestos_historico WHERE desde<=? ORDER BY desde DESC LIMIT 1",(fecha,)).fetchone()
    desc = descuento(subtotal,unidades)
    base = subtotal-desc
    impuesto, retenido = ((base*t+5000)//10000 for t in (iva,ret))
    return subtotal,desc,impuesto,retenido,base+impuesto-retenido

def guardar_factura(db, u, cliente, clave, renglones):
    solicitud = json.dumps([cliente,renglones],sort_keys=True)
    anterior = db.execute("SELECT id,solicitud FROM facturas WHERE usuario=? AND clave=?",(u,clave)).fetchone()
    if anterior:
        exigir(anterior["solicitud"]==solicitud,"La clave corresponde a otra emisión.")
        return anterior["id"]
    exigir(db.execute("SELECT 1 FROM clientes WHERE id=? AND (usuario=? OR ?)",(cliente,u,ROLES[u]=="administrador")).fetchone(),"Cliente no disponible.")
    exigir(db.execute("SELECT activo FROM clientes WHERE id=?",(cliente,)).fetchone()[0],"El cliente está desactivado.")
    conceptos = []
    for linea in renglones:
        exigir(isinstance(linea,dict),"Concepto inválido.")
        sid = numero(linea.get("servicio"))
        s = db.execute("SELECT nombre,precio FROM servicios WHERE id=?",(sid,)).fetchone()
        exigir(s,"Servicio desconocido.")
        conceptos.append((sid,s["nombre"],s["precio"],numero(linea.get("cantidad"),1,999)))
    hoy = date.today()
    totales = calcular(db,sum(c[2]*c[3] for c in conceptos),sum(c[3] for c in conceptos),hoy.isoformat())
    fid = db.execute("INSERT INTO facturas(cliente,usuario,clave,solicitud,fecha,vence,subtotal,descuento,iva,retencion,total) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
        (cliente,u,clave,solicitud,str(hoy),str(hoy+timedelta(days=30)),*totales)).lastrowid
    db.executemany("INSERT INTO detalle_factura VALUES(?,?,?,?,?)",[(fid,*c) for c in conceptos])
    db.execute("INSERT INTO movimientos(fecha,factura,concepto,importe) VALUES(?,?,'emision',?)",(str(hoy),fid,totales[-1]))
    evento(db,u,"emisión",fid)
    return fid

class FacturacionSQLite:
    def __init__(self, db, usuario):
        self.db = db
        self.usuario = usuario

    def emitir(self, cliente, clave, conceptos):
        return guardar_factura(self.db, self.usuario, cliente, clave, conceptos)

    def comprobante(self, folio):
        return comprobante(self.db, self.usuario, folio)

    def inicio(self):
        tasas = self.db.execute("SELECT iva, retencion FROM impuestos_historico WHERE desde<=? ORDER BY desde DESC LIMIT 1", (date.today().isoformat(),)).fetchone()
        acceso = (self.usuario, ROLES[self.usuario] != "operador")
        servicios = filas(self.db, "SELECT * FROM servicios ORDER BY id")
        asignadas = {}
        for servicio, caracteristica in self.db.execute(
                "SELECT servicio,caracteristica FROM caracteristicas_servicio ORDER BY servicio,caracteristica"):
            asignadas.setdefault(servicio, []).append(caracteristica)
        for servicio in servicios:
            servicio["caracteristicas"] = asignadas.get(servicio["id"], [])
        return dict(tasas=dict(tasas),usuario=self.usuario,rol=ROLES[self.usuario],servicios=servicios,
            clientes=[dict(c, activo=bool(c["activo"])) for c in filas(self.db,
                "SELECT id,nombre,rfc,activo FROM clientes WHERE usuario=? OR ? ORDER BY id LIMIT 500",acceso)],
            total_clientes=self.db.execute("SELECT count(*) FROM clientes WHERE usuario=? OR ?",acceso).fetchone()[0],
            caracteristicas=filas(self.db,"SELECT * FROM caracteristicas ORDER BY id"),
            facturas=filas(self.db,"""SELECT f.id,f.fecha,coalesce(c.nombre,c.rfc) AS cliente,f.subtotal,f.iva,
                f.retencion,f.total,CASE WHEN f.estado='cancelada' THEN 0 ELSE f.total-coalesce(
                    (SELECT sum(p.importe) FROM pagos p WHERE p.factura=f.id),0) END AS saldo,f.estado
                FROM facturas f JOIN clientes c ON c.id=f.cliente
                WHERE f.usuario=? OR ? ORDER BY f.id DESC LIMIT 500""",acceso))

    def crear_cliente(self, nombre, rfc):
        cid=self.db.execute("INSERT INTO clientes(nombre,rfc,usuario) VALUES(?,?,?)",(nombre,rfc,self.usuario)).lastrowid
        return cid

    def cliente_propio(self, cid):
        fila = self.db.execute("SELECT id FROM clientes WHERE id=? AND (usuario=? OR ?)",
                               (cid, self.usuario, ROLES[self.usuario] == "administrador")).fetchone()
        exigir(fila, "Cliente no disponible.")

    def editar_cliente(self, cid, nombre, rfc):
        self.cliente_propio(cid)
        self.db.execute("UPDATE clientes SET nombre=?, rfc=? WHERE id=?", (nombre, rfc, cid))

    def estado_cliente(self, cid, activo):
        self.cliente_propio(cid)
        self.db.execute("UPDATE clientes SET activo=? WHERE id=?", (int(activo), cid))

    def eliminar_cliente(self, cid):
        self.cliente_propio(cid)
        exigir(not self.db.execute("SELECT 1 FROM facturas WHERE cliente=?", (cid,)).fetchone(),
               "El cliente tiene facturas; desactívalo en lugar de eliminarlo.")
        self.db.execute("DELETE FROM clientes WHERE id=?", (cid,))

    def crear_servicio(self, nombre, precio):
        exigir(not self.db.execute("SELECT 1 FROM servicios WHERE lower(nombre)=lower(?)", (nombre,)).fetchone(),
               "Ya existe un servicio con ese nombre.")
        return self.db.execute("INSERT INTO servicios(nombre,precio) VALUES(?,?)", (nombre, precio)).lastrowid

    def crear_caracteristica(self, nombre):
        exigir(not self.db.execute("SELECT 1 FROM caracteristicas WHERE lower(nombre)=lower(?)", (nombre,)).fetchone(),
               "Ya existe una característica con ese nombre.")
        return self.db.execute("INSERT INTO caracteristicas(nombre) VALUES(?)", (nombre,)).lastrowid

    def cierres(self):
        return filas(self.db, "SELECT periodo, neto, fecha AS generado FROM cierres ORDER BY periodo DESC LIMIT 200")

    def tasas(self):
        return filas(self.db, "SELECT desde, iva, retencion FROM impuestos_historico ORDER BY desde DESC")

    def registrar_tasas(self, desde, iva, retencion):
        self.db.execute("INSERT OR REPLACE INTO impuestos_historico(desde,iva,retencion) VALUES(?,?,?)",
                        (desde.isoformat(), iva, retencion))
        evento(self.db, self.usuario, "tasas", desde.isoformat(), f"IVA {iva/100:.2f} % · ISR {retencion/100:.2f} %")

    def registrar_pago(self, folio, ref, importe):
        f=visible(self.db,self.usuario,folio)
        previo=self.db.execute("SELECT importe FROM pagos WHERE factura=? AND referencia=?",(f["id"],ref)).fetchone()
        if previo:
            exigir(previo[0]==importe,"Referencia ya utilizada con otro importe.")
        else:
            exigir(f["estado"] != "cancelada", "La factura está cancelada y no admite pagos.")
            saldo = f["total"] - pagado(self.db, f["id"])
            exigir(importe <= saldo, "El pago supera el saldo pendiente de la factura.")
            self.db.execute("INSERT INTO pagos(factura,referencia,importe,registrado) VALUES(?,?,?,datetime('now'))",(f["id"],ref,importe))
            estado="pagada" if pagado(self.db,f["id"])==f["total"] else "parcial"
            self.db.execute("UPDATE facturas SET estado=? WHERE id=?",(estado,f["id"]))
            evento(self.db,self.usuario,"pago",f["id"])
        return previo is not None

    def cancelar(self, folio, motivo):
        f=visible(self.db,self.usuario,folio)
        if f["estado"]!="cancelada":
            exigir(pagado(self.db,f["id"])==0,"Solo se pueden cancelar facturas sin pagos registrados.")
            self.db.execute("UPDATE facturas SET estado='cancelada' WHERE id=?",(f["id"],))
            self.db.execute("INSERT INTO movimientos(fecha,factura,concepto,importe) VALUES(?,?,'reversion',?)",(str(date.today()),f["id"],-f["total"]))
            evento_id = evento(self.db,self.usuario,"cancelación",f["id"])
            self.db.execute("INSERT INTO motivos_cancelacion(evento,motivo) VALUES(?,?)", (evento_id, motivo))

    def cambiar_tarifa(self, sid, precio):
        antes=self.db.execute("SELECT precio FROM servicios WHERE id=?",(sid,)).fetchone()
        exigir(antes,"Servicio desconocido.")
        if antes[0] == precio:
            return
        self.db.execute("UPDATE servicios SET precio=? WHERE id=?",(precio,sid))
        evento(self.db,self.usuario,"tarifa",sid,f"${antes[0]/100:,.2f} → ${precio/100:,.2f}")

    def asignar(self, servicios, caracteristicas):
        self.db.executemany("INSERT OR IGNORE INTO caracteristicas_servicio VALUES(?,?)",[(numero(s),numero(c)) for s in servicios for c in caracteristicas])

    def quitar(self, servicios, caracteristicas):
        self.db.executemany("DELETE FROM caracteristicas_servicio WHERE servicio=? AND caracteristica=?",
                            [(numero(s),numero(c)) for s in servicios for c in caracteristicas])

    def saldos(self, *, paginado=False, despues_de=None):
        fecha = despues_de["vence"] if despues_de else ""
        folio = despues_de["folio"] if despues_de else 0
        return filas(self.db, """
            SELECT f.id AS folio, coalesce(c.nombre,c.rfc) AS cliente, f.vence,
                   max(0, CAST(julianday(?) - julianday(f.vence) AS INTEGER)) AS dias_vencidos,
                   f.total - coalesce((SELECT sum(p.importe) FROM pagos p WHERE p.factura=f.id),0) AS saldo
            FROM facturas f JOIN clientes c ON c.id=f.cliente
            WHERE f.estado IN ('emitida','parcial') AND (f.usuario=? OR ?)
              AND (f.vence,f.id) > (?,?)
            ORDER BY f.vence,f.id LIMIT ?
        """, (str(date.today()),self.usuario,ROLES[self.usuario]!="operador",fecha,folio,201 if paginado else 200))

    def cerrar(self, inicio, mensual):
        fin=inicio+timedelta(days=1) if not mensual else (inicio.replace(day=28)+timedelta(days=4)).replace(day=1)
        exigir(fin<=date.today(),"El periodo debe haber terminado.")
        periodo = inicio.isoformat()[:7] if mensual else inicio.isoformat()
        self.db.execute("""INSERT OR IGNORE INTO cierres(periodo,neto) SELECT ?,coalesce(sum(importe),0) FROM movimientos WHERE fecha>=? AND fecha<?""",(periodo,str(inicio),str(fin)))
        return self.db.execute("SELECT neto FROM cierres WHERE periodo=?",(periodo,)).fetchone()[0]

    def auditoria(self):
        return filas(self.db,"""SELECT id,fecha,usuario,accion,entidad,
            CASE WHEN accion='cancelación' THEN '' ELSE detalle END AS detalle
            FROM auditoria ORDER BY id DESC LIMIT 100""")


def operaciones(db, usuario, accion, datos):
    return ejecutar(FacturacionSQLite(db, usuario), ROLES[usuario], accion, datos)
