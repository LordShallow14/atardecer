// Lectura rápida de la foto del cielo por color de píxeles. Es instantánea y no
// necesita red, pero es gruesa: sirve de primera vista y de respaldo cuando los
// modelos de visión (vision.js) no cargan. Por eso su confianza no pasa de 0.4.

const OTRO = 0;
const AZUL = 1; // cielo despejado
const CLARA = 2; // nube blanca o iluminada
const GRIS = 3; // nube gris, gruesa
const CALIDO = 4; // cielo o nube ya con color de atardecer

import { medirColor } from './archivo.js';

// Contraste mínimo entre azul y rojo para tomar un píxel por cielo despejado.
const UMBRAL_AZUL_ROJO = 0.15;

/** Clases de la lectura, en el orden del mapa (el índice es el valor del píxel). */
export const CLASES = [
  { id: 'otro', nombre: 'No es cielo', color: '#2a2b2d' },
  { id: 'azul', nombre: 'Cielo despejado', color: '#338ced' },
  { id: 'clara', nombre: 'Nube clara', color: '#ece8e1' },
  { id: 'gris', nombre: 'Nube gris', color: '#85878a' },
  { id: 'calido', nombre: 'Color de atardecer', color: '#e0a04a' },
];

const limitar = (x, min = 0, max = 1) => Math.min(max, Math.max(min, x));
const redondear = (x) => Math.round(x * 100) / 100;

/**
 * Analiza píxeles RGBA (Uint8ClampedArray de un canvas).
 * Devuelve { esCielo, cobertura, oscuras, bruma, horizonteVisible,
 *            horizonteDespejado, fraccionCielo, nocturna, confianza,
 *            composicion, horizonteY }.
 * `composicion` reparte el encuadre entero (suma 1) entre cielo despejado,
 * nube clara, nube gris, color de atardecer y lo que no es cielo.
 * Con `conMapa` añade `mapa`: la clase de cada píxel (Uint8Array).
 */
export function analizarPixeles(datos, ancho, alto, { conMapa = false } = {}) {
  const n = ancho * alto;
  const tipo = new Uint8Array(n);
  const saturacion = new Float32Array(n);
  let lumTotal = 0;

  for (let i = 0; i < n; i++) {
    const r = datos[i * 4] / 255;
    const g = datos[i * 4 + 1] / 255;
    const b = datos[i * 4 + 2] / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const sat = max > 0 ? (max - min) / max : 0;
    lumTotal += lum;
    saturacion[i] = sat;
    // Azulado no basta para ser cielo limpio: una nube gris sale azulada en la foto.
    // Cielo despejado es cuando el azul le gana al rojo con holgura.
    const azulado = lum > 0.12 && b >= r + 0.05 && b >= g - 0.03 && sat >= 0.14;
    if (azulado && (b - r) / (b + r + 0.004) >= UMBRAL_AZUL_ROJO) tipo[i] = AZUL;
    else if (azulado && sat < 0.32 && lum >= 0.3) tipo[i] = lum >= 0.6 ? CLARA : GRIS;
    else if (sat < 0.2 && lum >= 0.6) tipo[i] = CLARA;
    else if (sat < 0.22 && lum >= 0.3 && lum < 0.6) tipo[i] = GRIS;
    else if (lum >= 0.4 && r >= b + 0.1 && r >= g && sat >= 0.18) tipo[i] = CALIDO;
  }

  const nocturna = lumTotal / n < 0.12;

  // Fracción de cada fila que parece cielo.
  const fila = new Float32Array(alto);
  for (let y = 0; y < alto; y++) {
    let c = 0;
    for (let x = 0; x < ancho; x++) if (tipo[y * ancho + x] !== OTRO) c++;
    fila[y] = c / ancho;
  }
  const esFilaCielo = (y) => fila[y] >= 0.6;

  // Horizonte: se sube desde abajo hasta encontrar tres filas seguidas de cielo.
  let yh = 0; // primera fila que ya no es cielo
  let horizonteVisible = false;
  const tramo = Math.min(3, alto);
  let fondoEsCielo = true;
  for (let y = alto - tramo; y < alto; y++) if (!esFilaCielo(y)) fondoEsCielo = false;
  if (fondoEsCielo) {
    yh = alto;
  } else {
    for (let y = alto - 1; y >= tramo - 1; y--) {
      let seguidas = true;
      for (let k = 0; k < tramo; k++) if (!esFilaCielo(y - k)) seguidas = false;
      if (seguidas) {
        yh = y + 1;
        horizonteVisible = true;
        break;
      }
    }
  }

  const cuenta = [0, 0, 0, 0, 0];
  let satAzul = 0;
  for (let i = 0; i < yh * ancho; i++) {
    cuenta[tipo[i]]++;
    if (tipo[i] === AZUL) satAzul += saturacion[i];
  }
  const nCielo = cuenta[AZUL] + cuenta[CLARA] + cuenta[GRIS] + cuenta[CALIDO];
  const fraccionCielo = nCielo / n;
  const esCielo = !nocturna && fraccionCielo >= 0.2;

  // Lo que queda bajo el horizonte no cuenta como cielo, aunque tenga su color.
  for (let i = yh * ancho; i < n; i++) tipo[i] = OTRO;
  const composicion = {
    azul: cuenta[AZUL] / n,
    clara: cuenta[CLARA] / n,
    gris: cuenta[GRIS] / n,
    calido: cuenta[CALIDO] / n,
    otro: 1 - nCielo / n,
  };
  const extra = { composicion, horizonteY: yh / alto, ...(conMapa ? { mapa: tipo } : {}) };

  if (nCielo === 0) {
    return {
      esCielo: false, cobertura: null, oscuras: null, bruma: null, horizonteVisible: false,
      horizonteDespejado: null, fraccionCielo: 0, nocturna, confianza: 0, ...extra,
    };
  }

  const cobertura = limitar((cuenta[CLARA] + cuenta[GRIS] + 0.6 * cuenta[CALIDO]) / nCielo);
  const oscuras = cuenta[GRIS] / nCielo;
  const obstruccion = 1 - nCielo / (yh * ancho);

  // Bruma: un azul lavado, poco saturado, delata aire cargado.
  let bruma = null;
  if (cuenta[AZUL] / nCielo >= 0.08) {
    bruma = limitar((0.42 - satAzul / cuenta[AZUL]) / 0.3);
  }

  // Franja justo encima del horizonte.
  let horizonteDespejado = null;
  if (horizonteVisible) {
    const altoFranja = Math.max(2, Math.round(yh * 0.18));
    const desde = Math.max(0, yh - altoFranja);
    const f = [0, 0, 0, 0, 0];
    for (let i = desde * ancho; i < yh * ancho; i++) f[tipo[i]]++;
    const nFranja = f[AZUL] + f[CLARA] + f[GRIS] + f[CALIDO];
    if (nFranja >= 0.2 * (yh - desde) * ancho) {
      horizonteDespejado = 1 - limitar((f[GRIS] + 0.35 * f[CLARA]) / nFranja);
    }
  }

  let confianza = 0.4;
  if (fraccionCielo < 0.35) confianza *= 0.7;
  if (obstruccion > 0.35) confianza *= 0.8;
  if (nocturna) confianza = 0.1;
  if (!esCielo) confianza = 0;

  return {
    esCielo,
    cobertura: redondear(cobertura),
    oscuras: redondear(oscuras),
    bruma: bruma === null ? null : redondear(bruma),
    horizonteVisible,
    horizonteDespejado: horizonteDespejado === null ? null : redondear(horizonteDespejado),
    fraccionCielo: redondear(fraccionCielo),
    nocturna,
    confianza: redondear(confianza),
    ...extra,
  };
}

