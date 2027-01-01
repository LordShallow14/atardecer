// Geometría del sol: posición, hora del atardecer y puntos a lo largo de un rumbo.
// Fórmulas astronómicas estándar (las mismas de la librería suncalc), sin dependencias.

const RAD = Math.PI / 180;
const DIA_MS = 86400000;
const J1970 = 2440588;
const J2000 = 2451545;
const J0 = 0.0009;
const OBLICUIDAD = RAD * 23.4397;
const ALTURA_ATARDECER = -0.833; // borde superior del sol en el horizonte, con refracción

const aJuliano = (fecha) => fecha.valueOf() / DIA_MS - 0.5 + J1970;
const deJuliano = (j) => new Date((j + 0.5 - J1970) * DIA_MS);
const aDias = (fecha) => aJuliano(fecha) - J2000;

const anomaliaMedia = (d) => RAD * (357.5291 + 0.98560028 * d);

function longitudEcliptica(m) {
  const centro = RAD * (1.9148 * Math.sin(m) + 0.02 * Math.sin(2 * m) + 0.0003 * Math.sin(3 * m));
  const perihelio = RAD * 102.9372;
  return m + centro + perihelio + Math.PI;
}

const declinacion = (l) => Math.asin(Math.sin(l) * Math.sin(OBLICUIDAD));
const ascensionRecta = (l) => Math.atan2(Math.sin(l) * Math.cos(OBLICUIDAD), Math.cos(l));
const tiempoSideral = (d, lw) => RAD * (280.16 + 360.9856235 * d) - lw;

/** Posición del sol. Azimut en grados desde el norte (90 = este), altura en grados. */
export function posicionSol(fecha, lat, lon) {
  const lw = RAD * -lon;
  const phi = RAD * lat;
  const d = aDias(fecha);
  const l = longitudEcliptica(anomaliaMedia(d));
  const dec = declinacion(l);
  const h = tiempoSideral(d, lw) - ascensionRecta(l);
  const azimutSur = Math.atan2(Math.sin(h), Math.cos(h) * Math.sin(phi) - Math.tan(dec) * Math.cos(phi));
  const altura = Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(h));
  return {
    azimut: (((azimutSur / RAD + 180) % 360) + 360) % 360,
    altura: altura / RAD,
  };
}

/** Punto de la Tierra que tiene el sol justo encima en ese instante. */
export function puntoSubsolar(fecha) {
  const d = aDias(fecha);
  const l = longitudEcliptica(anomaliaMedia(d));
  const lon = (ascensionRecta(l) - tiempoSideral(d, 0)) / RAD;
  return { lat: declinacion(l) / RAD, lon: ((((lon + 180) % 360) + 360) % 360) - 180 };
}

const transitoAprox = (ht, lw, n) => J0 + (ht + lw) / (2 * Math.PI) + n;
const transitoSolar = (ds, m, l) => J2000 + ds + 0.0053 * Math.sin(m) - 0.0069 * Math.sin(2 * l);

/**
 * Momento de la tarde en que el sol está a cierta altura (grados), para el día
 * solar más cercano a `fecha`. Devuelve null si ese día el sol no pasa por ahí
 * (verano o invierno polar).
 */
export function momentoTarde(fecha, lat, lon, alturaGrados) {
  const lw = RAD * -lon;
  const phi = RAD * lat;
  const d = aDias(fecha);
  const n = Math.round(d - J0 - lw / (2 * Math.PI));
  const ds = transitoAprox(0, lw, n);
  const m = anomaliaMedia(ds);
  const l = longitudEcliptica(m);
  const dec = declinacion(l);
  const coseno = (Math.sin(alturaGrados * RAD) - Math.sin(phi) * Math.sin(dec)) / (Math.cos(phi) * Math.cos(dec));
  if (!(coseno >= -1 && coseno <= 1)) return null;
  const w = Math.acos(coseno);
  const estimado = deJuliano(transitoSolar(transitoAprox(w, lw, n), m, l)).valueOf();

  // La fórmula queda a cerca de un minuto; se afina contra posicionSol para
  // que la hora y el rumbo salgan del mismo cálculo.
  let antes = estimado - 20 * 60000;
  let despues = estimado + 20 * 60000;
  const altura = (ms) => posicionSol(new Date(ms), lat, lon).altura;
  if (!(altura(antes) > alturaGrados && altura(despues) < alturaGrados)) return new Date(estimado);
  for (let i = 0; i < 24; i++) {
    const medio = (antes + despues) / 2;
    if (altura(medio) > alturaGrados) antes = medio;
    else despues = medio;
  }
  return new Date(Math.round((antes + despues) / 2));
}

