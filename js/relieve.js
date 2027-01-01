// Relieve: elevación del terreno alrededor del observador, silueta del
// horizonte y hora real en que el sol se esconde tras las montañas.
// Fuente: teselas "terrarium" (Mapzen / AWS Open Data), sin clave.

import { posicionSol } from './sol.js';

const RAD = Math.PI / 180;
const R_TIERRA = 6371;
/** Radio efectivo con la refracción normal del aire: los rayos se curvan un poco. */
export const R_EFECTIVO = R_TIERRA / (1 - 0.13);
const BASE = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium';
/** Tres ventanas centradas en el observador: cerca, media y lejos. */
export const NIVELES = [12, 10, 8];
export const LADO = 512;
const TESELA = 256;
const ALTURA_OJOS_M = 2;
const PASO_PERFIL = 0.5; // grados de azimut entre muestras
const ALCANCE_KM = 150;

// ---------- Proyecciones ----------

export function aPixelMundo(lat, lon, z) {
  const n = TESELA * 2 ** z;
  const s = Math.sin(Math.max(-85.05, Math.min(85.05, lat)) * RAD);
  return { x: ((lon + 180) / 360) * n, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n };
}

export function dePixelMundo(x, y, z) {
  const n = TESELA * 2 ** z;
  return { lat: Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) / RAD, lon: (x / n) * 360 - 180 };
}

/** Plano local en km: este y norte desde el observador. */
export function aLocal(lat, lon, origen) {
  let dLon = lon - origen.lon;
  if (dLon > 180) dLon -= 360;
  if (dLon < -180) dLon += 360;
  return {
    este: R_TIERRA * Math.cos(origen.lat * RAD) * dLon * RAD,
    norte: R_TIERRA * (lat - origen.lat) * RAD,
  };
}

export function deLocal(este, norte, origen) {
  return {
    lat: origen.lat + norte / R_TIERRA / RAD,
    lon: origen.lon + este / (R_TIERRA * Math.cos(origen.lat * RAD)) / RAD,
  };
}

// ---------- Carga ----------

