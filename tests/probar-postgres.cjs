// PGlite se instala en la caché del usuario. Las tablas de esta prueba viven en memoria.
const { readFileSync } = require('node:fs');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createRequire } = require('node:module');
const dependencias = createRequire(path.join(process.argv[2], 'package.json'));
const { PGlite } = dependencias('@electric-sql/pglite');
const leerSQL = archivo => readFileSync(path.join(__dirname, '..', 'database', archivo), 'utf8');
const scripts = [
  '01_catalogo.sql', '02_catalogo_base.sql', '02_datos_catalogo.sql', '03_facturacion.sql',
  '04_procedimientos.sql', '05_prueba_emision.sql', '06_operaciones.sql',
  '07_prueba_operaciones.sql'
];

async function probar() {
  const db = new PGlite();
  try {
    for (const archivo of scripts) {
      console.log('Ejecutando', archivo);
      await db.exec(leerSQL(archivo));
    }
    const nombres = async tabla => (await db.query(`SELECT nombre FROM ${tabla}`)).rows.map(f => f.nombre);
    const servicios = await nombres('servicios');
    const caracteristicas = await nombres('caracteristicas');
    assert.equal(servicios.length, 100);
    assert.equal(new Set(servicios).size, 100);
    assert.equal(caracteristicas.length, 50);
    assert.equal(new Set(caracteristicas).size, 50);
    assert.ok(![...servicios, ...caracteristicas].some(n => /de prueba \d+$/i.test(n)));

    const servicio = async () => (await db.query("SELECT servicio_id,nombre,precio FROM servicios WHERE codigo='S1'")).rows[0];
    const original = await servicio();
    await db.exec(`UPDATE servicios SET nombre='Servicio de prueba 1', precio=321 WHERE codigo='S1';
                   UPDATE caracteristicas SET nombre='Entrega acordada con el cliente' WHERE codigo='C1';`);
    for (let i = 0; i < 2; i++) {
      await db.exec(leerSQL('02_catalogo_base.sql'));
      await db.exec(leerSQL('02_datos_catalogo.sql'));
    }
    const migrado = await servicio();
    assert.equal(migrado.servicio_id, original.servicio_id);
    assert.equal(migrado.nombre, original.nombre);
    assert.equal(Number(migrado.precio), 321);
    const propia = await db.query("SELECT nombre FROM caracteristicas WHERE codigo='C1'");
    assert.equal(propia.rows[0].nombre, 'Entrega acordada con el cliente');
    console.log('PRUEBA SUPERADA: factura $117.60, pago $50.00 y saldo $67.60 tras repetir el pago.');
  } finally {
    await db.close();
  }
}
probar().catch(error => { console.error(error.message); process.exitCode = 1; });
