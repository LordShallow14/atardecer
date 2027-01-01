// Gráfico de la silueta de las montañas hacia el atardecer y el camino del sol.

import { horizonteEn } from './relieve.js';
import { nombreRumbo } from './sol.js';

const ANCHO = 340;
const ALTO = 168;
const X0 = 26;
const X1 = ANCHO - 8;
const Y0 = 14;
const Y1 = ALTO - 24;
const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/**
 * perfil: silueta del horizonte. camino: [{ t, azimut, altura }] con la altura
 * aparente del sol. centro: azimut al centro del gráfico. puesta: resultado de
 * puestaTerreno (o null). hora: función que da la hora en texto.
 */
export function graficoHorizonte({ perfil, camino, centro, puesta = null, hora, mitad = 35 }) {
  const desde = centro - mitad;
  const hasta = centro + mitad;
  let tope = 10;
  for (let az = desde; az <= hasta; az += perfil.paso) tope = Math.max(tope, horizonteEn(perfil, az).angulo + 3);
  for (const p of camino) if (p.azimut >= desde && p.azimut <= hasta) tope = Math.max(tope, Math.min(p.altura, 24));
  tope = Math.min(32, Math.ceil(tope / 5) * 5);
  const piso = -2;

  const x = (az) => X0 + ((az - desde) / (hasta - desde)) * (X1 - X0);
  const y = (alt) => Y1 - ((Math.max(piso, Math.min(tope, alt)) - piso) / (tope - piso)) * (Y1 - Y0);

  // silueta
  const puntos = [];
  for (let az = desde; az <= hasta + 1e-6; az += perfil.paso) puntos.push(`${x(az).toFixed(1)},${y(horizonteEn(perfil, az).angulo).toFixed(1)}`);
  const silueta = `M${X0},${Y1} L${puntos.join(' L')} L${X1},${Y1} Z`;
  const cresta = `M${puntos.join(' L')}`;

  // ejes
  const ejes = [];
  for (let a = 0; a <= tope; a += 5) {
    ejes.push(`<line class="g-rejilla" x1="${X0}" x2="${X1}" y1="${y(a).toFixed(1)}" y2="${y(a).toFixed(1)}"/><text class="g-eje" x="${X0 - 5}" y="${(y(a) + 3.5).toFixed(1)}" text-anchor="end">${a}°</text>`);
  }
  const primero = Math.ceil(desde / 22.5) * 22.5;
  for (let az = primero; az <= hasta; az += 22.5) {
    ejes.push(`<text class="g-eje" x="${x(az).toFixed(1)}" y="${Y1 + 15}" text-anchor="middle">${nombreRumbo(az).sigla} ${Math.round(((az % 360) + 360) % 360)}°</text>`);
  }

  // camino del sol: solo lo que cae dentro del gráfico
  const dentro = camino.filter((p) => p.azimut >= desde && p.azimut <= hasta && p.altura <= tope + 2 && p.altura >= piso - 1);
  const linea = dentro.length > 1 ? `<path class="h-sol" d="M${dentro.map((p) => `${x(p.azimut).toFixed(1)},${y(p.altura).toFixed(1)}`).join(' L')}"/>` : '';
  const marcas = dentro
    .filter((p) => p.marca && p.altura > horizonteEn(perfil, p.azimut).angulo + 0.6)
    .map((p) => {
      const px = x(p.azimut);
      const py = y(p.altura);
      return `<circle class="h-tic" cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="2"/><text class="g-eje" x="${(px + 5).toFixed(1)}" y="${(py + 3.5).toFixed(1)}">${esc(hora(p.t))}</text>`;
    })
    .join('');

  let cruce = '';
  if (puesta && puesta.momento && puesta.azimut >= desde && puesta.azimut <= hasta) {
    const px = x(puesta.azimut);
    const py = y(puesta.alturaHorizonte);
    const alFinal = px > (X0 + X1) / 2;
    cruce = `<circle class="h-cruce" cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="4"/>
      <text class="h-cruce-texto" x="${(px + (alFinal ? -8 : 8)).toFixed(1)}" y="${(py - 8).toFixed(1)}" text-anchor="${alFinal ? 'end' : 'start'}">se esconde ${esc(hora(puesta.momento.valueOf()))}</text>`;
  }

  return `<figure class="grafico h-grafico">
    <div class="g-caja"><svg viewBox="0 0 ${ANCHO} ${ALTO}" role="img" aria-label="Silueta de las montañas hacia el atardecer y camino del sol">
      ${ejes.join('')}
      ${linea}
      <path class="h-relieve" d="${silueta}"/>
      <path class="h-cresta" d="${cresta}"/>
      ${marcas}${cruce}
    </svg></div>
  </figure>`;
}
