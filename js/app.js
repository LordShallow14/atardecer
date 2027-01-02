// Interfaz: une la foto, el lugar, el pronóstico, el satélite y el puntaje.

import { posicionSol, proximoAtardecer, momentosDelAtardecer, nombreRumbo, diferenciaAngular, destino, puntoSubsolar } from './sol.js';
import { pedirClima, pedirConjunto, pedirModelos, buscarLugar } from './clima.js';
import { predecir, puntuarPronostico, categoriaDe } from './puntaje.js';
import { PESOS } from './pesos.js';
import { leerExif } from './exif.js';
import { analizarImagen, describirAnalisis, CLASES } from './foto.js';
import { leerConModelo } from './vision.js';
import { pintarCielo, escenaDe } from './cielo.js';
import { cargarSatelite, leerSatelite, VISTA } from './satelite.js';
import { graficoNubes, activarGrafico, describirEvolucion, CAPAS } from './grafico.js';
import { cargarRelieve, perfilHorizonte, puestaTerreno, horizonteEn, refraccion, bordeDelSol } from './relieve.js';
import { graficoHorizonte } from './horizonte.js';
import * as brujula from './brujula.js';
import * as historial from './historial.js';
import * as archivo from './archivo.js';

const $ = (id) => document.getElementById(id);
const esc = (t) =>
  String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const CLAVE_LUGAR = 'atardecer.lugar.v1';
const NOMBRES = Object.fromEntries(PESOS.categorias.map((c) => [c.id, c.nombre]));
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

const estado = {
  foto: null, // { analisis, color, miniatura }
  instante: null, // momento de la foto (Date)
  lugar: null, // nombre del lugar, si se conoce
  lugarDeFoto: false, // la ubicación actual salió de los metadatos de una foto
  lista: historial.cargar(),
  archivo: archivo.cargar(),
  ultimo: null, // último resultado pintado
  escenario: 0,
  brujula: { apagar: null, rumbo: null, precision: null, error: null },
  escena: null, // escena 3D, si el navegador la soporta
  relieves: new Map(), // relieve ya descargado, por lugar
  turno: 0, // para descartar respuestas de una consulta vieja
  lugarManual: false, // el lugar lo eligió la persona en esta sesión
  vistaElegida: false,
  minutoTocado: false,
  capaFoto: 'lectura', // qué se ve sobre la foto: 'lectura' o 'foto'
  minutoDe: null,
  terrenoPuesto: null,
};
const RAD = Math.PI / 180;
const MIN_ANTES = 180;
const MIN_DESPUES = 40;

// ---------- Utilidades ----------

const leerNumero = (texto) => {
  const limpio = String(texto).trim().replace(',', '.');
  return limpio === '' ? NaN : Number(limpio);
};

const aCampoLocal = (fecha) => {
  const p = (n) => String(n).padStart(2, '0');
  return `${fecha.getFullYear()}-${p(fecha.getMonth() + 1)}-${p(fecha.getDate())}T${p(fecha.getHours())}:${p(fecha.getMinutes())}`;
};

const formato = (opciones, zona) => {
  try {
    return new Intl.DateTimeFormat('es-CO', { ...opciones, timeZone: zona || undefined });
  } catch {
    return new Intl.DateTimeFormat('es-CO', opciones);
  }
};
const hora = (fecha, zona) => formato({ hour: 'numeric', minute: '2-digit' }, zona).format(fecha);
const horaSola = (fecha, zona) => formato({ hour: 'numeric' }, zona).format(fecha).replace(/\s/g, ' ');
const diaClave = (fecha, zona) => {
  const partes = formato({ year: 'numeric', month: '2-digit', day: '2-digit' }, zona).formatToParts(fecha);
  const v = (tipo) => partes.find((p) => p.type === tipo).value;
  return `${v('year')}-${v('month')}-${v('day')}`;
};

function diaTexto(fecha, zona, ahora = new Date()) {
  const clave = diaClave(fecha, zona);
  if (clave === diaClave(ahora, zona)) return 'hoy';
  if (clave === diaClave(new Date(ahora.valueOf() + 86400000), zona)) return 'mañana';
  if (clave === diaClave(new Date(ahora.valueOf() - 86400000), zona)) return 'ayer';
  return formato({ weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }, zona).format(fecha);
}

function duracion(ms) {
  const min = Math.round(ms / 60000);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  return min % 60 === 0 ? `${h} h` : `${h} h ${min % 60} min`;
}

const numero = (x, decimales = 0) => (typeof x === 'number' && Number.isFinite(x) ? x.toFixed(decimales) : 'sin dato');
const pct = (fraccion) => (typeof fraccion === 'number' ? `${Math.round(fraccion * 100)} %` : 'sin dato');

function origen(id, texto) {
  const el = $(id);
  el.textContent = texto || '';
  el.hidden = !texto;
}

function avisar(texto, esError = false, id = 'estado') {
  const el = $(id);
  el.textContent = texto || '';
  el.hidden = !texto;
  el.classList.toggle('error', Boolean(texto) && esError);
}

function ponerLugar(lat, lon, de, nombre = null) {
  $('lat').value = lat.toFixed(4);
  $('lon').value = lon.toFixed(4);
  estado.lugar = nombre;
  estado.lugarDeFoto = false;
  origen('origen-lugar', nombre ? `${nombre} · ${de}` : `Ubicación ${de}`);
  pintarArchivo();
  pintarLugarActual();
  if (estado.escena) estado.escena.volarA(lat, lon);
  if (!nombre) nombrarLugar(lat, lon, de);
}

/** Busca el nombre de la ciudad de unas coordenadas (redondeadas a ~1 km). */
async function nombrarLugar(lat, lon, de) {
  try {
    const url = `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat.toFixed(2)}&longitude=${lon.toFixed(2)}&localityLanguage=es`;
    const d = await (await fetch(url)).json();
    const ciudad = d.city || d.locality;
    if (!ciudad) return;
    const sitio = lugarEscrito();
    if (estado.lugar || !sitio || sitio.lat.toFixed(4) !== lat.toFixed(4) || sitio.lon.toFixed(4) !== lon.toFixed(4)) return;
    const nombre = [ciudad, d.countryName].filter(Boolean).join(', ');
    estado.lugar = nombre;
    origen('origen-lugar', `${nombre} · ${de}`);
    pintarLugarActual();
    const r = estado.ultimo;
    if (r && !r.lugar && r.lat.toFixed(4) === lat.toFixed(4) && r.lon.toFixed(4) === lon.toFixed(4)) {
      r.lugar = nombre;
      const el = $('sobre-lugar');
      if (el) el.textContent = nombre;
      try {
        localStorage.setItem(CLAVE_LUGAR, JSON.stringify({ lat, lon, lugar: nombre }));
      } catch {
        /* sin almacenamiento: no pasa nada */
      }
    }
  } catch {
    /* sin nombre: se quedan las coordenadas */
  }
}

function pintarLugarActual(texto = null) {
  const sitio = lugarEscrito();
  $('lugar-actual').textContent = texto || estado.lugar || (sitio ? `${sitio.lat.toFixed(2)}, ${sitio.lon.toFixed(2)}` : 'Elegir lugar');
}

function avisarEscena(texto) {
  const el = $('escena-estado');
  el.textContent = texto || '';
  el.hidden = !texto;
}

let prontoId = 0;
/** Lanza la predicción en cuanto el lugar queda quieto. */
function predecirPronto(ms = 250) {
  clearTimeout(prontoId);
  prontoId = setTimeout(predecirAhora, ms);
}

function lugarEscrito() {
  const lat = leerNumero($('lat').value);
  const lon = leerNumero($('lon').value);
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null;
}

// ---------- Foto ----------

async function alElegirFoto(fichero) {
  if (!fichero) return;
  avisar('');
  const ahora = new Date();

  let resultado;
  try {
    resultado = await analizarImagen(fichero, { detalle: true });
  } catch {
    quitarFoto();
    avisar('No pude abrir esa imagen. Prueba con una foto JPG o PNG.', true);
    return;
  }
  estado.foto = resultado;
  estado.capaFoto = 'lectura';
  // La lectura por color sale al instante; los modelos de visión la afinan enseguida.
  const afinado = afinarFoto(resultado);

  $('zona-foto').hidden = true;
  $('foto-ayuda').hidden = true;
  $('lectura-foto').hidden = false;
  $('datos-foto').hidden = false;
  pintarLecturaFoto();
  pintarEfectoFoto(null);
  $('bloque-foto').scrollIntoView({ behavior: 'smooth', block: 'start' });

  // Metadatos de la foto.
  let exif = null;
  try {
    exif = leerExif(await fichero.arrayBuffer());
  } catch {
    exif = null;
  }

  if (exif && exif.lat !== null) {
    ponerLugar(exif.lat, exif.lon, 'leída de la foto');
    estado.lugarDeFoto = true;
  } else {
    // Una ubicación que venía de otra foto ya no vale para esta.
    if (estado.lugarDeFoto) {
      $('lat').value = '';
      $('lon').value = '';
      estado.lugarDeFoto = false;
    }
    if (!lugarEscrito()) {
      origen('origen-lugar', 'La foto no trae ubicación: usa tu ubicación o busca el lugar.');
    }
  }

  if (exif && exif.instante) {
    estado.instante = exif.instante;
    origen(
      'origen-hora',
      exif.origenHora === 'exif_sin_zona'
        ? 'Hora leída de la foto (sin zona horaria: se toma como hora de este dispositivo).'
        : 'Hora leída de la foto.',
    );
  } else {
    estado.instante = ahora;
    origen('origen-hora', 'La foto no trae fecha: se usa la hora actual. Corrígela si es de otro momento.');
  }
  $('momento').value = aCampoLocal(estado.instante);

  if (exif && exif.direccion !== null) {
    $('direccion').value = String(Math.round(exif.direccion));
    origen('origen-direccion', `Dirección leída de la foto: ${nombreRumbo(exif.direccion).nombre}.`);
  } else {
    $('direccion').value = '';
    origen(
      'origen-direccion',
      brujula.hayBrujula()
        ? 'La foto no trae dirección. Apunta el celular hacia donde la tomaste y léela con la brújula.'
        : 'La foto no trae dirección. Si la sabes, escríbela (270 = oeste).',
    );
  }

  // Con lugar, la predicción se rehace sola con la foto dentro, ya afinada.
  pintarEfectoFoto(null);
  await afinado;
  if (estado.foto !== resultado) return;
  pintarEfectoFoto(null);
  if (lugarEscrito()) predecirPronto();
}

