'use strict';
const el = id => document.getElementById(id);
const mxn = new Intl.NumberFormat('es-MX', {style:'currency', currency:'MXN'});
const moneda = centavos => mxn.format(centavos / 100);
const importes = new Set(['precio','saldo','pagado','total','subtotal','descuento','iva','retencion','importe','neto']);
const vistas = {emision:'Nueva factura',clientes:'Clientes',historial:'Facturas y pagos',reportes:'Reportes',catalogo:'Catálogo'};
const estados = {emitida:'Emitida',parcial:'Pago parcial',pagada:'Pagada',cancelada:'Cancelada'};
const columnasFacturas = {id:'Folio',fecha:'Fecha',cliente:'Cliente',subtotal:'Subtotal',iva:'IVA',retencion:'ISR retenido',
  total:'Total',saldo:'Saldo pendiente',estado:'Estado'};
const columnasSaldos = {folio:'Folio',cliente:'Cliente',vence:'Fecha límite de pago',dias_vencidos:'Días de atraso',saldo:'Saldo pendiente'};
const acciones = {'emisión':'Factura emitida','pago':'Pago registrado','cancelación':'Factura cancelada','tarifa':'Cambio de tarifa',
  'tasas':'Cambio de IVA o ISR'};
const columnasEventos = {fecha:'Fecha y hora',usuario:'Usuario',accion:'Movimiento',entidad:'Sobre',detalle:'Detalle'};
const columnasCierres = {periodo:'Periodo',neto:'Facturado neto',generado:'Generado'};
const etiquetaCliente = c => [c.nombre,c.rfc].filter(Boolean).join(' · ') || 'Cliente '+c.id;
let datos, conceptos = [], clave, pendiente = false, envio, editandoCliente;
let versionSesion=0, caducaSesion, temporizadorSesion;
const llaveSesionLocal = 'facturacion:prueba-sesion';
let pruebaSesionLocal;
if (!window.accesoAWS) {
  try { pruebaSesionLocal = sessionStorage.getItem(llaveSesionLocal); } catch { /* sesión solo en memoria */ }
}

function guardarPruebaLocal(prueba) {
  pruebaSesionLocal = prueba;
  try {
    if (prueba) sessionStorage.setItem(llaveSesionLocal, prueba);
    else sessionStorage.removeItem(llaveSesionLocal);
  } catch { /* El acceso continúa en memoria cuando el navegador bloquea el almacenamiento. */ }
}