/** Frase corta que describe lo que se vio en la foto. */
export function describirAnalisis(a) {
  if (a.nocturna) return 'La foto está muy oscura: no se puede leer el cielo.';
  if (!a.esCielo) return 'Casi no se ve cielo en la foto: no la tengo en cuenta.';
  const partes = [];
  const c = Math.round(a.cobertura * 100);
  if (c <= 10) partes.push('cielo casi despejado');
  else if (c >= 90) partes.push('cielo cubierto');
  else partes.push(`nubes en cerca del ${c} % del cielo`);
  if (c >= 90) {
    if (a.oscuras >= 0.4) partes.push('con nubes grises y gruesas');
  } else if (c > 10) {
    if (a.oscuras >= 0.4) partes.push('muchas de ellas grises y gruesas');
    else if (a.oscuras >= 0.15) partes.push('algunas grises');
  }
  if (a.bruma !== null && a.bruma >= 0.6) partes.push('aire con bruma');
  if (a.horizonteVisible && a.horizonteDespejado !== null) {
    partes.push(a.horizonteDespejado >= 0.6 ? 'horizonte a la vista y abierto' : 'horizonte a la vista pero cargado');
  } else if (!a.horizonteVisible) {
    partes.push('sin horizonte en el encuadre');
  }
  const texto = partes.join(', ').replace('cielo cubierto, con nubes', 'cielo cubierto con nubes');
  return `${texto.charAt(0).toUpperCase()}${texto.slice(1)}.`;
}

/**
 * Carga un archivo de imagen en el navegador, lo reduce y lo analiza.
 * Devuelve { analisis, color (0 a 100, cuánto color de atardecer tiene), miniatura }.
 * Con `detalle` añade `mapa` ({ tipo, ancho, alto }: la clase de cada píxel),
 * `vista` (un lienzo con la foto a tamaño de pantalla) para dibujar la lectura
 * y `crudo` (los píxeles reducidos) para afinarla con los modelos de visión.
 */
export async function analizarImagen(archivo, { anchoMiniatura = 96, detalle = false } = {}) {
  const url = URL.createObjectURL(archivo);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    if (!img.naturalWidth || !img.naturalHeight) throw new Error('imagen vacía');

    const ancho = 160;
    const alto = Math.max(8, Math.min(480, Math.round((img.naturalHeight * ancho) / img.naturalWidth)));
    const lienzo = document.createElement('canvas');
    lienzo.width = ancho;
    lienzo.height = alto;
    const ctx = lienzo.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, ancho, alto);
    const pixeles = ctx.getImageData(0, 0, ancho, alto).data;
    const { mapa: tipo, ...analisis } = analizarPixeles(pixeles, ancho, alto, { conMapa: detalle });
    const color = medirColor(pixeles, ancho, alto);

    // Miniatura pequeña para el historial.
    const mini = document.createElement('canvas');
    mini.width = anchoMiniatura;
    mini.height = Math.max(8, Math.round((alto * anchoMiniatura) / ancho));
    mini.getContext('2d').drawImage(lienzo, 0, 0, mini.width, mini.height);

    const salida = { analisis, color, miniatura: mini.toDataURL('image/jpeg', 0.7) };
    if (detalle) {
      const vista = document.createElement('canvas');
      vista.width = Math.min(720, img.naturalWidth);
      vista.height = Math.max(8, Math.round((img.naturalHeight * vista.width) / img.naturalWidth));
      vista.getContext('2d').drawImage(img, 0, 0, vista.width, vista.height);
      salida.mapa = { tipo, ancho, alto };
      salida.vista = vista;
      salida.crudo = { datos: pixeles, ancho, alto };
    }
    return salida;
  } finally {
    URL.revokeObjectURL(url);
  }
}
