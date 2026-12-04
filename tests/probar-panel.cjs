// Ejecuta el panel real con una API en memoria en un perfil de navegador temporal.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {spawn} = require('node:child_process');
const {createInterface} = require('node:readline');
const carpeta = path.join(__dirname, '..', 'frontend');
const leer = nombre => fs.readFileSync(path.join(carpeta, nombre), 'utf8');
const navegador = process.argv[2];
if (!navegador) throw new Error('Indica la ruta de Chrome o Edge.');

function preparar(){
  const estado = window.prueba = {accesos:0, envios:[], autenticado:sessionStorage.getItem('fixture:sesion')==='activa'};
  const factura={id:7,fecha:'2026-11-21',cliente_nombre:"O'Connor & Hijos <Norte>",rfc:'XAXX010101000',
    conceptos:[{nombre:'Consultoría',precio:10500,cantidad:1}],estado:'emitida',subtotal:10500,descuento:0,
    iva:1680,retencion:420,total:11760,saldo:11760,pagado:0};
  window.fetch = async(url, opciones)=>{
    const accion=url.split('/').pop(), p=JSON.parse(opciones.body);
    const respuesta=(valor,status=200)=>new Response(JSON.stringify(valor),{status});
    if(accion==='entrar'){
      estado.accesos++;
      estado.autenticado=true;
      sessionStorage.setItem('fixture:sesion','activa');
      const vence=Date.now()+3600000;
      sessionStorage.setItem('fixture:vence',String(vence));
      return respuesta({usuario:'prueba-ui',prueba_sesion:'prueba-de-pestana',sesion_vence_ms:vence});
    }
    if(!estado.autenticado || opciones.headers['X-Facturacion-Sesion']!=='prueba-de-pestana'){
      return respuesta({error:'Inicia sesión.'},401);
    }
    if(accion==='inicio'){
      const {id,fecha,retencion,total,estado:estadoFactura}=factura;
      const facturas=estado.envios.length<2 ? [] : [
        {estado:estadoFactura,total,retencion,fecha,id,cliente:factura.cliente_nombre,subtotal:10500,iva:1680,saldo:11760},
        {id:6,fecha,total:1000,retencion:0,estado:'emitida'},
        {id:5,fecha,total:500,estado:'emitida'}];
      return respuesta({rol:'operador',usuario:'prueba-ui',sesion_vence_ms:Number(sessionStorage.getItem('fixture:vence')),tasas:{iva:1600,retencion:400},
        clientes:[{id:1,nombre:"O'Connor & Hijos <Norte>"}],servicios:[{id:1,nombre:'Consultoría',precio:10500}],caracteristicas:[],facturas});
    }
    if(accion==='comprobante' && p.factura===factura.id)return respuesta(factura);
    if(accion==='saldos' && p.paginado===true){
      const cursor={vence:'2026-11-21',folio:200};
      if(p.despues_de && (p.despues_de.folio!==cursor.folio || p.despues_de.vence!==cursor.vence))
        throw new Error('Cursor de saldos inesperado');
      return respuesta(p.despues_de?{filas:[{folio:201,saldo:6760}],siguiente:null}
        :{filas:[{folio:200,saldo:11760}],siguiente:cursor});
    }
    if(accion==='emitir'){
      estado.envios.push(p);
      if(estado.envios.length===1)throw new Error('Respuesta interrumpida');
      return respuesta(factura);
    }
    throw new Error('Acción inesperada');
  };
}
async function recorrido(){
  const id=n=>document.getElementById(n);
  const pausa=()=>new Promise(r=>setTimeout(r,10));
  const afirmar=(condicion,texto)=>{if(!condicion)throw new Error(texto);};
  async function esperar(condicion, texto) {
    const fin = performance.now() + 8000;
    while (!condicion()) {
      if (performance.now() >= fin) throw new Error(texto);
      await pausa();
    }
  }
  try {
    await esperar(()=>!id('acceso').inert,'inicio bloqueado');
    if (!sessionStorage.getItem('fixture:tras-recarga')) {
      const login=id('login');login.elements.clave.value='clave temporal';
      login.requestSubmit();login.requestSubmit();
      await esperar(()=>!id('trabajo').hidden&&!id('trabajo').inert,'acceso incompleto');
      afirmar(prueba.accesos===1,'acceso repetido');
      sessionStorage.setItem('fixture:tras-recarga','1');
      location.reload();
      return;
    }
    await esperar(()=>!id('trabajo').hidden&&!id('trabajo').inert,'la sesión no se recuperó al recargar');
    afirmar(prueba.accesos===0,'la recarga volvió a enviar la clave');
    afirmar(id('facturas').querySelector('tbody').textContent==='Sin registros.','historial vacío sin mensaje');
    id('cliente').value='1';id('cliente').dispatchEvent(new Event('change'));
    afirmar(id('cliente').selectedOptions[0].textContent==="O'Connor & Hijos <Norte>",'nombre alterado');
    afirmar(id('emitir').disabled,'emisión vacía disponible');
    id('abrir-concepto').click();id('agregar').requestSubmit();
    await esperar(()=>!id('emitir').disabled,'concepto ausente');
    afirmar(id('et-retencion').textContent==='ISR retenido (4 %)'&&id('retencion').textContent==='-$4.20','ISR del resumen incorrecto');
    afirmar(id('total').textContent.includes('117.60'),'total incorrecto');
    id('emitir').click();id('emitir').click();await pausa();
    afirmar(id('confirmacion').open&&prueba.envios.length===0,'falta confirmación previa');
    id('confirmacion').querySelector('[value=volver]').click();
    await esperar(()=>!id('trabajo').inert,'confirmación anterior pendiente');
    afirmar(prueba.envios.length===0,'volver envió la factura');
    id('emitir').click();
    await esperar(()=>id('confirmacion').open,'no se abrió la confirmación');
    id('aceptar').click();
    await esperar(()=>id('emitir').textContent==='Verificar emisión','no permite recuperar');
    afirmar(prueba.envios.length===1&&id('cliente').disabled,'borrador pendiente editable');
    id('emitir').click();id('emitir').click();
    await esperar(()=>id('mensaje').textContent.includes('Factura 7 emitida'),'sin confirmación final');
    afirmar(prueba.envios.length===2&&JSON.stringify(prueba.envios[0])===JSON.stringify(prueba.envios[1]),'cambió la solicitud al reintentar');
    afirmar(!id('resultado').querySelector('norte')&&id('resultado').textContent.includes('<Norte>'),'el nombre dejó de ser texto');
    const isrComprobante=()=>[...id('resultado').querySelectorAll('tr')].filter(tr=>[...tr.cells].map(c=>c.textContent).join('|')==='ISR retenido|$4.20').length===1;
    afirmar(isrComprobante(),'ISR del comprobante incorrecto');
    afirmar(id('emitir').disabled&&!sessionStorage.getItem('facturacion:emision:prueba-ui'),'no se limpió el envío');
    afirmar(document.documentElement.scrollWidth<=innerWidth+1,'desbordamiento horizontal');
    await esperar(()=>!id('trabajo').inert,'envío aún pendiente');
    document.querySelector('button[data-vista="historial"]').click();
    await esperar(()=>!id('trabajo').inert && !id('historial').hidden,'historial pendiente');
    afirmar(id('historial').querySelector('article').textContent.includes('MXN'),'el historial no indica la moneda');
    const historial=id('facturas').querySelector('table');
    const columnas=fila=>[...fila.cells].map(c=>c.textContent);
    afirmar(columnas(historial.tHead.rows[0]).join('|')==='Folio|Fecha|Cliente|Subtotal|IVA|ISR retenido|Total|Saldo pendiente|Estado|Ver comprobante','columnas del historial incorrectas');
    const [emitida,sinIsr,anterior]=historial.tBodies[0].rows;
    afirmar(columnas(emitida).join('|')==="7|2026-11-21|O'Connor & Hijos <Norte>|$105.00|$16.80|$4.20|$117.60|$117.60|Emitida|Ver comprobante",'importes o folio incorrectos');
    afirmar(sinIsr.cells[5].textContent==='$0.00' && anterior.cells[5].textContent==='—','se confundió ISR cero con un dato ausente');
    emitida.querySelector('button').click();
    await esperar(()=>!id('trabajo').inert && !id('salida').hidden && isrComprobante(),'no se abrió el comprobante desde el historial');
    document.querySelector('button[data-vista="reportes"]').click();
    await esperar(()=>!id('trabajo').inert,'vista de reportes pendiente');
    id('antiguedad').click();
    await esperar(()=>!id('trabajo').inert && id('resultado').querySelector('nav button'),'falta continuación de saldos');
    const folio=()=>id('resultado').querySelector('tbody td').textContent;
    const avanzar=id('resultado').querySelector('nav button');
    afirmar(folio()==='200' && avanzar.textContent==='Siguiente','primera página incorrecta');
    avanzar.click();
    await esperar(()=>!id('trabajo').inert && folio()==='201','segunda página incorrecta');
    const volver=id('resultado').querySelector('nav button');
    afirmar(volver.textContent==='Anterior' && id('resultado').textContent.includes('67.60'),'navegación final o importe incorrectos');
    volver.click();
    await esperar(()=>!id('trabajo').inert && folio()==='200','regreso a primera página incorrecto');
    prueba.autenticado=false;
    let estadoCaducado;
    try {await api('inicio');} catch(e){estadoCaducado=e.estado;}
    afirmar(estadoCaducado===401&&!id('acceso').hidden&&id('trabajo').hidden,'sesión vencida visible');
    afirmar(!sessionStorage.getItem('facturacion:prueba-sesion'),'credencial vencida en la pestaña');
    document.body.dataset.veredicto='aprobado';
  } catch(e){document.body.dataset.veredicto='fallo '+e.message;}
  console.log('RESULTADO_PANEL='+document.body.dataset.veredicto+'|ancho='+innerWidth+'|');
}
async function probarVentana(archivo, perfil, ancho) {
  const argumentos = ['--headless','--disable-gpu','--no-first-run','--disable-extensions',
    '--enable-logging=stderr','--disable-renderer-backgrounding','--disable-background-timer-throttling',
    '--disable-backgrounding-occluded-windows','--disable-background-networking','--no-proxy-server',
    '--user-data-dir='+perfil,'--window-size='+ancho+',900',pathToFileURL(archivo).href];
  // El diálogo nativo entrega close en un ciclo real de renderizado.
  const hijo = spawn(navegador, argumentos, {stdio:['ignore','ignore','pipe'],windowsHide:true});
  const lineas = createInterface({input:hijo.stderr});
  let resultado, anchoReal;
  lineas.on('line', linea => {
    const marca = linea.match(/RESULTADO_PANEL=([^|]+)\|ancho=(\d+)\|/);
    if (!marca || resultado !== undefined) return;
    resultado = marca[1];
    anchoReal = Number(marca[2]);
    hijo.kill();
  });
  const limite = setTimeout(() => hijo.kill(), 30000);
  try {
    await new Promise((resolve, reject) => {
      hijo.once('error', reject);
      hijo.once('close', resolve);
    });
  } finally {
    clearTimeout(limite);
    lineas.close();
  }
  if (resultado !== 'aprobado') throw new Error(resultado || 'El navegador terminó sin veredicto.');
  if ((ancho <= 650) !== (anchoReal <= 650)) throw new Error('No se ejercitó el diseño solicitado.');
  console.log('Panel verificado. Ancho de la vista: '+anchoReal+' px.');
}

async function probar() {
  const temporal = fs.mkdtempSync(path.join(os.tmpdir(),'facturacion-ui-'));
  try {
    const script=codigo=>'<script>'+codigo+'</script>';
    const pagina=leer('panel.html').replace('<link rel="stylesheet" href="/panel.css">',()=>'<style>'+leer('panel.css')+'</style>')
      .replace('<script src="/rfc.js"></script>',()=>script('('+preparar+')()')+script(leer('rfc.js')))
      .replace('<script src="/panel.js"></script>',()=>script(leer('panel.js'))+script('('+recorrido+')()'));
    const archivo=path.join(temporal,'panel.html');
    fs.writeFileSync(archivo,pagina);
    for (const ancho of [1440,390]) {
      await probarVentana(archivo, path.join(temporal,'perfil'+ancho), ancho);
    }
  } finally {
    fs.rmSync(temporal,{recursive:true,force:true,maxRetries:3});
  }
}

probar().catch(error => { console.error(error.message); process.exitCode=1; });
