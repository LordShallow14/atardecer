// Gráfico de cómo cambian las nubes durante el día, por capa, sobre el lugar
// y hacia el atardecer. Dos paneles con el mismo eje (0 a 100 % del cielo).

import { nombreRumbo, diferenciaAngular } from './sol.js';

export const CAPAS = [
  { id: 'bajas', nombre: 'Bajas', color: 'var(--serie-1)' },
  { id: 'medias', nombre: 'Medias', color: 'var(--serie-2)' },
  { id: 'altas', nombre: 'Altas', color: 'var(--serie-3)' },
];

const ANCHO = 340;
const ALTO = 124;
const X0 = 26;
const X1 = 332;
const Y0 = 28;
const Y1 = 104;
const esc = (t) =>
  String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const PANELES = [
  { id: 'local', titulo: 'Sobre ti', de: (p) => p.local },
  { id: 'horizonte', titulo: 'Hacia el atardecer (50 a 300 km)', de: (p) => p.horizonte },
];

function escalas(serie) {
  const t0 = serie[0].t;
  const t1 = serie[serie.length - 1].t;
  return {
    x: (t) => X0 + ((t - t0) / Math.max(1, t1 - t0)) * (X1 - X0),
    y: (v) => Y1 - (v / 100) * (Y1 - Y0),
    t0,
    t1,
  };
}

/**
 * HTML del gráfico.
 *   serie: [{ t (unix), local: {bajas, medias, altas}, horizonte: {...} | null }]
 *   marcas: [{ t, texto, fila (0 o 1) }] líneas verticales (atardecer, ahora, foto)
 *   horaCorta(unix) -> texto del eje; horaLarga(unix) -> texto de la tabla
 */
export function graficoNubes(serie, { marcas = [], horaCorta, horaLarga }) {
  if (!serie || serie.length < 3) return '';
  const e = escalas(serie);
  const paneles = PANELES.filter((p) => serie.filter((s) => p.de(s)).length >= 3);

  const leyenda = `<ul class="leyenda">${CAPAS.map(
    (c) => `<li><i style="background:${c.color}"></i>${c.nombre}</li>`,
  ).join('')}</ul>`;

  const svgs = paneles
    .map((panel) => {
      const puntos = serie.filter((s) => panel.de(s));
      const rejilla = [0, 50, 100]
        .map(
          (v) =>
            `<line class="g-rejilla" x1="${X0}" x2="${X1}" y1="${e.y(v)}" y2="${e.y(v)}"/><text class="g-eje" x="${X0 - 5}" y="${e.y(v) + 3}" text-anchor="end">${v}</text>`,
        )
        .join('');
      const horas = serie
        .filter((s, i) => i % 3 === 0)
        .map((s) => `<text class="g-eje" x="${e.x(s.t).toFixed(1)}" y="${Y1 + 15}" text-anchor="middle">${esc(horaCorta(s.t))}</text>`)
        .join('');
      const lineas = marcas
        .filter((m) => m.t >= e.t0 && m.t <= e.t1)
        .map((m) => {
          const x = e.x(m.t);
          const alFinal = x > (X0 + X1) / 2;
          return `<line class="g-marca${m.fuerte ? ' fuerte' : ''}" x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${Y0 - 2}" y2="${Y1}"/><text class="g-marca-texto" x="${(x + (alFinal ? -3 : 3)).toFixed(1)}" y="${9 + (m.fila ?? 0) * 11}" text-anchor="${alFinal ? 'end' : 'start'}">${esc(m.texto)}</text>`;
        })
        .join('');
      const trazos = CAPAS.map((c) => {
        const d = puntos.map((s, i) => `${i ? 'L' : 'M'}${e.x(s.t).toFixed(1)} ${e.y(panel.de(s)[c.id]).toFixed(1)}`).join(' ');
        return `<path class="g-linea" d="${d}" stroke="${c.color}"/>`;
      }).join('');
      const cursores = CAPAS.map((c) => `<circle class="g-punto" data-capa="${c.id}" r="4" fill="${c.color}" hidden/>`).join('');
      return `<figure class="grafico" data-panel="${panel.id}">
        <figcaption>${panel.titulo}<span>% del cielo</span></figcaption>
        <div class="g-caja">
          <svg viewBox="0 0 ${ANCHO} ${ALTO}" role="img" aria-label="Nubes bajas, medias y altas por hora: ${esc(panel.titulo.toLowerCase())}">
            ${rejilla}${horas}${lineas}${trazos}
            <line class="g-cursor" y1="${Y0 - 2}" y2="${Y1}" hidden/>${cursores}
            <rect class="g-zona" x="${X0}" y="0" width="${X1 - X0}" height="${ALTO}" tabindex="0" aria-label="Pasa el dedo para ver cada hora"/>
          </svg>
          <div class="g-globo" hidden></div>
        </div>
      </figure>`;
    })
    .join('');

  const celdas = (v) => (v ? `${Math.round(v.bajas)} / ${Math.round(v.medias)} / ${Math.round(v.altas)}` : 'sin dato');
  const filas = serie
    .map((s) => `<tr><th>${esc(horaLarga(s.t))}</th><td>${celdas(s.local)}</td><td>${celdas(s.horizonte)}</td></tr>`)
    .join('');
  const tabla = `<details class="g-tabla"><summary>Ver los números hora por hora</summary>
    <table class="datos"><tr><th>Hora</th><th>Sobre ti (bajas / medias / altas)</th><th>Hacia el atardecer</th></tr>${filas}</table></details>`;

  return `${leyenda}${svgs}${tabla}`;
}

