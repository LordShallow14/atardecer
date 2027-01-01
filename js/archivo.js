// Archivo propio de atardeceres reales: fotos viejas (o nuevas) con su fecha,
// cruzadas con el tiempo que hacía ese día. Sirve para dos cosas: ver "días
// parecidos" al que se está prediciendo, con la foto de cómo salió de verdad,
// y medir qué tan bien acierta el modelo.
//
// Ojo con el sesgo: uno le toma fotos sobre todo a los atardeceres bonitos.
// Por eso el archivo importado NO corrige el puntaje; solo el historial de
// predicciones hechas antes de ver el cielo sirve para eso.

export const ORDEN = ['pobre', 'normal', 'bueno', 'espectacular'];
const CLAVE = 'atardecer.archivo.v1';
const MAXIMO = 300;

const limitar = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));

export function cargar(almacen = globalThis.localStorage) {
  try {
    const lista = JSON.parse(almacen.getItem(CLAVE) || '[]');
    return Array.isArray(lista) ? lista : [];
  } catch {
    return [];
  }
}

/** Guarda. Si no cabe, va soltando las fotos más viejas hasta que quepa. */
export function guardar(lista, almacen = globalThis.localStorage) {
  let intento = lista.slice(0, MAXIMO);
  while (intento.length > 0) {
    try {
      almacen.setItem(CLAVE, JSON.stringify(intento));
      return intento.length;
    } catch {
      intento = intento.slice(0, Math.floor(intento.length * 0.8));
    }
  }
  try {
    almacen.setItem(CLAVE, '[]');
  } catch {
    /* sin almacenamiento */
  }
  return 0;
}

export function agregar(lista, registro) {
  return [registro, ...lista.filter((e) => e.id !== registro.id)].slice(0, MAXIMO);
}
export function calificar(lista, id, real) {
  return lista.map((e) => (e.id === id ? { ...e, real: ORDEN.includes(real) ? real : null } : e));
}
export function quitar(lista, id) {
  return lista.filter((e) => e.id !== id);
}

/**
 * Cuánto color de atardecer hay en una foto (0 a 100): qué parte de la imagen
 * está en tonos cálidos o rosados y qué tan saturados son.
 */
export function medirColor(datos, ancho, alto) {
  let calidos = 0;
  let fuerza = 0;
  let contados = 0;
  const n = ancho * alto;
  for (let i = 0; i < n; i++) {
    const r = datos[i * 4] / 255;
    const g = datos[i * 4 + 1] / 255;
    const b = datos[i * 4 + 2] / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if (lum < 0.1) continue; // siluetas y suelo oscuro no cuentan
    contados++;
    const sat = max > 0 ? (max - min) / max : 0;
    if (sat < 0.22 || max !== r) continue; // el rojo manda: del magenta al amarillo
    calidos++;
    fuerza += sat * Math.min(1, lum / 0.5);
  }
  if (contados < n * 0.15) return null; // casi todo negro: no se puede medir
  const parte = calidos / contados;
  const intensidad = calidos ? fuerza / calidos : 0;
  return Math.round(100 * limitar(parte * 1.5) * limitar(0.35 + intensidad));
}

/** Categoría que sugiere el color medido. El usuario la puede corregir. */
export function sugerir(color) {
  if (color === null) return null;
  if (color >= 62) return 'espectacular';
  if (color >= 38) return 'bueno';
  if (color >= 16) return 'normal';
  return 'pobre';
}

/** Los rasgos del cielo que se comparan entre días (todos de 0 a 1). */
export function rasgosDe(pron) {
  const { partes, medidas } = pron;
  return {
    lienzo: medidas.altasYMedias,
    bajas: medidas.bajas,
    despeje: partes.despeje === null || partes.despeje === undefined ? 0.5 : partes.despeje,
    aire: partes.aire,
    lavado: partes.aireLavado ? 1 : 0,
  };
}

const PESO_RASGO = { lienzo: 1, bajas: 1, despeje: 1.2, aire: 0.5, lavado: 0.3 };

export function distancia(a, b) {
  let suma = 0;
  for (const [k, w] of Object.entries(PESO_RASGO)) {
    if (typeof a[k] !== 'number' || typeof b[k] !== 'number') continue;
    suma += w * (a[k] - b[k]) ** 2;
  }
  return Math.sqrt(suma);
}

/**
 * Días del archivo con un cielo parecido, del más al menos parecido.
 * Solo cuentan los que tienen resultado (calificado o sugerido por la foto).
 */
export function parecidos(lista, rasgos, { maximo = 6, hasta = 0.38, excluir = null } = {}) {
  return lista
    .filter((e) => e.rasgos && e.id !== excluir && ORDEN.includes(e.real ?? e.sugerida))
    .map((e) => ({ ...e, resultado: e.real ?? e.sugerida, lejos: distancia(rasgos, e.rasgos) }))
    .filter((e) => e.lejos <= hasta)
    .sort((a, b) => a.lejos - b.lejos)
    .slice(0, maximo);
}

/** Cuántos de esos días salieron de cada forma. */
export function repartoDe(dias) {
  const r = Object.fromEntries(ORDEN.map((id) => [id, 0]));
  for (const d of dias) r[d.resultado]++;
  return r;
}