/** Lee una tesela de la red y devuelve sus 256 x 256 alturas en metros. */
async function leerTeselaRed(z, x, y) {
  const respuesta = await fetch(`${BASE}/${z}/${x}/${y}.png`);
  if (!respuesta.ok) throw new Error(`tesela ${respuesta.status}`);
  const mapa = await createImageBitmap(await respuesta.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const lienzo =
    typeof OffscreenCanvas === 'function'
      ? new OffscreenCanvas(TESELA, TESELA)
      : Object.assign(document.createElement('canvas'), { width: TESELA, height: TESELA });
  const ctx = lienzo.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(mapa, 0, 0);
  const px = ctx.getImageData(0, 0, TESELA, TESELA).data;
  const alturas = new Float32Array(TESELA * TESELA);
  for (let i = 0; i < alturas.length; i++) {
    alturas[i] = px[i * 4] * 256 + px[i * 4 + 1] + px[i * 4 + 2] / 256 - 32768;
  }
  return alturas;
}

async function cargarNivel(z, origen, leerTesela) {
  const centro = aPixelMundo(origen.lat, origen.lon, z);
  const porLado = 2 ** z;
  const tx = Math.floor(centro.x / TESELA);
  const ty = Math.floor(centro.y / TESELA);
  const ancho = TESELA * 3;
  const mosaico = new Float32Array(ancho * ancho);
  let fallidas = 0;

  const tareas = [];
  for (let j = -1; j <= 1; j++) {
    for (let i = -1; i <= 1; i++) {
      const y = ty + j;
      if (y < 0 || y >= porLado) continue; // más allá del polo: queda en cero
      const x = (((tx + i) % porLado) + porLado) % porLado;
      tareas.push(
        leerTesela(z, x, y)
          .then((alturas) => {
            for (let f = 0; f < TESELA; f++) {
              mosaico.set(alturas.subarray(f * TESELA, (f + 1) * TESELA), ((j + 1) * TESELA + f) * ancho + (i + 1) * TESELA);
            }
          })
          .catch(() => {
            fallidas++;
          }),
      );
    }
  }
  await Promise.all(tareas);
  if (fallidas > tareas.length / 2) throw Object.assign(new Error('No se pudo leer el relieve.'), { codigo: 'sin_relieve' });

  // Recorte de LADO x LADO centrado en el observador. El mar (batimetría
  // negativa) se deja en cero: es la superficie del agua.
  const ox = Math.round(centro.x - TESELA * (tx - 1) - LADO / 2);
  const oy = Math.round(centro.y - TESELA * (ty - 1) - LADO / 2);
  const datos = new Float32Array(LADO * LADO);
  for (let f = 0; f < LADO; f++) {
    for (let c = 0; c < LADO; c++) {
      const h = mosaico[(oy + f) * ancho + ox + c];
      datos[f * LADO + c] = h > 0 ? h : 0;
    }
  }
  const kmPorPx = (Math.cos(origen.lat * RAD) * 2 * Math.PI * R_TIERRA) / (TESELA * porLado);
  return { z, lado: LADO, x0: TESELA * (tx - 1) + ox, y0: TESELA * (ty - 1) + oy, datos, kmPorPx, mitadKm: (LADO / 2) * kmPorPx };
}

/** Descarga el relieve alrededor de un punto. `leerTesela` se puede sustituir en pruebas. */
export async function cargarRelieve({ lat, lon, leerTesela = leerTeselaRed, niveles = NIVELES }) {
  const origen = { lat, lon };
  const lista = await Promise.all(niveles.map((z) => cargarNivel(z, origen, leerTesela)));
  const relieve = { origen, niveles: lista };
  relieve.alturaSuelo = alturaEn(relieve, lat, lon) ?? 0;
  relieve.alturaOjos = relieve.alturaSuelo + ALTURA_OJOS_M;
  return relieve;
}

// ---------- Lectura ----------

function muestra(nivel, lat, lon) {
  const p = aPixelMundo(lat, lon, nivel.z);
  const fx = p.x - nivel.x0 - 0.5;
  const fy = p.y - nivel.y0 - 0.5;
  const n = nivel.lado;
  if (!(fx >= 0 && fy >= 0 && fx <= n - 1 && fy <= n - 1)) return null;
  const x = Math.min(n - 2, Math.floor(fx));
  const y = Math.min(n - 2, Math.floor(fy));
  const u = fx - x;
  const v = fy - y;
  const d = nivel.datos;
  const i = y * n + x;
  return (d[i] * (1 - u) + d[i + 1] * u) * (1 - v) + (d[i + n] * (1 - u) + d[i + n + 1] * u) * v;
}

/** Altura del terreno en metros (del nivel más fino que cubra el punto) o null. */
export function alturaEn(relieve, lat, lon) {
  for (const nivel of relieve.niveles) {
    const h = muestra(nivel, lat, lon);
    if (h !== null) return h;
  }
  return null;
}

/**
 * Silueta del horizonte: para cada azimut, el ángulo (grados) hasta donde el
 * terreno tapa el cielo, con la curvatura de la Tierra y la refracción.
 */
export function perfilHorizonte(relieve, { paso = PASO_PERFIL, alcanceKm = ALCANCE_KM } = {}) {
  const { origen, alturaOjos } = relieve;
  const n = Math.round(360 / paso);
  const angulos = new Float32Array(n);
  const distancias = new Float32Array(n);
  const alturas = new Float32Array(n);
  const lejos = Math.min(alcanceKm, relieve.niveles[relieve.niveles.length - 1].mitadKm * 0.98);

  for (let i = 0; i < n; i++) {
    const az = i * paso * RAD;
    const sen = Math.sin(az);
    const cos = Math.cos(az);
    let mejor = -Infinity;
    let dMejor = 0;
    let hMejor = 0;
    for (let d = 0.12; d <= lejos; d = d * 1.03 + 0.03) {
      const p = deLocal(d * sen, d * cos, origen);
      const h = alturaEn(relieve, p.lat, p.lon);
      if (h === null) break;
      const tangente = (h - alturaOjos) / 1000 / d - d / (2 * R_EFECTIVO);
      if (tangente > mejor) {
        mejor = tangente;
        dMejor = d;
        hMejor = h;
      }
    }
    angulos[i] = Number.isFinite(mejor) ? Math.atan(mejor) / RAD : 0;
    distancias[i] = dMejor;
    alturas[i] = hMejor;
  }
  return { paso, angulos, distancias, alturas };
}

/** Ángulo del horizonte (y a qué distancia está lo que tapa) en un azimut cualquiera. */
export function horizonteEn(perfil, azimut) {
  const n = perfil.angulos.length;
  const f = ((((azimut % 360) + 360) % 360) / perfil.paso) % n;
  const i = Math.floor(f);
  const j = (i + 1) % n;
  const u = f - i;
  return {
    angulo: perfil.angulos[i] * (1 - u) + perfil.angulos[j] * u,
    distanciaKm: u < 0.5 ? perfil.distancias[i] : perfil.distancias[j],
    alturaM: u < 0.5 ? perfil.alturas[i] : perfil.alturas[j],
  };
}

/** Refracción atmosférica (grados) para una altura geométrica del sol, fórmula de Sæmundsson. */
export function refraccion(alturaGeometrica) {
  const h = Math.max(-1.9, alturaGeometrica);
  return 1.02 / Math.tan((h + 10.3 / (h + 5.11)) * RAD) / 60;
}

const RADIO_SOL = 0.266;

/** Altura aparente del borde de arriba del sol, como se ve desde el suelo. */
export function bordeDelSol(alturaGeometrica) {
  return alturaGeometrica + refraccion(alturaGeometrica) + RADIO_SOL;
}

/**
 * Cuándo deja de verse el sol desde el lugar, contando las montañas.
 * Devuelve el último momento de la tarde con sol a la vista; si en toda la
 * tarde no se ve (un valle cerrado), `momento` es null.
 */
export function puestaTerreno({ perfil, lat, lon, atardecer }) {
  const visible = (ms) => {
    const s = posicionSol(new Date(ms), lat, lon);
    return bordeDelSol(s.altura) > horizonteEn(perfil, s.azimut).angulo;
  };
  const fin = atardecer.valueOf() + 20 * 60000;
  const inicio = atardecer.valueOf() - 5 * 3600000;
  let ultimo = null;
  for (let t = fin; t >= inicio; t -= 60000) {
    if (visible(t)) {
      ultimo = t;
      break;
    }
  }
  if (ultimo === null) return { momento: null, adelantoMin: null, azimut: null, alturaHorizonte: null, distanciaKm: null, alturaM: null };
  let a = ultimo;
  let b = Math.min(fin, ultimo + 60000);
  for (let i = 0; i < 12 && visible(a) && !visible(b); i++) {
    const medio = (a + b) / 2;
    if (visible(medio)) a = medio;
    else b = medio;
  }
  const momento = new Date(Math.round(a / 1000) * 1000);
  const sol = posicionSol(momento, lat, lon);
  const h = horizonteEn(perfil, sol.azimut);
  return {
    momento,
    adelantoMin: (atardecer - momento) / 60000,
    azimut: sol.azimut,
    alturaSol: sol.altura,
    alturaHorizonte: h.angulo,
    distanciaKm: h.distanciaKm,
    alturaM: h.alturaM,
  };
}