/** Enciende el cursor y el globo de valores al pasar el dedo o el ratón. */
export function activarGrafico(raiz, serie, { horaLarga }) {
  if (!serie || serie.length < 3) return;
  const e = escalas(serie);
  for (const figura of raiz.querySelectorAll('.grafico')) {
    const panel = PANELES.find((p) => p.id === figura.dataset.panel);
    const puntos = serie.filter((s) => panel.de(s));
    const svg = figura.querySelector('svg');
    const zona = figura.querySelector('.g-zona');
    const cursor = figura.querySelector('.g-cursor');
    const globo = figura.querySelector('.g-globo');
    let indice = puntos.length - 1;

    const mostrar = (i) => {
      indice = Math.min(puntos.length - 1, Math.max(0, i));
      const s = puntos[indice];
      const x = e.x(s.t);
      cursor.setAttribute('x1', x);
      cursor.setAttribute('x2', x);
      cursor.hidden = false;
      globo.replaceChildren();
      const titulo = document.createElement('p');
      titulo.textContent = horaLarga(s.t);
      globo.append(titulo);
      for (const c of CAPAS) {
        const v = panel.de(s)[c.id];
        const punto = figura.querySelector(`.g-punto[data-capa="${c.id}"]`);
        punto.setAttribute('cx', x);
        punto.setAttribute('cy', e.y(v));
        punto.hidden = false;
        const fila = document.createElement('div');
        const raya = document.createElement('i');
        raya.style.background = c.color;
        const valor = document.createElement('b');
        valor.textContent = `${Math.round(v)} %`;
        const nombre = document.createElement('span');
        nombre.textContent = c.nombre;
        fila.append(raya, valor, nombre);
        globo.append(fila);
      }
      globo.hidden = false;
      const fraccion = x / ANCHO;
      globo.style.left = `${(fraccion * 100).toFixed(1)}%`;
      globo.classList.toggle('a-la-izquierda', fraccion > 0.6);
    };
    const ocultar = () => {
      cursor.hidden = true;
      globo.hidden = true;
      for (const p of figura.querySelectorAll('.g-punto')) p.hidden = true;
    };
    const desdePuntero = (ev) => {
      const caja = svg.getBoundingClientRect();
      const x = ((ev.clientX - caja.left) / caja.width) * ANCHO;
      const t = e.t0 + ((x - X0) / (X1 - X0)) * (e.t1 - e.t0);
      let mejor = 0;
      puntos.forEach((s, i) => {
        if (Math.abs(s.t - t) < Math.abs(puntos[mejor].t - t)) mejor = i;
      });
      mostrar(mejor);
    };
    zona.addEventListener('pointermove', desdePuntero);
    zona.addEventListener('pointerdown', desdePuntero);
    zona.addEventListener('pointerleave', (ev) => { if (ev.pointerType === 'mouse') ocultar(); });
    zona.addEventListener('focus', () => mostrar(indice));
    zona.addEventListener('blur', ocultar);
    zona.addEventListener('keydown', (ev) => {
      if (ev.key === 'ArrowLeft') { mostrar(indice - 1); ev.preventDefault(); }
      if (ev.key === 'ArrowRight') { mostrar(indice + 1); ev.preventDefault(); }
    });
  }
}

