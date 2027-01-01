// Brújula del celular: hacia dónde apunta el teléfono, en grados desde el
// norte. En iPhone la da el navegador directamente; en Android se calcula
// con los ángulos de orientación del aparato.

const GRADOS = Math.PI / 180;
const normalizar = (g) => ((g % 360) + 360) % 360;

/**
 * Rumbo a partir de los ángulos de orientación absolutos (alpha, beta, gamma).
 * Con el teléfono acostado o inclinado como un control remoto, es hacia donde
 * apunta su borde de arriba. Con el teléfono de pie, es hacia donde mira la
 * cámara de atrás. Las dos lecturas coinciden en la zona intermedia.
 */
export function rumboDesdeAngulos(alpha, beta, gamma) {
  if (![alpha, beta, gamma].every((v) => typeof v === 'number' && Number.isFinite(v))) return null;
  const x = beta * GRADOS;
  const y = gamma * GRADOS;
  const z = alpha * GRADOS;
  const cX = Math.cos(x), cY = Math.cos(y), cZ = Math.cos(z);
  const sX = Math.sin(x), sY = Math.sin(y), sZ = Math.sin(z);
  let este;
  let norte;
  if (Math.abs(beta) > 45) {
    // De pie: dirección de la cámara de atrás (eje -Z del aparato).
    este = -cZ * sY - sZ * sX * cY;
    norte = -sZ * sY + cZ * sX * cY;
    if (beta < 0) { este = -este; norte = -norte; } // cabeza abajo
  } else {
    // Acostado: dirección del borde de arriba (eje Y del aparato).
    este = -sZ * cX;
    norte = cZ * cX;
  }
  if (Math.hypot(este, norte) < 1e-6) return null;
  return normalizar(Math.atan2(este, norte) / GRADOS);
}

/** Rumbo de un evento de orientación, venga de iPhone o de Android. */
export function rumboDeEvento(e) {
  if (typeof e.webkitCompassHeading === 'number' && Number.isFinite(e.webkitCompassHeading)) {
    return { rumbo: normalizar(e.webkitCompassHeading), precision: e.webkitCompassAccuracy > 0 ? e.webkitCompassAccuracy : null };
  }
  if (e.absolute === true || e.type === 'deviceorientationabsolute') {
    const rumbo = rumboDesdeAngulos(e.alpha, e.beta, e.gamma);
    return rumbo === null ? null : { rumbo, precision: null };
  }
  return null;
}

/** ¿Este aparato puede tener brújula? (celular o tableta con sensores) */
export function hayBrujula(ventana = globalThis) {
  return 'DeviceOrientationEvent' in ventana && (ventana.navigator?.maxTouchPoints ?? 0) > 0;
}

/** Diferencia con signo para ir de `desde` a `hacia`: positivo = girar a la derecha. */
export function giro(desde, hacia) {
  return ((hacia - desde + 540) % 360) - 180;
}

/**
 * Enciende la brújula. Debe llamarse desde un toque del usuario (el iPhone
 * pide permiso). `alCambiar({ rumbo, precision })` recibe las lecturas, ya
 * suavizadas. Devuelve una función para apagarla.
 * Falla con .codigo = 'sin_permiso' | 'sin_sensor'.
 */
export async function encender(alCambiar, ventana = globalThis) {
  const falla = (codigo, mensaje) => Object.assign(new Error(mensaje), { codigo });
  const Evento = ventana.DeviceOrientationEvent;
  if (!Evento) throw falla('sin_sensor', 'Este aparato no tiene brújula.');
  if (typeof Evento.requestPermission === 'function') {
    let permiso = 'denied';
    try {
      permiso = await Evento.requestPermission();
    } catch {
      permiso = 'denied';
    }
    if (permiso !== 'granted') throw falla('sin_permiso', 'No diste permiso para usar la brújula.');
  }

  let suave = null;
  let avisarPrimera = null;
  const primera = new Promise((resolver) => { avisarPrimera = resolver; });
  const oir = (e) => {
    const lectura = rumboDeEvento(e);
    if (!lectura) return;
    avisarPrimera(true);
    // Suavizado que respeta el salto de 359 a 0.
    suave = suave === null ? lectura.rumbo : normalizar(suave + giro(suave, lectura.rumbo) * 0.25);
    alCambiar({ rumbo: suave, precision: lectura.precision });
  };
  const nombres = ['deviceorientationabsolute', 'deviceorientation'];
  for (const n of nombres) ventana.addEventListener(n, oir);
  const apagar = () => {
    for (const n of nombres) ventana.removeEventListener(n, oir);
  };

  // Si en dos segundos y medio no llega ninguna lectura útil, no hay sensor.
  const llego = await Promise.race([primera, new Promise((r) => setTimeout(() => r(false), 2500))]);
  if (!llego) {
    apagar();
    throw falla('sin_sensor', 'La brújula de este aparato no respondió.');
  }
  return apagar;
}
