// Puntaje del atardecer. Funciones puras: reciben datos ya extraídos y
// devuelven el resultado. Todos los números salen de pesos.js.

import { PESOS } from './pesos.js';

const limitar = (x, min = 0, max = 1) => Math.min(max, Math.max(min, x));
const esNumero = (x) => typeof x === 'number' && Number.isFinite(x);
const pct = (fraccion) => `${Math.round(fraccion * 100)} %`;

/** Interpolación lineal sobre una curva de puntos [x, y] ordenados por x. */
export function interp(curva, x) {
  if (x <= curva[0][0]) return curva[0][1];
  for (let i = 1; i < curva.length; i++) {
    const [x1, y1] = curva[i];
    if (x <= x1) {
      const [x0, y0] = curva[i - 1];
      return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
    }
  }
  return curva[curva.length - 1][1];
}

/** Qué tan despejado está el horizonte lejano hacia el sol (0 tapado, 1 libre). */
export function despejeHorizonte(horizonte, P = PESOS) {
  const { distanciasKm, pesoDistancia, bloqueo } = P.horizonte;
  let suma = 0;
  let pesoTotal = 0;
  let peor = null;
  for (const punto of horizonte ?? []) {
    if (![punto.bajas, punto.medias, punto.altas].every(esNumero)) continue;
    const i = distanciasKm.indexOf(punto.km);
    const peso = i >= 0 ? pesoDistancia[i] : 1 / distanciasKm.length;
    const tapa = limitar(
      (punto.bajas * bloqueo.bajas + punto.medias * bloqueo.medias + punto.altas * bloqueo.altas) / 100,
    );
    suma += peso * tapa;
    pesoTotal += peso;
    if (!peor || tapa > peor.tapa) peor = { km: punto.km, tapa };
  }
  if (pesoTotal === 0) return null;
  return { despeje: 1 - suma / pesoTotal, peor };
}

function calidadAire(local, aire, P) {
  const partes = [];
  const a = P.aire;
  const aod = aire && esNumero(aire.aod) ? aire.aod : null;
  const mezcla = aod === null ? a.mezclaSinAerosoles : a.mezclaConAerosoles;
  if (aod !== null) partes.push([mezcla.aerosoles, interp(a.curvaAerosoles, aod)]);
  if (esNumero(local.humedad)) partes.push([mezcla.humedad, interp(a.curvaHumedad, local.humedad)]);
  if (esNumero(local.visibilidadM)) {
    partes.push([mezcla.visibilidad, interp(a.curvaVisibilidadKm, local.visibilidadM / 1000)]);
  }
  if (partes.length === 0) return 0.7; // sin datos: neutro
  const peso = partes.reduce((s, [w]) => s + w, 0);
  return partes.reduce((s, [w, v]) => s + w * v, 0) / peso;
}

/** Puntaje que sale solo del pronóstico. */
export function puntuarPronostico(local, horizonte, aire, P = PESOS) {
  const bajas = limitar((local.bajas ?? 0) / 100);
  const medias = limitar((local.medias ?? 0) / 100);
  const altas = limitar((local.altas ?? 0) / 100);
  const altasYMedias = 1 - (1 - altas) * (1 - medias);

  const lienzo = interp(P.curvaLienzo, altasYMedias);
  const verBajas = interp(P.curvaBajas, bajas);
  const h = despejeHorizonte(horizonte, P);
  const despeje = h ? h.despeje : null;
  const piso = P.horizonte.pisoCompuerta;
  const compuertaHorizonte = despeje === null ? 0.75 : piso + (1 - piso) * despeje;

  const lluviaAhora = Math.max(0, local.lluviaAhoraMm ?? 0);
  const lluviaPrevia = Math.max(0, local.lluviaPreviaMm ?? 0);
  const compuertaLluvia = interp(P.curvaLluviaEnCurso, lluviaAhora);
  const aireLavado =
    lluviaPrevia >= P.postLluvia.mmMinimos &&
    lluviaAhora <= P.postLluvia.lluviaAhoraMaxima &&
    bajas <= P.postLluvia.bajasMaximas;
  const lluvia = aireLavado ? 1 : 0.5;

  const calidad = calidadAire(local, aire, P);
  const base = P.base.lienzo * lienzo + P.base.aire * calidad + P.base.lluvia * lluvia;
  const puntaje = 100 * base * compuertaHorizonte * verBajas * compuertaLluvia;

  return {
    puntaje,
    partes: { lienzo, verBajas, despeje, compuertaHorizonte, compuertaLluvia, aire: calidad, aireLavado },
    medidas: { bajas, medias, altas, altasYMedias, lluviaAhora, lluviaPrevia, peorHorizonte: h ? h.peor : null },
  };
}

