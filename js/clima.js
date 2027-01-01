// Datos del tiempo desde Open-Meteo (gratis, sin clave):
//  - pronóstico del lugar y de varios puntos hacia donde se pone el sol,
//  - el mismo dato para fechas pasadas (archivo histórico),
//  - 51 pronósticos paralelos del modelo europeo (conjunto) y otros modelos,
//  - vientos a la altura de las nubes, para saber hacia dónde se mueven.

import { destino } from './sol.js';
import { PESOS } from './pesos.js';

const URL_PRONOSTICO = 'https://api.open-meteo.com/v1/forecast';
const URL_HISTORICO = 'https://historical-forecast-api.open-meteo.com/v1/forecast'; // desde 2021
const URL_REANALISIS = 'https://archive-api.open-meteo.com/v1/archive'; // más atrás, menos variables
const URL_CONJUNTO = 'https://ensemble-api.open-meteo.com/v1/ensemble';
const URL_AIRE = 'https://air-quality-api.open-meteo.com/v1/air-quality';
const URL_LUGARES = 'https://geocoding-api.open-meteo.com/v1/search';

const DIA_MS = 86400000;
export const DIAS_RECIENTES = 88; // hasta dónde llega hacia atrás el servicio de pronóstico
export const DIAS_ADELANTE = 14;

const NUBES = 'cloud_cover_low,cloud_cover_mid,cloud_cover_high';
// Niveles de presión que mueven cada capa de nubes (bajas, medias, altas).
const NIVELES = { bajas: '850hPa', medias: '600hPa', altas: '300hPa' };
const VIENTOS = Object.values(NIVELES).map((n) => `wind_speed_${n},wind_direction_${n}`).join(',');
const VARIABLES = `${NUBES},visibility,relative_humidity_2m,precipitation,wind_speed_10m,${VIENTOS}`;

export const MODELOS = [
  { id: 'ecmwf_ifs025', nombre: 'Europeo' },
  { id: 'gfs_seamless', nombre: 'EE. UU.' },
  { id: 'icon_seamless', nombre: 'Alemán' },
  { id: 'gem_seamless', nombre: 'Canadiense' },
  { id: 'meteofrance_seamless', nombre: 'Francés' },
  { id: 'jma_seamless', nombre: 'Japonés' },
];

function falla(codigo, mensaje) {
  const e = new Error(mensaje);
  e.codigo = codigo;
  return e;
}

const fechaUTC = (ms) => new Date(ms).toISOString().slice(0, 10);
const horaUTC = (ms) => new Date(ms).toISOString().slice(0, 13) + ':00';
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

/** Capas de nubes en el instante pedido. `sufijo` elige un miembro o un modelo. */
export function extraerCapas(hourly, unix, sufijo = '') {
  return {
    bajas: valorEn(hourly[`cloud_cover_low${sufijo}`], hourly.time, unix),
    medias: valorEn(hourly[`cloud_cover_mid${sufijo}`], hourly.time, unix),
    altas: valorEn(hourly[`cloud_cover_high${sufijo}`], hourly.time, unix),
  };
}

const capasCompletas = (c) => c.bajas !== null && c.medias !== null && c.altas !== null;

// La precipitación de cada hora es la suma de la hora anterior: la del
// atardecer es la mayor entre la hora en curso y la siguiente.
function lluviaEn(serie, tiempos, unix) {
  const i = indiceHora(tiempos, unix);
  if (i < 0 || !serie) return null;
  return Math.max(num(serie[i]) ?? 0, num(serie[i + 1]) ?? 0);
}

/** Todo lo que el puntaje necesita del lugar en el instante pedido. */
export function extraerLocal(hourly, unix) {
  const t = hourly.time;
  const i = indiceHora(t, unix);
  const lluvia = hourly.precipitation ?? [];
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
    lluviaAhoraMm: lluviaEn(lluvia, t, unix),
    lluviaPreviaMm: previa,
  };
}

