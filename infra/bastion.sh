#!/usr/bin/env bash
# Bastión de administración para consultar las bases con DataGrip.
# Ejecutar desde AWS CloudShell en la carpeta del proyecto:
#   bash infra/bastion.sh encender   Enciende el bastión y las dos bases, y muestra los datos de conexión.
#   bash infra/bastion.sh apagar     Apaga el bastión. Las bases siguen encendidas.
#   bash infra/bastion.sh apagar-todo  Apaga el bastión y las dos bases para no generar cargos.
#   bash infra/bastion.sh datos      Muestra los datos de conexión sin cambiar nada.
#   bash infra/bastion.sh clave      Muestra la contraseña del usuario de solo lectura.
set -euo pipefail
export AWS_DEFAULT_REGION=us-east-1 AWS_PAGER=""
pila=facturacion-servicios-lab

salida() {
  aws cloudformation describe-stacks --stack-name "$pila" \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue | [0]" --output text
}

comprobar_pila() {
  if [[ "$(salida BastionIp)" == None ]]; then
    echo "La pila no tiene bastión todavía. Despliega esta versión con: bash infra/desplegar.sh" >&2
    exit 1
  fi
}

estado_bastion() {
  aws ec2 describe-instances --instance-ids "$(salida Bastion)" \
    --query 'Reservations[0].Instances[0].State.Name' --output text
}

encender_bases() {
  for nombre in Database IdentityDatabase; do
    id=$(salida "$nombre")
    estado=$(aws rds describe-db-instances --db-instance-identifier "$id" --query 'DBInstances[0].DBInstanceStatus' --output text)
    if [[ "$estado" == stopping ]]; then
      echo "Esperando a que termine de apagarse $id..."
      aws rds wait db-instance-stopped --db-instance-identifier "$id"
      estado=stopped
    fi
    if [[ "$estado" == stopped ]]; then
      echo "Encendiendo la base $id (puede tardar unos minutos)..."
      aws rds start-db-instance --db-instance-identifier "$id" >/dev/null
    fi
  done
  for nombre in Database IdentityDatabase; do
    aws rds wait db-instance-available --db-instance-identifier "$(salida "$nombre")"
  done
}

apagar_bases() {
  for nombre in Database IdentityDatabase; do
    id=$(salida "$nombre")
    estado=$(aws rds describe-db-instances --db-instance-identifier "$id" --query 'DBInstances[0].DBInstanceStatus' --output text)
    if [[ "$estado" == available ]]; then
      aws rds stop-db-instance --db-instance-identifier "$id" >/dev/null
      echo "Apagando la base $id."
    else
      echo "La base $id está en estado: $estado. No se cambió."
    fi
  done
}

mostrar_datos() {
  cat <<DATOS

Datos para DataGrip (estado del bastión: $(estado_bastion))

  Pestaña SSH/SSL → Use SSH tunnel
    Host:              $(salida BastionIp)
    Puerto:            22
    Usuario:           ec2-user
    Autenticación:     Key pair → archivo labsuser.pem (AWS Academy → AWS Details → Download PEM)

  Pestaña General
    Facturación:       $(salida FacturacionHost)
    Identidades:       $(salida IdentidadesHost)
    Puerto:            5432
    Base de datos:     facturacion   o   identidades
    Usuario:           consulta_lectura
    Contraseña:        bash infra/bastion.sh clave

  Pestaña SSH/SSL → SSL
    Use SSL activado, Mode: require

  Amazon DynamoDB (no usa el bastión)
    Región:            us-east-1
    Tabla:             $(salida AuditTable)

La guía completa está en docs/datagrip.md.
DATOS
}

case "${1:-}" in
  encender)
    comprobar_pila
    encender_bases
    id=$(salida Bastion)
    if [[ "$(estado_bastion)" == stopping ]]; then
      aws ec2 wait instance-stopped --instance-ids "$id"
    fi
    if [[ "$(estado_bastion)" == stopped ]]; then
      aws ec2 start-instances --instance-ids "$id" >/dev/null
    fi
    echo "Encendiendo el bastión..."
    aws ec2 wait instance-status-ok --instance-ids "$id"
    mostrar_datos
    ;;
  apagar)
    comprobar_pila
    aws ec2 stop-instances --instance-ids "$(salida Bastion)" >/dev/null
    echo "Apagando el bastión. Conserva su IP; enciéndelo con: bash infra/bastion.sh encender"
    echo "Las bases siguen encendidas. Para apagarlas también: bash infra/bastion.sh apagar-todo"
    ;;
  apagar-todo)
    comprobar_pila
    aws ec2 stop-instances --instance-ids "$(salida Bastion)" >/dev/null
    echo "Apagando el bastión."
    apagar_bases
    ;;
  datos)
    comprobar_pila
    mostrar_datos
    ;;
  clave)
    comprobar_pila
    aws secretsmanager get-secret-value --secret-id "$(salida ConsultaSecret)" \
      --query SecretString --output text | python3 -c 'import json,sys; print(json.load(sys.stdin)["password"])'
    ;;
  *)
    sed -n '2,8p' "$0" | sed 's/^# \{0,1\}//'
    exit 1
    ;;
esac
