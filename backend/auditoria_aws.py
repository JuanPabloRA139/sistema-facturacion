"""Exportación por lotes. Un reintento reutiliza la identidad del evento."""
import json
import os
from contextlib import closing
from datetime import timezone
import boto3
from boto3.dynamodb.conditions import Key
from botocore.config import Config
from botocore.exceptions import ClientError
from backend.rds import conectar

def tabla():
    config = Config(connect_timeout=1, read_timeout=2, retries={"total_max_attempts": 1})
    return boto3.resource("dynamodb", config=config).Table(os.environ["AUDIT_TABLE"])

def exportar(db, tiempo_restante=None):
    # La transacción financiera ya se confirmó. Reservar tiempo para devolver su recibo.
    if tiempo_restante and tiempo_restante() < 6000:
        return 0
    destino = tabla()
    enviados = 0
    with closing(db.cursor()) as cur:
        cur.execute("""SELECT evento_id,fecha,entidad,accion,actor,detalle FROM eventos_pendientes
                       WHERE NOT enviado ORDER BY evento_id LIMIT 20 FOR UPDATE SKIP LOCKED""")
        registros = cur.fetchall()
        for numero,fecha,entidad,accion,actor,detalle in registros:
            if tiempo_restante and tiempo_restante() < 6000:
                break
            instante = fecha.astimezone(timezone.utc).isoformat(timespec="microseconds")
            clave = f"{instante}#{numero:020d}"
            item = dict(entidad=entidad, evento=clave, listado="recientes", fecha=instante,
                        accion=accion, usuario=actor, detalle=json.loads(detalle) if isinstance(detalle,str) else detalle)
            try:
                destino.put_item(Item=item, ConditionExpression="attribute_not_exists(evento)")
            except ClientError as exc:
                if exc.response["Error"]["Code"] != "ConditionalCheckFailedException":
                    raise
            cur.execute("UPDATE eventos_pendientes SET enviado=true WHERE evento_id=%s",(numero,))
            enviados += 1
    db.commit()
    return enviados

def recientes():
    items = tabla().query(IndexName="historial",KeyConditionExpression=Key("listado").eq("recientes"),
                          ScanIndexForward=False,Limit=100).get("Items", [])
    return [dict(fecha=i["fecha"],usuario=i["usuario"],accion=i["accion"],entidad=i["entidad"],
                 detalle=describir(i["detalle"])) for i in items]


def describir(detalle):
    """Los cambios de tarifa guardan precios en pesos; se muestran como antes → después."""
    if set(detalle) == {"anterior", "nuevo"}:
        return f"${float(detalle['anterior']):,.2f} → ${float(detalle['nuevo']):,.2f}"
    if set(detalle) == {"iva", "retencion"}:
        return f"IVA {float(detalle['iva'])*100:.2f} % · ISR {float(detalle['retencion'])*100:.2f} %"
    return " · ".join(f"{k} {v}" for k, v in detalle.items())

def handler(event, context):
    with closing(conectar()) as db:
        return {"enviados":exportar(db)}