const NOMBRE_CAPA = { bajas: 'bajas', medias: 'medias', altas: 'altas' };

/**
 * Frases sobre cómo cambia el cielo entre un momento de partida y el
 * atardecer, y hacia dónde se mueven las nubes.
 *   serie: como en el gráfico; desde / hasta: unix
 *   vientos: { bajas, medias, altas } con { kmh, desde } | null
 *   azimut: rumbo en que se pone el sol; horas: las que faltan (0 si ya pasó)
 */
export function describirEvolucion({ serie, desde, hasta, vientos, azimut, horas }) {
  const frases = [];
  if (!serie || serie.length < 2) return frases;
  const cerca = (t) => serie.reduce((a, b) => (Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a));
  const a = cerca(desde);
  const b = cerca(hasta);

  for (const [quien, de] of [['Sobre ti', (p) => p.local], ['Hacia el atardecer', (p) => p.horizonte]]) {
    if (a.t >= b.t || !de(a) || !de(b)) continue;
    const cambios = Object.keys(NOMBRE_CAPA)
      .map((c) => ({ c, antes: de(a)[c], luego: de(b)[c] }))
      .filter((x) => Math.abs(x.luego - x.antes) >= 15)
      .sort((x, y) => Math.abs(y.luego - y.antes) - Math.abs(x.luego - x.antes));
    if (cambios.length === 0) {
      frases.push(`${quien}, las nubes se mantienen parecidas hasta el atardecer.`);
    } else {
      const partes = cambios
        .slice(0, 2)
        .map((x) => `las ${NOMBRE_CAPA[x.c]} ${x.luego > x.antes ? 'suben' : 'bajan'} de ${Math.round(x.antes)} % a ${Math.round(x.luego)} %`);
      frases.push(`${quien}, ${partes.join(' y ')}.`);
    }
  }

  // Movimiento: la capa que más pesa al atardecer y tiene viento medido.
  const alFinal = b.local;
  if (vientos && alFinal) {
    const capa = Object.keys(NOMBRE_CAPA)
      .filter((c) => vientos[c] && alFinal[c] >= 15)
      .sort((x, y) => alFinal[y] - alFinal[x])[0];
    if (capa) {
      const v = vientos[capa];
      const origen = nombreRumbo(v.desde).nombre;
      if (v.kmh < 5) {
        frases.push(`Las nubes ${NOMBRE_CAPA[capa]} casi no se mueven (${Math.round(v.kmh)} km/h)${horas > 0.5 ? ': lo que hay ahora es más o menos lo que habrá, salvo que crezcan o se deshagan en el sitio' : ''}.`);
      } else {
        let frase = `Las nubes ${NOMBRE_CAPA[capa]} vienen del ${origen} a ${Math.round(v.kmh)} km/h`;
        if (horas > 0.5) frase += `: las que tendrás encima al atardecer están ahora a unos ${Math.round((v.kmh * horas) / 5) * 5} km hacia el ${origen}`;
        if (typeof azimut === 'number') {
          const dif = diferenciaAngular(v.desde, azimut);
          if (dif <= 45) frase += '. Llegan desde donde se pone el sol, así que lo que ves en ese horizonte es lo que viene';
          else if (dif >= 135) frase += '. Se van hacia donde se pone el sol';
        }
        frases.push(`${frase}.`);
      }
    }
  }
  return frases;
}
