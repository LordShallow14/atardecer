// Pronóstico y calidad del aire desde Open-Meteo (gratis, sin clave).
// Se consulta el lugar y varios puntos a lo largo del rumbo por donde se pone el sol.

import { destino } from './sol.js';
import { PESOS } from './pesos.js';

const URL_PRONOSTICO = 'https://api.open-meteo.com/v1/forecast';
const URL_AIRE = 'https://air-quality-api.open-meteo.com/v1/air-quality';
const URL_LUGARES = 'https://geocoding-api.open-meteo.com/v1/search';

const DIA_MS = 86400000;
export const DIAS_ATRAS = 88; // hasta dónde guarda datos el servicio de pronóstico
export const DIAS_ADELANTE = 14;

const VARIABLES = [
  'cloud_cover_low', 'cloud_cover_mid', 'cloud_cover_high',
  'visibility', 'relative_humidity_2m', 'precipitation', 'wind_speed_10m',
].join(',');

function falla(codigo, mensaje) {
  const e = new Error(mensaje);
  e.codigo = codigo;
  return e;
}

const fechaUTC = (ms) => new Date(ms).toISOString().slice(0, 10);
const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);

/** Índice de la última hora que no pasa de `unix` (segundos). -1 si queda fuera. */
export function indiceHora(tiempos, unix) {
  if (!tiempos || tiempos.length === 0 || unix < tiempos[0]) return -1;
  let i = 0;
  while (i + 1 < tiempos.length && tiempos[i + 1] <= unix) i++;
  return i;
}

/** Valor de una serie horaria en un instante, interpolando entre las dos horas vecinas. */
export function valorEn(serie, tiempos, unix) {
  const i = indiceHora(tiempos, unix);
  if (i < 0 || !serie) return null;
  const a = num(serie[i]);
  const b = i + 1 < serie.length ? num(serie[i + 1]) : null;
  if (a === null) return b;
  if (b === null) return a;
  const f = (unix - tiempos[i]) / (tiempos[i + 1] - tiempos[i]);
  return a + (b - a) * Math.min(1, Math.max(0, f));
}

/** Capas de nubes en el instante pedido. */
export function extraerCapas(hourly, unix) {
  return {
    bajas: valorEn(hourly.cloud_cover_low, hourly.time, unix),
    medias: valorEn(hourly.cloud_cover_mid, hourly.time, unix),
    altas: valorEn(hourly.cloud_cover_high, hourly.time, unix),
  };
}

/** Todo lo que el puntaje necesita del lugar en el instante pedido. */
export function extraerLocal(hourly, unix) {
  const t = hourly.time;
  const i = indiceHora(t, unix);
  const lluvia = hourly.precipitation ?? [];
  // La precipitación de cada hora es la suma de la hora anterior: la del
  // atardecer es la mayor entre la hora en curso y la siguiente.
  const ahora = i < 0 ? null : Math.max(num(lluvia[i]) ?? 0, num(lluvia[i + 1]) ?? 0);
  let previa = null;
  if (i >= 0) {
    previa = 0;
    for (let k = Math.max(0, i - 7); k < i; k++) previa += num(lluvia[k]) ?? 0;
  }
  return {
    ...extraerCapas(hourly, unix),
    visibilidadM: valorEn(hourly.visibility, t, unix),
    humedad: valorEn(hourly.relative_humidity_2m, t, unix),
    vientoKmh: valorEn(hourly.wind_speed_10m, t, unix),
    lluviaAhoraMm: ahora,
    lluviaPreviaMm: previa,
  };
}

async function pedirJSON(url, fetchFn) {
  let respuesta;
  try {
    respuesta = await fetchFn(url);
  } catch {
    throw falla('sin_conexion', 'No hay conexión con el servicio del tiempo.');
  }
  let cuerpo = null;
  try {
    cuerpo = await respuesta.json();
  } catch {
    /* se maneja abajo */
  }
  if (!respuesta.ok || !cuerpo || cuerpo.error) {
    throw falla('servicio', (cuerpo && cuerpo.reason) || `El servicio del tiempo respondió ${respuesta.status}.`);
  }
  return cuerpo;
}

