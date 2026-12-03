"""Punto de entrada Lambda para la ruta POST /api/{accion} de HTTP API v2."""
import base64
import json
from contextlib import closing
from datetime import date
from backend.rds import conectar, FacturacionPostgres, preparar_actor
from backend.identidades import rol_de
from backend.entrada import leer_objeto
from backend.servicios import CAMPOS, TotalModificado, ejecutar


def serializar(valor):
    if isinstance(valor, date):
        return valor.isoformat()
    raise TypeError("Tipo de respuesta no admitido.")


def respuesta(codigo, datos):
    return {"statusCode": codigo, "headers": {"Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"},
            "body": json.dumps(datos, ensure_ascii=False, default=serializar)}


# Mensajes que los procedimientos almacenados lanzan con RAISE EXCEPTION. Todos los escribe
# el proyecto; algunos se reformulan para que la persona sepa qué hacer.
MENSAJES_SQL = {
    "Acceso denegado": "Tu rol no permite esta operación.",
    "Periodo en curso": "El periodo debe haber terminado.",
    "Hay pagos aplicados": "Solo se pueden cancelar facturas sin pagos registrados.",
    "Pago incompatible con el saldo": "El pago supera el saldo pendiente o la factura no admite pagos.",
    "Referencia utilizada con otro importe": "Esa referencia ya se usó en esta factura con otro importe.",
    "El periodo del movimiento ya está cerrado": "Ese periodo ya está cerrado y no admite movimientos.",
    "La clave ya corresponde a otra solicitud": "La emisión cambió. Revisa el resumen y confirma nuevamente.",
}


def mensaje_sql(texto):
    texto = (texto or "").strip()
    if not texto:
        return "La operación entra en conflicto con los datos actuales."
    return MENSAJES_SQL.get(texto, texto if texto.endswith(".") else texto + ".")


def handler(event, context):
    request = event.get("requestContext", {})
    claims = request.get("authorizer", {}).get("jwt", {}).get("claims", {})
    usuario = claims.get("sub")
    if not usuario or claims.get("token_use") != "access":
        return respuesta(401, {"error": "Inicia sesión."})
    if request.get("http", {}).get("method") != "POST":
        return respuesta(405, {"error": "Método no disponible."})
    headers = {k.lower(): v for k, v in (event.get("headers") or {}).items()}
    if headers.get("content-type", "").split(";")[0].strip().lower() != "application/json":
        return respuesta(415, {"error": "Se requiere JSON."})
    cuerpo = event.get("body") or ""
    if len(cuerpo) > 45000:
        return respuesta(413, {"error": "Solicitud demasiado grande."})
    try:
        raw = base64.b64decode(cuerpo, validate=True) if event.get("isBase64Encoded") else cuerpo.encode()
        if len(raw) > 32768:
            return respuesta(413, {"error": "Solicitud demasiado grande."})
        datos = leer_objeto(raw)
    except (TypeError, ValueError):
        return respuesta(400, {"error": "Se requiere un objeto JSON."})
    accion = (event.get("pathParameters") or {}).get("accion")
    if accion not in CAMPOS:
        return respuesta(400, {"error": "Operación desconocida."})
    if datos.keys() - CAMPOS[accion]:
        return respuesta(400, {"error": "Campos no admitidos."})
    try:
        with closing(conectar()) as db:
            with closing(db.cursor()) as cursor:
                from backend.auditoria_aws import recientes
                rol = preparar_actor(cursor, usuario, rol_de)
                repo = FacturacionPostgres(cursor, usuario, rol, recientes)
                salida = ejecutar(repo, rol, accion, datos)
                resultado = respuesta(200, salida)
            db.commit()
            if accion in {"emitir","pago","cancelar","tarifa","tasas","auditoria"}:
                from backend.auditoria_aws import exportar, recientes
                try:
                    enviados = exportar(db, tiempo_restante=context.get_remaining_time_in_millis)
                    if enviados and accion == "auditoria":
                        resultado = respuesta(200, recientes())
                except Exception:
                    print("Auditoría pendiente", getattr(context,"aws_request_id",""))
        return resultado
    except TotalModificado as exc:
        return respuesta(409, {"error": str(exc)})
    except PermissionError:
        return respuesta(403, {"error": "Acceso denegado."})
    except ValueError as exc:
        # Los ValueError de las validaciones del proyecto llevan un mensaje para la persona;
        # otros tipos derivados (formatos internos) reciben el mensaje genérico.
        mensaje = str(exc) if type(exc) is ValueError and str(exc) else "Revisa los datos de la operación."
        return respuesta(400, {"error": mensaje})
    except Exception as error:
        # pg8000 incluye el SQLSTATE en la clave C. Los detalles internos no salen en la respuesta.
        diagnostico = error.args[0] if error.args and isinstance(error.args[0], dict) else {}
        codigo = diagnostico.get("C", "")
        if codigo == "P0002":
            return respuesta(404, {"error": "Registro no disponible."})
        if codigo == "P0001":
            return respuesta(409, {"error": mensaje_sql(diagnostico.get("M", ""))})
        if codigo == "23505":
            return respuesta(409, {"error": "Ya existe un registro con esos datos, por ejemplo un cliente con el mismo RFC o nombre."})
        if codigo == "23503":
            return respuesta(409, {"error": "No se puede: el registro está en uso por otros datos."})
        if codigo.startswith("23"):
            return respuesta(409, {"error": "Los datos no cumplen las reglas del sistema."})
        print("Error de servicio", getattr(context, "aws_request_id", ""), type(error).__name__)
        return respuesta(503, {"error": "Servicio temporalmente no disponible."})