/** Puntaje que sale de lo que se ve en la foto (el horizonte lejano sigue viniendo del pronóstico). */
export function puntuarFoto(foto, pron, P = PESOS) {
  const nubesClaras = limitar(foto.cobertura - foto.oscuras);
  const lienzo = interp(P.curvaLienzo, nubesClaras);
  const verBajas = interp(P.curvaBajas, limitar(foto.oscuras * 1.2));
  const aire = esNumero(foto.bruma) ? limitar(1 - P.foto.castigoBruma * foto.bruma) : pron.partes.aire;
  const horizonteCercano = esNumero(foto.horizonteDespejado) ? 0.5 + 0.5 * foto.horizonteDespejado : 1;
  const lluvia = pron.partes.aireLavado ? 1 : 0.5;
  const base = P.base.lienzo * lienzo + P.base.aire * aire + P.base.lluvia * lluvia;
  return 100 * base * pron.partes.compuertaHorizonte * horizonteCercano * verBajas * pron.partes.compuertaLluvia;
}

// Función de error (Abramowitz y Stegun 7.1.26), suficiente para repartir probabilidades.
function erf(x) {
  const s = x < 0 ? -1 : 1;
  const a = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * a);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-a * a);
  return s * y;
}
const acumulada = (x, media, sigma) => 0.5 * (1 + erf((x - media) / (sigma * Math.SQRT2)));

/** Reparte la probabilidad entre categorías, con el puntaje como centro. */
export function probabilidades(puntaje, sigma, P = PESOS) {
  const cats = P.categorias;
  const salida = {};
  for (let i = 0; i < cats.length; i++) {
    const abajo = i === 0 ? 0 : acumulada(cats[i].desde, puntaje, sigma);
    const arriba = i === cats.length - 1 ? 1 : acumulada(cats[i + 1].desde, puntaje, sigma);
    salida[cats[i].id] = Math.max(0, arriba - abajo);
  }
  return salida;
}

export function categoriaDe(puntaje, P = PESOS) {
  let elegida = P.categorias[0];
  for (const c of P.categorias) if (puntaje >= c.desde) elegida = c;
  return elegida;
}

const percentil = (ordenados, q) => {
  if (ordenados.length === 0) return null;
  const pos = (ordenados.length - 1) * q;
  const i = Math.floor(pos);
  const j = Math.min(ordenados.length - 1, i + 1);
  return ordenados[i] + (ordenados[j] - ordenados[i]) * (pos - i);
};

/**
 * Reparto de probabilidad del puntaje. Sin futuros es una campana alrededor
 * del puntaje; con ellos, la campana se mezcla con lo que dicen los futuros.
 * Devuelve { probabilidades, rango: [p10, p90] }.
 */
export function distribucion(puntaje, sigma, puntajesFuturos = null, P = PESOS) {
  const C = P.conjunto;
  const hay = Array.isArray(puntajesFuturos) && puntajesFuturos.length >= C.minimoMiembros;
  const w = hay ? C.pesoConjunto : 0;
  const acum = (x) => {
    let a = (1 - w) * acumulada(x, puntaje, sigma);
    if (hay) {
      let s = 0;
      for (const m of puntajesFuturos) s += acumulada(x, m, C.sigmaMiembro);
      a += (w * s) / puntajesFuturos.length;
    }
    return a;
  };
  const cats = P.categorias;
  const reparto = {};
  for (let i = 0; i < cats.length; i++) {
    const abajo = i === 0 ? 0 : acum(cats[i].desde);
    const arriba = i === cats.length - 1 ? 1 : acum(cats[i + 1].desde);
    reparto[cats[i].id] = Math.max(0, arriba - abajo);
  }
  const cuantil = (q) => {
    for (let x = 0; x <= 100; x++) if (acum(x) >= q) return x;
    return 100;
  };
  return { probabilidades: reparto, rango: [cuantil(0.1), cuantil(0.9)] };
}

