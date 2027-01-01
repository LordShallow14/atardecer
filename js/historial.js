// Historial de predicciones, guardado en el navegador de este dispositivo.
// Cada predicción se puede calificar después con lo que pasó de verdad,
// y con eso se mide qué tan bien acierta el modelo.

const CLAVE = 'atardecer.historial.v1';
const MAXIMO = 200;
export const ORDEN = ['pobre', 'normal', 'bueno', 'espectacular'];

export function cargar(almacen = globalThis.localStorage) {
  try {
    const lista = JSON.parse(almacen.getItem(CLAVE) || '[]');
    return Array.isArray(lista) ? lista : [];
  } catch {
    return [];
  }
}

export function guardar(lista, almacen = globalThis.localStorage) {
  try {
    almacen.setItem(CLAVE, JSON.stringify(lista.slice(0, MAXIMO)));
    return true;
  } catch {
    return false;
  }
}

/** Identifica un atardecer en un lugar: el mismo atardecer se actualiza, no se repite. */
export function idDe(atardecerISO, lat, lon) {
  return `${atardecerISO.slice(0, 13)}|${lat.toFixed(1)}|${lon.toFixed(1)}`;
}

/** Agrega o reemplaza una predicción. Conserva la calificación si ya existía. */
export function registrar(lista, entrada) {
  const anterior = lista.find((e) => e.id === entrada.id);
  const nueva = { ...entrada, real: anterior ? anterior.real ?? null : null };
  return [nueva, ...lista.filter((e) => e.id !== entrada.id)].slice(0, MAXIMO);
}

export function calificar(lista, id, real) {
  return lista.map((e) => (e.id === id ? { ...e, real: ORDEN.includes(real) ? real : null } : e));
}

export function quitar(lista, id) {
  return lista.filter((e) => e.id !== id);
}

/**
 * Acierto acumulado sobre las predicciones ya calificadas.
 * sesgo > 0: el modelo promete más de lo que pasa; < 0: se queda corto.
 */
export function resumen(lista) {
  const calificadas = lista.filter((e) => ORDEN.includes(e.real) && ORDEN.includes(e.categoria));
  if (calificadas.length === 0) return { calificadas: 0, exactas: 0, cercanas: 0, sesgo: 0 };
  let exactas = 0;
  let cercanas = 0;
  let suma = 0;
  for (const e of calificadas) {
    const d = ORDEN.indexOf(e.categoria) - ORDEN.indexOf(e.real);
    if (d === 0) exactas++;
    if (Math.abs(d) <= 1) cercanas++;
    suma += d;
  }
  return { calificadas: calificadas.length, exactas, cercanas, sesgo: suma / calificadas.length };
}
