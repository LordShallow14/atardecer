// Lectura del cielo con modelos de visión que corren en el dispositivo.
// Son dos modelos ya entrenados por terceros y servidos por Hugging Face:
//  - SegFormer B0 (entrenado con ADE20K): separa el cielo de todo lo demás.
//  - MobileCLIP S0: compara la foto con descripciones en texto (cuánta nube, de qué tipo).
// Lo que se descarga son los modelos (unos 27 MB la primera vez, luego quedan
// guardados en el navegador). La foto no sale del dispositivo.

import { TEXTOS } from './vision_textos.js';
import { analizarPixeles } from './foto.js';

export const MODELOS = {
  biblioteca: 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.4.0/dist/transformers.min.js',
  cielo: { repo: 'Xenova/segformer-b0-finetuned-ade-512-512', dtype: 'q8', clase: 'sky' },
  imagen: { repo: 'Xenova/mobileclip_s0', dtype: 'fp16' },
};

const OTRO = 0;
const AZUL = 1;
const CLARA = 2;
const GRIS = 3;
const CALIDO = 4;

// Por debajo de este contraste azul/rojo un píxel de cielo se toma por nube.
// En cielo limpio el azul domina con holgura; en nube, rojo y azul casi se igualan.
export const UMBRAL_AZUL_ROJO = 0.15;
// Cuánto pesa el modelo frente al conteo por color al estimar la nubosidad.
const PESO_MODELO = 0.7;

const limitar = (x, min = 0, max = 1) => Math.min(max, Math.max(min, x));
const redondear = (x) => Math.round(x * 100) / 100;

/**
 * Lee el cielo a partir de los píxeles y de una máscara que dice dónde hay cielo.
 * `cielo` es un Uint8Array de ancho × alto (1 = cielo).
 * `coberturaModelo` (0 a 1) es la nubosidad que estimó el modelo de imagen, o null.
 * `capaBaja` (0 a 1) es qué tan seguro está de que es una capa baja y gris.
 * Devuelve lo mismo que `analizarPixeles` de foto.js, más `mapa` y `metodo`.
 */
