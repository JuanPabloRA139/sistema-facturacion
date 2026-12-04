"""Casos de uso del panel. Reciben un repositorio y no dependen de AWS ni de SQL."""
from datetime import date
import re
import unicodedata

from backend.rfc import validar_rfc


class TotalModificado(ValueError):
    pass


def entero(valor, maximo=10**9):
    if type(valor) is not int or not 1 <= valor <= maximo:
        raise ValueError("Número fuera de rango.")
    return valor


def cadena(valor, maximo):
    if not isinstance(valor, str) or not 1 <= len(valor.strip()) <= maximo:
        raise ValueError("Texto vacío o demasiado largo.")
    if any(unicodedata.category(c) in {"Cc", "Cf", "Cs"} for c in valor):
        raise ValueError("El texto contiene caracteres de control.")
    return valor.strip()


def opcional(valor, maximo):
    """Un campo opcional ausente, nulo o en blanco se considera no capturado."""
    if valor is None or (isinstance(valor, str) and not valor.strip()):
        return None
    return cadena(valor, maximo)


def lista_ids(valores, limite):
    if not isinstance(valores, list) or not 1 <= len(valores) <= limite:
        raise ValueError("Selecciona una lista válida.")
    ids = [entero(valor) for valor in valores]
    if len(set(ids)) != len(ids):
        raise ValueError("Hay elementos repetidos en la selección.")
    return ids


def inicio(repo, datos):
    return repo.inicio()


def datos_cliente(datos):
    nombre = opcional(datos.get("nombre"), 100)
    rfc = opcional(datos.get("rfc"), 13)
    if nombre is None and rfc is None:
        raise ValueError("Escribe el nombre, el RFC o ambos.")
    if rfc is not None:
        rfc = validar_rfc(rfc)
    return nombre, rfc


def cliente(repo, datos):
    return {"cliente": repo.crear_cliente(*datos_cliente(datos))}


def editar_cliente(repo, datos):
    cliente_id = entero(datos.get("cliente"))
    repo.editar_cliente(cliente_id, *datos_cliente(datos))
    return {"cliente": cliente_id}


def estado_cliente(repo, datos):
    cliente_id = entero(datos.get("cliente"))
    activo = datos.get("activo")
    if type(activo) is not bool:
        raise ValueError("Indica si el cliente queda activo.")
    repo.estado_cliente(cliente_id, activo)
    return {"cliente": cliente_id, "activo": activo}


def eliminar_cliente(repo, datos):
    cliente_id = entero(datos.get("cliente"))
    repo.eliminar_cliente(cliente_id)
    return {"cliente": cliente_id, "eliminado": True}


def emitir(repo, datos):
    clave = cadena(datos.get("clave"), 80)
    cliente_id = entero(datos.get("cliente"))
    lineas = datos.get("conceptos")
    if not isinstance(lineas, list) or not 1 <= len(lineas) <= 30:
        raise ValueError("Agrega de 1 a 30 conceptos.")
    conceptos = []
    for linea in lineas:
        if not isinstance(linea, dict) or set(linea) != {"servicio", "cantidad"}:
            raise ValueError("Concepto inválido.")
        conceptos.append({"servicio": entero(linea.get("servicio")), "cantidad": entero(linea.get("cantidad"), 999)})
    esperado = datos.get("total_esperado")
    if "total_esperado" in datos and (type(esperado) is not int or not 0 <= esperado <= 10**13):
        raise ValueError("Total esperado inválido.")
    factura = repo.comprobante(repo.emitir(cliente_id, clave, conceptos))
    if esperado is not None and factura["total"] != esperado:
        # Ambos adaptadores conservan la transacción abierta hasta que termina este caso de uso.
        raise TotalModificado("El total cambió. Revisa el resumen y confirma nuevamente.")
    return factura


def comprobante(repo, datos):
    return repo.comprobante(entero(datos.get("factura")))


def pago(repo, datos):
    folio = entero(datos.get("factura"))
    referencia = cadena(datos.get("referencia"), 64)
    duplicado = repo.registrar_pago(folio, referencia, entero(datos.get("importe")))
    return dict(repo.comprobante(folio), pago_duplicado=duplicado)


def cancelar(repo, datos):
    folio = entero(datos.get("factura"))
    repo.cancelar(folio, cadena(datos.get("motivo"), 160))
    return repo.comprobante(folio)


def tarifa(repo, datos):
    servicio = entero(datos.get("servicio"))
    precio = entero(datos.get("precio"), 10000000)
    repo.cambiar_tarifa(servicio, precio)
    return {"servicio": servicio, "precio": precio}


def asignar(repo, datos):
    servicios = lista_ids(datos.get("servicios"), 100)
    caracteristicas = lista_ids(datos.get("caracteristicas"), 50)
    repo.asignar(servicios, caracteristicas)
    return {"asignaciones_solicitadas": len(servicios) * len(caracteristicas)}


def quitar(repo, datos):
    servicios = lista_ids(datos.get("servicios"), 100)
    caracteristicas = lista_ids(datos.get("caracteristicas"), 50)
    repo.quitar(servicios, caracteristicas)
    return {"retiros_solicitados": len(servicios) * len(caracteristicas)}