/** Cambia la lectura por color por la de los modelos de visión, si cargan. */
async function afinarFoto(f) {
  f.metodo = 'afinando';
  f.avance = null;
  let reloj = 0;
  try {
    const lectura = await Promise.race([
      leerConModelo(f.vista, f.crudo, {
        alAvance: (p) => {
          f.avance = p;
          if (estado.foto === f) pintarMetodoFoto();
        },
      }),
      new Promise((_, rechazar) => {
        reloj = setTimeout(() => rechazar(new Error('los modelos tardaron demasiado')), 120000);
      }),
    ]);
    const { mapa, ...analisis } = lectura;
    f.analisis = analisis;
    f.mapa = { tipo: mapa, ancho: f.crudo.ancho, alto: f.crudo.alto };
    f.metodo = 'modelo';
  } catch (error) {
    console.warn('Sin modelos de visión, queda la lectura por color:', error);
    f.metodo = 'color';
  } finally {
    clearTimeout(reloj);
  }
  if (estado.foto === f) pintarLecturaFoto();
}

/** Con qué se leyó la foto: modelo de visión, o color mientras tanto o de respaldo. */
function pintarMetodoFoto() {
  const f = estado.foto;
  if (!f) return;
  let texto;
  if (f.metodo === 'afinando') {
    const baja = f.avance !== null && f.avance < 1 ? ` Descargando los modelos: ${Math.round(f.avance * 100)} %.` : '';
    texto = `Primera lectura, por color. Afinándola con el modelo de visión…${baja}`;
  } else if (f.metodo === 'modelo') {
    texto = f.analisis.cieloPorRespaldo
      ? 'Leída con un modelo de visión en tu dispositivo. No separó bien el cielo del resto, así que tómala con reserva.'
      : 'Leída con un modelo de visión en tu dispositivo.';
  } else {
    texto = 'Lectura rápida por color: el modelo de visión no cargó (revisa la conexión y vuelve a elegir la foto). Es menos fiable.';
  }
  $('foto-metodo').textContent = texto;
}

const RGB_CLASES = CLASES.map((c) => [1, 3, 5].map((i) => parseInt(c.color.slice(i, i + 2), 16)));
const FONDO_RGB = [14, 15, 16];

/** La foto y, encima, la clase que se le dio a cada zona y el horizonte hallado. */
function pintarLienzoFoto() {
  const f = estado.foto;
  if (!f || !f.vista) return;
  const lienzo = $('foto-lienzo');
  lienzo.width = f.vista.width;
  lienzo.height = f.vista.height;
  const ctx = lienzo.getContext('2d');
  ctx.drawImage(f.vista, 0, 0);
  for (const b of document.querySelectorAll('#foto-capas [data-capa]')) {
    b.setAttribute('aria-selected', String(b.dataset.capa === estado.capaFoto));
  }
  if (estado.capaFoto !== 'lectura') return;

  const { tipo, ancho, alto } = f.mapa;
  const capa = document.createElement('canvas');
  capa.width = ancho;
  capa.height = alto;
  const cc = capa.getContext('2d');
  const imagen = cc.createImageData(ancho, alto);
  for (let i = 0; i < tipo.length; i++) {
    const [r, g, b] = tipo[i] === 0 ? FONDO_RGB : RGB_CLASES[tipo[i]];
    imagen.data.set([r, g, b, tipo[i] === 0 ? 205 : 175], i * 4);
  }
  cc.putImageData(imagen, 0, 0);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(capa, 0, 0, lienzo.width, lienzo.height);

  const a = f.analisis;
  if (a.horizonteVisible) {
    // tamaños en píxeles de pantalla, pasados a los del lienzo
    const k = Math.max(lienzo.width / (lienzo.clientWidth || 343), lienzo.height / (lienzo.clientHeight || 1e9));
    const y = Math.round(a.horizonteY * lienzo.height);
    ctx.fillStyle = '#0e0f10';
    ctx.fillRect(0, y - 2 * k, lienzo.width, 4 * k);
    ctx.fillStyle = '#ece8e1';
    ctx.fillRect(0, y - 0.75 * k, lienzo.width, 1.5 * k);
    ctx.font = `500 ${13 * k}px "IBM Plex Mono", ui-monospace, monospace`;
    const texto = 'horizonte';
    const anchoTexto = ctx.measureText(texto).width;
    const arriba = y + 6 * k + 22 * k > lienzo.height ? y - 28 * k : y + 6 * k;
    ctx.fillStyle = '#0e0f10';
    ctx.fillRect(8 * k, arriba, anchoTexto + 12 * k, 22 * k);
    ctx.fillStyle = '#ece8e1';
    ctx.textBaseline = 'middle';
    ctx.fillText(texto, 14 * k, arriba + 11.5 * k);
  }
}

/** Todo lo que se leyó en la foto: imagen, reparto del cielo y medidas. */
function pintarLecturaFoto() {
  const f = estado.foto;
  if (!f) return;
  const a = f.analisis;
  pintarLienzoFoto();
  $('foto-resumen').textContent = describirAnalisis(a);
  pintarMetodoFoto();

  const c = a.composicion;
  const hayCielo = a.cobertura !== null && c.otro < 1;
  const clases = $('foto-clases');
  const claves = $('foto-claves');
  clases.hidden = !hayCielo;
  claves.hidden = !hayCielo;
  if (!hayCielo) return;

  const cielo = 1 - c.otro;
  clases.innerHTML = CLASES.slice(1)
    .map((k) => {
      const v = Math.round((c[k.id] / cielo) * 100);
      return `<div class="prob" style="--c: ${k.color}"><span>${k.nombre}</span><div class="prob-barra"><i style="width:${v}%"></i></div><b>${v} %</b></div>`;
    })
    .join('');

  let horizonte = 'fuera del encuadre';
  if (a.horizonteVisible) horizonte = a.horizonteDespejado === null ? 'a la vista' : a.horizonteDespejado >= 0.6 ? 'abierto' : 'cargado';
  const bruma = a.bruma === null ? 'sin dato' : a.bruma >= 0.6 ? 'mucha' : a.bruma >= 0.3 ? 'algo' : 'poca';
  const filas = [
    ['Cielo en el encuadre', `${Math.round(cielo * 100)} %`],
    ['Nubes en ese cielo', `${Math.round(a.cobertura * 100)} %`],
    ['Nubes grises o gruesas', `${Math.round(a.oscuras * 100)} %`],
    ...(a.tipoNube && a.cobertura >= 0.1 && a.tipoNube.id !== 'despejado' ? [['Tipo de nube (aprox.)', a.tipoNube.nombre]] : []),
    ['Horizonte', horizonte],
    ['Bruma', bruma],
    ['Intensidad del color', `${Math.round(f.color)} de 100`],
  ];
  claves.innerHTML = filas.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('');
}

/** Cuánto movió la foto la predicción, o por qué no entró. */
function pintarEfectoFoto(r) {
  const el = $('foto-efecto');
  const f = estado.foto;
  if (!f) {
    el.hidden = true;
    return;
  }
  let html;
  if (!r || r.foto !== f) {
    html = f.metodo === 'afinando'
      ? 'Leyendo la foto con el modelo de visión…'
      : lugarEscrito()
      ? 'Cruzando la foto con el pronóstico…'
      : 'Falta el lugar para cruzar la foto con el pronóstico: usa tu ubicación o busca una ciudad más abajo.';
  } else if (!f.analisis.esCielo) {
    html = 'No entró en la predicción: se usa solo el pronóstico.';
  } else if (r.prediccion.puntajeFoto === null) {
    const min = (r.atardecer - r.instante) / 60000;
    html = `No entró en la predicción: la foto es de ${esc(duracion(Math.abs(min) * 60000))} ${min > 0 ? 'antes' : 'después'} del atardecer de ese día. Cuenta más en las dos horas antes de la puesta y deja de contar desde doce horas antes.`;
  } else {
    const p = r.prediccion;
    html = `Sin la foto, la predicción daría <strong>${p.puntajeConsenso}</strong>. La foto sola daría <strong>${p.puntajeFoto}</strong> y pesa ${Math.round(p.pesoFoto * 100)} %. Con las dos: <strong>${p.puntaje}</strong>.`;
  }
  el.innerHTML = html;
  el.hidden = false;
}

function quitarFoto() {
  const habia = estado.foto !== null;
  estado.foto = null;
  estado.instante = null;
  $('zona-foto').hidden = false;
  $('foto-ayuda').hidden = false;
  $('lectura-foto').hidden = true;
  $('datos-foto').hidden = true;
  $('foto-efecto').hidden = true;
  $('archivo').value = '';
  // La predicción vuelve a ser la del pronóstico solo.
  if (habia && estado.ultimo && lugarEscrito()) predecirPronto();
}

// ---------- Lugar ----------

function usarMiUbicacion({ silencioso = false } = {}) {
  if (!('geolocation' in navigator) || !window.isSecureContext) {
    if (!silencioso) avisar('Este navegador no da la ubicación aquí (solo en páginas seguras). Busca el lugar por nombre.', true);
    pintarLugarActual();
    return;
  }
  if (!silencioso) avisar('Leyendo tu ubicación…');
  navigator.geolocation.getCurrentPosition(
    (p) => {
      if (silencioso && estado.lugarManual) return;
      const lat = p.coords.latitude;
      const lon = p.coords.longitude;
      const antes = lugarEscrito();
      // a menos de un kilómetro del lugar que ya estaba: no hay nada que cambiar
      const cerca = antes && Math.hypot(antes.lat - lat, (antes.lon - lon) * Math.cos(lat * RAD)) < 0.009;
      avisar('');
      if (cerca && (estado.ultimo || silencioso)) return;
      ponerLugar(lat, lon, 'del navegador');
      predecirPronto();
    },
    (e) => {
      pintarLugarActual();
      if (silencioso) {
        if (!lugarEscrito()) avisar('No pude leer tu ubicación. Busca tu ciudad aquí abajo para empezar.', true);
        return;
      }
      avisar(
        e.code === 1
          ? 'No diste permiso de ubicación. Busca el lugar por nombre o escribe las coordenadas.'
          : 'No pude leer tu ubicación. Busca el lugar por nombre o escribe las coordenadas.',
        true,
      );
    },
    { enableHighAccuracy: false, timeout: 12000, maximumAge: 600000 },
  );
}