/**
 * Resume los futuros del conjunto: cuánto puntúa cada uno, cuántos dejan el
 * horizonte abierto, cuántos traen lluvia, y tres escenarios (malo, probable,
 * bueno), cada uno representado por un futuro real del grupo.
 * `base` son los datos del lugar que el conjunto no trae (humedad, visibilidad...).
 */
export function resumirConjunto(miembros, base, aire, P = PESOS) {
  const C = P.conjunto;
  if (!Array.isArray(miembros) || miembros.length < C.minimoMiembros) return null;
  const lista = miembros
    .map((m) => {
      const local = { ...base, ...m.local };
      const pron = puntuarPronostico(local, m.horizonte, aire, P);
      return { local, horizonte: m.horizonte, pron, puntaje: pron.puntaje };
    })
    .sort((a, b) => a.puntaje - b.puntaje);
  const n = lista.length;
  const puntajes = lista.map((m) => m.puntaje);

  const porCategoria = Object.fromEntries(P.categorias.map((c) => [c.id, 0]));
  let horizonteAbierto = 0;
  let conHorizonte = 0;
  let lluvia = 0;
  for (const m of lista) {
    porCategoria[categoriaDe(m.puntaje, P).id]++;
    if (m.pron.partes.despeje !== null) {
      conHorizonte++;
      if (m.pron.partes.despeje >= C.horizonteAbiertoDesde) horizonteAbierto++;
    }
    if (m.pron.medidas.lluviaAhora >= C.lluviaDesdeMm) lluvia++;
  }

  const capa = (nombre) => {
    const v = lista.map((m) => m.local[nombre]).sort((a, b) => a - b);
    return { p10: percentil(v, 0.1), p50: percentil(v, 0.5), p90: percentil(v, 0.9) };
  };

  const nMalo = Math.max(1, Math.round(n * C.grupoMalo));
  const nBueno = Math.max(1, Math.round(n * C.grupoBueno));
  const grupo = (id, nombre, desde, hasta) => {
    const g = lista.slice(desde, hasta);
    const medio = g[Math.floor((g.length - 1) / 2)];
    return {
      id,
      nombre,
      cuantos: g.length,
      de: n,
      puntaje: Math.round(medio.puntaje),
      categoria: categoriaDe(medio.puntaje, P),
      local: medio.local,
      horizonte: medio.horizonte,
      partes: medio.pron.partes,
      medidas: medio.pron.medidas,
    };
  };

  return {
    n,
    puntajes,
    miembros: lista.map((m) => ({ puntaje: m.puntaje, local: m.local, horizonte: m.horizonte, partes: m.pron.partes })),
    p10: percentil(puntajes, 0.1),
    p50: percentil(puntajes, 0.5),
    p90: percentil(puntajes, 0.9),
    porCategoria,
    horizonteAbierto,
    conHorizonte,
    lluvia,
    nubes: { bajas: capa('bajas'), medias: capa('medias'), altas: capa('altas') },
    escenarios: [
      grupo('probable', 'Lo más probable', nMalo, n - nBueno),
      grupo('bueno', 'Si sale bien', n - nBueno, n),
      grupo('malo', 'Si sale mal', 0, nMalo),
    ],
  };
}

/** El mismo atardecer según cada modelo. Devuelve { lista, min, max, acuerdo } o null. */
export function compararModelos(modelos, base, aire, P = PESOS) {
  if (!Array.isArray(modelos) || modelos.length < 2) return null;
  const lista = modelos.map((m) => {
    const local = { ...base, ...m.local };
    const pron = puntuarPronostico(local, m.horizonte, aire, P);
    return { id: m.id, nombre: m.nombre, puntaje: Math.round(pron.puntaje), local, horizonte: m.horizonte, partes: pron.partes };
  });
  const valores = lista.map((m) => m.puntaje);
  const min = Math.min(...valores);
  const max = Math.max(...valores);
  const M = P.modelos;
  const grado = limitar((max - min - M.coincidenHasta) / (M.noCoincidenDesde - M.coincidenHasta));
  return { lista, min, max, grado, acuerdo: grado === 0 ? 'coinciden' : grado >= 1 ? 'no coinciden' : 'coinciden a medias' };
}

