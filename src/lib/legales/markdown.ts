/**
 * Formato sencillo de los documentos legales (términos, aviso): encabezados
 * con #, listas con "- ", tablas con "|", separadores "---" y **negritas**.
 * Lo usan el portal (React Native) y el PDF firmado (servidor, Deno), así que
 * no importa nada. Un texto sin "#" se lee como antes: párrafos, y los
 * renglones cortos sin puntuación final son encabezados.
 */
export type Bloque =
  | { tipo: 'titulo'; nivel: 1 | 2 | 3; texto: string }
  | { tipo: 'parrafo'; texto: string }
  | { tipo: 'lista'; elementos: string[] }
  | { tipo: 'tabla'; encabezado: string[]; filas: string[][] }
  | { tipo: 'separador' };

/** Partes de un renglón: texto normal y negritas (**así**). Los enlaces quedan como su texto. */
export function enLinea(texto: string): { texto: string; negrita: boolean }[] {
  const limpio = texto.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
  return limpio
    .split(/(\*\*[^*]+\*\*)/)
    .filter(Boolean)
    .map((p) => (p.startsWith('**') && p.endsWith('**') ? { texto: p.slice(2, -2), negrita: true } : { texto: p, negrita: false }));
}
export const textoPlano = (texto: string) => enLinea(texto).map((p) => p.texto).join('');

const celdas = (l: string) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());

export function bloques(md: string): Bloque[] {
  const conFormato = /^#{1,3} /m.test(md);
  const out: Bloque[] = [];
  const lineas = md.replace(/\r\n?/g, '\n').split('\n');
  let parrafo: string[] = [];
  const cerrar = () => {
    if (!parrafo.length) return;
    const texto = parrafo.join(' ').trim();
    parrafo = [];
    if (!texto) return;
    if (!conFormato && texto.length < 70 && !/[.:;]$/.test(texto)) out.push({ tipo: 'titulo', nivel: 3, texto });
    else out.push({ tipo: 'parrafo', texto });
  };
  for (let i = 0; i < lineas.length; i++) {
    const l = lineas[i].trim();
    if (!l) {
      cerrar();
      continue;
    }
    if (!conFormato) {
      parrafo.push(l);
      continue;
    }
    const h = /^(#{1,3}) +(.*)$/.exec(l);
    if (h) {
      cerrar();
      out.push({ tipo: 'titulo', nivel: h[1].length as 1 | 2 | 3, texto: h[2].trim() });
    } else if (/^-{3,}$/.test(l)) {
      cerrar();
      out.push({ tipo: 'separador' });
    } else if (/^[-*] +/.test(l)) {
      cerrar();
      const ultimo = out[out.length - 1];
      const el = l.replace(/^[-*] +/, '');
      if (ultimo?.tipo === 'lista') ultimo.elementos.push(el);
      else out.push({ tipo: 'lista', elementos: [el] });
    } else if (l.startsWith('|')) {
      cerrar();
      const filas: string[][] = [];
      for (; i < lineas.length && lineas[i].trim().startsWith('|'); i++) {
        const f = lineas[i].trim();
        if (/^\|[\s:|-]+\|$/.test(f)) continue; // renglón |---|---:|
        filas.push(celdas(f));
      }
      i--;
      if (filas.length) out.push({ tipo: 'tabla', encabezado: filas[0], filas: filas.slice(1) });
    } else parrafo.push(l);
  }
  cerrar();
  return out;
}