async function alBuscar(evento) {
  evento.preventDefault();
  const lista = $('lugares');
  lista.hidden = true;
  lista.innerHTML = '';
  try {
    const lugares = await buscarLugar($('buscar').value);
    if (lugares.length === 0) {
      avisar('No encontré ese lugar. Prueba con otro nombre.', true);
      return;
    }
    avisar('');
    lista.innerHTML = lugares
      .map(
        (l, i) =>
          `<li><button type="button" data-i="${i}">${esc(l.nombre)}<small>${esc(l.detalle)}</small></button></li>`,
      )
      .join('');
    lista.hidden = false;
    lista.onclick = (e) => {
      const boton = e.target.closest('button[data-i]');
      if (!boton) return;
      const l = lugares[Number(boton.dataset.i)];
      ponerLugar(l.lat, l.lon, 'del buscador', l.nombre);
      lista.hidden = true;
      estado.lugarManual = true;
      predecirPronto();
    };
  } catch (e) {
    avisar(e.codigo === 'sin_conexion' ? 'Sin conexión: no pude buscar el lugar.' : 'No pude buscar el lugar.', true);
  }
}

// ---------- Brújula ----------

async function encenderBrujula() {
  const b = estado.brujula;
  b.error = null;
  try {
    b.apagar = await brujula.encender(({ rumbo, precision }) => {
      b.rumbo = rumbo;
      b.precision = precision;
      pintarBrujula();
    });
  } catch (e) {
    b.apagar = null;
    b.error =
      e.codigo === 'sin_permiso'
        ? 'No diste permiso para la brújula. Puedes escribir la dirección a mano.'
        : 'La brújula de este aparato no respondió. Puedes escribir la dirección a mano.';
  }
  pintarBrujula();
}

function apagarBrujula() {
  const b = estado.brujula;
  if (b.apagar) b.apagar();
  b.apagar = null;
  b.rumbo = null;
  pintarBrujula();
}

// Botón del resultado: enciende o apaga la guía hacia el atardecer.
function alTocarBrujulaGuia() {
  if (estado.brujula.apagar) apagarBrujula();
  else encenderBrujula();
}

// Botón del formulario: enciende y, ya encendida, fija la dirección de la foto.
async function alTocarBrujulaFoto() {
  const b = estado.brujula;
  if (!b.apagar) {
    await encenderBrujula();
    return;
  }
  if (b.rumbo === null) return;
  $('direccion').value = String(Math.round(b.rumbo));
  if (estado.foto && lugarEscrito()) predecirPronto();
  origen('origen-direccion', `Dirección tomada de la brújula: ${nombreRumbo(b.rumbo).nombre}.`);
}

function pintarBrujula() {
  const b = estado.brujula;
  const viva = Boolean(b.apagar) && b.rumbo !== null;
  const lectura = viva ? `Apuntas al ${nombreRumbo(b.rumbo).nombre} (${Math.round(b.rumbo)}°).` : '';

  // Formulario.
  const boton = $('leer-brujula');
  boton.textContent = viva ? 'Fijar esta dirección' : 'Leer la dirección con la brújula';
  const texto = $('brujula-form');
  const mensaje = b.error || (viva ? `${lectura} Apunta hacia donde tomaste la foto y toca «Fijar esta dirección».` : '');
  texto.textContent = mensaje;
  texto.hidden = !mensaje;

  if (viva && estado.escena) estado.escena.seguirRumbo(b.rumbo);

  // Resultado.
  const r = estado.ultimo;
  const rosa = $('dial-rosa');
  if (!r || !rosa) return;
  rosa.setAttribute('transform', `rotate(${viva ? (-b.rumbo).toFixed(1) : 0} 36 36)`);
  $('dial-frente').toggleAttribute('hidden', !viva);
  const guia = $('rumbo-guia');
  const botonGuia = $('boton-brujula');
  if (botonGuia) botonGuia.textContent = b.apagar ? 'Apagar la brújula' : 'Guiarme con la brújula del celular';
  if (!guia) return;
  if (b.error) {
    guia.textContent = b.error;
  } else if (viva) {
    const g = brujula.giro(b.rumbo, r.azimut);
    guia.textContent =
      Math.abs(g) <= 8
        ? `Ahí: estás apuntando hacia donde se pone el sol. ${lectura}`
        : `Gira ${Math.round(Math.abs(g))}° a la ${g > 0 ? 'derecha' : 'izquierda'}. ${lectura}`;
  } else {
    guia.textContent = 'Por ahí se pone el sol ese día.';
  }
  guia.classList.toggle('en-rumbo', viva && Math.abs(brujula.giro(b.rumbo, r.azimut)) <= 8);
}

// ---------- Predicción ----------

// Qué imagen de satélite sirve: la más reciente si el atardecer es hoy; la de
// media hora antes si acaba de pasar; ninguna si falta más de un día o si
// pasó hace rato (el servicio solo guarda las últimas horas).
function instanteSatelite(atardecer, ahora) {
  const falta = atardecer - ahora;
  if (falta > 24 * 3600000 || falta < -3 * 3600000) return undefined;
  if (falta >= -20 * 60000) return null;
  return new Date(atardecer.valueOf() - 30 * 60000);
}

function leerImagen(sat, r) {
  if (!sat) return null;
  const horasAntes = sat.hora ? (r.atardecer - sat.hora) / 3600000 : null;
  return leerSatelite({
    medir: sat.medir,
    puntos: [{ km: 0, lat: r.lat, lon: r.lon }, ...r.clima.horizonte],
    esperado: sat.hora ? r.clima.enInstante(Math.round(sat.hora.valueOf() / 1000)) : null,
    capasAtardecer: r.clima.local,
    horasAntes,
  });
}

/** Relieve y silueta del horizonte de un lugar (se guarda para no bajarlo dos veces). */
function relieveDe(lat, lon) {
  const clave = `${lat.toFixed(3)},${lon.toFixed(3)}`;
  if (!estado.relieves.has(clave)) {
    estado.relieves.set(
      clave,
      cargarRelieve({ lat, lon })
        .then((relieve) => ({ relieve, perfil: perfilHorizonte(relieve) }))
        .catch(() => {
          estado.relieves.delete(clave);
          return null;
        }),
    );
  }
  return estado.relieves.get(clave);
}

function ponerTerreno(r, terreno) {
  r.terreno = terreno;
  r.montana = terreno ? puestaTerreno({ perfil: terreno.perfil, lat: r.lat, lon: r.lon, atardecer: r.atardecer }) : null;
}

async function predecirAhora() {
  clearTimeout(prontoId);
  const turno = ++estado.turno;
  const sitio = lugarEscrito();
  if (!sitio) {
    avisar('Falta el lugar: usa tu ubicación, busca una ciudad o escribe latitud y longitud.', true);
    return;
  }
  const { lat, lon } = sitio;

  const ahora = new Date();
  const foto = estado.foto;
  let instante = null;
  if (foto) {
    instante = new Date($('momento').value);
    if (Number.isNaN(instante.valueOf())) instante = estado.instante || ahora;
  }
  const desde = instante || ahora;

  const atardecer = proximoAtardecer(desde, lat, lon);
  if (!atardecer) {
    avisar('En ese lugar y en esa fecha el sol no se pone (o no sale): no hay atardecer que predecir.', true);
    return;
  }
  const momentos = momentosDelAtardecer(atardecer, lat, lon);
  const azimut = posicionSol(atardecer, lat, lon).azimut;

  const boton = $('predecir');
  boton.disabled = true;
  avisar('');
  avisarEscena('Consultando el pronóstico y el relieve…');
  try {
    const comunes = { lat, lon, azimut, atardecer, ahora };
    const terrenoP = relieveDe(lat, lon);
    const cuando = instanteSatelite(atardecer, ahora);
    const satP = cuando === undefined ? Promise.resolve(null) : cargarSatelite({ lat, lon, azimut, instante: cuando }).catch(() => null);
    const [clima, conjunto, modelos] = await Promise.all([
      pedirClima({ ...comunes, instanteFoto: instante }),
      pedirConjunto(comunes),
      pedirModelos(comunes),
    ]);

    const r = { lat, lon, ahora, instante, atardecer, momentos, azimut, clima, foto, lugar: estado.lugar, sat: undefined, lectura: null };
    r.id = historial.idDe(atardecer.toISOString(), lat, lon);
    // El satélite tiene unos segundos para llegar; si tarda, se pinta después.
    r.sat = await Promise.race([satP, espera(6000).then(() => undefined)]);
    r.lectura = leerImagen(r.sat, r);
    ponerTerreno(r, await Promise.race([terrenoP, espera(2500).then(() => undefined)]));
    if (turno !== estado.turno) return;

    const direccion = leerNumero($('direccion').value);
    const fotoUtil = foto && foto.analisis.esCielo ? foto.analisis : null;
    r.prediccion = predecir({
      local: clima.local,
      horizonte: clima.horizonte,
      aire: clima.aire,
      foto: fotoUtil,
      minutosFotoAntes: fotoUtil ? (atardecer - instante) / 60000 : null,
      horasHastaAtardecer: (atardecer - ahora) / 3600000,
      nubesEnFoto: fotoUtil ? clima.nubesEnFoto : null,
      camaraHaciaElSol: fotoUtil && Number.isFinite(direccion) ? diferenciaAngular(direccion, azimut) <= 75 : null,
      conjunto,
      modelos,
      satelite: r.lectura ? r.lectura.paraPuntaje : null,
    });
    r.rasgos = archivo.rasgosDe(r.prediccion);

    estado.ultimo = r;
    estado.escenario = 0;
    estado.minutoTocado = false;
    pintarResultado(r);
    recordar(r);
    avisar('');
    avisarEscena(r.terreno === undefined ? 'Cargando el relieve…' : '');
    if (r.terreno === undefined) {
      terrenoP.then((terreno) => {
        if (estado.ultimo !== r) return;
        ponerTerreno(r, terreno);
        avisarEscena('');
        pintarResultado(r);
      });
    }
    if (r.sat === undefined) {
      satP.then((sat) => {
        if (estado.ultimo !== r) return;
        r.sat = sat;
        r.lectura = leerImagen(sat, r);
        pintarSatelite(r);
      });
    }
    try {
      localStorage.setItem(CLAVE_LUGAR, JSON.stringify({ lat, lon, lugar: estado.lugar }));
    } catch {
      /* sin almacenamiento: no pasa nada */
    }
  } catch (e) {
    if (turno !== estado.turno) return;
    avisarEscena('');
    const mensajes = {
      sin_conexion: 'Sin conexión: no pude consultar el pronóstico. Revisa el internet e inténtalo de nuevo.',
      muy_antigua: e.message,
      muy_lejos: e.message,
    };
    avisar(mensajes[e.codigo] || `No pude consultar el pronóstico. ${e.message || ''}`.trim(), true);
  } finally {
    if (turno === estado.turno) boton.disabled = false;
  }
}

