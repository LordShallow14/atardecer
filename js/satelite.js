// Imagen real de satélite (GOES, cada 10 minutos) servida gratis por la NASA
// (GIBS). Se usa para tres cosas: mostrar el cielo de verdad hacia donde se
// pone el sol, medir cuántas nubes gruesas hay ahora en ese corredor, y
// contrastarlo con lo que el pronóstico esperaba para esta misma hora.

import { destino } from './sol.js';
import { PESOS } from './pesos.js';

const BASE = 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best';
const MATRIZ = 'GoogleMapsCompatible_Level7';
const Z = 6;
const LADO = 256;
const MUNDO = LADO * 2 ** Z; // píxeles de todo el mapa a este acercamiento
export const VISTA = { ancho: 360, alto: 240 };
const RADIO_KM = 25; // radio del círculo que se mide en cada punto

const limitar = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));

/** Qué satélite cubre esa longitud. null si ninguno de los gratuitos la ve bien. */
export function capaPara(lon) {
  const dif = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
  if (dif(lon, -75.2) <= 55) return { id: 'GOES-East_ABI_GeoColor', nombre: 'GOES-Este' };
  if (dif(lon, -137.2) <= 55) return { id: 'GOES-West_ABI_GeoColor', nombre: 'GOES-Oeste' };
  return null;
}

/** Posición de un punto en píxeles del mapa completo (Mercator web). */
export function aMundo(lat, lon) {
  const f = (lat * Math.PI) / 180;
  return {
    x: ((lon + 180) / 360) * MUNDO,
    y: ((1 - Math.asinh(Math.tan(f)) / Math.PI) / 2) * MUNDO,
  };
}

/**
 * Encuadre: centrado a 150 km hacia el sol, para que quepan el lugar y el
 * corredor de 300 km. Devuelve el origen en píxeles del mapa, las teselas
 * que hacen falta y la escala.
 */
export function vistaDe(lat, lon, azimut) {
  const c = destino(lat, lon, azimut, 150);
  const centro = aMundo(c.lat, c.lon);
  const x0 = Math.round(centro.x - VISTA.ancho / 2);
  const y0 = Math.round(centro.y - VISTA.alto / 2);
  const teselas = [];
  const n = 2 ** Z;
  for (let ty = Math.floor(y0 / LADO); ty <= Math.floor((y0 + VISTA.alto - 1) / LADO); ty++) {
    if (ty < 0 || ty >= n) continue;
    for (let tx = Math.floor(x0 / LADO); tx <= Math.floor((x0 + VISTA.ancho - 1) / LADO); tx++) {
      teselas.push({ col: ((tx % n) + n) % n, fila: ty, dx: tx * LADO - x0, dy: ty * LADO - y0 });
    }
  }
  const kmPorPx = (40075 * Math.cos((c.lat * Math.PI) / 180)) / MUNDO;
  return {
    x0, y0, teselas, kmPorPx,
    aPixel(la, lo) {
      const m = aMundo(la, lo);
      return { x: m.x - x0, y: m.y - y0 };
    },
  };
}

/**
 * Cuánto parece nube un píxel de la imagen GeoColor (0 a 1). De día las nubes
 * son blancas; de noche, blancas o azul claro sobre fondo oscuro. Lo cálido
 * (luces de ciudad, desierto) no cuenta.
 */
export function indiceNube(r, g, b) {
  const R = r / 255;
  const G = g / 255;
  const B = b / 255;
  if (R - B > 0.1) return 0;
  const lum = 0.2126 * R + 0.7152 * G + 0.0722 * B;
  return limitar((lum - 0.33) / 0.29);
}