/**
 * Primer atardecer que ocurre después de `desde` (con una tolerancia hacia
 * atrás, para que una foto tomada en pleno crepúsculo cuente para ese día).
 */
export function proximoAtardecer(desde, lat, lon, toleranciaMin = 45) {
  const limite = desde.valueOf() - toleranciaMin * 60000;
  let mejor = null;
  for (let k = -1; k <= 2; k++) {
    const t = momentoTarde(new Date(desde.valueOf() + k * DIA_MS), lat, lon, ALTURA_ATARDECER);
    if (t && t.valueOf() >= limite && (!mejor || t < mejor)) mejor = t;
  }
  return mejor;
}

/** Momentos útiles alrededor de un atardecer ya calculado. */
export function momentosDelAtardecer(atardecer, lat, lon) {
  const enAltura = (grados, respaldoMin) =>
    momentoTarde(atardecer, lat, lon, grados) ?? new Date(atardecer.valueOf() + respaldoMin * 60000);
  return {
    horaDorada: enAltura(6, -35), // empieza la luz cálida
    atardecer,
    inicioPico: new Date(atardecer.valueOf() - 5 * 60000),
    finPico: enAltura(-4, 15), // las nubes altas siguen encendidas hasta aquí
    finHoraAzul: enAltura(-6, 25), // crepúsculo civil
  };
}

/** Punto a `km` de distancia siguiendo un rumbo (grados desde el norte). */
export function destino(lat, lon, azimut, km) {
  const delta = km / 6371;
  const theta = azimut * RAD;
  const phi1 = lat * RAD;
  const lambda1 = lon * RAD;
  const phi2 = Math.asin(Math.sin(phi1) * Math.cos(delta) + Math.cos(phi1) * Math.sin(delta) * Math.cos(theta));
  const lambda2 =
    lambda1 +
    Math.atan2(Math.sin(theta) * Math.sin(delta) * Math.cos(phi1), Math.cos(delta) - Math.sin(phi1) * Math.sin(phi2));
  return { lat: phi2 / RAD, lon: ((((lambda2 / RAD + 180) % 360) + 360) % 360) - 180 };
}

const RUMBOS = [
  ['N', 'norte'], ['NNE', 'norte-noreste'], ['NE', 'noreste'], ['ENE', 'este-noreste'],
  ['E', 'este'], ['ESE', 'este-sureste'], ['SE', 'sureste'], ['SSE', 'sur-sureste'],
  ['S', 'sur'], ['SSO', 'sur-suroeste'], ['SO', 'suroeste'], ['OSO', 'oeste-suroeste'],
  ['O', 'oeste'], ['ONO', 'oeste-noroeste'], ['NO', 'noroeste'], ['NNO', 'norte-noroeste'],
];

/** Nombre del rumbo en español para un azimut en grados. */
export function nombreRumbo(azimut) {
  const i = Math.round((((azimut % 360) + 360) % 360) / 22.5) % 16;
  return { sigla: RUMBOS[i][0], nombre: RUMBOS[i][1] };
}

/** Diferencia angular más corta entre dos rumbos (0 a 180). */
export function diferenciaAngular(a, b) {
  const d = Math.abs((((a - b) % 360) + 360) % 360);
  return d > 180 ? 360 - d : d;
}