const VEREDICTOS = {
  pobre: 'No vale la pena salir solo por el atardecer.',
  normal: 'Atardecer corriente: bonito si ya estás ahí.',
  bueno: 'Buen atardecer: vale la pena salir a verlo.',
  espectacular: 'Pinta espectacular: no te lo pierdas.',
};

const FUENTES = {
  pronostico: 'pronóstico vigente',
  historico: 'archivo de pronósticos de ese día',
  reanalisis: 'reconstrucción histórica del tiempo (menos detalle)',
};

// ----- Escenarios del cielo -----

// Tres cielos posibles, elegidos entre todos los pronósticos que hay para ese
// atardecer (el de mayor detalle, los paralelos y los otros modelos): el que
// más se acerca al número principal, uno del lado bueno y uno del lado malo.
function escenariosDe(r) {
  if (r.escenarios) return r.escenarios;
  const p = r.prediccion;
  const principal = {
    fuente: 'el pronóstico de mayor detalle',
    puntaje: p.puntajePronostico,
    local: r.clima.local,
    horizonte: r.clima.horizonte,
    partes: p.partes,
  };
  const todos = [principal];
  if (p.conjunto) {
    for (const m of p.conjunto.miembros) todos.push({ fuente: `uno de los ${p.conjunto.n} pronósticos paralelos`, ...m });
  }
  if (p.modelos) {
    for (const m of p.modelos.lista) todos.push({ fuente: `el modelo ${m.nombre.toLowerCase()}`, ...m });
  }
  const con = (e, extra) => ({ ...e, puntaje: Math.round(e.puntaje), categoria: categoriaDe(e.puntaje), ...extra });
  if (todos.length < 8) {
    r.escenarios = [con(principal, { id: 'principal', nombre: 'Según el pronóstico', pie: 'Es el único pronóstico disponible para esa fecha.' })];
    return r.escenarios;
  }
  const masCerca = (meta) => todos.reduce((a, b) => (Math.abs(b.puntaje - meta) < Math.abs(a.puntaje - meta) ? b : a));
  const cerca = masCerca(p.puntajeConsenso);
  const bueno = masCerca(p.rango[1]);
  const malo = masCerca(p.rango[0]);
  r.escenarios = [
    con(cerca, { id: 'probable', nombre: 'Lo más probable', pie: `Es ${cerca.fuente}, el que más se acerca al número de arriba.` }),
    con(bueno, { id: 'bueno', nombre: 'Si sale bien', pie: `Un cielo del lado bueno de lo probable. Es ${bueno.fuente}.` }),
    con(malo, { id: 'malo', nombre: 'Si sale mal', pie: `Un cielo del lado malo de lo probable. Es ${malo.fuente}.` }),
  ];
  return r.escenarios;
}

function textoHorizonte(despeje) {
  if (despeje === null || despeje === undefined) return 'horizonte sin dato';
  if (despeje >= 0.6) return 'horizonte abierto';
  if (despeje >= 0.35) return 'horizonte a medias';
  return 'horizonte tapado';
}

function pintarEscenario() {
  const r = estado.ultimo;
  if (!r || !$('cielo-pie')) return;
  const lista = escenariosDe(r);
  const e = lista[Math.min(estado.escenario, lista.length - 1)];
  const cielo = escenaDe(e, { vientoAltas: r.clima.vientos.altas, azimut: r.azimut, semilla: Math.floor(r.atardecer.valueOf() / 86400000) % 997 });
  // la ilustración va siempre en el panel; arriba, la escena 3D o, si no hay, la misma ilustración
  pintarCielo($('cielo-ilustrado'), cielo);
  if (estado.escena) {
    estado.escena.ponerCielo(cielo);
  } else {
    const lienzo = $('cielo');
    lienzo.hidden = false;
    pintarCielo(lienzo, cielo);
  }
  const l = e.local;
  const lluvia = (l.lluviaAhoraMm ?? 0) >= 0.2 ? ' · con lluvia' : '';
  $('cielo-pie').textContent =
    `Sobre ti: bajas ${numero(l.bajas)} %, medias ${numero(l.medias)} %, altas ${numero(l.altas)} % · ${textoHorizonte(e.partes.despeje)}${lluvia}. ` +
    `Daría unos ${e.puntaje} puntos (${e.categoria.nombre.toLowerCase()}). ${e.pie}`;
  for (const b of document.querySelectorAll('[data-escenario]')) {
    b.setAttribute('aria-selected', String(Number(b.dataset.escenario) === estado.escenario));
  }
}

// ----- Bloques del resultado -----

function bloqueProbabilidades(p) {
  const barras = PESOS.categorias
    .map((c) => {
      const v = Math.round(p.probabilidades[c.id] * 100);
      return `<div class="prob" style="--c: var(--${c.id})"><span>${c.nombre}</span><div class="prob-barra"><i style="width:${v}%"></i></div><b>${v} %</b></div>`;
    })
    .join('');
  const c = p.conjunto;
  if (!c) {
    return `<h3>Probabilidades</h3><div class="probs">${barras}</div>
      <p class="tenue">Para esta fecha no hay pronósticos paralelos: el reparto sale solo del puntaje y su margen de error.</p>`;
  }
  const hechos = [
    `<li><b>${c.horizonteAbierto} de ${c.conHorizonte}</b> dejan abierto el horizonte hacia el sol</li>`,
    `<li><b>${c.lluvia} de ${c.n}</b> traen lluvia a esa hora</li>`,
    `<li><b>${c.porCategoria.bueno + c.porCategoria.espectacular} de ${c.n}</b> dan un atardecer bueno o mejor</li>`,
  ].join('');
  return `<h3>Probabilidades</h3>
    <p class="tenue">Salen de ${c.n} pronósticos paralelos del modelo europeo para ese mismo atardecer: cada uno es un futuro posible.</p>
    <div class="probs">${barras}</div>
    <ul class="hechos">${hechos}</ul>`;
}

function bloqueNubes(r) {
  const c = r.prediccion.conjunto;
  if (!c) return '';
  const filas = CAPAS.map((capa) => {
    const f = c.nubes[capa.id];
    const principal = r.clima.local[capa.id];
    return `<div class="franja" style="--c:${capa.color}" title="${capa.nombre}: entre ${Math.round(f.p10)} % y ${Math.round(f.p90)} %; pronóstico de mayor detalle ${Math.round(principal)} %">
      <span>${capa.nombre}</span>
      <div class="franja-pista"><i style="left:${f.p10.toFixed(1)}%;width:${Math.max(1.5, f.p90 - f.p10).toFixed(1)}%"></i><b style="left:${principal.toFixed(1)}%"></b></div>
      <em>${Math.round(f.p10)}–${Math.round(f.p90)} %</em>
    </div>`;
  }).join('');
  return `<h3>Qué tan nublado estará</h3>
    <p class="tenue">Sobre ti, a la hora del atardecer. La franja es donde caen 8 de cada 10 pronósticos paralelos; la raya clara, el pronóstico de mayor detalle.</p>
    <div class="franjas">${filas}</div>`;
}

function bloqueModelos(p) {
  const m = p.modelos;
  if (!m) return '';
  const lista = m.lista.map((x) => `${esc(x.nombre)} ${x.puntaje}`).join(' · ');
  const frase = {
    coinciden: 'Los modelos coinciden.',
    'coinciden a medias': 'Los modelos coinciden a medias.',
    'no coinciden': 'Los modelos no coinciden: es una tarde difícil de prever.',
  }[m.acuerdo];
  return `<p class="nota"><b>${m.lista.length} modelos distintos, de ${m.min} a ${m.max} puntos.</b> ${frase}<br><span class="tenue">${lista}</span></p>`;
}