function factores(pron, entrada, P) {
  const { partes, medidas } = pron;
  const lista = [];
  // favor: se muestra si valor >= umbralFavor. contra: si valor <= 0.5.
  // medio: aviso más suave para los valores intermedios.
  const agregar = (f) => lista.push({ umbralFavor: 0.7, favor: '', contra: '', medio: '', ...f });

  // Lienzo de nubes altas y medias.
  const c = medidas.altasYMedias;
  agregar({
    valor: partes.lienzo,
    importancia: 0.8,
    favor: `Hay nubes altas y medias en buena cantidad (${pct(c)}): son las que se encienden de color.`,
    contra:
      c < 0.2
        ? `Casi no hay nubes altas ni medias (${pct(c)}): el cielo se verá limpio pero plano.`
        : `La capa de nubes altas y medias cubre casi todo (${pct(c)}): deja pasar poca luz.`,
    medio:
      c < 0.5
        ? `Hay pocas nubes altas y medias (${pct(c)}): habrá color, pero poco dónde pintarlo.`
        : `Hay muchas nubes altas y medias (${pct(c)}): si no se abren, dejan pasar menos luz.`,
  });

  // Nubes bajas sobre el lugar.
  agregar({
    valor: partes.verBajas,
    importancia: 0.9,
    favor: `Pocas nubes bajas sobre ti (${pct(medidas.bajas)}): el cielo queda a la vista.`,
    contra: `Muchas nubes bajas sobre ti (${pct(medidas.bajas)}): tapan el cielo.`,
    medio: `Hay bastantes nubes bajas sobre ti (${pct(medidas.bajas)}): pueden tapar parte del cielo.`,
  });

  // Horizonte lejano.
  if (partes.despeje !== null) {
    const peor = medidas.peorHorizonte;
    const donde = peor ? ` (lo peor, a unos ${peor.km} km)` : '';
    agregar({
      valor: partes.despeje,
      importancia: 1,
      favor: 'El horizonte hacia donde se pone el sol está despejado: la luz alcanza a entrar por debajo de las nubes.',
      contra: `El horizonte hacia donde se pone el sol está tapado${donde}: la luz no llega a encender las nubes.`,
      medio: `El horizonte hacia donde se pone el sol está a medias${donde}: puede entrar luz, pero no es seguro.`,
    });
  }

  // Lluvia a la hora del atardecer.
  if (partes.compuertaLluvia < 0.95) {
    agregar({
      valor: partes.compuertaLluvia * 0.5,
      importancia: 0.9,
      contra: `Se espera lluvia a la hora del atardecer (${medidas.lluviaAhora.toFixed(1)} mm).`,
    });
  }
  if (partes.aireLavado) {
    agregar({ valor: 1, importancia: 0.95, favor: 'Llovió unas horas antes y ya escampa: el aire lavado da colores más intensos.' });
  }

  // Aire.
  const aod = entrada.aire && esNumero(entrada.aire.aod) ? entrada.aire.aod : null;
  const humedad = entrada.local.humedad;
  let causa = '';
  if (aod !== null && aod > 0.35) causa = ' por bruma o polvo';
  else if (esNumero(humedad) && humedad >= 85) causa = ` por la humedad (${Math.round(humedad)} %)`;
  else if (esNumero(entrada.local.visibilidadM) && entrada.local.visibilidadM < 10000) causa = ' por la poca visibilidad';
  agregar({
    valor: partes.aire,
    importancia: 0.5,
    umbralFavor: 0.88,
    favor: 'El aire está limpio: colores nítidos.',
    contra: `El aire está cargado${causa}: los colores salen apagados.`,
    medio: `El aire está algo cargado${causa}: los colores pierden un poco de fuerza.`,
  });

  const aFavor = lista
    .filter((f) => f.favor && f.valor >= f.umbralFavor)
    .sort((a, b) => b.importancia * b.valor - a.importancia * a.valor)
    .slice(0, 3)
    .map((f) => f.favor);
  const enContra = lista
    .map((f) => ({ ...f, texto: f.valor <= 0.5 ? f.contra : f.valor < f.umbralFavor ? f.medio : '' }))
    .filter((f) => f.texto)
    .sort((a, b) => b.importancia * (1 - b.valor) - a.importancia * (1 - a.valor))
    .slice(0, 3)
    .map((f) => f.texto);
  return { aFavor, enContra };
}

