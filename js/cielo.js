// Ilustración del cielo al atardecer, mirando hacia donde se pone el sol.
// No es una foto ni una predicción de formas: las nubes se dibujan con ruido,
// pero la CANTIDAD de cada capa, en cada parte del cuadro, sale de los datos:
// arriba va lo que habrá sobre el lugar y, bajando hacia el horizonte, lo que
// habrá a 50, 100, 200 y 300 km hacia el sol. El color depende de cuánta luz
// rasante deja pasar ese horizonte y de qué tan limpio está el aire.

const R_TIERRA = 6371;
const GRADOS = Math.PI / 180;
const limitar = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const mezcla = (a, b, t) => a + (b - a) * t;
const suave = (a, b, x) => {
  const t = limitar((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const color = (hex) => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
const mezclaColor = (a, b, t) => [mezcla(a[0], b[0], t), mezcla(a[1], b[1], t), mezcla(a[2], b[2], t)];
function rampa(paradas, t) {
  if (t <= paradas[0][0]) return paradas[0][1];
  for (let i = 1; i < paradas.length; i++) {
    if (t <= paradas[i][0]) {
      const [t0, c0] = paradas[i - 1];
      const [t1, c1] = paradas[i];
      return mezclaColor(c0, c1, (t - t0) / (t1 - t0));
    }
  }
  return paradas[paradas.length - 1][1];
}

// ---------- Ruido ----------

function azar(ix, iy, semilla) {
  let h = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263) ^ Math.imul(semilla, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}

function ruido(x, y, semilla) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const a = azar(ix, iy, semilla);
  const b = azar(ix + 1, iy, semilla);
  const c = azar(ix, iy + 1, semilla);
  const d = azar(ix + 1, iy + 1, semilla);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function fractal(x, y, octavas, semilla) {
  let suma = 0;
  let amp = 0.5;
  let total = 0;
  for (let o = 0; o < octavas; o++) {
    suma += amp * ruido(x, y, semilla + o * 17);
    total += amp;
    x = x * 2.03 + 11.7;
    y = y * 2.03 + 5.3;
    amp *= 0.5;
  }
  return suma / total;
}

// ---------- Capas ----------

// altura en km, tamaño de las formas en km (a lo ancho y en profundidad),
// y cuánto tapa como máximo. `estira` alarga las formas (cirros en hebras).
const CAPAS = [
  { id: 'altas', altura: 10, tamX: 24, tamY: 5, octavas: 4, opacidad: 0.8, borde: 0.13, semilla: 101 },
  { id: 'medias', altura: 4.5, tamX: 5.2, tamY: 3.4, octavas: 5, opacidad: 0.93, borde: 0.07, semilla: 211 },
  { id: 'bajas', altura: 1.6, tamX: 2.4, tamY: 1.9, octavas: 5, opacidad: 0.98, borde: 0.055, semilla: 307 },
];

// Umbral por encima del cual queda la fracción `cobertura` del ruido.
function umbral(tabla, cobertura) {
  if (tabla.length === 0) return 2;
  const pos = (1 - limitar(cobertura)) * (tabla.length - 1);
  const i = Math.floor(pos);
  const j = Math.min(tabla.length - 1, i + 1);
  return tabla[i] + (tabla[j] - tabla[i]) * (pos - i);
}

// Distancia sobre el suelo hasta una capa a `altura` km vista con elevación `e` (radianes).
function distanciaA(altura, e) {
  const t = Math.tan(e);
  return R_TIERRA * (Math.sqrt(t * t + (2 * altura) / R_TIERRA) - t);
}

// Cobertura de una capa a `d` km hacia el sol: sobre el lugar en d = 0 y
// luego los puntos del horizonte. Más allá del último, se mantiene.
function coberturaEn(perfil, d) {
  if (d <= perfil[0][0]) return perfil[0][1];
  for (let i = 1; i < perfil.length; i++) {
    if (d <= perfil[i][0]) {
      const [d0, c0] = perfil[i - 1];
      const [d1, c1] = perfil[i];
      return c0 + ((c1 - c0) * (d - d0)) / (d1 - d0);
    }
  }
  return perfil[perfil.length - 1][1];
}

function perfilDe(escena, capa) {
  const p = [[0, limitar((escena.local?.[capa] ?? 0) / 100)]];
  for (const h of [...(escena.horizonte ?? [])].sort((a, b) => a.km - b.km)) {
    if (typeof h[capa] === 'number') p.push([h.km, limitar(h[capa] / 100)]);
  }
  return p;
}

const PALETA = {
  cenit: [[0, color('#1b2238')], [0.5, color('#1d2c57')], [1, color('#203a78')]],
  medio: [[0, color('#4a4d63')], [0.5, color('#5b6c98')], [1, color('#6d8fc4')]],
  bajo: [[0, color('#6f6a78')], [0.5, color('#c98a72')], [1, color('#f7a45c')]],
  raso: [[0, color('#7b7480')], [0.5, color('#e3936a')], [1, color('#ffcf7a')]],
  bruma: color('#b79f96'),
  sombra: { altas: color('#767292'), medias: color('#4a4763'), bajas: color('#26263a') },
  suelo: color('#0a0a14'),
};

// Color de una nube encendida según qué tan cerca está del sol en el cuadro.
const ENCENDIDA = [
  [0, color('#ffe2a0')],
  [0.18, color('#ffb454')],
  [0.42, color('#ff7a52')],
  [0.7, color('#f26a8c')],
  [1, color('#c9669f')],
];

/**
 * Dibuja el cielo en un arreglo RGBA.
 * escena = {
 *   local: { bajas, medias, altas } en %, lluviaAhoraMm,
 *   horizonte: [{ km, bajas, medias, altas }],
 *   luz: 0..1 cuánta luz rasante pasa (despeje del horizonte lejano),
 *   aire: 0..1 qué tan limpio está,
 *   rumboHebras: grados entre la dirección de las nubes altas y la de la mirada,
 *   semilla: entero,
 * }
 * Devuelve { datos, ancho, alto, cubierto: { altas, medias, bajas } } donde
 * `cubierto` es la fracción del cielo dibujado que tapa cada capa.
 */
export function renderCielo(ancho, alto, escena) {
  const datos = new Uint8ClampedArray(ancho * alto * 4);
  const semilla = escena.semilla ?? 1;
  const luz = limitar(escena.luz ?? 0.6);
  const aire = limitar(escena.aire ?? 0.8);
  const lluvia = Math.max(0, escena.local?.lluviaAhoraMm ?? 0);
  const yh = Math.round(alto * 0.88); // línea del horizonte
  const ELEV_TOPE = 36 * GRADOS;
  const CAMPO_H = 72 * GRADOS;
  const giro = ((escena.rumboHebras ?? 25) * Math.PI) / 180;
  const cg = Math.cos(giro);
  const sg = Math.sin(giro);

  const perfiles = CAPAS.map((c) => perfilDe(escena, c.id));
  const cuenta = [0, 0, 0];
  const elevacion = (y) => Math.max(0.6 * GRADOS, ((yh - y) / yh) * ELEV_TOPE);

  // Primer paso: el ruido de cada capa en todo el cuadro, en perspectiva.
  // Con él se arma la tabla de cuantiles del propio cuadro, para que lo
  // cubierto coincida con el porcentaje pedido.
  const campos = CAPAS.map(() => new Float32Array(ancho * yh));
  const tablas = CAPAS.map((capa, n) => {
    const campo = campos[n];
    const muestra = [];
    for (let y = 0; y < yh; y++) {
      const d = distanciaA(capa.altura, elevacion(y));
      for (let x = 0; x < ancho; x++) {
        const lateral = d * Math.tan(((x - ancho / 2) / ancho) * CAMPO_H);
        let u = lateral;
        let w = d;
        if (n === 0) {
          // hebras de cirro orientadas con el viento de altura
          u = lateral * cg - d * sg;
          w = lateral * sg + d * cg;
        }
        const v = fractal(u / capa.tamX + 31.4, w / capa.tamY + 17.9, capa.octavas, capa.semilla + semilla);
        campo[y * ancho + x] = v;
        if ((x + y * 3) % 5 === 0) muestra.push(v);
      }
    }
    return Float32Array.from(muestra).sort();
  });

  // Cuánta luz llega a cada capa: las altas la reciben más tiempo.
  const luzCapa = [Math.pow(luz, 0.7), luz, Math.pow(luz, 1.4) * 0.8];
  // Viveza general: sin luz rasante o con aire cargado, todo se apaga.
  const viveza = limitar(luz * (0.35 + 0.65 * aire));
  const xSol = ancho / 2;

  // Perfil de montañas en el horizonte.
  const cresta = new Float32Array(ancho);
  for (let x = 0; x < ancho; x++) {
    const u = x / ancho;
    cresta[x] = yh - alto * (0.012 + 0.06 * fractal(u * 3.1 + 40, 7.5, 4, semilla + 900));
  }

  for (let y = 0; y < alto; y++) {
    const arriba = yh - y;
    const e = elevacion(y);
    const eSig = elevacion(y + 1);
    const k = limitar(arriba / yh); // 0 en el horizonte, 1 arriba
    for (let x = 0; x < ancho; x++) {
      const i = (y * ancho + x) * 4;
      if (y >= cresta[x]) {
        datos[i] = PALETA.suelo[0]; datos[i + 1] = PALETA.suelo[1]; datos[i + 2] = PALETA.suelo[2]; datos[i + 3] = 255;
        continue;
      }
      const lejosSol = limitar(Math.hypot((x - xSol) / (ancho * 0.62), arriba / (yh * 0.95)));

      // Cielo de fondo.
      let c;
      if (k > 0.55) c = mezclaColor(rampa(PALETA.medio, viveza), rampa(PALETA.cenit, viveza), (k - 0.55) / 0.45);
      else if (k > 0.2) c = mezclaColor(rampa(PALETA.bajo, viveza), rampa(PALETA.medio, viveza), (k - 0.2) / 0.35);
      else c = mezclaColor(rampa(PALETA.raso, viveza), rampa(PALETA.bajo, viveza), k / 0.2);
      // Resplandor alrededor de donde se metió el sol.
      const halo = Math.exp(-(lejosSol * lejosSol) / 0.09) * viveza;
      c = mezclaColor(c, color('#ffe9b0'), limitar(halo * 0.85));

      // Capas, de la más alta (al fondo) a la más baja (al frente).
      for (let n = 0; n < CAPAS.length; n++) {
        const capa = CAPAS[n];
        const d = distanciaA(capa.altura, e);
        const cob = coberturaEn(perfiles[n], d);
        if (cob <= 0.005) continue;
        const paso = Math.abs(distanciaA(capa.altura, eSig) - d); // km por píxel en profundidad
        const valor = campos[n][y * ancho + x];
        const t = umbral(tablas[n], cob);
        let a = suave(t - capa.borde, t + capa.borde, valor);
        // Lejos, las formas son más pequeñas que un píxel: queda un velo parejo.
        const velo = suave(0.18, 0.75, paso / capa.tamY);
        a = mezcla(a, cob, velo);
        if (a <= 0.003) continue;
        cuenta[n] += a;

        // Grosor: el centro de la nube es más oscuro; el borde deja pasar luz.
        const grosor = limitar((valor - t) / 0.22);
        const encendido = limitar(luzCapa[n] * (1 - 0.55 * grosor * (n === 0 ? 0.4 : 1)) * (1.15 - 0.55 * lejosSol));
        const tono = rampa(ENCENDIDA, limitar(lejosSol * 1.05 + (n === 0 ? 0.12 : 0)));
        const sombra = mezclaColor(PALETA.sombra[capa.id], c, n === 0 ? 0.35 : 0.12);
        let nube = mezclaColor(sombra, tono, encendido);
        // Con cielo cubierto y sin luz, gris parejo.
        nube = mezclaColor(nube, PALETA.sombra[capa.id], (1 - viveza) * 0.45);
        c = mezclaColor(c, nube, a * capa.opacidad);
      }

      // Bruma pegada al horizonte.
      const bruma = (1 - aire) * Math.exp(-(e / GRADOS) / 9);
      c = mezclaColor(c, mezclaColor(PALETA.bruma, c, 0.35), limitar(bruma * 1.1));

      // Cortinas de lluvia.
      if (lluvia >= 0.2) {
        const fuerza = limitar(lluvia / 2.5) * 0.55;
        const franja = suave(0.45, 0.75, fractal(x / (ancho * 0.11) + 3, 0.5, 3, semilla + 500));
        const caida = suave(0.75, 0.15, k) * franja * fuerza;
        const hilo = 0.85 + 0.15 * ruido(x * 0.9 + y * 0.18, y * 0.05, semilla + 77);
        c = mezclaColor(c, color('#50526a'), limitar(caida * hilo));
      }

      datos[i] = c[0]; datos[i + 1] = c[1]; datos[i + 2] = c[2]; datos[i + 3] = 255;
    }
  }

  // Fracción del cielo dibujado que tapa cada capa.
  let pixelesCielo = 0;
  for (let x = 0; x < ancho; x++) pixelesCielo += Math.max(0, Math.min(alto, Math.floor(cresta[x])));
  const cubierto = {};
  CAPAS.forEach((c, n) => { cubierto[c.id] = pixelesCielo ? cuenta[n] / pixelesCielo : 0; });
  return { datos, ancho, alto, cubierto };
}

/** Datos de una escena a partir de un escenario del pronóstico. */
export function escenaDe(escenario, { vientoAltas = null, azimut = null, semilla = 1 } = {}) {
  const partes = escenario.partes ?? {};
  let rumboHebras = 25;
  if (vientoAltas && typeof azimut === 'number') {
    // hacia dónde van las nubes altas, medido desde la dirección de la mirada
    rumboHebras = ((vientoAltas.desde + 180 - azimut) % 360 + 360) % 360;
  }
  return {
    local: escenario.local,
    horizonte: escenario.horizonte,
    luz: typeof partes.despeje === 'number' ? partes.despeje : 0.6,
    aire: typeof partes.aire === 'number' ? partes.aire : 0.8,
    rumboHebras,
    semilla,
  };
}

/** Pinta la escena en un <canvas> del navegador. */
export function pintarCielo(lienzo, escena) {
  const { datos, ancho, alto } = renderCielo(lienzo.width, lienzo.height, escena);
  lienzo.getContext('2d').putImageData(new ImageData(datos, ancho, alto), 0, 0);
}