/**
 * Pide el pronóstico del lugar y del horizonte para un atardecer.
 * Devuelve { local, horizonte, aire, zona, elevacion, nubesEnFoto }.
 * nubesEnFoto: lo que el pronóstico daba a la hora de la foto, para contrastarlo con ella.
 */
export async function pedirClima({
  lat, lon, azimut, atardecer,
  instanteFoto = null,
  distanciasKm = PESOS.horizonte.distanciasKm,
  ahora = new Date(),
  fetchFn = fetch,
}) {
  const ms = atardecer.valueOf();
  if (ms < ahora.valueOf() - DIAS_ATRAS * DIA_MS) {
    throw falla('muy_antigua', 'Ese atardecer es de hace más de tres meses: ya no hay datos del tiempo de ese día.');
  }
  if (ms > ahora.valueOf() + DIAS_ADELANTE * DIA_MS) {
    throw falla('muy_lejos', 'Ese atardecer está a más de dos semanas: todavía no hay pronóstico.');
  }

  const unix = Math.round(ms / 1000);
  const puntos = [{ km: 0, lat, lon }, ...distanciasKm.map((km) => ({ km, ...destino(lat, lon, azimut, km) }))];
  const inicio = fechaUTC(ms - DIA_MS);
  const fin = fechaUTC(ms + DIA_MS);
  const comunes = `&start_date=${inicio}&end_date=${fin}&timeformat=unixtime&timezone=auto`;

  const urlPronostico =
    `${URL_PRONOSTICO}?latitude=${puntos.map((p) => p.lat.toFixed(4)).join(',')}` +
    `&longitude=${puntos.map((p) => p.lon.toFixed(4)).join(',')}&hourly=${VARIABLES}${comunes}`;
  const urlAire =
    `${URL_AIRE}?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}` +
    `&hourly=aerosol_optical_depth,pm2_5,dust${comunes}`;

  const [pronostico, calidadAire] = await Promise.all([
    pedirJSON(urlPronostico, fetchFn),
    pedirJSON(urlAire, fetchFn).catch(() => null), // los aerosoles son opcionales
  ]);

  const respuestas = Array.isArray(pronostico) ? pronostico : [pronostico];
  const propio = respuestas[0];
  if (!propio || !propio.hourly || indiceHora(propio.hourly.time, unix) < 0) {
    throw falla('servicio', 'El servicio del tiempo no devolvió datos para esa hora.');
  }

  const horizonte = [];
  for (let i = 1; i < puntos.length; i++) {
    const r = respuestas[i];
    if (!r || !r.hourly) continue;
    horizonte.push({ km: puntos[i].km, lat: puntos[i].lat, lon: puntos[i].lon, ...extraerCapas(r.hourly, unix) });
  }

  let aire = null;
  if (calidadAire && calidadAire.hourly) {
    const h = calidadAire.hourly;
    aire = {
      aod: valorEn(h.aerosol_optical_depth, h.time, unix),
      pm25: valorEn(h.pm2_5, h.time, unix),
      polvo: valorEn(h.dust, h.time, unix),
    };
    if (aire.aod === null && aire.pm25 === null) aire = null;
  }

  let nubesEnFoto = null;
  if (instanteFoto) {
    const unixFoto = Math.round(instanteFoto.valueOf() / 1000);
    const capas = extraerCapas(propio.hourly, unixFoto);
    if (indiceHora(propio.hourly.time, unixFoto) >= 0 && capas.bajas !== null) nubesEnFoto = capas;
  }

  return {
    nubesEnFoto,
    local: extraerLocal(propio.hourly, unix),
    horizonte,
    aire,
    zona: propio.timezone || null,
    elevacion: num(propio.elevation),
  };
}

/** Busca lugares por nombre. Devuelve [{ nombre, detalle, lat, lon }]. */
export async function buscarLugar(texto, fetchFn = fetch) {
  const consulta = texto.trim();
  if (consulta.length < 2) return [];
  const cuerpo = await pedirJSON(
    `${URL_LUGARES}?name=${encodeURIComponent(consulta)}&count=6&language=es&format=json`,
    fetchFn,
  );
  return (cuerpo.results ?? []).map((r) => ({
    nombre: r.name,
    detalle: [r.admin1, r.country].filter(Boolean).join(', '),
    lat: r.latitude,
    lon: r.longitude,
  }));
}