/**
 * Predicción completa.
 * entrada = {
 *   local: { bajas, medias, altas (0-100), visibilidadM, humedad, lluviaAhoraMm, lluviaPreviaMm },
 *   horizonte: [{ km, bajas, medias, altas }],
 *   aire: { aod } | null,
 *   foto: { cobertura, oscuras, bruma, horizonteDespejado, confianza } | null,
 *   minutosFotoAntes: minutos entre la foto y el atardecer (positivo = antes) | null,
 *   horasHastaAtardecer: horas desde ahora (negativo si ya pasó),
 *   camaraHaciaElSol: true | false | null,
 *   nubesEnFoto: { bajas, medias, altas } que daba el pronóstico a la hora de la foto | null,
 *   conjunto: [{ local, horizonte }] futuros del pronóstico por conjunto | null,
 *   modelos: [{ id, nombre, local, horizonte }] | null,
 *   satelite: { visto, pronosticado (fracciones de cielo), horasAntes } | null,
 * }
 */
export function predecir(entrada, P = PESOS) {
  const pron = puntuarPronostico(entrada.local, entrada.horizonte, entrada.aire, P);
  const notas = [];
  const C = P.confianza;

  // Consenso: el pronóstico de mayor detalle, los 51 futuros y los otros modelos.
  const conjunto = resumirConjunto(entrada.conjunto, entrada.local, entrada.aire, P);
  const modelos = compararModelos(entrada.modelos, entrada.local, entrada.aire, P);
  let suma = P.consenso.principal * pron.puntaje;
  let pesoTotal = P.consenso.principal;
  if (conjunto) {
    suma += P.consenso.conjunto * conjunto.p50;
    pesoTotal += P.consenso.conjunto;
  }
  if (modelos) {
    const valores = modelos.lista.map((m) => m.puntaje).sort((a, b) => a - b);
    suma += P.consenso.modelos * percentil(valores, 0.5);
    pesoTotal += P.consenso.modelos;
  }
  const consenso = suma / pesoTotal;

  // Foto: cuánto pesa y qué dice.
  let pesoFoto = 0;
  let puntajeFoto = null;
  const foto = entrada.foto;
  if (foto && foto.confianza > 0 && esNumero(entrada.minutosFotoAntes)) {
    let confFoto = foto.confianza;
    if (entrada.camaraHaciaElSol === false) {
      confFoto *= P.foto.factorSiNoMiraAlSol;
      notas.push('La cámara no apuntaba hacia donde se pone el sol: la foto cuenta menos.');
    }
    pesoFoto = interp(P.foto.curvaPesoPorMinutos, entrada.minutosFotoAntes) * confFoto;
    if (pesoFoto > 0) puntajeFoto = puntuarFoto(foto, pron, P);
    else notas.push('La foto se tomó muy lejos de la hora del atardecer: manda el pronóstico.');
  }

  const puntaje = limitar(
    puntajeFoto === null ? consenso : (1 - pesoFoto) * consenso + pesoFoto * puntajeFoto,
    0,
    100,
  );

  // Confianza.
  let confianza = C.inicial;
  confianza -= interp(C.curvaAnticipacion, Math.max(0, entrada.horasHastaAtardecer ?? 0));
  if (!(entrada.aire && esNumero(entrada.aire.aod))) confianza -= C.sinAerosoles;
  if (pron.partes.despeje === null) {
    confianza -= C.sinHorizonte;
    notas.push('No hubo datos del horizonte lejano: la predicción es menos firme.');
  }
  const total = 1 - (1 - pron.medidas.bajas) * (1 - pron.medidas.altasYMedias);
  if (total > 0.3 && total < 0.8) confianza -= C.cieloVariable;
  if (puntajeFoto === null) {
    confianza -= C.sinFoto;
  } else {
    // Dos formas de no coincidir: el puntaje que daría cada fuente, y la
    // cantidad de nubes que el pronóstico esperaba a la hora de la foto
    // frente a la que se ve en ella.
    const diferencia = Math.abs(consenso - puntajeFoto);
    const gradoPuntaje = limitar((diferencia - C.fotoDeAcuerdoHasta) / (C.fotoEnContraDesde - C.fotoDeAcuerdoHasta));
    let gradoNubes = 0;
    let nubesPron = null;
    const n = entrada.nubesEnFoto;
    if (n && [n.bajas, n.medias, n.altas].every(esNumero)) {
      nubesPron = 1 - (1 - n.bajas / 100) * (1 - n.medias / 100) * (1 - n.altas / 100);
      gradoNubes = limitar((Math.abs(nubesPron - foto.cobertura) - C.nubesDeAcuerdoHasta) / (C.nubesEnContraDesde - C.nubesDeAcuerdoHasta));
    }
    const grado = Math.max(gradoPuntaje, gradoNubes);
    const proporcion = pesoFoto / 0.6;
    if (grado === 0) {
      confianza += C.premioAcuerdo * proporcion;
    } else {
      confianza -= C.castigoDesacuerdo * grado * Math.max(proporcion, 0.5);
      if (gradoNubes >= 1) {
        notas.push(
          `El pronóstico daba ${pct(nubesPron)} de nubes a la hora de la foto y en ella se ve ${pct(foto.cobertura)}: no coinciden, así que baja la confianza.`,
        );
      } else if (gradoPuntaje >= 1) {
        notas.push(
          puntajeFoto > consenso
            ? 'La foto se ve mejor de lo que dice el pronóstico: no coinciden, así que baja la confianza.'
            : 'La foto se ve peor de lo que dice el pronóstico: no coinciden, así que baja la confianza.',
        );
      }
    }
  }

  // Los 51 futuros: cuánto se parecen entre sí.
  if (conjunto) {
    confianza += interp(P.conjunto.curvaAmplitud, conjunto.p90 - conjunto.p10);
    if (conjunto.p90 - conjunto.p10 >= 45) {
      notas.push(
        `Los ${conjunto.n} pronósticos paralelos no se ponen de acuerdo (de ${Math.round(conjunto.p10)} a ${Math.round(conjunto.p90)} puntos): el cielo de esa tarde todavía puede salir de varias formas.`,
      );
    }
    // El pronóstico principal frente a la mitad de los futuros.
    const lejos = pron.puntaje - conjunto.p50;
    if (Math.abs(lejos) >= 20) {
      confianza -= 0.1;
      notas.push(
        `El pronóstico de mayor detalle daría ${Math.round(pron.puntaje)} puntos, pero la mitad de los ${conjunto.n} paralelos queda ${lejos > 0 ? 'por debajo' : 'por encima'} de ${Math.round(conjunto.p50)}: el número final los promedia y por eso sale más ${lejos > 0 ? 'bajo' : 'alto'}.`,
      );
    }
  }

  // Varios modelos distintos.
  if (modelos && modelos.grado > 0) confianza -= P.modelos.castigo * modelos.grado;

  // Lo que se ve ahora desde el satélite frente a lo que el pronóstico daba para ahora.
  const sat = entrada.satelite;
  if (sat && esNumero(sat.visto) && esNumero(sat.pronosticado) && esNumero(sat.horasAntes) &&
      sat.horasAntes >= 0 && sat.horasAntes <= P.satelite.horasMaximas) {
    const S = P.satelite;
    const grado = limitar((Math.abs(sat.visto - sat.pronosticado) - S.deAcuerdoHasta) / (S.enContraDesde - S.deAcuerdoHasta));
    if (grado === 0) confianza += S.premio;
    else {
      confianza -= S.castigo * grado;
      if (grado >= 1) {
        notas.push(
          `El satélite ve ahora ${pct(sat.visto)} de nubes gruesas en la zona y el pronóstico esperaba ${pct(sat.pronosticado)}: va ${sat.visto > sat.pronosticado ? 'más nublado' : 'más despejado'} de lo previsto.`,
        );
      }
    }
  }

  confianza = limitar(confianza, C.minima, C.maxima);
  let nivel = C.niveles[0];
  for (const n of C.niveles) if (confianza >= n.desde) nivel = n;

  const sigma = C.sigmaMaxima - C.sigmaPorConfianza * confianza;
  const { aFavor, enContra } = factores(pron, entrada, P);

  // El centro lo pone el número principal; los futuros aportan la forma del
  // reparto: qué tan abierto está y hacia qué lado se alarga.
  const futuros = conjunto ? conjunto.puntajes.map((x) => limitar(x - conjunto.p50 + puntaje, 0, 100)) : null;
  const reparto = distribucion(puntaje, sigma, futuros, P);

  return {
    puntaje: Math.round(puntaje),
    categoria: categoriaDe(puntaje, P),
    probabilidades: reparto.probabilidades,
    rango: reparto.rango,
    conjunto,
    modelos,
    confianza: { valor: confianza, nivel },
    puntajePronostico: Math.round(pron.puntaje),
    puntajeConsenso: Math.round(consenso),
    puntajeFoto: puntajeFoto === null ? null : Math.round(puntajeFoto),
    pesoFoto,
    partes: pron.partes,
    medidas: pron.medidas,
    aFavor,
    enContra,
    notas,
  };
}
