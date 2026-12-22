import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { bloques, enLinea, textoPlano } from './markdown.ts';

test('términos con formato: encabezados, tablas, listas y negritas', () => {
  const sql = readFileSync(new URL('../../../supabase/migrations/20261231000001_terminos_anticipo_15.sql', import.meta.url), 'utf8');
  const md = /\$t\$([\s\S]*)\$t\$/.exec(sql)![1];
  const b = bloques(md);
  assert.deepEqual(b[0], { tipo: 'titulo', nivel: 1, texto: 'RANCHO LAS LOMAS' });
  assert.equal(b.filter((x) => x.tipo === 'titulo' && x.nivel === 3).length, 18);
  const tablas = b.filter((x) => x.tipo === 'tabla');
  assert.equal(tablas.length, 3);
  assert.deepEqual(tablas[0].tipo === 'tabla' && tablas[0].encabezado, ['Especie o concepto', 'Tarifa']);
  assert.equal(b.filter((x) => x.tipo === 'lista').length, 2);
  assert.deepEqual(enLinea('un anticipo fijo de **USD 1,500 por ejemplar contratado**, sin'), [
    { texto: 'un anticipo fijo de ', negrita: false },
    { texto: 'USD 1,500 por ejemplar contratado', negrita: true },
    { texto: ', sin', negrita: false },
  ]);
  assert.equal(textoPlano('[www.x.mx](https://www.x.mx)'), 'www.x.mx');
});

test('texto sin formato: párrafos y encabezados cortos, como antes', () => {
  assert.deepEqual(bloques('Reservaciones\n\nToda reservación está sujeta.\nSegunda línea.'), [
    { tipo: 'titulo', nivel: 3, texto: 'Reservaciones' },
    { tipo: 'parrafo', texto: 'Toda reservación está sujeta. Segunda línea.' },
  ]);
});