/** Viento que mueve cada capa de nubes: velocidad y rumbo del que viene. */
export function extraerVientos(hourly, unix) {
  const salida = {};
  for (const [capa, nivel] of Object.entries(NIVELES)) {
    const kmh = valorEn(hourly[`wind_speed_${nivel}`], hourly.time, unix);
    const i = indiceHora(hourly.time, unix);
    const desde = i >= 0 && hourly[`wind_direction_${nivel}`] ? num(hourly[`wind_direction_${nivel}`][i]) : null;
    salida[capa] = kmh !== null && desde !== null ? { kmh, desde } : null;
  }
  return salida;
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

function armarPuntos(lat, lon, azimut, distanciasKm) {
  return [{ km: 0, lat, lon }, ...distanciasKm.map((km) => ({ km, ...destino(lat, lon, azimut, km) }))];
}
const coordenadas = (puntos) =>
  `latitude=${puntos.map((p) => p.lat.toFixed(4)).join(',')}&longitude=${puntos.map((p) => p.lon.toFixed(4)).join(',')}`;
const enLista = (cuerpo) => (Array.isArray(cuerpo) ? cuerpo : [cuerpo]);

// Promedio del horizonte con el mismo peso por distancia que usa el puntaje.
function mediaHorizonte(capasPorPunto, distanciasKm) {
  const pesos = PESOS.horizonte.pesoDistancia;
  const salida = { bajas: 0, medias: 0, altas: 0 };
  let total = 0;
  capasPorPunto.forEach((c, i) => {
    if (!c || !capasCompletas(c)) return;
    const j = PESOS.horizonte.distanciasKm.indexOf(distanciasKm[i]);
    const w = j >= 0 ? pesos[j] : 1 / distanciasKm.length;
    salida.bajas += w * c.bajas;
    salida.medias += w * c.medias;
    salida.altas += w * c.altas;
    total += w;
  });
  if (total === 0) return null;
  return { bajas: salida.bajas / total, medias: salida.medias / total, altas: salida.altas / total };
}

/**
 * Pronóstico (o dato histórico) del lugar y del horizonte para un atardecer.
 * Devuelve { local, horizonte, aire, zona, elevacion, nubesEnFoto, serie,
 *            vientos, vientosAhora, fuente, enInstante(unix) }.
 */
export async function pedirClima({
  lat, lon, azimut, atardecer,
  instanteFoto = null,
  distanciasKm = PESOS.horizonte.distanciasKm,
  ahora = new Date(),
  fetchFn = fetch,
}) {
  const ms = atardecer.valueOf();
  if (ms > ahora.valueOf() + DIAS_ADELANTE * DIA_MS) {
    throw falla('muy_lejos', 'Ese atardecer está a más de dos semanas: todavía no hay pronóstico.');
  }
  if (atardecer.getUTCFullYear() < 1950) {
    throw falla('muy_antigua', 'No hay datos del tiempo para una fecha tan antigua.');
  }

  const unix = Math.round(ms / 1000);
  const puntos = armarPuntos(lat, lon, azimut, distanciasKm);
  const comunes = `&start_date=${fechaUTC(ms - DIA_MS)}&end_date=${fechaUTC(ms + DIA_MS)}&timeformat=unixtime&timezone=auto`;
  const consulta = `?${coordenadas(puntos)}&hourly=${VARIABLES}${comunes}`;

  // Reciente: pronóstico. Más viejo: archivo de pronósticos; si falla, reanálisis.
  const reciente = ms >= ahora.valueOf() - DIAS_RECIENTES * DIA_MS;
  const intentos = reciente
    ? [[URL_PRONOSTICO, 'pronostico']]
    : [[URL_HISTORICO, 'historico'], [URL_REANALISIS, 'reanalisis']];

  const aireP = pedirJSON(
    `${URL_AIRE}?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&hourly=aerosol_optical_depth,pm2_5,dust${comunes}`,
    fetchFn,
  ).catch(() => null); // los aerosoles son opcionales

  let respuestas = null;
  let fuente = null;
  let ultimoError = null;
  for (const [base, nombre] of intentos) {
    try {
      const r = enLista(await pedirJSON(base + consulta, fetchFn));
      if (r[0] && r[0].hourly && capasCompletas(extraerCapas(r[0].hourly, unix))) {
        respuestas = r;
        fuente = nombre;
        break;
      }
      ultimoError = falla('servicio', 'El servicio del tiempo no devolvió datos para esa hora.');
    } catch (e) {
      ultimoError = e;
      if (e.codigo === 'sin_conexion') break;
    }
  }
  if (!respuestas) throw ultimoError;

  const calidadAire = await aireP;
  const propio = respuestas[0];
  const horizonteEn = (u) =>
    puntos.slice(1).map((p, i) => {
      const r = respuestas[i + 1];
      return r && r.hourly ? { km: p.km, lat: p.lat, lon: p.lon, ...extraerCapas(r.hourly, u) } : null;
    });

  const horizonte = horizonteEn(unix).filter(Boolean);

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

  // Cómo cambian las nubes durante el día, hora por hora, hasta una hora después.
  const serie = [];
  for (let u = (Math.floor(unix / 3600) - 11) * 3600; u <= unix + 3600; u += 3600) {
    const aqui = extraerCapas(propio.hourly, u);
    if (indiceHora(propio.hourly.time, u) < 0 || !capasCompletas(aqui)) continue;
    serie.push({ t: u, local: aqui, horizonte: mediaHorizonte(horizonteEn(u), distanciasKm) });
  }

  return {
    local: extraerLocal(propio.hourly, unix),
    horizonte,
    aire,
    zona: propio.timezone || null,
    elevacion: num(propio.elevation),
    nubesEnFoto,
    serie,
    vientos: extraerVientos(propio.hourly, unix),
    fuente,
    // Lo que el pronóstico daba en otro instante (para contrastar con el satélite).
    enInstante(u) {
      if (indiceHora(propio.hourly.time, u) < 0) return null;
      return {
        local: extraerCapas(propio.hourly, u),
        horizonte: mediaHorizonte(horizonteEn(u), distanciasKm),
        vientos: extraerVientos(propio.hourly, u),
      };
    },
  };
}

/**
 * Pronóstico por conjunto: 51 futuros posibles del modelo europeo, cada uno
 * con sus nubes por capa en el lugar y en el horizonte. null si no hay datos.
 * Devuelve [{ local: { bajas, medias, altas, lluviaAhoraMm }, horizonte: [...] }].
 */
export async function pedirConjunto({
  lat, lon, azimut, atardecer,
  distanciasKm = PESOS.horizonte.distanciasKm,
  ahora = new Date(),
  fetchFn = fetch,
}) {
  const ms = atardecer.valueOf();
  if (ms < ahora.valueOf() - DIA_MS || ms > ahora.valueOf() + DIAS_ADELANTE * DIA_MS) return null;
  const unix = Math.round(ms / 1000);
  const puntos = armarPuntos(lat, lon, azimut, distanciasKm);
  const piso = Math.floor(ms / 3600000) * 3600000;
  const url =
    `${URL_CONJUNTO}?${coordenadas(puntos)}&hourly=${NUBES},precipitation&models=ecmwf_ifs025` +
    `&start_hour=${horaUTC(piso)}&end_hour=${horaUTC(piso + 3600000)}&timeformat=unixtime`;
  let respuestas;
  try {
    respuestas = enLista(await pedirJSON(url, fetchFn));
  } catch {
    return null;
  }
  const propio = respuestas[0];
  if (!propio || !propio.hourly) return null;

  const sufijos = Object.keys(propio.hourly)
    .filter((k) => k.startsWith('cloud_cover_low'))
    .map((k) => k.slice('cloud_cover_low'.length));
  const miembros = [];
  for (const sufijo of sufijos) {
    const local = extraerCapas(propio.hourly, unix, sufijo);
    if (!capasCompletas(local)) continue;
    local.lluviaAhoraMm = lluviaEn(propio.hourly[`precipitation${sufijo}`], propio.hourly.time, unix) ?? 0;
    const horizonte = [];
    for (let i = 1; i < puntos.length; i++) {
      const r = respuestas[i];
      if (!r || !r.hourly) continue;
      const capas = extraerCapas(r.hourly, unix, sufijo);
      if (capasCompletas(capas)) horizonte.push({ km: puntos[i].km, ...capas });
    }
    miembros.push({ local, horizonte });
  }
  return miembros.length >= 10 ? miembros : null;
}

/** El mismo atardecer según varios modelos distintos. [{ id, nombre, local, horizonte }]. */
export async function pedirModelos({
  lat, lon, azimut, atardecer,
  distanciasKm = PESOS.horizonte.distanciasKm,
  ahora = new Date(),
  fetchFn = fetch,
}) {
  const ms = atardecer.valueOf();
  if (ms < ahora.valueOf() - DIAS_RECIENTES * DIA_MS || ms > ahora.valueOf() + DIAS_ADELANTE * DIA_MS) return [];
  const unix = Math.round(ms / 1000);
  const puntos = armarPuntos(lat, lon, azimut, distanciasKm);
  const piso = Math.floor(ms / 3600000) * 3600000;
  const url =
    `${URL_PRONOSTICO}?${coordenadas(puntos)}&hourly=${NUBES}&models=${MODELOS.map((m) => m.id).join(',')}` +
    `&start_hour=${horaUTC(piso)}&end_hour=${horaUTC(piso + 3600000)}&timeformat=unixtime`;
  let respuestas;
  try {
    respuestas = enLista(await pedirJSON(url, fetchFn));
  } catch {
    return [];
  }
  const salida = [];
  for (const modelo of MODELOS) {
    const sufijo = `_${modelo.id}`;
    const local = respuestas[0] && respuestas[0].hourly ? extraerCapas(respuestas[0].hourly, unix, sufijo) : null;
    if (!local || !capasCompletas(local)) continue;
    const horizonte = [];
    for (let i = 1; i < puntos.length; i++) {
      const r = respuestas[i];
      if (!r || !r.hourly) continue;
      const capas = extraerCapas(r.hourly, unix, sufijo);
      if (capasCompletas(capas)) horizonte.push({ km: puntos[i].km, ...capas });
    }
    salida.push({ ...modelo, local, horizonte });
  }
  return salida;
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