export function leerConMascara(datos, ancho, alto, cielo, { coberturaModelo = null, capaBaja = 0 } = {}) {
  const n = ancho * alto;
  const razon = new Float32Array(n);
  const lums = new Float32Array(n);
  const sats = new Float32Array(n);
  const calido = new Uint8Array(n);
  const porFila = new Uint32Array(alto);
  let lumTotal = 0;
  let nCielo = 0;

  for (let i = 0; i < n; i++) {
    const r = datos[i * 4] / 255;
    const g = datos[i * 4 + 1] / 255;
    const b = datos[i * 4 + 2] / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const sat = max > 0 ? (max - min) / max : 0;
    lumTotal += lum;
    if (!cielo[i]) continue;
    nCielo++;
    porFila[Math.floor(i / ancho)]++;
    razon[i] = (b - r) / (b + r + 0.004);
    lums[i] = lum;
    sats[i] = sat;
    if (lum >= 0.4 && r >= b + 0.1 && r >= g && sat >= 0.18) calido[i] = 1;
  }

  const nocturna = lumTotal / n < 0.12;
  const fraccionCielo = nCielo / n;
  const tipo = new Uint8Array(n);
  const metodo = coberturaModelo === null ? 'mascara' : 'modelo';

  if (nCielo === 0) {
    return {
      esCielo: false, cobertura: null, oscuras: null, bruma: null, horizonteVisible: false,
      horizonteDespejado: null, fraccionCielo: 0, nocturna, confianza: 0,
      composicion: { azul: 0, clara: 0, gris: 0, calido: 0, otro: 1 }, horizonteY: 0, mapa: tipo, metodo,
    };
  }

  // Nubosidad: conteo por color dentro del cielo, corregido por el modelo.
  const valores = new Float32Array(nCielo);
  let k = 0;
  let bajoUmbral = 0;
  for (let i = 0; i < n; i++) {
    if (!cielo[i]) continue;
    valores[k++] = razon[i];
    if (razon[i] < UMBRAL_AZUL_ROJO) bajoUmbral++;
  }
  const coberturaColor = bajoUmbral / nCielo;
  const cobertura = coberturaModelo === null
    ? coberturaColor
    : limitar(PESO_MODELO * coberturaModelo + (1 - PESO_MODELO) * coberturaColor);

  // Reparto en el mapa: el modelo dice cuánta nube hay; el color, dónde es más
  // probable que esté (los píxeles con menos contraste azul/rojo).
  valores.sort();
  const nNube = Math.round(cobertura * nCielo);
  const corte = nNube <= 0 ? -Infinity : nNube >= nCielo ? Infinity : valores[nNube];
  // Un cielo quemado o muy parejo tiene muchos píxeles con el mismo valor que el
  // corte: de esos se toman solo los que faltan para completar la nubosidad.
  let porDebajo = 0;
  while (porDebajo < nCielo && valores[porDebajo] < corte) porDebajo++;
  let empates = nNube - porDebajo;

  const cuenta = [0, 0, 0, 0, 0];
  let satAzul = 0;
  for (let i = 0; i < n; i++) {
    if (!cielo[i]) continue;
    const esNube = razon[i] < corte || (razon[i] === corte && empates-- > 0);
    let t;
    if (calido[i]) t = CALIDO;
    else if (esNube) t = lums[i] < 0.6 ? GRIS : CLARA;
    else t = AZUL;
    tipo[i] = t;
    cuenta[t]++;
    if (t === AZUL) satAzul += sats[i];
  }

  // Horizonte: la fila bajo la cual ya casi no queda cielo.
  let acumulado = 0;
  let yh = alto;
  for (let y = 0; y < alto; y++) {
    acumulado += porFila[y];
    if (acumulado >= 0.97 * nCielo) {
      yh = y + 1;
      break;
    }
  }
  const horizonteVisible = yh <= alto - Math.max(2, Math.round(alto * 0.04));
  const obstruccion = 1 - acumulado / (yh * ancho);

  let oscuras = cuenta[GRIS] / nCielo;
  // Una capa baja y pareja sale clara en la foto por la exposición automática,
  // pero tapa igual: si el modelo la reconoce, cuenta como nube gruesa.
  oscuras = Math.max(oscuras, 0.7 * limitar(capaBaja) * cobertura);
  // El mapa sigue a esa cifra: las nubes claras más apagadas pasan a grises.
  let faltan = Math.min(cuenta[CLARA], Math.round(oscuras * nCielo) - cuenta[GRIS]);
  if (faltan > 0) {
    const claras = new Float32Array(cuenta[CLARA]);
    let j = 0;
    for (let i = 0; i < n; i++) if (tipo[i] === CLARA) claras[j++] = lums[i];
    claras.sort();
    const tope = claras[faltan - 1];
    let iguales = faltan;
    for (let q = 0; q < faltan && claras[q] < tope; q++) iguales--;
    for (let i = 0; i < n; i++) {
      if (tipo[i] !== CLARA) continue;
      if (lums[i] < tope || (lums[i] === tope && iguales-- > 0)) {
        tipo[i] = GRIS;
        cuenta[CLARA]--;
        cuenta[GRIS]++;
      }
    }
  }

  let bruma = null;
  // Solo se juzga con bastante cielo limpio: los huecos entre nubes salen lavados sin que haya bruma.
  if (cuenta[AZUL] / nCielo >= 0.3) bruma = limitar((0.42 - satAzul / cuenta[AZUL]) / 0.3);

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

  const esCielo = !nocturna && fraccionCielo >= 0.2;
  let confianza = coberturaModelo === null ? 0.45 : 0.65;
  if (fraccionCielo < 0.35) confianza *= 0.7;
  if (obstruccion > 0.35) confianza *= 0.8;
  if (nocturna) confianza = 0.1;
  if (!esCielo) confianza = 0;

  return {
    esCielo,
    cobertura: redondear(cobertura),
    oscuras: redondear(limitar(oscuras)),
    bruma: bruma === null ? null : redondear(bruma),
    horizonteVisible,
    horizonteDespejado: horizonteDespejado === null ? null : redondear(horizonteDespejado),
    fraccionCielo: redondear(fraccionCielo),
    nocturna,
    confianza: redondear(confianza),
    composicion: {
      azul: cuenta[AZUL] / n,
      clara: cuenta[CLARA] / n,
      gris: cuenta[GRIS] / n,
      calido: cuenta[CALIDO] / n,
      otro: 1 - nCielo / n,
    },
    horizonteY: yh / alto,
    mapa: tipo,
    metodo,
  };
}