/** Fracción de nube en un círculo de la imagen. null si el círculo se sale. */
export function medirDisco(datos, ancho, alto, cx, cy, radio) {
  if (cx - radio < 0 || cy - radio < 0 || cx + radio > ancho - 1 || cy + radio > alto - 1) return null;
  let suma = 0;
  let n = 0;
  const r2 = radio * radio;
  for (let y = Math.floor(cy - radio); y <= Math.ceil(cy + radio); y++) {
    for (let x = Math.floor(cx - radio); x <= Math.ceil(cx + radio); x++) {
      if ((x - cx) ** 2 + (y - cy) ** 2 > r2) continue;
      const i = (y * ancho + x) * 4;
      suma += indiceNube(datos[i], datos[i + 1], datos[i + 2]);
      n++;
    }
  }
  return n ? suma / n : null;
}

const horaGibs = (ms) => `${new Date(Math.floor(ms / 600000) * 600000).toISOString().slice(0, 19)}Z`;

/**
 * Descarga y arma la imagen. `instante` null = la más reciente.
 * Devuelve null si no hay satélite para esa zona o esa hora.
 * Resultado: { lienzo, hora (Date|null), satelite, vista, medir(lat, lon) }.
 */
export async function cargarSatelite({ lat, lon, azimut, instante = null, fetchFn = fetch }) {
  const capa = capaPara(lon);
  if (!capa) return null;
  const vista = vistaDe(lat, lon, azimut);
  if (vista.teselas.length === 0) return null;

  const pedir = async (t, tiempo) => {
    try {
      const r = await fetchFn(`${BASE}/${capa.id}/default/${tiempo}/${MATRIZ}/${Z}/${t.fila}/${t.col}.png`);
      if (!r.ok) return null;
      const hora = r.headers.get('layer-time-actual');
      return { t, hora, imagen: await createImageBitmap(await r.blob()) };
    } catch {
      return null;
    }
  };
  const todas = async (tiempo) => {
    const r = await Promise.all(vista.teselas.map((t) => pedir(t, tiempo)));
    return r.every(Boolean) ? r : null;
  };

  let piezas = null;
  let hora = null;
  if (instante) {
    // Hora pasada: la imagen de esa hora o, si falta, la de 10 o 20 minutos
    // antes. Se prueba primero con una sola tesela para no pedir de más.
    for (let k = 0; k < 3 && !piezas; k++) {
      const tiempo = horaGibs(instante.valueOf() - k * 600000);
      const primera = await pedir(vista.teselas[0], tiempo);
      if (!primera) continue;
      const resto = await Promise.all(vista.teselas.slice(1).map((t) => pedir(t, tiempo)));
      if (resto.every(Boolean)) piezas = [primera, ...resto];
    }
    if (!piezas) return null;
    hora = piezas[0].hora;
  } else {
    piezas = await todas('default');
    if (!piezas) return null;
    // "La más reciente" puede no ser la misma hora en cada tesela: se igualan a la más antigua.
    const horas = piezas.map((p) => p.hora).filter(Boolean).sort();
    hora = horas[0] ?? null;
    if (hora && horas[horas.length - 1] !== hora) {
      const iguales = await Promise.all(piezas.map((p) => (p.hora === hora ? p : pedir(p.t, hora))));
      if (iguales.every(Boolean)) piezas = iguales;
    }
  }

  // Lienzo a escala 1 para medir, y otro al doble para mostrar.
  const medida = document.createElement('canvas');
  medida.width = VISTA.ancho;
  medida.height = VISTA.alto;
  const ctx = medida.getContext('2d', { willReadFrequently: true });
  for (const p of piezas) ctx.drawImage(p.imagen, p.t.dx, p.t.dy);
  const pixeles = ctx.getImageData(0, 0, VISTA.ancho, VISTA.alto).data;

  const lienzo = document.createElement('canvas');
  lienzo.width = VISTA.ancho * 2;
  lienzo.height = VISTA.alto * 2;
  const c2 = lienzo.getContext('2d');
  c2.imageSmoothingQuality = 'high';
  c2.drawImage(medida, 0, 0, lienzo.width, lienzo.height);

  const fecha = hora ? new Date(hora) : null;
  return {
    lienzo,
    hora: fecha && !Number.isNaN(fecha.valueOf()) ? fecha : null,
    satelite: capa.nombre,
    vista,
    medir(la, lo) {
      const p = vista.aPixel(la, lo);
      return medirDisco(pixeles, VISTA.ancho, VISTA.alto, p.x, p.y, RADIO_KM / vista.kmPorPx);
    },
  };
}

