// Todos los pesos y curvas del puntaje viven aquí. Cambiar un número de este
// archivo cambia la predicción; el resto del código no tiene valores escondidos.
//
// Una "curva" es una lista de puntos [entrada, salida]; entre puntos se
// interpola en línea recta.

export const PESOS = {
  // Cuánto aporta cada parte a la base del puntaje (suman 1).
  base: { lienzo: 0.6, aire: 0.3, lluvia: 0.1 },

  // Lienzo: fracción del cielo con nubes altas y medias (0 a 1) -> calidad.
  // Lo mejor es entre 30 y 70 %. Despejado total es limpio pero plano.
  curvaLienzo: [[0, 0.30], [0.15, 0.55], [0.30, 1], [0.70, 1], [0.85, 0.70], [1, 0.45]],

  // Nubes bajas sobre el lugar (0 a 1) -> cuánto dejan ver (multiplica).
  curvaBajas: [[0, 1], [0.15, 1], [0.5, 0.6], [0.8, 0.25], [1, 0.12]],

  // Horizonte lejano en la dirección en que se pone el sol.
  horizonte: {
    distanciasKm: [50, 100, 200, 300],
    pesoDistancia: [0.2, 0.3, 0.3, 0.2],
    // Cuánto tapa cada capa de nubes el paso de la luz rasante.
    bloqueo: { bajas: 1, medias: 0.6, altas: 0.25 },
    // Con el horizonte tapado del todo, el puntaje se multiplica por este piso.
    pisoCompuerta: 0.25,
  },

  // Lluvia (mm en la hora del atardecer) -> multiplica.
  curvaLluviaEnCurso: [[0, 1], [0.2, 0.9], [1, 0.55], [3, 0.3]],

  // Aire lavado: llovió antes, ya no llueve y las nubes bajas se abrieron.
  postLluvia: { mmMinimos: 1, bajasMaximas: 0.5, lluviaAhoraMaxima: 0.2 },

  aire: {
    // Profundidad óptica de aerosoles: un poco da rojos, mucho apaga todo.
    curvaAerosoles: [[0, 0.8], [0.08, 0.95], [0.15, 1], [0.3, 0.9], [0.5, 0.55], [0.8, 0.25], [1.5, 0.1]],
    curvaHumedad: [[0, 1], [70, 1], [85, 0.8], [95, 0.55], [100, 0.45]],
    curvaVisibilidadKm: [[0, 0.1], [5, 0.45], [10, 0.75], [20, 1]],
    mezclaConAerosoles: { aerosoles: 0.5, humedad: 0.25, visibilidad: 0.25 },
    mezclaSinAerosoles: { humedad: 0.5, visibilidad: 0.5 },
  },

  // Categorías por puntaje (0 a 100).
  categorias: [
    { id: 'pobre', nombre: 'Pobre', desde: 0 },
    { id: 'normal', nombre: 'Normal', desde: 30 },
    { id: 'bueno', nombre: 'Bueno', desde: 55 },
    { id: 'espectacular', nombre: 'Espectacular', desde: 78 },
  ],

  foto: {
    // Minutos entre la foto y el atardecer -> cuánto pesa la foto frente al
    // pronóstico (antes de multiplicar por la confianza del análisis).
    // Cerca del atardecer manda la foto; lejos, el pronóstico.
    curvaPesoPorMinutos: [[-45, 0], [-44, 0.3], [0, 0.6], [120, 0.6], [240, 0.25], [480, 0.1], [720, 0]],
    // Si la cámara no apuntaba hacia el sol, la foto vale esta fracción.
    factorSiNoMiraAlSol: 0.5,
    // Cuánto baja el aire por bruma vista en la foto (0 a 1).
    castigoBruma: 0.7,
  },

  confianza: {
    inicial: 0.7, // modelo sin calibrar: "alta" solo con foto cercana que coincida
    // Horas que faltan para el atardecer -> resta.
    curvaAnticipacion: [[0, 0], [3, 0], [12, 0.1], [48, 0.2], [120, 0.35]],
    sinAerosoles: 0.05,
    sinHorizonte: 0.2,
    sinFoto: 0.05,
    cieloVariable: 0.05, // nubosidad total entre 30 y 80 %: cambia rápido
    // Diferencia en puntos entre foto y pronóstico -> ajuste (por peso de foto).
    fotoDeAcuerdoHasta: 15,
    fotoEnContraDesde: 30,
    // Diferencia entre las nubes que daba el pronóstico a la hora de la foto
    // y las que se ven en ella (fracción del cielo).
    nubesDeAcuerdoHasta: 0.25,
    nubesEnContraDesde: 0.5,
    premioAcuerdo: 0.1,
    castigoDesacuerdo: 0.2,
    minima: 0.15,
    maxima: 0.95,
    niveles: [
      { id: 'baja', nombre: 'baja', desde: 0 },
      { id: 'media', nombre: 'media', desde: 0.45 },
      { id: 'alta', nombre: 'alta', desde: 0.7 },
    ],
    // Desviación (en puntos) usada para repartir la probabilidad entre
    // categorías: sigma = sigmaMaxima - sigmaPorConfianza * confianza.
    sigmaMaxima: 26,
    sigmaPorConfianza: 18,
  },

  // El número principal es un consenso: el pronóstico de mayor detalle, la
  // mitad de los 51 futuros y la mitad de los otros modelos. Si falta alguno,
  // los demás se reparten su parte.
  consenso: { principal: 0.4, conjunto: 0.35, modelos: 0.25 },

  // Pronóstico por conjunto: 51 futuros posibles del mismo atardecer.
  conjunto: {
    minimoMiembros: 10,
    // Las probabilidades mezclan el reparto de los futuros con una campana
    // alrededor del puntaje principal. Esto es lo que pesan los futuros.
    pesoConjunto: 0.65,
    // Error propio de la fórmula (en puntos) alrededor de cada futuro.
    sigmaMiembro: 10,
    horizonteAbiertoDesde: 0.6, // despeje a partir del cual el horizonte cuenta como abierto
    lluviaDesdeMm: 0.2,
    // Distancia en puntos entre el futuro malo (P10) y el bueno (P90) -> ajuste de confianza.
    curvaAmplitud: [[10, 0.1], [25, 0], [45, -0.1], [65, -0.2]],
    // Fracción de futuros que forma el escenario malo y el bueno.
    grupoMalo: 0.2,
    grupoBueno: 0.2,
  },

  // Varios modelos distintos para el mismo atardecer.
  modelos: { coincidenHasta: 15, noCoincidenDesde: 35, castigo: 0.1 },

  // Contraste con la imagen de satélite más reciente.
  satelite: {
    horasMaximas: 6, // más lejos del atardecer no dice nada
    deAcuerdoHasta: 0.2, // diferencia de fracción de cielo cubierto
    enContraDesde: 0.45,
    premio: 0.05,
    castigo: 0.15,
    // Cuánto se ve desde arriba cada capa en la imagen (las altas finas casi no se ven).
    opacidad: { bajas: 1, medias: 0.85, altas: 0.5 },
  },
};