function bloqueEvolucion(r) {
  const { clima, atardecer, ahora, instante } = r;
  const zona = clima.zona;
  const serie = clima.serie;
  if (!serie || serie.length < 3) return '';
  const unix = (f) => Math.round(f.valueOf() / 1000);
  const marcas = [{ t: unix(atardecer), texto: 'atardecer', fila: 0, fuerte: true }];
  const futuro = atardecer > ahora;
  if (instante && Math.abs(instante - ahora) > 20 * 60000) marcas.push({ t: unix(instante), texto: 'foto', fila: 1 });
  else if (futuro) marcas.push({ t: unix(ahora), texto: 'ahora', fila: 1 });
  const seisAntes = new Date(atardecer.valueOf() - 6 * 3600000);
  const partida = instante && instante < atardecer.valueOf() - 30 * 60000 ? instante : futuro ? ahora : seisAntes;
  const frases = describirEvolucion({
    serie,
    desde: unix(partida),
    hasta: unix(atardecer),
    vientos: clima.vientos,
    azimut: r.azimut,
    horas: Math.max(0, (atardecer - ahora) / 3600000),
  });
  const grafico = graficoNubes(serie, {
    marcas,
    horaCorta: (t) => horaSola(new Date(t * 1000), zona),
    horaLarga: (t) => hora(new Date(t * 1000), zona),
  });
  return `<h3>Cómo cambian las nubes durante el día</h3>
    ${frases.length ? `<ul class="factores notas">${frases.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>` : ''}
    <div id="evolucion">${grafico}</div>`;
}

const miles = (x) => Math.round(x).toLocaleString('es-CO');
const coma = (x, d = 1) => x.toFixed(d).replace('.', ',');

/** Sol aparente (con refracción) en un instante. */
function solEn(ms, lat, lon) {
  const s = posicionSol(new Date(ms), lat, lon);
  return { azimut: s.azimut, altura: s.altura + refraccion(s.altura), geometrica: s.altura };
}

const hayMontana = (r) => Boolean(r.montana && r.montana.momento && r.montana.adelantoMin >= 3);

function bloqueMontana(r) {
  const zona = r.clima.zona;
  const titulo = '<h3>Montañas y sol</h3>';
  if (r.terreno === undefined) return `${titulo}<p class="tenue">Cargando el relieve…</p>`;
  if (!r.terreno) return `${titulo}<p class="tenue">No pude cargar el relieve de este lugar: la simulación va sin montañas.</p>`;
  const m = r.montana;
  const lineas = [];
  if (!m.momento) {
    lineas.push('Desde este punto el sol no se alcanza a ver en toda la tarde: el relieve lo tapa.');
  } else if (hayMontana(r)) {
    lineas.push(
      `Desde aquí el sol se esconde a las ${hora(m.momento, zona)}, ${duracion(m.adelantoMin * 60000)} antes de la puesta a nivel del mar (${hora(r.atardecer, zona)}).`,
    );
    lineas.push(
      `Lo tapa un relieve de ${miles(m.alturaM)} m de altura a ${coma(m.distanciaKm, m.distanciaKm < 10 ? 1 : 0)} km, que sube ${coma(m.alturaHorizonte)}° sobre el horizonte.`,
    );
    lineas.push(`Las nubes siguen recibiendo luz después: el color puede durar hasta las ${hora(r.momentos.finPico, zona)}.`);
  } else {
    lineas.push(`El horizonte hacia el sol está casi libre (${coma(Math.max(0, m.alturaHorizonte))}° de relieve): el sol se ve hasta las ${hora(m.momento, zona)}.`);
  }
  const camino = [];
  for (let min = -150; min <= 10; min += 5) {
    const t = r.atardecer.valueOf() + min * 60000;
    camino.push({ t, ...solEn(t, r.lat, r.lon), marca: min % 30 === 0 && min < 0 });
  }
  const grafico = graficoHorizonte({
    perfil: r.terreno.perfil,
    camino,
    centro: m.azimut ?? r.azimut,
    puesta: m,
    hora: (t) => hora(new Date(t), zona),
  });
  return `${titulo}${lineas.map((t) => `<p class="nota">${esc(t.replace(/\.\.$/, '.'))}</p>`).join('')}${grafico}
    <p class="tenue">Silueta del relieve hacia donde baja el sol; la línea es su camino. Relieve con detalle de unos 40 m: no cuenta edificios ni árboles. Tu suelo está a ${miles(r.terreno.relieve.alturaSuelo)} m.</p>`;
}

function bloqueParecidos(r) {
  const fuente = [
    ...estado.archivo,
    ...estado.lista.filter((e) => e.rasgos && e.real).map((e) => ({ ...e, miniatura: e.miniatura, deHistorial: true })),
  ];
  let cuerpo;
  if (fuente.length === 0) {
    cuerpo = '<p class="tenue">Todavía no hay atardeceres reales guardados. Importa fotos de atardeceres pasados (más abajo) y aquí verás los días que tenían un cielo parecido a este, con su foto.</p>';
  } else {
    const dias = archivo.parecidos(fuente, r.rasgos, { excluir: r.id });
    if (dias.length === 0) {
      cuerpo = `<p class="tenue">Ninguno de los ${fuente.length} atardeceres de tu archivo tenía un cielo parecido a este.</p>`;
    } else {
      const reparto = archivo.repartoDe(dias);
      const resumen = archivo.ORDEN.filter((id) => reparto[id] > 0)
        .map((id) => `${reparto[id]} ${NOMBRES[id].toLowerCase()}`)
        .join(', ');
      const fichas = dias
        .map((d) => {
          const fecha = new Date(d.atardecer);
          return `<li>${d.miniatura ? `<img src="${esc(d.miniatura)}" alt="">` : '<div class="sin-foto"></div>'}
            <b>${NOMBRES[d.resultado]}</b><span>${esc(diaTexto(fecha, d.zona))}</span></li>`;
        })
        .join('');
      cuerpo = `<p class="nota">Con un cielo parecido, en tu archivo salió: ${esc(resumen)}.</p><ul class="parecidos">${fichas}</ul>
        <p class="tenue">Son pocos casos y uno suele fotografiar los atardeceres bonitos: es una referencia, no una estadística.</p>`;
    }
  }
  return `<h3>Días parecidos de tu archivo</h3>${cuerpo}`;
}

function pintarSatelite(r) {
  const caja = $('sat');
  if (!caja) return;
  const sat = r.sat;
  if (sat === undefined) {
    caja.innerHTML = '<p class="tenue">Cargando la imagen de satélite…</p>';
    return;
  }
  if (!sat) {
    caja.innerHTML = '<p class="tenue">No hay imagen de satélite disponible para este lugar y esta hora.</p>';
    return;
  }
  const zona = r.clima.zona;
  const v = sat.vista;
  const aqui = v.aPixel(r.lat, r.lon);
  const radio = 25 / v.kmPorPx;
  const puntos = r.clima.horizonte.map((h) => ({ km: h.km, ...v.aPixel(h.lat, h.lon) }));
  const fin = puntos[puntos.length - 1] || aqui;
  const escala = 100 / v.kmPorPx;
  const lec = r.lectura;
  const futuro = r.atardecer > r.ahora;

  let flecha = '';
  if (futuro && lec && lec.llegara) {
    const o = destino(r.lat, r.lon, lec.llegara.viento.desde, lec.llegara.km);
    const po = v.aPixel(o.lat, o.lon);
    flecha = `<line class="s-viento" x1="${po.x.toFixed(1)}" y1="${po.y.toFixed(1)}" x2="${aqui.x.toFixed(1)}" y2="${aqui.y.toFixed(1)}" marker-end="url(#punta)"/>`;
  }

  const svg = `<svg class="s-capa" viewBox="0 0 ${VISTA.ancho} ${VISTA.alto}" aria-hidden="true">
      <defs><marker id="punta" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0 L8 4 L0 8 Z" fill="#d8d4cc"/></marker></defs>
      <line class="s-corredor" x1="${aqui.x.toFixed(1)}" y1="${aqui.y.toFixed(1)}" x2="${fin.x.toFixed(1)}" y2="${fin.y.toFixed(1)}"/>
      ${puntos.map((p) => `<circle class="s-zona" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${radio.toFixed(1)}"/>`).join('')}
      <circle class="s-zona" cx="${aqui.x.toFixed(1)}" cy="${aqui.y.toFixed(1)}" r="${radio.toFixed(1)}"/>
      ${flecha}
      <circle class="s-aqui" cx="${aqui.x.toFixed(1)}" cy="${aqui.y.toFixed(1)}" r="3.5"/>
      <text class="s-texto" x="${(aqui.x + 7).toFixed(1)}" y="${(aqui.y - 7).toFixed(1)}">tú</text>
      <text class="s-texto" x="${fin.x.toFixed(1)}" y="${(fin.y - radio - 4).toFixed(1)}" text-anchor="middle">hacia el sol</text>
      <line class="s-escala" x1="10" y1="${VISTA.alto - 10}" x2="${(10 + escala).toFixed(1)}" y2="${VISTA.alto - 10}"/>
      <text class="s-texto" x="10" y="${VISTA.alto - 15}">100 km</text>
      <text class="s-texto" x="${VISTA.ancho - 10}" y="16" text-anchor="end">N ↑</text>
    </svg>`;

  const lineas = [];
  if (sat.hora) {
    const hace = r.ahora - sat.hora;
    lineas.push(
      futuro || hace < 3 * 3600000
        ? `Imagen de ${sat.satelite} de las ${hora(sat.hora, zona)} (hace ${duracion(Math.max(0, hace))}).`
        : `Así se veía desde ${sat.satelite} a las ${hora(sat.hora, zona)} de ese día, poco antes del atardecer.`,
    );
  } else {
    lineas.push(`Imagen más reciente de ${sat.satelite}.`);
  }
  if (lec && lec.ahora.local !== null && lec.ahora.horizonte !== null) {
    let frase = `Nubes gruesas en la imagen: ${pct(lec.ahora.local)} sobre ti y ${pct(lec.ahora.horizonte)} hacia el sol.`;
    if (lec.paraPuntaje) {
      const dif = lec.paraPuntaje.visto - lec.paraPuntaje.pronosticado;
      frase += ` El pronóstico esperaba para esa hora ${pct(lec.esperado.local)} y ${pct(lec.esperado.horizonte)}: `;
      frase += Math.abs(dif) <= PESOS.satelite.deAcuerdoHasta ? 'coincide.' : dif > 0 ? 'está más nublado de lo previsto.' : 'está más despejado de lo previsto.';
    }
    lineas.push(frase);
  }
  if (futuro && lec && lec.llegara) {
    const ll = lec.llegara;
    lineas.push(
      `Si esas nubes solo se movieran con el viento de las nubes ${ll.capa} (del ${nombreRumbo(ll.viento.desde).nombre}, ${Math.round(ll.viento.kmh)} km/h), al atardecer habría ${pct(ll.local)} sobre ti y ${pct(ll.horizonte)} hacia el sol. La flecha marca de dónde vienen. Es una pista: las nubes también crecen y se deshacen en el sitio.`,
    );
  }

  caja.innerHTML = `<div class="s-marco"></div>${lineas.map((t) => `<p class="nota">${esc(t)}</p>`).join('')}
    <p class="tenue">Los círculos son las zonas que se miden: tú y cuatro puntos hasta 300 km hacia donde se pone el sol. Las nubes altas y finas casi no se ven desde arriba, así que esta medida cuenta sobre todo las gruesas.</p>`;
  const marco = caja.querySelector('.s-marco');
  sat.lienzo.setAttribute('role', 'img');
  sat.lienzo.setAttribute('aria-label', 'Imagen de satélite de la zona hacia donde se pone el sol');
  marco.append(sat.lienzo);
  marco.insertAdjacentHTML('beforeend', svg);
}

function pintarResultado(r) {
  const { prediccion: p, clima, momentos, atardecer, ahora } = r;
  const zona = clima.zona;
  const falta = atardecer - ahora;
  const rumbo = nombreRumbo(r.azimut);
  if (!r.lugar && estado.lugar) {
    const sitio = lugarEscrito();
    if (sitio && sitio.lat.toFixed(4) === r.lat.toFixed(4) && sitio.lon.toFixed(4) === r.lon.toFixed(4)) r.lugar = estado.lugar;
  }
  const nombreLugar = r.lugar || `${r.lat.toFixed(2)}, ${r.lon.toFixed(2)}`;

  const avisos = [];
  if (falta < -20 * 60000) {
    avisos.push('Este atardecer ya pasó: es un análisis de cómo debió verse, con los datos del tiempo de ese día.');
  } else if (falta < 0) {
    avisos.push('El atardecer está ocurriendo ahora o acaba de pasar.');
  }
  if (r.foto && !r.foto.analisis.esCielo) {
    avisos.push('La foto no parece de cielo (o está muy oscura): usé solo el pronóstico.');
  }

  const listaDe = (clase, textos) =>
    textos.length ? `<ul class="factores ${clase}">${textos.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : '';

  const escenarios = escenariosDe(r);
  const pestanas =
    escenarios.length > 1
      ? `<div class="pestanas" role="tablist" aria-label="Escenarios del cielo">${escenarios
          .map((e, i) => `<button type="button" role="tab" data-escenario="${i}" aria-selected="${i === 0}">${esc(e.nombre)}<small>${e.puntaje}</small></button>`)
          .join('')}</div>`
      : '';

  const filasHorizonte = clima.horizonte
    .map(
      (h) =>
        `<tr><th>A ${h.km} km hacia el sol</th><td>bajas ${numero(h.bajas)} %, medias ${numero(h.medias)} %, altas ${numero(h.altas)} %</td></tr>`,
    )
    .join('');
  const vientos = CAPAS.map((c) => {
    const v = clima.vientos[c.id];
    return v ? `${c.nombre.toLowerCase()} del ${nombreRumbo(v.desde).sigla} a ${Math.round(v.kmh)} km/h` : null;
  }).filter(Boolean);

  let filaFoto = '<tr><th>Foto</th><td>sin foto</td></tr>';
  if (r.foto) {
    const detalle = esc(describirAnalisis(r.foto.analisis));
    filaFoto =
      p.puntajeFoto === null
        ? `<tr><th>Foto</th><td>${detalle} No entró en el cálculo.</td></tr>`
        : `<tr><th>Foto</th><td>${detalle} Sola daría ${p.puntajeFoto} puntos; pesa ${Math.round(p.pesoFoto * 100)} % del resultado.</td></tr>`;
  }
  const filaConjunto = p.conjunto
    ? `<tr><th>${p.conjunto.n} pronósticos paralelos</th><td>de ${Math.round(p.conjunto.p10)} a ${Math.round(p.conjunto.p90)} puntos; la mitad queda por debajo de ${Math.round(p.conjunto.p50)}</td></tr>`
    : '';

  const haySatelite = r.sat !== null;
  const hayBrujula = brujula.hayBrujula();

  const conMontana = hayMontana(r);
  const claves = [
    ['Rango probable', `${p.rango[0]}–${p.rango[1]}`],
    ['Confianza', p.confianza.nivel.nombre.toLowerCase()],
    [conMontana ? 'Sol tras la montaña' : 'Puesta del sol', hora(conMontana ? r.montana.momento : atardecer, zona)],
    falta > 0 ? ['Faltan', duracion(falta)] : ['Puesta', hora(atardecer, zona)],
  ];

  $('resultado').innerHTML = `
    <div class="resultado cat-${p.categoria.id}">
      <header class="resumen">
        <p class="sobre"><span id="sobre-lugar">${esc(nombreLugar)}</span> · ${esc(diaTexto(atardecer, zona, ahora))}</p>
        <div class="cifra" role="img" aria-label="Puntaje ${p.puntaje} de 100"><strong>${p.puntaje}</strong><span>/100</span></div>
        <h2>${p.categoria.nombre}</h2>
        <p class="veredicto">${VEREDICTOS[p.categoria.id]}</p>
        <dl class="claves">${claves.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
      </header>

      ${avisos.length ? `<ul class="avisos">${avisos.map((a) => `<li>${esc(a)}</li>`).join('')}</ul>` : ''}
    </div>`;

  $('detalle').innerHTML = `
    <div class="resultado cat-${p.categoria.id}">
      <h3>Cielo previsto</h3>
      ${pestanas}
      <canvas id="cielo-ilustrado" class="cielo" width="420" height="250" role="img" aria-label="Ilustración del cielo previsto al atardecer"></canvas>
      <p id="cielo-pie" class="nota"></p>
      <p class="tenue">La ilustración y la simulación usan estos datos: la cantidad de nubes de cada capa, la luz y el relieve salen de las fuentes; las formas de las nubes son inventadas.</p>

      ${bloqueMontana(r)}

      ${bloqueProbabilidades(p)}
      ${bloqueModelos(p)}
      ${bloqueNubes(r)}
      ${bloqueEvolucion(r)}

      ${haySatelite ? '<h3>El cielo ahora, desde el satélite</h3><div id="sat"></div>' : ''}

      <h3>Cuándo</h3>
      <ol class="ventana">
        ${
          conMontana && r.montana.momento.valueOf() - 20 * 60000 < momentos.horaDorada.valueOf()
            ? `<li><span>Llega desde</span><strong>${hora(new Date(r.montana.momento.valueOf() - 20 * 60000), zona)}</strong><span>para ver el sol antes de que se esconda</span></li>`
            : `<li><span>Llega desde</span><strong>${hora(momentos.horaDorada, zona)}</strong><span>empieza la luz dorada</span></li>`
        }
        ${conMontana ? `<li class="clave"><span>Sol tras la montaña</span><strong>${hora(r.montana.momento, zona)}</strong><span>deja de verse desde aquí</span></li>` : ''}
        <li class="${conMontana ? '' : 'clave'}"><span>${conMontana ? 'Puesta a nivel del mar' : 'Atardecer'}</span><strong>${hora(atardecer, zona)}</strong><span>el sol toca el horizonte</span></li>
        <li class="clave"><span>Pico de color (estimado)</span><strong>${hora(momentos.inicioPico, zona)} – ${hora(momentos.finPico, zona)}</strong><span>cuando se encienden las nubes</span></li>
        <li><span>Quédate hasta</span><strong>${hora(momentos.finHoraAzul, zona)}</strong><span>termina la hora azul</span></li>
      </ol>

      <h3>Hacia dónde mirar</h3>
      <div class="rumbo">
        <svg class="dial" viewBox="0 0 72 72" aria-hidden="true">
          <circle class="dial-aro" cx="36" cy="36" r="33"/>
          <g id="dial-rosa">
            <text class="dial-n" x="36" y="15" text-anchor="middle">N</text>
            <g transform="rotate(${r.azimut.toFixed(1)} 36 36)">
              <path class="dial-flecha" d="M36 9 L42 36 L36 32 L30 36 Z"/>
              <circle class="dial-centro" cx="36" cy="36" r="2.5"/>
            </g>
          </g>
          <path id="dial-frente" class="dial-centro" d="M36 0 L40 7 L32 7 Z" hidden/>
        </svg>
        <p>Hacia el <strong>${rumbo.nombre}</strong> (${Math.round(r.azimut)}°, ${rumbo.sigla}).<br><span class="tenue" id="rumbo-guia">Por ahí se pone el sol ese día.</span></p>
      </div>
      ${hayBrujula ? '<button type="button" id="boton-brujula" class="secundario ancho" data-brujula>Guiarme con la brújula del celular</button><p class="tenue">Sostén el celular de pie, como para tomar la foto, o acostado apuntando con el borde de arriba. La flecha queda arriba cuando miras hacia el atardecer, y la simulación gira contigo. Puede fallar unos grados cerca de metal o imanes.</p>' : ''}

      <h3>Por qué</h3>
      ${listaDe('favor', p.aFavor)}
      ${listaDe('contra', p.enContra)}
      ${listaDe('notas', p.notas)}

      ${bloqueParecidos(r)}

      <details>
        <summary>Datos usados</summary>
        <table class="datos">
          <tr><th>Lugar</th><td>${r.lat.toFixed(4)}, ${r.lon.toFixed(4)}${zona ? ` · ${esc(zona)}` : ''}</td></tr>
          <tr><th>Fuente del tiempo</th><td>${FUENTES[clima.fuente] || 'Open-Meteo'}</td></tr>
          <tr><th>Nubes sobre el lugar a esa hora</th><td>bajas ${numero(clima.local.bajas)} %, medias ${numero(clima.local.medias)} %, altas ${numero(clima.local.altas)} %</td></tr>
          ${filasHorizonte}
          <tr><th>Viento que mueve las nubes</th><td>${vientos.length ? vientos.join(' · ') : 'sin dato'}</td></tr>
          <tr><th>Humedad y visibilidad</th><td>${numero(clima.local.humedad)} % · ${numero(clima.local.visibilidadM / 1000, 1)} km</td></tr>
          <tr><th>Aerosoles</th><td>${clima.aire ? `profundidad óptica ${numero(clima.aire.aod, 2)} · PM2.5 ${numero(clima.aire.pm25, 1)} µg/m³` : 'sin dato'}</td></tr>
          <tr><th>Lluvia</th><td>${numero(clima.local.lluviaPreviaMm, 1)} mm en las horas previas · ${numero(clima.local.lluviaAhoraMm, 1)} mm a esa hora</td></tr>
          ${filaFoto}
          <tr><th>Puntaje del pronóstico de mayor detalle</th><td>${p.puntajePronostico}</td></tr>
          <tr><th>Consenso (sin la foto)</th><td>${p.puntajeConsenso}</td></tr>
          ${filaConjunto}
        </table>
      </details>
    </div>`;
  $('resultado').hidden = false;
  $('detalle').hidden = false;
  pintarEfectoFoto(r);

  actualizarEscena(r);
  pintarEscenario();
  const evolucion = $('evolucion');
  if (evolucion) activarGrafico(evolucion, clima.serie, { horaLarga: (t) => hora(new Date(t * 1000), zona) });
  pintarSatelite(r);
  pintarBrujula();
}

function alTocarResultado(e) {
  const pestana = e.target.closest('[data-escenario]');
  if (pestana) {
    estado.escenario = Number(pestana.dataset.escenario);
    pintarEscenario();
    return;
  }
  if (e.target.closest('[data-brujula]')) alTocarBrujulaGuia();
}

// ---------- Escena 3D ----------

async function iniciarEscena() {
  try {
    // ?plano en la dirección fuerza la ilustración sin 3D (aparatos lentos)
    if (new URLSearchParams(location.search).has('plano')) throw new Error('sin 3D a pedido');
    const { crearEscena } = await import('./escena.js');
    estado.escena = crearEscena($('lienzo3d'), { alPintar: pintarSobreEscena });
  } catch {
    estado.escena = null;
    $('lienzo3d').hidden = true;
    document.querySelector('.vistas').hidden = true;
    $('escena').classList.add('sin-3d');
  }
}

/** Mueve la simulación a un minuto contado desde la puesta del sol. */
function ponerMinuto(min) {
  const r = estado.ultimo;
  if (!r) return;
  const ms = r.atardecer.valueOf() + min * 60000;
  const s = solEn(ms, r.lat, r.lon);
  if (estado.escena) estado.escena.ponerSol({ azimut: s.azimut, altura: s.altura, subsolar: puntoSubsolar(new Date(ms)) });
  $('tiempo-hora').textContent = hora(new Date(ms), r.clima.zona);
  let texto;
  if (s.geometrica <= -0.833 && !(r.terreno && bordeDelSol(s.geometrica) > horizonteEn(r.terreno.perfil, s.azimut).angulo)) {
    texto = 'Sol bajo el horizonte';
  } else if (r.terreno) {
    const h = horizonteEn(r.terreno.perfil, s.azimut).angulo;
    const sobra = bordeDelSol(s.geometrica) - h;
    texto = sobra > 0 ? `Sol a la vista, ${coma(sobra)}° sobre ${h > 1.5 ? 'la cresta' : 'el horizonte'}` : 'Sol tras la montaña';
  } else {
    texto = `Sol a ${coma(Math.max(0, s.altura))}° de altura`;
  }
  $('tiempo-estado').textContent = texto;
}

function actualizarEscena(r) {
  const barra = $('tiempo-barra');
  $('tiempo').hidden = false;
  const total = MIN_ANTES + MIN_DESPUES;
  const marcas = [];
  const ahoraMin = Math.round((r.ahora - r.atardecer) / 60000);
  if (ahoraMin >= -MIN_ANTES && ahoraMin <= MIN_DESPUES) marcas.push({ min: ahoraMin, texto: 'ahora' });
  if (hayMontana(r)) marcas.push({ min: -Math.round(r.montana.adelantoMin), texto: 'montaña' });
  marcas.push({ min: 0, texto: 'puesta' });
  marcas.sort((a, b) => a.min - b.min);
  // cada rótulo va en la primera fila donde no pisa al anterior
  const ultimo = [-Infinity, -Infinity, -Infinity];
  let filas = 1;
  $('tiempo-marcas').innerHTML = marcas
    .map((m) => {
      const x = ((m.min + MIN_ANTES) / total) * 100;
      let fila = ultimo.findIndex((previo) => x - previo >= 19);
      if (fila < 0) fila = 2;
      ultimo[fila] = x;
      filas = Math.max(filas, fila + 1);
      return `<button type="button" data-min="${m.min}" class="fila-${fila}" style="--x:${(x / 100).toFixed(4)}">${m.texto}</button>`;
    })
    .join('');
  $('tiempo-marcas').dataset.filas = String(filas);

  if (estado.minutoDe !== r.id || !estado.minutoTocado) {
    estado.minutoDe = r.id;
    const base = hayMontana(r) ? -r.montana.adelantoMin - 12 : -14;
    barra.value = String(Math.max(-MIN_ANTES, Math.min(MIN_DESPUES, Math.round(base))));
  }

  const escena = estado.escena;
  if (escena) {
    const camino = [];
    for (let min = -300; min <= 30; min += 10) {
      const t = r.atardecer.valueOf() + min * 60000;
      const s = solEn(t, r.lat, r.lon);
      if (s.altura < -2) continue;
      camino.push({ azimut: s.azimut, altura: s.altura, hora: formato({ minute: 'numeric' }, r.clima.zona).format(new Date(t)) === '0' });
    }
    escena.ponerTrayecto(camino);
    if (r.terreno && estado.terrenoPuesto !== r.terreno) {
      estado.terrenoPuesto = r.terreno;
      escena.ponerRelieve(r.terreno.relieve);
      escena.soltarMirada();
      escena.mirarA(r.montana && r.montana.azimut !== null ? r.montana.azimut : r.azimut, { forzar: true });
      for (const b of document.querySelectorAll('[data-vista]')) b.disabled = false;
      if (!estado.vistaElegida) cambiarVista('pov');
    }
  }
  ponerMinuto(Number(barra.value));
}

async function cambiarVista(vista) {
  if (!estado.escena) return;
  if (!(await estado.escena.ponerVista(vista))) return;
  for (const b of document.querySelectorAll('[data-vista]')) b.setAttribute('aria-selected', String(b.dataset.vista === vista));
  $('escena').dataset.vista = vista;
}

/** Rótulos sobre la escena: los rumbos en la vista desde los ojos y el norte en la aérea. */
function pintarSobreEscena(info) {
  const norte = $('norte');
  norte.hidden = info.vista !== 'arriba';
  if (info.vista === 'arriba') norte.style.setProperty('--giro', `${(-info.rumbo).toFixed(1)}deg`);
  const caja = $('rumbos');
  if (info.vista !== 'pov') {
    if (caja.firstChild) caja.textContent = '';
    return;
  }
  const mitad = info.campoH / 2;
  const partes = [];
  for (let az = 0; az < 360; az += 22.5) {
    const d = brujula.giro(info.rumbo, az);
    if (Math.abs(d) > mitad) continue;
    const x = 50 + (50 * Math.tan(d * RAD)) / Math.tan(mitad * RAD);
    partes.push(`<span${az % 45 === 0 ? ' class="mayor"' : ''} style="left:${x.toFixed(2)}%">${nombreRumbo(az).sigla}</span>`);
  }
  caja.innerHTML = partes.join('');
}

// ---------- Historial ----------

function recordar(r) {
  const iso = r.atardecer.toISOString();
  estado.lista = historial.registrar(estado.lista, {
    id: r.id,
    creado: r.ahora.toISOString(),
    atardecer: iso,
    lat: Number(r.lat.toFixed(3)),
    lon: Number(r.lon.toFixed(3)),
    lugar: r.lugar,
    zona: r.clima.zona,
    puntaje: r.prediccion.puntaje,
    categoria: r.prediccion.categoria.id,
    confianza: r.prediccion.confianza.nivel.id,
    rango: r.prediccion.rango,
    rasgos: r.rasgos,
    miniatura: r.foto ? r.foto.miniatura : null,
  });
  historial.guardar(estado.lista);
  pintarHistorial();
}

function pintarHistorial() {
  const caja = $('historial');
  if (estado.lista.length === 0) {
    caja.innerHTML = '<p class="nota tenue">Aquí quedan tus predicciones. Cuando pase cada atardecer, cuéntale a la app cómo fue de verdad: así se mide qué tanto acierta.</p>';
    return;
  }
  const ahora = Date.now();
  const s = historial.resumen(estado.lista);
  let resumen = 'Todavía no has calificado ningún atardecer.';
  if (s.calificadas > 0) {
    const sesgo = s.sesgo > 0.3 ? ' Tiende a prometer de más.' : s.sesgo < -0.3 ? ' Tiende a quedarse corta.' : '';
    resumen = `De ${s.calificadas} calificado${s.calificadas === 1 ? '' : 's'}, acertó la categoría en ${s.exactas} y quedó a un paso en ${s.cercanas - s.exactas}.${sesgo}`;
  }

  const filas = estado.lista
    .map((e) => {
      const fecha = new Date(e.atardecer);
      const titulo = `${diaTexto(fecha, e.zona)} · ${e.lugar || `${e.lat.toFixed(2)}, ${e.lon.toFixed(2)}`}`;
      const pasado = fecha.valueOf() + 20 * 60000 < ahora;
      const botones = historial.ORDEN.map(
        (id) => `<button type="button" data-calificar="${id}" aria-pressed="${e.real === id}">${NOMBRES[id]}</button>`,
      ).join('');
      return `<li data-id="${esc(e.id)}">
        ${e.miniatura ? `<img src="${esc(e.miniatura)}" alt="">` : '<div class="sin-foto"></div>'}
        <div class="cuerpo">
          <p class="titulo">${esc(titulo)}</p>
          <p class="tenue">Predicho: ${NOMBRES[e.categoria] || e.categoria} (${e.puntaje}) · atardecer ${esc(hora(fecha, e.zona))}</p>
          ${pasado ? `<p class="tenue">¿Cómo fue de verdad?</p><div class="calificar">${botones}</div>` : '<p class="tenue">Podrás calificarlo cuando pase.</p>'}
          <button type="button" class="enlace" data-quitar>Quitar</button>
        </div>
      </li>`;
    })
    .join('');

  caja.innerHTML = `<p class="nota">${esc(resumen)}</p><ul class="lista-historial">${filas}</ul>`;
}

function alTocarHistorial(e) {
  const fila = e.target.closest('li[data-id]');
  if (!fila) return;
  const id = fila.dataset.id;
  const boton = e.target.closest('[data-calificar]');
  if (boton) {
    const actual = estado.lista.find((x) => x.id === id);
    const nuevo = actual && actual.real === boton.dataset.calificar ? null : boton.dataset.calificar;
    estado.lista = historial.calificar(estado.lista, id, nuevo);
  } else if (e.target.closest('[data-quitar]')) {
    estado.lista = historial.quitar(estado.lista, id);
  } else {
    return;
  }
  historial.guardar(estado.lista);
  pintarHistorial();
}

// ---------- Archivo de atardeceres reales ----------

const TOPE_POR_TANDA = 30;

let importando = Promise.resolve();
// Las tandas se atienden de una en una, en el orden en que llegan.
function importarFotos(ficheros) {
  const copia = [...ficheros];
  importando = importando.then(() => importarTanda(copia)).catch(() => {});
  return importando;
}

async function importarTanda(ficheros) {
  const lista = ficheros.slice(0, TOPE_POR_TANDA);
  if (lista.length === 0) return;
  const sitio = lugarEscrito();
  const ahora = new Date();
  let guardadas = 0;
  const saltadas = [];

  for (let i = 0; i < lista.length; i++) {
    const fichero = lista[i];
    avisar(`Leyendo foto ${i + 1} de ${lista.length}…`, false, 'archivo-estado');
    try {
      const imagen = await analizarImagen(fichero, { anchoMiniatura: 128 });
      let exif = null;
      try {
        exif = leerExif(await fichero.arrayBuffer());
      } catch {
        exif = null;
      }
      if (!exif || !exif.instante) {
        saltadas.push(`${fichero.name}: no trae fecha`);
        continue;
      }
      const lat = exif.lat !== null ? exif.lat : sitio ? sitio.lat : null;
      const lon = exif.lat !== null ? exif.lon : sitio ? sitio.lon : null;
      if (lat === null) {
        saltadas.push(`${fichero.name}: no trae ubicación (elige un lugar arriba y vuelve a importarla)`);
        continue;
      }
      const atardecer = proximoAtardecer(exif.instante, lat, lon);
      if (!atardecer) {
        saltadas.push(`${fichero.name}: ese día no hubo atardecer en ese lugar`);
        continue;
      }
      if (atardecer > ahora) {
        saltadas.push(`${fichero.name}: su atardecer todavía no ha pasado`);
        continue;
      }
      const azimut = posicionSol(atardecer, lat, lon).azimut;
      const clima = await pedirClima({ lat, lon, azimut, atardecer, ahora });
      const pron = puntuarPronostico(clima.local, clima.horizonte, clima.aire);
      const minutosAntes = Math.round((atardecer - exif.instante) / 60000);
      // Solo una foto tomada cerca del atardecer muestra cómo salió.
      const esDelAtardecer = minutosAntes <= 75 && minutosAntes >= -45;
      const iso = atardecer.toISOString();
      estado.archivo = archivo.agregar(estado.archivo, {
        id: `foto|${historial.idDe(iso, lat, lon)}`,
        atardecer: iso,
        lat: Number(lat.toFixed(3)),
        lon: Number(lon.toFixed(3)),
        zona: clima.zona,
        miniatura: imagen.miniatura,
        color: imagen.color,
        minutosAntes,
        sugerida: esDelAtardecer ? archivo.sugerir(imagen.color) : null,
        real: null,
        puntajeModelo: Math.round(pron.puntaje),
        categoriaModelo: categoriaDe(pron.puntaje).id,
        rasgos: archivo.rasgosDe(pron),
      });
      guardadas++;
      archivo.guardar(estado.archivo);
      pintarArchivo();
      await espera(250);
    } catch (e) {
      saltadas.push(`${fichero.name}: ${e.codigo === 'sin_conexion' ? 'sin conexión' : e.message || 'no se pudo leer'}`);
      if (e.codigo === 'sin_conexion') break;
    }
  }

  const partes = [`${guardadas} foto${guardadas === 1 ? '' : 's'} guardada${guardadas === 1 ? '' : 's'}.`];
  if (ficheros.length > TOPE_POR_TANDA) partes.push(`Se leen hasta ${TOPE_POR_TANDA} por tanda: importa el resto después.`);
  if (saltadas.length) partes.push(`Sin guardar: ${saltadas.join('; ')}.`);
  avisar(partes.join(' '), guardadas === 0, 'archivo-estado');
  $('archivo-varias').value = '';
  if (estado.ultimo) pintarResultado(estado.ultimo);
}

function pintarArchivo() {
  const caja = $('archivo-lista');
  const sitio = lugarEscrito();
  const enlace = $('fotos-publicas');
  enlace.href = sitio
    ? `https://www.flickr.com/search/?lat=${sitio.lat.toFixed(1)}&lon=${sitio.lon.toFixed(1)}&radius=30&has_geo=1&text=atardecer`
    : 'https://www.flickr.com/search/?text=atardecer';

  if (estado.archivo.length === 0) {
    caja.innerHTML = '';
    return;
  }
  const conResultado = estado.archivo.filter((e) => archivo.ORDEN.includes(e.real ?? e.sugerida));
  let iguales = 0;
  let cercanas = 0;
  for (const e of conResultado) {
    const d = Math.abs(archivo.ORDEN.indexOf(e.categoriaModelo) - archivo.ORDEN.indexOf(e.real ?? e.sugerida));
    if (d === 0) iguales++;
    if (d <= 1) cercanas++;
  }
  const resumen = conResultado.length
    ? `${estado.archivo.length} fotos. En ${conResultado.length} con resultado, el modelo habría dicho lo mismo en ${iguales} y quedado a un paso en ${cercanas - iguales}.`
    : `${estado.archivo.length} fotos, ninguna tomada cerca del atardecer todavía.`;

  const fichas = estado.archivo
    .map((e) => {
      const fecha = new Date(e.atardecer);
      const botones = archivo.ORDEN.map((id) => {
        const clase = e.real === null && e.sugerida === id ? ' class="sugerida"' : '';
        return `<button type="button" data-calificar="${id}" aria-pressed="${e.real === id}"${clase}>${NOMBRES[id]}</button>`;
      }).join('');
      const cuando =
        e.sugerida === null && e.real === null
          ? `Foto de ${duracion(Math.abs(e.minutosAntes) * 60000)} ${e.minutosAntes > 0 ? 'antes' : 'después'} del atardecer: no muestra cómo salió. Califícalo si lo recuerdas.`
          : e.real === null
            ? `Por el color de la foto (${e.color} de 100) parece ${NOMBRES[e.sugerida].toLowerCase()}. Corrígelo si no.`
            : `Color en la foto: ${numero(e.color)} de 100.`;
      return `<li data-id="${esc(e.id)}">
        <img src="${esc(e.miniatura)}" alt="">
        <div class="cuerpo">
          <p class="titulo">${esc(diaTexto(fecha, e.zona))} · atardecer ${esc(hora(fecha, e.zona))}</p>
          <p class="tenue">Con el tiempo de ese día, el modelo habría dicho: ${NOMBRES[e.categoriaModelo]} (${e.puntajeModelo}).</p>
          <p class="tenue">${esc(cuando)}</p>
          <div class="calificar">${botones}</div>
          <button type="button" class="enlace" data-quitar>Quitar</button>
        </div>
      </li>`;
    })
    .join('');
  caja.innerHTML = `<p class="nota">${esc(resumen)}</p><ul class="lista-historial">${fichas}</ul>`;
}

function alTocarArchivo(e) {
  const fila = e.target.closest('li[data-id]');
  if (!fila) return;
  const id = fila.dataset.id;
  const boton = e.target.closest('[data-calificar]');
  if (boton) {
    const actual = estado.archivo.find((x) => x.id === id);
    const nuevo = actual && actual.real === boton.dataset.calificar ? null : boton.dataset.calificar;
    estado.archivo = archivo.calificar(estado.archivo, id, nuevo);
  } else if (e.target.closest('[data-quitar]')) {
    estado.archivo = archivo.quitar(estado.archivo, id);
  } else {
    return;
  }
  archivo.guardar(estado.archivo);
  pintarArchivo();
}

// ---------- Arranque ----------

$('archivo').addEventListener('change', (e) => {
  const fichero = e.target.files[0];
  e.target.value = ''; // para poder volver a elegir la misma foto
  alElegirFoto(fichero);
});
$('foto-capas').addEventListener('click', (e) => {
  const boton = e.target.closest('[data-capa]');
  if (!boton) return;
  estado.capaFoto = boton.dataset.capa;
  pintarLienzoFoto();
});
$('quitar-foto').addEventListener('click', quitarFoto);
$('mi-ubicacion').addEventListener('click', () => {
  estado.lugarManual = false;
  usarMiUbicacion();
});
$('form-buscar').addEventListener('submit', alBuscar);
$('predecir').addEventListener('click', predecirAhora);
$('resultado').addEventListener('click', alTocarResultado);
$('detalle').addEventListener('click', alTocarResultado);
$('historial').addEventListener('click', alTocarHistorial);
$('archivo-varias').addEventListener('change', (e) => importarFotos(e.target.files));
$('archivo-lista').addEventListener('click', alTocarArchivo);
$('leer-brujula').addEventListener('click', alTocarBrujulaFoto);
$('leer-brujula').hidden = !brujula.hayBrujula();
for (const id of ['lat', 'lon']) {
  $(id).addEventListener('input', () => {
    estado.lugar = null;
    estado.lugarDeFoto = false;
    estado.lugarManual = true;
    origen('origen-lugar', 'Ubicación escrita a mano.');
    pintarLugarActual();
  });
}
$('lugar-actual').addEventListener('click', () => {
  $('t-lugar').scrollIntoView({ behavior: 'smooth', block: 'start' });
  $('buscar').focus({ preventScroll: true });
});
document.querySelector('.vistas').addEventListener('click', (e) => {
  const boton = e.target.closest('[data-vista]');
  if (!boton || boton.disabled) return;
  estado.vistaElegida = true;
  cambiarVista(boton.dataset.vista);
});
$('tiempo-barra').addEventListener('input', (e) => {
  estado.minutoTocado = true;
  ponerMinuto(Number(e.target.value));
});
$('tiempo-marcas').addEventListener('click', (e) => {
  const boton = e.target.closest('[data-min]');
  if (!boton) return;
  estado.minutoTocado = true;
  $('tiempo-barra').value = boton.dataset.min;
  ponerMinuto(Number(boton.dataset.min));
});
$('momento').addEventListener('input', () => {
  origen('origen-hora', 'Hora escrita a mano.');
  if (estado.foto && lugarEscrito()) predecirPronto(900);
});
$('direccion').addEventListener('input', () => {
  origen('origen-direccion', 'Dirección escrita a mano.');
  if (estado.foto && lugarEscrito()) predecirPronto(900);
});

pintarHistorial();
pintarArchivo();

// Primero la escena; después el lugar de la última vez y, en paralelo, la
// ubicación real del aparato, que manda si es otra.
await iniciarEscena();
try {
  const guardado = JSON.parse(localStorage.getItem(CLAVE_LUGAR) || 'null');
  if (guardado && Number.isFinite(guardado.lat) && Number.isFinite(guardado.lon)) {
    ponerLugar(guardado.lat, guardado.lon, 'de la última vez', guardado.lugar || null);
    predecirPronto();
  }
} catch {
  /* sin almacenamiento: se empieza en blanco */
}
usarMiUbicacion({ silencioso: true });