// Nubes que el satélite alcanza a ver desde arriba, según el pronóstico por capas.
export function visibleDesdeArriba(capas, P = PESOS) {
  if (!capas || [capas.bajas, capas.medias, capas.altas].some((v) => typeof v !== 'number')) return null;
  const o = P.satelite.opacidad;
  return 1 - (1 - (o.bajas * capas.bajas) / 100) * (1 - (o.medias * capas.medias) / 100) * (1 - (o.altas * capas.altas) / 100);
}

function promedioHorizonte(valores, distanciasKm, P) {
  let suma = 0;
  let total = 0;
  valores.forEach((v, i) => {
    if (v === null || v === undefined) return;
    const j = P.horizonte.distanciasKm.indexOf(distanciasKm[i]);
    const w = j >= 0 ? P.horizonte.pesoDistancia[j] : 1 / distanciasKm.length;
    suma += w * v;
    total += w;
  });
  return total > 0 ? suma / total : null;
}

/**
 * Lee la imagen y la compara con el pronóstico.
 *   medir(lat, lon) -> fracción de nube o null
 *   puntos: [{ km, lat, lon }] con el lugar en km = 0
 *   esperado: { local, horizonte, vientos } que el pronóstico daba a la hora de la imagen
 *   capasAtardecer: nubes del lugar al atardecer (para saber qué capa manda)
 * Devuelve { ahora: { local, horizonte }, esperado: { local, horizonte },
 *            paraPuntaje: { visto, pronosticado, horasAntes } | null,
 *            llegara: { local, horizonte, capa, viento, km } | null }.
 */
export function leerSatelite({ medir, puntos, esperado, capasAtardecer, horasAntes, P = PESOS }) {
  const lejos = puntos.filter((p) => p.km > 0);
  const kms = lejos.map((p) => p.km);
  const propio = puntos.find((p) => p.km === 0);
  const ahora = {
    local: propio ? medir(propio.lat, propio.lon) : null,
    horizonte: promedioHorizonte(lejos.map((p) => medir(p.lat, p.lon)), kms, P),
  };

  const esp = {
    local: esperado ? visibleDesdeArriba(esperado.local, P) : null,
    horizonte: esperado ? visibleDesdeArriba(esperado.horizonte, P) : null,
  };

  let paraPuntaje = null;
  if ([ahora.local, ahora.horizonte, esp.local, esp.horizonte].every((v) => typeof v === 'number')) {
    paraPuntaje = {
      visto: 0.4 * ahora.local + 0.6 * ahora.horizonte,
      pronosticado: 0.4 * esp.local + 0.6 * esp.horizonte,
      horasAntes,
    };
  }

  // Si las nubes de ahora solo se trasladaran con el viento de la capa que
  // más pesa, ¿qué quedaría sobre cada punto a la hora del atardecer?
  let llegara = null;
  const vientos = esperado ? esperado.vientos : null;
  if (vientos && capasAtardecer && horasAntes > 0.25 && horasAntes <= 5) {
    const orden = ['altas', 'medias', 'bajas'].sort((a, b) => (capasAtardecer[b] ?? 0) - (capasAtardecer[a] ?? 0));
    const capa = orden.find((c) => vientos[c]) ?? null;
    if (capa) {
      const v = vientos[capa];
      const km = v.kmh * horasAntes;
      const origen = (p) => {
        const o = destino(p.lat, p.lon, v.desde, km);
        return medir(o.lat, o.lon);
      };
      const local = propio ? origen(propio) : null;
      const horizonte = promedioHorizonte(lejos.map(origen), kms, P);
      if (local !== null && horizonte !== null) llegara = { local, horizonte, capa, viento: v, km };
    }
  }

  return { ahora, esperado: esp, paraPuntaje, llegara };
}
