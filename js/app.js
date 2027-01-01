// Interfaz: une la foto, el lugar, el pronóstico y el puntaje.

import { posicionSol, proximoAtardecer, momentosDelAtardecer, nombreRumbo, diferenciaAngular } from './sol.js';
import { pedirClima, buscarLugar } from './clima.js';
import { predecir } from './puntaje.js';
import { PESOS } from './pesos.js';
import { leerExif } from './exif.js';
import { analizarImagen, describirAnalisis } from './foto.js';
import * as historial from './historial.js';

const $ = (id) => document.getElementById(id);
const esc = (t) =>
  String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const CLAVE_LUGAR = 'atardecer.lugar.v1';

const estado = {
  foto: null, // { analisis, miniatura }
  instante: null, // momento de la foto (Date)
  lugar: null, // nombre del lugar, si se conoce
  lugarDeFoto: false, // la ubicación actual salió de los metadatos de una foto
  lista: historial.cargar(),
};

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

function origen(id, texto) {
  const el = $(id);
  el.textContent = texto || '';
  el.hidden = !texto;
}

function avisar(texto, esError = false) {
  const el = $('estado');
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
}

// ---------- Foto ----------

async function alElegirFoto(archivo) {
  if (!archivo) return;
  avisar('');
  const ahora = new Date();

  let resultado;
  try {
    resultado = await analizarImagen(archivo);
  } catch {
    quitarFoto();
    avisar('No pude abrir esa imagen. Prueba con una foto JPG o PNG.', true);
    return;
  }
  estado.foto = resultado;

  const vista = $('vista');
  if (vista.src) URL.revokeObjectURL(vista.src);
  vista.src = URL.createObjectURL(archivo);
  vista.hidden = false;
  $('zona-texto').hidden = true;
  document.querySelector('.zona-foto').classList.add('con-foto');
  $('quitar-foto').hidden = false;
  $('datos-foto').hidden = false;

  const resumen = $('foto-resumen');
  resumen.textContent = `Lo que se ve: ${describirAnalisis(resultado.analisis)}`;
  resumen.hidden = false;

  // Metadatos de la foto.
  let exif = null;
  try {
    exif = leerExif(await archivo.arrayBuffer());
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
    if (Number.isNaN(leerNumero($('lat').value))) {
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
    origen('origen-direccion', 'La foto no trae dirección. Si la sabes, escríbela (270 = oeste).');
  }
}

function quitarFoto() {
  estado.foto = null;
  estado.instante = null;
  const vista = $('vista');
  if (vista.src) URL.revokeObjectURL(vista.src);
  vista.removeAttribute('src');
  vista.hidden = true;
  $('zona-texto').hidden = false;
  document.querySelector('.zona-foto').classList.remove('con-foto');
  $('quitar-foto').hidden = true;
  $('datos-foto').hidden = true;
  $('foto-resumen').hidden = true;
  $('archivo').value = '';
}

// ---------- Lugar ----------

function usarMiUbicacion() {
  if (!('geolocation' in navigator) || !window.isSecureContext) {
    avisar('Este navegador no da la ubicación aquí (solo en páginas seguras). Busca el lugar por nombre.', true);
    return;
  }
  avisar('Leyendo tu ubicación…');
  navigator.geolocation.getCurrentPosition(
    (p) => {
      ponerLugar(p.coords.latitude, p.coords.longitude, 'del navegador');
      avisar('');
    },
    (e) => {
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
    };
  } catch (e) {
    avisar(e.codigo === 'sin_conexion' ? 'Sin conexión: no pude buscar el lugar.' : 'No pude buscar el lugar.', true);
  }
}

// ---------- Predicción ----------

async function predecirAhora() {
  const lat = leerNumero($('lat').value);
  const lon = leerNumero($('lon').value);
  if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) {
    avisar('Falta el lugar: usa tu ubicación, busca una ciudad o escribe latitud y longitud.', true);
    return;
  }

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
  avisar('Consultando el pronóstico…');
  try {
    const clima = await pedirClima({ lat, lon, azimut, atardecer, ahora, instanteFoto: instante });
    const direccion = leerNumero($('direccion').value);
    const fotoUtil = foto && foto.analisis.esCielo ? foto.analisis : null;
    const prediccion = predecir({
      local: clima.local,
      horizonte: clima.horizonte,
      aire: clima.aire,
      foto: fotoUtil,
      minutosFotoAntes: fotoUtil ? (atardecer - instante) / 60000 : null,
      horasHastaAtardecer: (atardecer - ahora) / 3600000,
      nubesEnFoto: fotoUtil ? clima.nubesEnFoto : null,
      camaraHaciaElSol: fotoUtil && Number.isFinite(direccion) ? diferenciaAngular(direccion, azimut) <= 75 : null,
    });

    const r = { lat, lon, ahora, instante, atardecer, momentos, azimut, clima, prediccion, foto, lugar: estado.lugar };
    pintarResultado(r);
    recordar(r);
    avisar('');
    try {
      localStorage.setItem(CLAVE_LUGAR, JSON.stringify({ lat, lon, lugar: estado.lugar }));
    } catch {
      /* sin almacenamiento: no pasa nada */
    }
    $('resultado').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (e) {
    const mensajes = {
      sin_conexion: 'Sin conexión: no pude consultar el pronóstico. Revisa el internet e inténtalo de nuevo.',
      muy_antigua: e.message,
      muy_lejos: e.message,
    };
    avisar(mensajes[e.codigo] || `No pude consultar el pronóstico. ${e.message || ''}`.trim(), true);
  } finally {
    boton.disabled = false;
  }
}

const VEREDICTOS = {
  pobre: 'No vale la pena salir solo por el atardecer.',
  normal: 'Atardecer corriente: bonito si ya estás ahí.',
  bueno: 'Buen atardecer: vale la pena salir a verlo.',
  espectacular: 'Pinta espectacular: no te lo pierdas.',
};

const numero = (x, decimales = 0) => (typeof x === 'number' && Number.isFinite(x) ? x.toFixed(decimales) : 'sin dato');

function pintarResultado(r) {
  const { prediccion: p, clima, momentos, atardecer, ahora } = r;
  const zona = clima.zona;
  const falta = atardecer - ahora;
  const rumbo = nombreRumbo(r.azimut);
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

  const largoArco = Math.PI * 90;
  const lleno = (largoArco * p.puntaje) / 100;

  const probs = PESOS.categorias
    .map((c) => {
      const v = Math.round(p.probabilidades[c.id] * 100);
      return `<div class="prob" style="--c: var(--${c.id})"><span>${c.nombre}</span><div class="prob-barra"><i style="width:${v}%"></i></div><b>${v} %</b></div>`;
    })
    .join('');

  const listaDe = (clase, textos) =>
    textos.length ? `<ul class="factores ${clase}">${textos.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : '';

  const filasHorizonte = clima.horizonte
    .map(
      (h) =>
        `<tr><th>A ${h.km} km hacia el sol</th><td>bajas ${numero(h.bajas)} %, medias ${numero(h.medias)} %, altas ${numero(h.altas)} %</td></tr>`,
    )
    .join('');

  let filaFoto = '<tr><th>Foto</th><td>sin foto</td></tr>';
  if (r.foto) {
    const detalle = esc(describirAnalisis(r.foto.analisis));
    filaFoto =
      p.puntajeFoto === null
        ? `<tr><th>Foto</th><td>${detalle} No entró en el cálculo.</td></tr>`
        : `<tr><th>Foto</th><td>${detalle} Sola daría ${p.puntajeFoto} puntos; pesa ${Math.round(p.pesoFoto * 100)} % del resultado.</td></tr>`;
  }

  $('resultado').innerHTML = `
    <div class="tarjeta resultado cat-${p.categoria.id}">
      <div class="medidor">
        <svg viewBox="0 0 220 126" role="img" aria-label="Puntaje ${p.puntaje} de 100">
          <defs>
            <linearGradient id="degradado" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0" stop-color="#ffb347"/><stop offset="0.55" stop-color="#ff6b5e"/><stop offset="1" stop-color="#b2559a"/>
            </linearGradient>
          </defs>
          <path class="medidor-fondo" d="M 20 110 A 90 90 0 0 1 200 110"/>
          <path class="medidor-valor" d="M 20 110 A 90 90 0 0 1 200 110" stroke-dasharray="${lleno.toFixed(1)} ${largoArco.toFixed(1)}"/>
          <line class="medidor-linea" x1="4" y1="122" x2="216" y2="122"/>
        </svg>
        <div class="medidor-texto"><strong>${p.puntaje}</strong><span>de 100</span></div>
      </div>

      <div class="veredicto">
        <h2>${p.categoria.nombre}</h2>
        <p>${VEREDICTOS[p.categoria.id]}</p>
        <p class="tenue">Confianza ${p.confianza.nivel.nombre} · ${esc(nombreLugar)} · ${esc(diaTexto(atardecer, zona, ahora))}${falta > 0 ? ` · faltan ${duracion(falta)}` : ''}</p>
      </div>

      ${avisos.length ? `<ul class="avisos">${avisos.map((a) => `<li>${esc(a)}</li>`).join('')}</ul>` : ''}

      <h3>Probabilidades</h3>
      <div class="probs">${probs}</div>

      <h3>Cuándo</h3>
      <ol class="ventana">
        <li><span>Llega desde</span><strong>${hora(momentos.horaDorada, zona)}</strong><span>empieza la luz dorada</span></li>
        <li class="clave"><span>Atardecer</span><strong>${hora(atardecer, zona)}</strong><span>el sol toca el horizonte</span></li>
        <li class="clave"><span>Pico de color (estimado)</span><strong>${hora(momentos.inicioPico, zona)} – ${hora(momentos.finPico, zona)}</strong><span>cuando se encienden las nubes</span></li>
        <li><span>Quédate hasta</span><strong>${hora(momentos.finHoraAzul, zona)}</strong><span>termina la hora azul</span></li>
      </ol>

      <h3>Hacia dónde mirar</h3>
      <div class="rumbo">
        <svg viewBox="0 0 72 72" aria-hidden="true">
          <circle cx="36" cy="36" r="33" fill="rgba(0,0,0,0.28)" stroke="rgba(255,255,255,0.18)"/>
          <text x="36" y="15" text-anchor="middle" font-size="9" fill="#a9a4b8">N</text>
          <g transform="rotate(${r.azimut.toFixed(1)} 36 36)">
            <path d="M36 9 L43 36 L36 31 L29 36 Z" fill="#ffb347"/>
            <circle cx="36" cy="36" r="3" fill="#f4efe8"/>
          </g>
        </svg>
        <p>Hacia el <strong>${rumbo.nombre}</strong> (${Math.round(r.azimut)}°, ${rumbo.sigla}).<br><span class="tenue">Por ahí se pone el sol ese día.</span></p>
      </div>

      <h3>Por qué</h3>
      ${listaDe('favor', p.aFavor)}
      ${listaDe('contra', p.enContra)}
      ${listaDe('notas', p.notas)}

      <details>
        <summary>Datos usados</summary>
        <table class="datos">
          <tr><th>Lugar</th><td>${r.lat.toFixed(4)}, ${r.lon.toFixed(4)}${zona ? ` · ${esc(zona)}` : ''}</td></tr>
          <tr><th>Nubes sobre el lugar a esa hora</th><td>bajas ${numero(clima.local.bajas)} %, medias ${numero(clima.local.medias)} %, altas ${numero(clima.local.altas)} %</td></tr>
          ${filasHorizonte}
          <tr><th>Humedad y visibilidad</th><td>${numero(clima.local.humedad)} % · ${numero(clima.local.visibilidadM / 1000, 1)} km</td></tr>
          <tr><th>Aerosoles</th><td>${clima.aire ? `profundidad óptica ${numero(clima.aire.aod, 2)} · PM2.5 ${numero(clima.aire.pm25, 1)} µg/m³` : 'sin dato'}</td></tr>
          <tr><th>Lluvia</th><td>${numero(clima.local.lluviaPreviaMm, 1)} mm en las horas previas · ${numero(clima.local.lluviaAhoraMm, 1)} mm a esa hora</td></tr>
          ${filaFoto}
          <tr><th>Puntaje solo con el pronóstico</th><td>${p.puntajePronostico}</td></tr>
        </table>
      </details>
    </div>`;
  $('resultado').hidden = false;
}

// ---------- Historial ----------

function recordar(r) {
  const iso = r.atardecer.toISOString();
  estado.lista = historial.registrar(estado.lista, {
    id: historial.idDe(iso, r.lat, r.lon),
    creado: r.ahora.toISOString(),
    atardecer: iso,
    lat: Number(r.lat.toFixed(3)),
    lon: Number(r.lon.toFixed(3)),
    lugar: r.lugar,
    zona: r.clima.zona,
    puntaje: r.prediccion.puntaje,
    categoria: r.prediccion.categoria.id,
    confianza: r.prediccion.confianza.nivel.id,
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
  const nombres = Object.fromEntries(PESOS.categorias.map((c) => [c.id, c.nombre]));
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
        (id) => `<button type="button" data-calificar="${id}" aria-pressed="${e.real === id}">${nombres[id]}</button>`,
      ).join('');
      return `<li data-id="${esc(e.id)}">
        ${e.miniatura ? `<img src="${esc(e.miniatura)}" alt="">` : '<div class="sin-foto"></div>'}
        <div class="cuerpo">
          <p class="titulo">${esc(titulo)}</p>
          <p class="tenue">Predicho: ${nombres[e.categoria] || e.categoria} (${e.puntaje}) · atardecer ${esc(hora(fecha, e.zona))}</p>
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
  const calificar = e.target.closest('[data-calificar]');
  if (calificar) {
    const actual = estado.lista.find((x) => x.id === id);
    const nuevo = actual && actual.real === calificar.dataset.calificar ? null : calificar.dataset.calificar;
    estado.lista = historial.calificar(estado.lista, id, nuevo);
  } else if (e.target.closest('[data-quitar]')) {
    estado.lista = historial.quitar(estado.lista, id);
  } else {
    return;
  }
  historial.guardar(estado.lista);
  pintarHistorial();
}

// ---------- Arranque ----------

$('archivo').addEventListener('change', (e) => alElegirFoto(e.target.files[0]));
$('quitar-foto').addEventListener('click', quitarFoto);
$('mi-ubicacion').addEventListener('click', usarMiUbicacion);
$('form-buscar').addEventListener('submit', alBuscar);
$('predecir').addEventListener('click', predecirAhora);
$('historial').addEventListener('click', alTocarHistorial);
for (const id of ['lat', 'lon']) {
  $(id).addEventListener('input', () => {
    estado.lugar = null;
    estado.lugarDeFoto = false;
    origen('origen-lugar', 'Ubicación escrita a mano.');
  });
}
$('momento').addEventListener('input', () => origen('origen-hora', 'Hora escrita a mano.'));
$('direccion').addEventListener('input', () => origen('origen-direccion', 'Dirección escrita a mano.'));

try {
  const guardado = JSON.parse(localStorage.getItem(CLAVE_LUGAR) || 'null');
  if (guardado && Number.isFinite(guardado.lat) && Number.isFinite(guardado.lon)) {
    ponerLugar(guardado.lat, guardado.lon, 'de la última vez', guardado.lugar || null);
  }
} catch {
  /* sin almacenamiento: se empieza en blanco */
}
pintarHistorial();