function mensaje(texto, error=false) {
  el('mensaje').textContent=texto;
  el('mensaje').dataset.error=String(error);
}
function errorSesion(){
  return Object.assign(new Error('La sesión terminó. Vuelve a iniciar sesión.'),{estado:401});
}
function comprobarVigencia(){
  if(caducaSesion===undefined || Date.now()<caducaSesion)return true;
  mostrarAcceso(); mensaje('La sesión terminó. Vuelve a iniciar sesión.');
  return false;
}
function programarCaducidad(limite){
  if(!Number.isSafeInteger(limite)){
    mostrarAcceso();
    throw errorSesion();
  }
  caducaSesion=limite;
  window.clearTimeout(temporizadorSesion);
  if(!comprobarVigencia())throw errorSesion();
  function esperar(){
    if(caducaSesion===limite && comprobarVigencia()){
      temporizadorSesion=window.setTimeout(esperar, Math.min(2147483647,Math.max(1,limite-Date.now())));
    }
  }
  esperar();
}
async function api(accion, objeto={}) {
  if(accion!=='entrar' && !comprobarVigencia())throw errorSesion();
  const version=versionSesion;
  let respuesta, cuerpo;
  try {
    const headers = {'Content-Type':'application/json', ...window.accesoAWS?.cabeceras()};
    if (!window.accesoAWS && pruebaSesionLocal) headers['X-Facturacion-Sesion'] = pruebaSesionLocal;
    respuesta=await fetch('/api/'+accion,{method:'POST',headers,redirect:'error',body:JSON.stringify(objeto),signal:AbortSignal.timeout(30000)});
    cuerpo=await respuesta.json();
  } catch {
    if(version!==versionSesion || !comprobarVigencia())throw errorSesion();
    throw new Error('No se recibió la respuesta. Comprueba tu conexión antes de reintentar.');
  }
  if(version!==versionSesion || !comprobarVigencia())throw errorSesion();
  if(!respuesta.ok) {
    if(respuesta.status===401 && accion!=='entrar') mostrarAcceso();
    const error=new Error(cuerpo.error || 'No se pudo completar la operación.');
    error.estado=respuesta.status;
    throw error;
  }
  if (!window.accesoAWS && (accion==='entrar' || accion==='inicio')){
    programarCaducidad(cuerpo.sesion_vence_ms);
    if(accion==='entrar'){
      versionSesion++;
      guardarPruebaLocal(cuerpo.prueba_sesion);
    }
  }
  return cuerpo;
}
function mostrarAcceso(){
  versionSesion++;
  caducaSesion=undefined;
  window.clearTimeout(temporizadorSesion);
  if(pendiente)pendiente();
  if (!window.accesoAWS) guardarPruebaLocal(undefined);
  window.accesoAWS?.reintentar();
  limpiarEnviosDeOtrasCuentas();
  limpiarVistaPrivada();
}
function limpiarEnviosDeOtrasCuentas(conservar){
  try {
    for(let indice=sessionStorage.length-1;indice>=0;indice--){
      const llave=sessionStorage.key(indice);
      if(llave?.startsWith('facturacion:emision:') && llave!==conservar)sessionStorage.removeItem(llave);
    }
  } catch { /* El navegador puede bloquear el almacenamiento de la pestaña. */ }
}
function limpiarVistaPrivada(){
  datos=undefined; conceptos=[]; envio=undefined; clave=undefined; el('retomar').hidden=true;
  for(const id of ['trabajo','perfil','salida']) el(id).hidden=true;
  el('acceso').hidden=false; el('ruta').textContent='Acceso'; el('estado').textContent='Acceso seguro';
  const dialogo=el('confirmacion');
  if(dialogo.open)dialogo.close('volver');
  for(const id of ['menu','resultado','lineas','facturas','identidad','titulo','pregunta','detalle-confirmacion',
                    'total','subtotal','descuento','iva','retencion','mensaje','lista-clientes','conteo-clientes',
                    'tabla-catalogo','actuales','detalle-servicio','conteo-facturas','tasas-vigentes',
                    'historial-tasas'])el(id).replaceChildren();
  terminarEdicion();
  document.querySelectorAll('#trabajo select:not(.fija)').forEach(select=>select.replaceChildren());
  el('buscar-clientes').value='';el('filtro-cliente').value='';
  document.querySelectorAll('#trabajo form, #login').forEach(form=>form.reset());
}
function nodo(tipo,texto){const n=document.createElement(tipo); n.textContent=texto; return n;}
function boton(texto,accion){
  const b=nodo('button',texto); b.type='button'; b.onclick=()=>tarea(accion,b); return b;
}
async function tarea(accion,control){
  if(pendiente) return;
  mensaje('');
  const bloques=['acceso','retomar','trabajo','menu','perfil','salida'].map(el);
  bloques.forEach(b=>b.inert=true);
  const etiqueta=control?.textContent;
  if(control){control.disabled=true;control.textContent='En proceso…';}
  function desbloquear(){
    pendiente=false;
    bloques.forEach(b=>b.inert=false);
    if(control){control.disabled=false;control.textContent=etiqueta;}
  }
  pendiente=desbloquear;
  try {await accion();}
  catch(e){if(pendiente===desbloquear)mensaje(e.message,true);}
  finally {
    if(pendiente===desbloquear)desbloquear();
    if(datos) actualizarResumen();
  }
}
function formulario(id,accion){
  el(id).addEventListener('submit',e=>{
    e.preventDefault();
    const campos=Object.fromEntries(new FormData(e.target));
    tarea(()=>{
      for(const nombre of ['nombre','rfc','referencia','motivo','periodo']){
        if(!(nombre in campos))continue;
        // En el alta de cliente basta el nombre o el RFC; el formulario decide si falta ambos.
        const opcional=['nombre','rfc'].includes(nombre)&&!campos[nombre].trim();
        if(/[\p{Cc}\p{Cf}\p{Cs}]/u.test(campos[nombre])||(!opcional&&!campos[nombre].trim())){
          throw new Error('Revisa el campo '+nombre+'. Debe contener texto visible.');
        }
        campos[nombre]=campos[nombre].trim();
      }
      return accion(campos,e.target,e.submitter);
    },e.submitter);
  });
}
function confirmar(titulo,detalle,etiqueta){
  const d=el('confirmacion');
  el('pregunta').textContent=titulo;el('detalle-confirmacion').textContent=detalle;el('aceptar').textContent=etiqueta;
  d.returnValue='volver';
  return new Promise(resolve=>{
    d.addEventListener('close',()=>{
      el('pregunta').textContent='';
      el('detalle-confirmacion').textContent='';
      resolve(d.returnValue==='aceptar');
    },{once:true});
    d.showModal();
  });
}
function tabla(registros,columnas,seleccionar,accionesFila){
  if(!columnas && !registros.length)return nodo('p','Sin registros.');
  const t=document.createElement('table'), encabezado=t.createTHead().insertRow();
  const campos=Object.keys(columnas || registros[0]);
  campos.forEach(k=>encabezado.append(nodo('th',columnas ? columnas[k] : k.replaceAll('_',' '))));
  if(seleccionar) encabezado.append(nodo('th','Ver comprobante'));
  if(accionesFila) encabezado.append(nodo('th','Acciones'));
  const body=t.createTBody();
  if(!registros.length){
    const vacia=body.insertRow().insertCell();
    vacia.colSpan=encabezado.cells.length;
    vacia.textContent='Sin registros.';
  }
  for(const fila of registros){
    const tr=body.insertRow();
    for(const k of campos){
      const valor=fila[k];
      const celda=tr.insertCell();
      if(valor==null || valor==='') celda.textContent='—';
      else if(k==='estado') celda.textContent=estados[valor] || valor;
      else celda.textContent=importes.has(k)?moneda(valor):valor;
    }
    if(seleccionar) tr.insertCell().append(boton('Ver comprobante',async()=>seleccionar(fila.id)));
    if(accionesFila){const celda=tr.insertCell();celda.className='acciones-fila';celda.append(...accionesFila(fila));}
  }
  return t;
}
// CSV con separador de coma y BOM para que Excel respete los acentos. Los importes van en pesos.
function descargarCSV(nombre,registros,columnas){
  const campos=Object.keys(columnas);
  const celda=v=>{const t=v==null?'':String(v);return /[",\n;]/.test(t)?'"'+t.replaceAll('"','""')+'"':t;};
  const valor=(k,v)=>k==='estado'?(estados[v]||v):(importes.has(k)&&typeof v==='number'?(v/100).toFixed(2):v);
  const lineas=[campos.map(k=>celda(columnas[k])).join(','),...registros.map(r=>campos.map(k=>celda(valor(k,r[k]))).join(','))];
  const url=URL.createObjectURL(new Blob(['\ufeff'+lineas.join('\r\n')],{type:'text/csv;charset=utf-8'}));
  const enlace=document.createElement('a');enlace.href=url;enlace.download=nombre+'.csv';
  document.body.append(enlace);enlace.click();enlace.remove();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function botonCSV(nombre,registros,columnas){
  return boton('Descargar CSV',()=>{descargarCSV(nombre,registros,columnas);mensaje('Archivo '+nombre+'.csv descargado.');});
}
function fechaHora(valor){
  if(!valor)return '—';
  const texto=String(valor).replace(' ','T');
  const instante=new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(texto)?texto:texto+'Z');
  return Number.isNaN(instante.getTime())?String(valor):new Intl.DateTimeFormat('es-MX',{dateStyle:'short',timeStyle:'short'}).format(instante);
}
function mostrar(titulo,contenido){
  el('salida').hidden=false; el('titulo').textContent=titulo; el('resultado').replaceChildren(contenido);
  el('salida').scrollIntoView({block:'nearest'});
}
function verFactura(f){
  const detalle=document.createElement('div');
  detalle.append(nodo('p','Cliente: '+(f.cliente_nombre || 'Sin nombre')),nodo('p','RFC: '+(f.rfc || 'Sin RFC')),
    nodo('p','Estado: '+(estados[f.estado] || f.estado)));
  const lineas=(f.conceptos||[]).map(c=>({nombre:c.nombre,cantidad:c.cantidad,precio:c.precio,importe:c.precio*c.cantidad}));
  detalle.append(tabla(lineas,{nombre:'Servicio',cantidad:'Cantidad',precio:'Precio unitario',importe:'Importe'}));
  const resumen=[['Subtotal','subtotal'],['Descuento','descuento'],['IVA','iva'],['ISR retenido','retencion'],
    ['Total','total'],['Pagado','pagado'],['Saldo pendiente','saldo']];
  detalle.append(tabla(resumen.map(([concepto,k])=>({concepto,importe:f[k]})),{concepto:'Concepto',importe:'Importe'}));
  const pagos=(f.pagos||[]).map(p=>({registrado:fechaHora(p.registrado),referencia:p.referencia,importe:p.importe}));
  detalle.append(nodo('h3','Pagos registrados'),
    pagos.length?tabla(pagos,{registrado:'Fecha',referencia:'Referencia',importe:'Importe'}):nodo('p','Esta factura no tiene pagos.'));
  const botones=document.createElement('div');botones.className='botones acciones-comprobante';
  if(datos?.rol && datos.rol!=='auditor' && f.estado!=='cancelada' && f.saldo>0){
    botones.append(boton('Registrar un pago de esta factura',()=>{
      verVista('historial');
      const cobro=el('cobro').elements;
      cobro.factura.value=String(f.id);cobro.pesos.value=(f.saldo/100).toFixed(2);cobro.referencia.focus();
      mensaje('Escribe la referencia del pago y presiona Registrar pago. El importe propuesto es el saldo pendiente.');
    }));
  }
  if(datos?.rol==='administrador' && f.estado!=='cancelada' && !f.pagado){
    botones.append(boton('Cancelar esta factura',()=>{
      verVista('historial');
      const cancelacion=el('cancelacion').elements;
      cancelacion.factura.value=String(f.id);cancelacion.motivo.focus();
      mensaje('Escribe el motivo y presiona Cancelar factura. La cancelación es definitiva.');
    }));
  }
  botones.append(boton('Imprimir o guardar en PDF',()=>window.print()));
  detalle.append(botones);
  const json=document.createElement('details');
  json.append(nodo('summary','Ver comprobante en JSON'),nodo('pre',JSON.stringify(f,null,2)));
  detalle.append(json); mostrar('Factura '+f.id+' · '+f.fecha,detalle);
}
function opciones(select,items,precios=false){
  const anterior=new Set(Array.from(select.selectedOptions,o=>o.value));
  const etiqueta=i=>select.id==='cliente'?etiquetaCliente(i):i.nombre+(precios?' · '+moneda(i.precio):'');
  select.replaceChildren(...items.map(i=>new Option(etiqueta(i),i.id)));
  if(select.id==='cliente'){
    const vacio=new Option('Seleccionar cliente','');
    select.add(vacio,0);
    select.value='';
  }
  for(const o of select.options) if(anterior.has(o.value)) o.selected=true;
}
function verVista(id){
  for(const k of Object.keys(vistas)) el(k).hidden=k!==id;
  el('menu').querySelectorAll('[data-vista]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.vista===id)));
  el('ruta').textContent=vistas[id]; el('salida').hidden=true;
}
function clientesParaFacturar(){
  const filtro=normalizar(el('filtro-cliente').value);
  return (datos.clientes||[]).filter(c=>c.activo!==false && (!filtro || normalizar(etiquetaCliente(c)).includes(filtro)));
}
function normalizar(texto){return String(texto||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim();}
el('filtro-cliente').addEventListener('input',()=>{
  if(!datos)return;
  const elegido=el('cliente').value;
  opciones(el('cliente'),clientesParaFacturar());
  if([...el('cliente').options].some(o=>o.value===elegido))el('cliente').value=elegido;
  else if(el('cliente').options.length===2){el('cliente').selectedIndex=1;clave=crypto.randomUUID();}
  actualizarResumen();
});
async function recargar(){
  datos=await api('inicio');
  opciones(el('cliente'),clientesParaFacturar()); opciones(el('servicio'),datos.servicios,true);
  opciones(el('tarifas').elements.servicio,datos.servicios,true);
  opciones(el('lote').elements.servicios,datos.servicios); opciones(el('lote').elements.caracteristicas,datos.caracteristicas);
  pintarFacturas();pintarClientes();pintarCatalogo();mostrarCaracteristicasServicio();mostrarCaracteristicasActuales();
  if(datos.rol==='administrador')await pintarTasas();
  actualizarResumen();
}
function nombresCaracteristicas(servicio){
  const nombres=new Map((datos.caracteristicas||[]).map(c=>[c.id,c.nombre]));
  return (servicio?.caracteristicas||[]).map(id=>nombres.get(id)).filter(Boolean);
}
function pintarClientes(){
  const clientes=datos.clientes||[], total=datos.total_clientes ?? clientes.length;
  const activos=clientes.filter(c=>c.activo!==false).length;
  el('conteo-clientes').textContent=(total===1?'1 cliente':total+' clientes')+(activos<clientes.length?' · '+(clientes.length-activos)+' desactivado(s)':'');
  const filtro=normalizar(el('buscar-clientes').value);
  const filas=clientes.filter(c=>!filtro||normalizar(etiquetaCliente(c)).includes(filtro))
    .map(c=>({id:c.id,nombre:c.nombre,rfc:c.rfc,estado_cliente:c.activo===false?'Desactivado':'Activo',activo:c.activo!==false}));
  const puedeEditar=datos.rol!=='auditor';
  const contenido=[tabla(filas,{id:'N.º',nombre:'Nombre o razón social',rfc:'RFC',estado_cliente:'Estado'},undefined,
    puedeEditar?accionesCliente:undefined)];
  if(total>clientes.length)contenido.push(nodo('p','Se muestran los primeros '+clientes.length+' de '+total+' clientes.'));
  el('lista-clientes').replaceChildren(...contenido);
}
function accionesCliente(c){
  const editar=boton('Editar',()=>{
    editandoCliente=c.id;
    const alta=el('alta').elements;alta.nombre.value=c.nombre||'';alta.rfc.value=c.rfc||'';
    el('titulo-alta').textContent='Editar cliente '+c.id;el('guardar-cliente').textContent='Guardar cambios';
    el('cancelar-edicion').hidden=false;el('sec-alta').scrollIntoView({block:'nearest'});alta.nombre.focus();
    mensaje('Editando al cliente '+c.id+'. Cambia los datos y presiona Guardar cambios.');
  });
  const estado=boton(c.activo?'Desactivar':'Activar',async()=>{
    const nombre=etiquetaCliente(c);
    if(!await confirmar(c.activo?'¿Desactivar cliente?':'¿Activar cliente?',
      nombre+(c.activo?'. Conserva su historial, pero ya no aparecerá al emitir facturas.':'. Volverá a aparecer al emitir facturas.'),
      c.activo?'Desactivar':'Activar'))return;
    await api('estado_cliente',{cliente:c.id,activo:!c.activo});
    await realizado('Cliente '+nombre+(c.activo?' desactivado.':' activado.'));
  });
  const eliminar=boton('Eliminar',async()=>{
    const nombre=etiquetaCliente(c);
    if(!await confirmar('¿Eliminar cliente?',nombre+'. Solo se puede eliminar un cliente sin facturas. Esta acción es definitiva.','Eliminar'))return;
    await api('eliminar_cliente',{cliente:c.id});
    if(editandoCliente===c.id)terminarEdicion();
    await realizado('Cliente '+nombre+' eliminado.');
  });
  eliminar.className='peligro';
  return [editar,estado,eliminar];
}
function terminarEdicion(){
  editandoCliente=undefined;el('alta').reset?.();el('titulo-alta').textContent='Alta de cliente';
  el('guardar-cliente').textContent='Guardar cliente';el('cancelar-edicion').hidden=true;
}
el('cancelar-edicion').onclick=()=>{terminarEdicion();mensaje('Edición cancelada.');};
el('buscar-clientes').addEventListener('input',()=>{if(datos)pintarClientes();});
function facturasFiltradas(){
  const f=Object.fromEntries(new FormData(el('filtros-facturas')));
  const texto=normalizar(f.texto);
  return (datos.facturas||[]).filter(x=>(!texto||normalizar(x.cliente).includes(texto)||String(x.id)===texto)
    &&(!f.estado||x.estado===f.estado)&&(!f.desde||x.fecha>=f.desde)&&(!f.hasta||x.fecha<=f.hasta));
}
function pintarFacturas(){
  const filas=facturasFiltradas(), total=(datos.facturas||[]).length;
  el('conteo-facturas').textContent=(filas.length===total?'':filas.length+' de ')+total+(total===1?' factura':' facturas');
  el('facturas').replaceChildren(tabla(filas,columnasFacturas,async id=>verFactura(await api('comprobante',{factura:id}))));
}
el('filtros-facturas').addEventListener('input',()=>{if(datos)pintarFacturas();});
el('filtros-facturas').addEventListener('reset',()=>setTimeout(()=>{if(datos)pintarFacturas();}));
el('filtros-facturas').addEventListener('submit',e=>e.preventDefault());
el('csv-facturas').onclick=()=>{
  if(!datos)return;
  descargarCSV('facturas',facturasFiltradas(),columnasFacturas);mensaje('Archivo facturas.csv descargado.');
};
async function pintarTasas(){
  const historial=await api('tasas');
  const hoy=new Date().toLocaleDateString('en-CA');
  const vigente=historial.find(t=>String(t.desde)<=hoy);
  el('tasas-vigentes').textContent=vigente?'Vigentes hoy: IVA '+vigente.iva/100+' % · Retención de ISR '+vigente.retencion/100+' %':'';
  el('historial-tasas').replaceChildren(tabla(historial.map(t=>({desde:t.desde,tasa_iva:t.iva/100+' %',tasa_isr:t.retencion/100+' %',
    vigencia:String(t.desde)>hoy?'Programada':(t===vigente?'Vigente':'Anterior')})),{desde:'Desde',tasa_iva:'IVA',tasa_isr:'Retención de ISR',vigencia:'Situación'}));
}
function pintarCatalogo(){
  const filas=(datos.servicios||[]).map(s=>({id:s.id,nombre:s.nombre,precio:s.precio,
    caracteristicas:nombresCaracteristicas(s).join(', ')}));
  el('tabla-catalogo').replaceChildren(tabla(filas,{id:'N.º',nombre:'Servicio',precio:'Precio',caracteristicas:'Características'}));
}
function mostrarCaracteristicasServicio(){
  const servicio=datos?.servicios?.find(s=>String(s.id)===String(el('servicio').value));
  const nombres=nombresCaracteristicas(servicio);
  el('detalle-servicio').textContent=servicio?(nombres.length?'Incluye: '+nombres.join(', ')+'.':'Este servicio no tiene características asignadas.'):'';
}
function mostrarCaracteristicasActuales(){
  const lista=el('lote').elements?.servicios;
  const elegidos=lista?Array.from(lista.selectedOptions,o=>Number(o.value)):[];
  if(elegidos.length!==1){
    el('actuales').textContent=elegidos.length?elegidos.length+' servicios seleccionados.':'';
    return;
  }
  const servicio=datos?.servicios?.find(s=>s.id===elegidos[0]);
  if(!servicio){el('actuales').textContent='';return;}
  const nombres=nombresCaracteristicas(servicio);
  el('actuales').textContent=servicio.nombre+' tiene: '+(nombres.length?nombres.join(', ')+'.':'ninguna característica.');
}
el('servicio').addEventListener('change',mostrarCaracteristicasServicio);
el('lote').addEventListener('change',e=>{if(e.target?.name==='servicios')mostrarCaracteristicasActuales();});
async function realizado(texto){
  const version=versionSesion;
  mensaje(texto);
  try {await recargar();}
  catch {if(version===versionSesion)mensaje(texto+' No se pudo actualizar la vista. Vuelve a entrar para consultarla.',true);}
}
const llaveEnvio=()=> 'facturacion:emision:'+datos.usuario;
async function entrar(){
  await recargar(); el('acceso').hidden=true; el('trabajo').hidden=false; el('perfil').hidden=false;
  el('estado').textContent='Sesión activa'; el('identidad').textContent=datos.rol[0].toUpperCase()+datos.rol.slice(1);
  const admin=datos.rol==='administrador',auditor=datos.rol==='auditor';
  const menu=el('menu');menu.replaceChildren();
  for(const [id,etiqueta] of Object.entries(vistas)){
    if((id==='catalogo'&&!admin)||(id==='emision'&&auditor)) continue;
    const b=boton(etiqueta,()=>verVista(id));b.dataset.vista=id;menu.append(b);
  }
  el('sec-cobro').hidden=auditor;el('sec-cancelacion').hidden=!admin;el('sec-cerrar').hidden=!admin;el('sec-alta').hidden=auditor;
  el('eventos').hidden=datos.rol==='operador';el('bloque-eventos').hidden=datos.rol==='operador';
  el('bloque-cierres').hidden=datos.rol==='operador';
  verVista(auditor?'historial':'emision');
  clave=crypto.randomUUID();
  limpiarEnviosDeOtrasCuentas(auditor ? undefined : llaveEnvio());
  if(!auditor){
    let previo;
    try {previo=sessionStorage.getItem(llaveEnvio());} catch {mensaje('Habilita el almacenamiento de la pestaña para emitir facturas.',true);}
    if(previo){
      const p=JSON.parse(previo);
      if(Array.isArray(p.conceptos)&&typeof p.clave==='string'){
        envio=p;conceptos=p.conceptos;clave=p.clave;el('cliente').value=String(p.cliente);
        mensaje('Hay una emisión pendiente de verificar. Recupera el resultado con la misma referencia.');
      }
    }
  }
  actualizarResumen();
}
el('salir').onclick=()=>tarea(async()=>{
  const detalle=envio?'Hay una emisión pendiente de verificar. Si cierras sesión se quitará el borrador. Consulta las facturas recientes antes de volver a emitir.':
    conceptos.length?'Se descartarán los conceptos del borrador.':'Para continuar tendrás que identificarte de nuevo.';
  if(!await confirmar('¿Cerrar sesión?',detalle,'Cerrar sesión')) return;
  if(window.accesoAWS){
    mostrarAcceso();
    return window.accesoAWS.salir();
  }
  await api('salir');mostrarAcceso();mensaje('Sesión cerrada.');
});
async function cargarSesion(){
  try {
    await entrar();
    el('retomar').hidden=true;
    if(!envio)mensaje('Sesión iniciada.');
  } catch(e){
    if(e.estado===403)mostrarAcceso();
    if(!e.estado || e.estado>=500){
      el('retomar').hidden=false;
      el('acceso').hidden=true;
      throw new Error('No se pudo cargar el panel. Vuelve a cargar tu sesión.');
    }
    throw e;
  }
}
el('retomar').onclick=()=>tarea(cargarSesion,el('retomar'));
if(el('login'))formulario('login',async(p,form)=>{
  await api('entrar',p);
  form.elements.clave.value='';
  await cargarSesion();
});
function reiniciar(){conceptos=[];envio=undefined;clave=crypto.randomUUID();el('agregar').hidden=true;}
function actualizarResumen(){
  const lista=el('lineas');lista.replaceChildren();
  let subtotal=0, unidades=0;
  for(const [i,l] of conceptos.entries()){
    const s=datos.servicios.find(s=>s.id===l.servicio);
    const importe=(s?.precio || 0)*l.cantidad;
    subtotal+=importe;unidades+=l.cantidad;
    const tr=lista.insertRow();
    for(const valor of [s?.nombre || 'Servicio no disponible',l.cantidad,moneda(s?.precio || 0),moneda(importe)]) tr.insertCell().textContent=valor;
    const quitar=boton('×',()=>{conceptos.splice(i,1);clave=crypto.randomUUID();});
    quitar.className='quitar';quitar.setAttribute('aria-label','Quitar concepto '+(i+1));quitar.disabled=Boolean(envio);tr.insertCell().append(quitar);
  }
  if(!conceptos.length){const td=lista.insertRow().insertCell();td.colSpan=5;td.className='vacio';td.textContent='Agrega un servicio para calcular la factura.';}
  const descuento=unidades>=10?Math.floor((subtotal*5+50)/100):0;
  const impuesto=tasa=>Math.floor(((subtotal-descuento)*tasa+5000)/10000);
  const iva=impuesto(datos.tasas.iva),retencion=impuesto(datos.tasas.retencion);
  const total=subtotal-descuento+iva-retencion;
  for(const [id,valor] of Object.entries({subtotal,descuento,iva,retencion,total})) el(id).textContent=moneda(['retencion','descuento'].includes(id)&&valor?-valor:valor);
  el('et-iva').textContent='IVA ('+datos.tasas.iva/100+' %)';el('et-retencion').textContent='ISR retenido ('+datos.tasas.retencion/100+' %)';
  el('emitir').disabled=!envio&&(!conceptos.length||!el('cliente').value);
  el('emitir').textContent=envio?'Verificar emisión':'Emitir factura';
  el('vaciar').disabled=!conceptos.length;el('cliente').disabled=Boolean(envio);
  el('abrir-concepto').disabled=Boolean(envio);if(envio)el('agregar').hidden=true;
  return total;
}
el('abrir-concepto').onclick=()=>{el('agregar').hidden=!el('agregar').hidden;if(!el('agregar').hidden)el('servicio').focus();};
formulario('agregar',()=>{
  if(envio||conceptos.length>=30)throw new Error('Revisa el borrador. El máximo es de 30 conceptos.');
  const servicio=Number(el('servicio').value),cantidad=Number(el('cantidad').value);
  if(!datos.servicios.some(s=>s.id===servicio)||!Number.isInteger(cantidad)||cantidad<1||cantidad>999)throw new Error('Selecciona un servicio y una cantidad de 1 a 999.');
  conceptos.push({servicio,cantidad});clave=crypto.randomUUID();el('agregar').hidden=true;el('cantidad').value='1';mensaje('Concepto agregado.');
});
el('vaciar').onclick=()=>tarea(async()=>{
  if(!await confirmar('¿Descartar el borrador?',envio?'Consulta las facturas recientes antes de volver a emitir. La operación anterior pudo completarse.':'Se quitarán todos los conceptos de esta factura.','Descartar'))return;
  sessionStorage.removeItem(llaveEnvio());reiniciar();mensaje('Borrador descartado.');
});
el('cliente').onchange=()=>{clave=crypto.randomUUID();actualizarResumen();};
el('emitir').onclick=()=>tarea(async()=>{
  const total=actualizarResumen();
  if(!envio){
    const cliente=el('cliente').selectedOptions[0];
    if(!cliente?.value||!conceptos.length)return;
    if(!await confirmar('¿Emitir esta factura?',cliente.textContent+' · '+conceptos.length+' concepto(s) · Total '+moneda(total)+' MXN.','Emitir factura'))return;
    const solicitud={cliente:Number(cliente.value),clave,conceptos:[...conceptos],total_esperado:total};
    try {sessionStorage.setItem(llaveEnvio(),JSON.stringify(solicitud));}
    catch {throw new Error('Habilita el almacenamiento de la pestaña antes de emitir.');}
    envio=solicitud;
  }
  el('emitir').disabled=true;el('emitir').textContent='Procesando emisión…';
  let f;
  try {f=await api('emitir',envio);}
  catch(e){
    if(datos&&[400,403,404,409,422].includes(e.estado)){
      sessionStorage.removeItem(llaveEnvio());envio=undefined;clave=crypto.randomUUID();await recargar();
    }
    throw e;
  }
  sessionStorage.removeItem(llaveEnvio());reiniciar();verFactura(f);
  await realizado('Factura '+f.id+' emitida a '+(f.cliente_nombre||f.rfc||'el cliente')+' por '+moneda(f.total)+' MXN'+
    (f.retencion?' (incluye IVA de '+moneda(f.iva)+' y retención de ISR de '+moneda(f.retencion)+')':'')+'. Puedes imprimirla o guardarla en PDF desde el comprobante.');
});
formulario('alta',async(p,form)=>{
  const nombre=p.nombre.trim(),rfc=p.rfc.trim().toUpperCase();
  if(!nombre&&!rfc)throw new Error('Escribe el nombre, el RFC o ambos.');
  if(rfc&&!formatoRfcValido(rfc))throw new Error('Revisa el RFC: las letras iniciales, la fecha y los tres caracteres finales.');
  const solicitud={};
  if(nombre)solicitud.nombre=nombre;
  if(rfc)solicitud.rfc=rfc;
  const descripcion=(nombre||'Sin nombre')+' · '+(rfc||'Sin RFC');
  if(editandoCliente){
    const id=editandoCliente;
    if(!await confirmar('¿Guardar cambios del cliente '+id+'?',descripcion,'Guardar cambios'))return;
    await api('editar_cliente',{cliente:id,nombre:nombre||null,rfc:rfc||null});
    terminarEdicion();await realizado('Cliente '+id+' actualizado: '+descripcion+'.');
    return;
  }
  if(!await confirmar('¿Guardar cliente?',descripcion,'Guardar cliente'))return;
  const c=await api('cliente',solicitud);form.reset();await realizado('Cliente '+(nombre||rfc)+' guardado. Ya puedes elegirlo al emitir una factura.');
  if(datos&&!envio&&!conceptos.length&&[...el('cliente').options].some(o=>o.value===String(c.cliente)))el('cliente').value=String(c.cliente);
});
function centavos(valor){
  if(!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(valor))throw new Error('Usa un importe positivo con hasta dos decimales.');
  const [entero,decimal='']=valor.split('.');return Number(entero)*100+Number(decimal.padEnd(2,'0'));
}
formulario('cobro',async(p,form)=>{
  const importe=centavos(p.pesos);
  if(!await confirmar('¿Registrar este pago?','Factura '+p.factura+' · '+moneda(importe)+' MXN · Referencia '+p.referencia,'Registrar pago'))return;
  const {pago_duplicado,...f}=await api('pago',{factura:Number(p.factura),referencia:p.referencia,importe});
  form.reset();verFactura(f);
  await realizado(pago_duplicado?'Ese pago ya estaba registrado con la referencia '+p.referencia+'; no se cobró dos veces.':
    'Pago de '+moneda(importe)+' registrado en la factura '+f.id+'. '+(f.saldo?'Saldo pendiente '+moneda(f.saldo)+'.':'La factura quedó pagada.'));
});
formulario('cancelacion',async(p,form)=>{
  if(!await confirmar('¿Cancelar la factura '+p.factura+'?',p.motivo+' · Esta acción es definitiva.','Cancelar factura'))return;
  verFactura(await api('cancelar',{factura:Number(p.factura),motivo:p.motivo}));form.reset();
  await realizado('Factura '+p.factura+' cancelada. Su saldo quedó en $0.00 y ya no admite pagos.');
});
formulario('tarifas',async(p,form)=>{
  const precio=centavos(p.pesos);
  if(!await confirmar('¿Cambiar la tarifa?',form.elements.servicio.selectedOptions[0].textContent+' → '+moneda(precio)+' MXN.','Guardar tarifa'))return;
  const nombreServicio=datos.servicios.find(s=>s.id===Number(p.servicio))?.nombre||'el servicio';
  await api('tarifa',{servicio:Number(p.servicio),precio});form.elements.pesos.value='';
  await realizado('Tarifa de '+nombreServicio+' actualizada a '+moneda(precio)+'. Las facturas ya emitidas conservan su precio.');
});
formulario('lote',async(_,form,boton)=>{
  const ids=nombre=>Array.from(form.elements[nombre].selectedOptions,o=>Number(o.value));
  const servicios=ids('servicios'),caracteristicas=ids('caracteristicas');
  const quitar=boton?.value==='quitar';
  const detalle=caracteristicas.length+' característica(s) '+(quitar?'de ':'a ')+servicios.length+' servicio(s).';
  if(!await confirmar(quitar?'¿Quitar características?':'¿Asignar características?',detalle,quitar?'Quitar':'Asignar'))return;
  await api(quitar?'quitar':'asignar',{servicios,caracteristicas});
  await realizado(quitar?'Se quitaron '+caracteristicas.length+' característica(s) de '+servicios.length+' servicio(s).':
    'Se asignaron '+caracteristicas.length+' característica(s) a '+servicios.length+' servicio(s).');
});
formulario('nuevo-servicio',async(p,form)=>{
  const nombre=p.nombre.trim();
  if(!nombre)throw new Error('Escribe el nombre del servicio.');
  const precio=centavos(p.pesos);
  if(!await confirmar('¿Agregar servicio?',nombre+' · '+moneda(precio)+' MXN','Agregar servicio'))return;
  await api('servicio',{nombre,precio});form.reset();
  await realizado('Servicio '+nombre+' agregado al catálogo por '+moneda(precio)+'.');
});
formulario('nueva-caracteristica',async(p,form)=>{
  const nombre=p.nombre.trim();
  if(!nombre)throw new Error('Escribe el nombre de la característica.');
  if(!await confirmar('¿Agregar característica?',nombre,'Agregar característica'))return;
  await api('caracteristica',{nombre});form.reset();
  await realizado('Característica '+nombre+' agregada. Ya puedes asignarla a los servicios.');
});
function puntosBase(valor,nombre){
  if(!/^\d{1,3}(?:\.\d{1,2})?$/.test(valor)||Number(valor)>100)throw new Error('Escribe '+nombre+' como porcentaje de 0 a 100, con hasta dos decimales.');
  const [entero,decimal='']=valor.split('.');return Number(entero)*100+Number(decimal.padEnd(2,'0'));
}
formulario('tasas',async(p,form)=>{
  const iva=puntosBase(p.iva,'el IVA'),retencion=puntosBase(p.retencion,'la retención de ISR');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(p.desde))throw new Error('Elige la fecha de inicio.');
  if(!await confirmar('¿Guardar tasas?','Desde '+p.desde+': IVA '+iva/100+' % y retención de ISR '+retencion/100+' %. Las facturas ya emitidas no cambian.','Guardar tasas'))return;
  await api('tasas',{desde:p.desde,iva,retencion});form.reset();
  await realizado('Tasas guardadas: desde '+p.desde+', IVA '+iva/100+' % y retención de ISR '+retencion/100+' %.');
});
formulario('cerrar',async p=>{
  if(!/^\d{4}-\d{2}(?:-\d{2})?$/.test(p.periodo))throw new Error('Usa AAAA-MM o AAAA-MM-DD.');
  if(!await confirmar('¿Generar el cierre?', 'Periodo '+p.periodo+'. Se conservará el importe de este cierre.','Generar cierre'))return;
  const cierre=await api('cierre',p);
  const contenido=document.createElement('div');
  contenido.append(tabla([{periodo:nombrePeriodo(cierre.periodo),neto:cierre.neto}],{periodo:'Periodo',neto:'Facturado neto'}),
    nodo('p','Facturas emitidas en el periodo menos las canceladas. Si el periodo ya estaba cerrado, se muestra la cifra guardada entonces.'));
  mostrar('Cierre de periodo',contenido);mensaje('Cierre de '+nombrePeriodo(cierre.periodo)+' generado: '+moneda(cierre.neto)+' facturado neto.');
});
function nombrePeriodo(periodo){
  const [anio,mes,dia]=periodo.split('-').map(Number);
  const fecha=new Date(Date.UTC(anio,mes-1,dia||1));
  const formato=dia?{day:'numeric',month:'long',year:'numeric'}:{month:'long',year:'numeric'};
  return new Intl.DateTimeFormat('es-MX',{...formato,timeZone:'UTC'}).format(fecha);
}
function describirEvento(e){
  const numero=String(e.entidad).split('#').pop();
  const servicio=e.accion==='tarifa'||String(e.entidad).startsWith('SERVICIO#');
  const tasas=e.accion==='tasas'||String(e.entidad).startsWith('TASAS#');
  const nombre=servicio?datos?.servicios?.find(s=>String(s.id)===numero)?.nombre:undefined;
  return {
    fecha:fechaHora(e.fecha),
    usuario:e.usuario===datos?.usuario?'Tú ('+(datos.rol||e.usuario)+')':(/^[0-9a-f-]{36}$/i.test(e.usuario)?'Cuenta '+e.usuario.slice(0,8):e.usuario),
    accion:acciones[e.accion]||e.accion,
    entidad:tasas?'Tasas desde '+numero:(servicio?'Servicio ':'Factura ')+numero+(nombre?' · '+nombre:''),
    detalle:e.detalle,
  };
}
async function mostrarSaldos(cursores=[null]){
  const sesion=datos;
  const peticion={paginado:true};
  const cursor=cursores[cursores.length-1];
  if(cursor)peticion.despues_de=cursor;
  const {filas,siguiente}=await api('saldos',peticion);
  if(!sesion || datos!==sesion)return;
  const contenido=document.createElement('div');
  contenido.append(tabla(filas,columnasSaldos));
  if(cursores.length>1 || siguiente){
    const navegacion=document.createElement('nav');
    navegacion.setAttribute('aria-label','Páginas de saldos');
    if(cursores.length>1)navegacion.append(boton('Anterior',()=>mostrarSaldos(cursores.slice(0,-1))));
    navegacion.append(nodo('span',' Página '+cursores.length+' '));
    if(siguiente)navegacion.append(boton('Siguiente',()=>mostrarSaldos([...cursores,siguiente])));
    contenido.append(navegacion);
  }
  if(filas.length){
    const pendiente=filas.reduce((suma,f)=>suma+(f.saldo||0),0);
    const atrasadas=filas.filter(f=>f.dias_vencidos>0).length;
    contenido.append(nodo('p',filas.length+' factura(s) en esta página · Pendiente por cobrar: '+moneda(pendiente)+
      ' · Con atraso: '+atrasadas+'.'));
  }
  contenido.append(botonCSV('saldos',filas,columnasSaldos));
  mostrar('Saldos y vencimientos',contenido);
}
el('antiguedad').onclick=()=>tarea(()=>mostrarSaldos());
el('eventos').onclick=()=>tarea(async()=>{
  const eventos=(await api('auditoria')).map(describirEvento);
  const contenido=document.createElement('div');
  contenido.append(tabla(eventos,columnasEventos),
    nodo('p','Los últimos 100 movimientos, del más reciente al más antiguo. La hora se muestra en la zona horaria de tu equipo.'),
    botonCSV('auditoria',eventos,columnasEventos));
  mostrar('Eventos de auditoría',contenido);
});
el('ver-cierres').onclick=()=>tarea(async()=>{
  const cierres=(await api('cierres')).map(c=>({periodo:nombrePeriodo(c.periodo),neto:c.neto,generado:fechaHora(c.generado)}));
  const contenido=document.createElement('div');
  contenido.append(tabla(cierres,columnasCierres),
    nodo('p','Facturado neto: facturas emitidas en el periodo menos las canceladas.'),botonCSV('cierres',cierres,columnasCierres));
  mostrar('Cierres generados',contenido);
});
tarea(async()=>{
  if(window.accesoAWS){
    if(!(await window.accesoAWS.preparar()))return;
    programarCaducidad(window.accesoAWS.caduca());
  }
  try {await cargarSesion();} catch(e){
    if(window.accesoAWS&&el('retomar').hidden)window.accesoAWS.reintentar();
    if(e.estado!==401)throw e;
  }
}).then(()=>{if(window.accesoAWS&&!datos&&el('retomar').hidden&&el('login-aws').disabled)window.accesoAWS.reintentar();});


// Un historial restaurado debe volver a comprobar la sesión antes de mostrar datos.
document.addEventListener('visibilitychange',()=>{if(!document.hidden)comprobarVigencia();});
window.addEventListener('pagehide', e=>{
  if(!e.persisted)return;
  versionSesion++;
  limpiarVistaPrivada();
});
window.addEventListener('pageshow', e=>{
  comprobarVigencia();
  if(e.persisted)location.reload();
});