/** Probabilidades de cada descripción para el vector de una imagen. */
export function compararConTextos(vector, textos) {
  let norma = 0;
  for (const x of vector) norma += x * x;
  norma = Math.sqrt(norma) || 1;
  const logits = textos.map((t) => {
    let s = 0;
    for (let i = 0; i < t.v.length; i++) s += t.v[i] * vector[i];
    return (100 * s) / norma;
  });
  const max = Math.max(...logits);
  const e = logits.map((l) => Math.exp(l - max));
  const z = e.reduce((a, b) => a + b, 0);
  return e.map((x) => x / z);
}

const NOMBRE_TIPO = {
  altas: 'altas y finas',
  medias: 'en parches o cúmulos',
  cumulos: 'en parches o cúmulos',
  bajas: 'capa baja y gris',
  despejado: 'casi sin nubes',
};

/**
 * Prepara los dos modelos. `tf` es el módulo de transformers.js (en el navegador
 * se importa de la red; en las pruebas, del paquete instalado).
 * Devuelve { leer(imagen, datos, ancho, alto) }: `imagen` es un RawImage con la
 * foto y `datos` sus píxeles RGBA reducidos a ancho × alto.
 */
export async function crearLector(tf, { dispositivo, alProgreso } = {}) {
  const opciones = (dtype) => ({ dtype, ...(dispositivo ? { device: dispositivo } : {}), ...(alProgreso ? { progress_callback: alProgreso } : {}) });
  const [procCielo, modCielo, procImagen, modImagen] = await Promise.all([
    tf.AutoProcessor.from_pretrained(MODELOS.cielo.repo),
    tf.AutoModel.from_pretrained(MODELOS.cielo.repo, opciones(MODELOS.cielo.dtype)),
    tf.AutoProcessor.from_pretrained(MODELOS.imagen.repo),
    tf.CLIPVisionModelWithProjection.from_pretrained(MODELOS.imagen.repo, opciones(MODELOS.imagen.dtype)),
  ]);
  const etiquetas = modCielo.config.id2label ?? {};
  const encontrada = Object.keys(etiquetas).find((k) => etiquetas[k] === MODELOS.cielo.clase);
  const claseCielo = encontrada === undefined ? 2 : Number(encontrada);

  return {
    async leer(imagen, datos, ancho, alto) {
      // 1. Dónde hay cielo.
      const { logits } = await modCielo(await procCielo(imagen));
      const [, C, H, W] = logits.dims;
      const d = logits.data;
      const celdas = H * W;
      const cielo = new Uint8Array(ancho * alto);
      let x0 = ancho, y0 = alto, x1 = -1, y1 = -1, nCielo = 0;
      for (let y = 0; y < alto; y++) {
        const fy = Math.min(H - 1, Math.floor(((y + 0.5) * H) / alto));
        for (let x = 0; x < ancho; x++) {
          const i = fy * W + Math.min(W - 1, Math.floor(((x + 0.5) * W) / ancho));
          const v = d[claseCielo * celdas + i];
          let es = 1;
          for (let c = 0; c < C; c++) {
            if (d[c * celdas + i] > v) {
              es = 0;
              break;
            }
          }
          if (!es) continue;
          cielo[y * ancho + x] = 1;
          nCielo++;
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }

      // El separador falla con fotos que son todo cielo (apuntando hacia arriba) o
      // con niebla cerrada: no encuentra cielo donde sí lo hay. Si él ve poco y el
      // modelo de imagen dice que la foto es de cielo, se usa el cielo hallado por
      // color, o el encuadre entero si tampoco lo hay.
      let cieloPorRespaldo = false;
      if (nCielo < 0.2 * ancho * alto) {
        const { image_embeds: entera } = await modImagen(await procImagen(imagen));
        const pEscena = compararConTextos(entera.data, TEXTOS.escena);
        const pCielo = pEscena.reduce((s, p, i) => s + p * TEXTOS.escena[i].cielo, 0);
        if (pCielo >= 0.6) {
          cieloPorRespaldo = true;
          const porColor = analizarPixeles(datos, ancho, alto, { conMapa: true });
          const usarColor = porColor.fraccionCielo >= 0.3;
          nCielo = 0;
          for (let i = 0; i < cielo.length; i++) {
            cielo[i] = usarColor ? (porColor.mapa[i] !== 0 ? 1 : 0) : 1;
            nCielo += cielo[i];
          }
          x0 = 0; y0 = 0; x1 = ancho - 1; y1 = usarColor ? Math.max(1, Math.round(porColor.horizonteY * alto) - 1) : alto - 1;
        }
      }

      // 2. Cuánta nube y de qué tipo, mirando solo el recorte del cielo.
      let recorte = imagen;
      if (nCielo > 0.05 * ancho * alto) {
        const kx = imagen.width / ancho;
        const ky = imagen.height / alto;
        recorte = await imagen.crop([
          Math.round(x0 * kx), Math.round(y0 * ky),
          Math.min(imagen.width - 1, Math.round((x1 + 1) * kx) - 1), Math.min(imagen.height - 1, Math.round((y1 + 1) * ky) - 1),
        ]);
      }
      const { image_embeds: vectores } = await modImagen(await procImagen(recorte));
      const vector = vectores.data;
      const pCobertura = compararConTextos(vector, TEXTOS.cobertura);
      const coberturaModelo = pCobertura.reduce((s, p, i) => s + p * TEXTOS.cobertura[i].valor, 0);
      const pTipo = compararConTextos(vector, TEXTOS.tipo);
      const mejor = pTipo.indexOf(Math.max(...pTipo));
      const capaBaja = pTipo[TEXTOS.tipo.findIndex((t) => t.id === 'bajas')];

      const lectura = leerConMascara(datos, ancho, alto, cielo, { coberturaModelo, capaBaja });
      if (cieloPorRespaldo) lectura.confianza = redondear(lectura.confianza * 0.8);
      const id = TEXTOS.tipo[mejor].id;
      return {
        ...lectura,
        cieloPorRespaldo,
        coberturaModelo: redondear(coberturaModelo),
        tipoNube: { id, nombre: NOMBRE_TIPO[id], seguridad: redondear(pTipo[mejor]) },
      };
    },
  };
}

// ---------- Solo navegador ----------

let lectorEnCurso = null;

/** Descarga (una vez) la biblioteca y los modelos. `alAvance(0 a 1)` informa la descarga. */
export function cargarLector(alAvance) {
  if (!lectorEnCurso) {
    const pesos = new Map();
    const alProgreso = (e) => {
      if (!alAvance || e.status !== 'progress' || !e.total || !String(e.file).endsWith('.onnx')) return;
      pesos.set(e.file, [e.loaded, e.total]);
      let hecho = 0;
      let total = 0;
      for (const [a, b] of pesos.values()) {
        hecho += a;
        total += b;
      }
      alAvance(total ? hecho / total : 0);
    };
    lectorEnCurso = (async () => {
      const tf = await import(MODELOS.biblioteca);
      tf.env.allowLocalModels = false;
      const lector = await crearLector(tf, { dispositivo: 'wasm', alProgreso });
      return { tf, lector };
    })();
    // Si falla (sin red, navegador viejo), el próximo intento empieza de cero.
    lectorEnCurso.catch(() => {
      lectorEnCurso = null;
    });
  }
  return lectorEnCurso;
}

/**
 * Lee el cielo de una foto ya cargada. `vista` es un lienzo con la foto y
 * `crudo` = { datos, ancho, alto } sus píxeles reducidos (los da analizarImagen).
 */
export async function leerConModelo(vista, crudo, { alAvance } = {}) {
  const { tf, lector } = await cargarLector(alAvance);
  const imagen = tf.RawImage.fromCanvas(vista).rgb();
  return lector.leer(imagen, crudo.datos, crudo.ancho, crudo.alto);
}