def servicio(repo, datos):
    nombre = cadena(datos.get("nombre"), 100)
    precio = entero(datos.get("precio"), 10000000)
    return {"servicio": repo.crear_servicio(nombre, precio), "nombre": nombre, "precio": precio}


def caracteristica(repo, datos):
    nombre = cadena(datos.get("nombre"), 100)
    return {"caracteristica": repo.crear_caracteristica(nombre), "nombre": nombre}


def cierres(repo, datos):
    return repo.cierres()


def tasas(repo, datos):
    """Sin datos devuelve el historial. Con datos registra tasas desde hoy o una fecha futura.
    Las tasas viajan en puntos base: 1600 = 16 %."""
    if datos:
        desde = cadena(datos.get("desde"), 10)
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", desde):
            raise ValueError("Usa la fecha en formato AAAA-MM-DD.")
        fecha = date.fromisoformat(desde)
        if fecha < date.today():
            raise ValueError("La fecha de inicio no puede ser pasada.")
        valores = []
        for campo in ("iva", "retencion"):
            valor = datos.get(campo)
            if type(valor) is not int or not 0 <= valor <= 10000:
                raise ValueError("Las tasas deben estar entre 0 % y 100 %.")
            valores.append(valor)
        repo.registrar_tasas(fecha, *valores)
    return repo.tasas()


def saldos(repo, datos):
    if not datos:
        return repo.saldos()
    if datos.get("paginado") is not True:
        raise ValueError("La consulta por páginas requiere paginado=true.")
    despues = datos.get("despues_de")
    if "despues_de" in datos:
        if not isinstance(despues, dict) or set(despues) != {"vence", "folio"}:
            raise ValueError("El cursor de saldos requiere fecha de vencimiento y folio.")
        fecha = despues["vence"]
        if not isinstance(fecha, str) or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", fecha):
            raise ValueError("Fecha de vencimiento inválida.")
        date.fromisoformat(fecha)
        entero(despues["folio"], 2**53 - 1)
    registros = repo.saldos(paginado=True, despues_de=despues)
    filas = registros[:200]
    siguiente = None
    if len(registros) > len(filas):
        ultima = filas[-1]
        siguiente = {"vence": ultima["vence"], "folio": ultima["folio"]}
    return {"filas": filas, "siguiente": siguiente}


def cierre(repo, datos):
    periodo = cadena(datos.get("periodo"), 10)
    if not re.fullmatch(r"\d{4}-\d{2}(-\d{2})?", periodo):
        raise ValueError("Usa AAAA-MM o AAAA-MM-DD.")
    mensual = len(periodo) == 7
    fecha = date.fromisoformat(periodo + "-01" if mensual else periodo)
    hoy = date.today()
    if fecha >= hoy or (mensual and fecha.replace(day=1) >= hoy.replace(day=1)):
        raise ValueError("El periodo debe haber terminado.")
    return {"periodo": periodo, "neto": repo.cerrar(fecha, mensual)}


def auditoria(repo, datos):
    return repo.auditoria()


TODOS = {"administrador", "operador", "auditor"}
ESCRITURA = {"administrador", "operador"}
ADMIN = {"administrador"}
OPERACIONES = {
    "inicio": (inicio, TODOS), "cliente": (cliente, ESCRITURA),
    "emitir": (emitir, ESCRITURA), "comprobante": (comprobante, TODOS),
    "pago": (pago, ESCRITURA), "cancelar": (cancelar, ADMIN),
    "tarifa": (tarifa, ADMIN), "asignar": (asignar, ADMIN), "quitar": (quitar, ADMIN),
    "saldos": (saldos, TODOS), "cierre": (cierre, ADMIN),
    "auditoria": (auditoria, {"administrador", "auditor"}),
    "editar_cliente": (editar_cliente, ESCRITURA), "estado_cliente": (estado_cliente, ESCRITURA),
    "eliminar_cliente": (eliminar_cliente, ESCRITURA),
    "servicio": (servicio, ADMIN), "caracteristica": (caracteristica, ADMIN),
    "cierres": (cierres, {"administrador", "auditor"}), "tasas": (tasas, ADMIN),
}


CAMPOS = {
    "inicio": (), "cliente": ("nombre", "rfc"), "emitir": ("clave", "cliente", "conceptos", "total_esperado"),
    "comprobante": ("factura",), "pago": ("factura", "referencia", "importe"),
    "cancelar": ("factura", "motivo"), "tarifa": ("servicio", "precio"),
    "asignar": ("servicios", "caracteristicas"), "quitar": ("servicios", "caracteristicas"), "saldos": ("paginado", "despues_de"), "cierre": ("periodo",), "auditoria": (),
    "editar_cliente": ("cliente", "nombre", "rfc"), "estado_cliente": ("cliente", "activo"),
    "eliminar_cliente": ("cliente",), "servicio": ("nombre", "precio"), "caracteristica": ("nombre",),
    "cierres": (), "tasas": ("desde", "iva", "retencion"),
}


def ejecutar(repo, rol, accion, datos):
    if accion not in OPERACIONES:
        raise ValueError("Operación desconocida.")
    operacion, permisos = OPERACIONES[accion]
    if rol not in permisos:
        raise PermissionError
    if not isinstance(datos, dict) or datos.keys() - CAMPOS[accion]:
        raise ValueError("La solicitud contiene campos no admitidos.")
    return operacion(repo, datos)
