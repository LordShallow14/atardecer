// Escena 3D: el globo, el relieve visto desde los ojos del observador y la
// vista desde arriba. Un solo lienzo WebGL; se pinta solo cuando algo cambia.

import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.min.js';
import { dePixelMundo, aPixelMundo, aLocal, R_EFECTIVO } from './relieve.js';

const RAD = Math.PI / 180;
const FONDO = '#0e0f10';
const ACENTO = '#e0a04a';
const TIERRA_URL = 'https://cdn.jsdelivr.net/npm/world-atlas@2/land-110m.json';
const KM_HORIZONTE = [0, 50, 100, 200, 300];
const CAPAS = ['bajas', 'medias', 'altas'];

const limitar = (x, a, b) => Math.min(b, Math.max(a, x));
const suave = (a, b, x) => {
  const t = limitar((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const mezcla = (a, b, t) => a + (b - a) * t;
const facil = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

/** Dirección en el globo (y hacia el polo norte). */
const enGlobo = (lat, lon) =>
  new THREE.Vector3(Math.cos(lat * RAD) * Math.cos(lon * RAD), Math.sin(lat * RAD), -Math.cos(lat * RAD) * Math.sin(lon * RAD));

/** Dirección local: azimut desde el norte, altura sobre el horizonte. x = este, y = arriba, z = sur. */
const enLocal = (azimut, altura) =>
  new THREE.Vector3(Math.sin(azimut * RAD) * Math.cos(altura * RAD), Math.sin(altura * RAD), -Math.cos(azimut * RAD) * Math.cos(altura * RAD));

// ---------- Ruido: el mismo en JS (para los cuantiles) y en el sombreador ----------

const frac = (x) => x - Math.floor(x);
const azar = (x, y) => frac(Math.sin(x * 127.1 + y * 311.7) * 43758.5453123);
function ruido(x, y) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  return mezcla(mezcla(azar(ix, iy), azar(ix + 1, iy), ux), mezcla(azar(ix, iy + 1), azar(ix + 1, iy + 1), ux), uy);
}
function fbm(x, y) {
  let a = 0.5;
  let s = 0;
  for (let i = 0; i < 5; i++) {
    s += a * ruido(x, y);
    x = x * 2.03 + 17.1;
    y = y * 2.03 + 9.2;
    a *= 0.5;
  }
  return s / 0.96875;
}
let cuantiles = null;
/** Umbral del ruido que deja cubierta la fracción `cobertura` del cielo. */
function umbralDe(cobertura) {
  if (!cuantiles) {
    const n = 24000;
    cuantiles = new Float32Array(n);
    let semilla = 12345;
    const al = () => ((semilla = (semilla * 1664525 + 1013904223) >>> 0) / 4294967296);
    for (let i = 0; i < n; i++) cuantiles[i] = fbm(al() * 300, al() * 300);
    cuantiles.sort();
  }
  const c = limitar(cobertura, 0, 1);
  if (c <= 0.005) return 1.2;
  if (c >= 0.995) return -0.2;
  return cuantiles[Math.round((1 - c) * (cuantiles.length - 1))];
}

// ---------- Sombreadores ----------

const GLSL_RUIDO = /* glsl */ `
float azar(vec2 p){ return fract(sin(p.x*127.1 + p.y*311.7) * 43758.5453123); }
float ruido(vec2 p){
  vec2 i = floor(p); vec2 f = fract(p); vec2 u = f*f*(3.0-2.0*f);
  return mix(mix(azar(i), azar(i+vec2(1.,0.)), u.x), mix(azar(i+vec2(0.,1.)), azar(i+vec2(1.,1.)), u.x), u.y);
}
float fbm(vec2 p){
  float a = 0.5; float s = 0.0;
  for (int i = 0; i < 5; i++){ s += a*ruido(p); p = p*2.03 + vec2(17.1, 9.2); a *= 0.5; }
  return s/0.96875;
}`;

// Color del cielo sin nubes. Lo usan el cielo y la bruma del terreno.
const GLSL_CIELO = /* glsl */ `
uniform vec3 uSol;
uniform float uLuz;
uniform float uAire;
vec3 tonoSol(float s){ return mix(vec3(1.0, 0.40, 0.20), vec3(1.0, 0.66, 0.34), smoothstep(-0.06, 0.12, s)); }
vec3 cieloBase(vec3 d){
  float s = uSol.y;
  float h = max(d.y, 0.0);
  float dia = smoothstep(-0.12, 0.14, s);
  float ocaso = exp(-pow(s/0.17, 2.0));
  vec3 cenit = mix(vec3(0.030, 0.038, 0.070), vec3(0.17, 0.33, 0.58), dia);
  vec3 bajo = mix(vec3(0.075, 0.085, 0.125), vec3(0.58, 0.69, 0.79), dia);
  float grad = pow(1.0 - h, 3.5);
  vec3 col = mix(cenit, bajo, grad);
  vec2 ds = normalize(uSol.xz + vec2(1e-5));
  vec2 dd = normalize(d.xz + vec2(1e-5));
  float lado = pow(max(dot(dd, ds)*0.5 + 0.5, 0.0), 3.0);
  float riqueza = 0.30 + 0.70*uLuz;
  vec3 calido = tonoSol(s);
  col = mix(col, calido, clamp(ocaso*lado*pow(1.0 - h, 5.0)*1.05*riqueza, 0.0, 1.0));
  // arco rosado frente al sol, cuando ya bajó
  col = mix(col, vec3(0.52, 0.40, 0.46), ocaso*(1.0 - lado)*pow(1.0 - h, 9.0)*0.35*riqueza*smoothstep(0.05, -0.03, s));
  float cs = max(dot(normalize(d), uSol), 0.0);
  float visible = smoothstep(-0.10, 0.02, s);
  col += calido*(pow(cs, 260.0)*0.50 + pow(cs, 40.0)*0.30 + pow(cs, 8.0)*0.14)*visible*(0.45 + 0.55*riqueza);
  // aire sucio o húmedo: el horizonte se lava hacia un gris claro
  float gris = dot(col, vec3(0.30, 0.55, 0.15));
  col = mix(col, vec3(gris)*1.08 + 0.03, (1.0 - uAire)*grad*0.65);
  if (d.y < 0.0) col = mix(col, bajo*0.45, smoothstep(0.0, -0.12, d.y));
  return col;
}`;

const CIELO_VERT = /* glsl */ `
varying vec3 vDir;
void main(){
  vDir = position;
  vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
  gl_Position = p.xyww;
}`;

const CIELO_FRAG = /* glsl */ `
precision highp float;
varying vec3 vDir;
uniform float uUmbral[15];
uniform float uSemilla;
uniform float uRumbo;
uniform float uLluvia;
${GLSL_RUIDO}
${GLSL_CIELO}
const float RT = 6371.0;
float umbral(int cual, float dist){
  float x = dist < 50.0 ? dist/50.0 : dist < 100.0 ? 1.0 + (dist-50.0)/50.0 : dist < 200.0 ? 2.0 + (dist-100.0)/100.0 : 3.0 + min((dist-200.0)/100.0, 1.0);
  int i = int(min(floor(x), 3.0));
  return mix(uUmbral[cual*5 + i], uUmbral[cual*5 + i + 1], x - float(i));
}
// Una capa de nubes: cascarón a cierta altura. Devuelve color y opacidad.
vec4 capa(vec3 d, int indice, float alto, vec2 escala, float blando, float opaca, float alcance, vec3 fondo){
  if (d.y < -0.02) return vec4(0.0);
  float b = RT*d.y;
  float t = -b + sqrt(b*b + 2.0*RT*alto + alto*alto);
  vec2 p = d.xz*t;
  float dist = length(p);
  vec2 q = p;
  if (indice == 2){ float c = cos(uRumbo); float s = sin(uRumbo); q = vec2(c*p.x - s*p.y, s*p.x + c*p.y); }
  float n = fbm(q/escala + vec2(uSemilla*3.7 + float(indice)*41.0, uSemilla*1.9));
  float u = umbral(indice, dist);
  float dens = smoothstep(u - blando, u + blando, n);
  float lejos = exp(-dist/alcance);
  // luz: el sol alumbra la base de la nube mientras siga sobre el horizonte visto desde allá arriba
  float sEf = uSol.y + sqrt(2.0*alto/RT);
  float encendida = smoothstep(-0.005, 0.05, sEf);
  float dia = smoothstep(0.0, 0.22, uSol.y);
  vec3 luzAlta = mix(mix(vec3(1.0, 0.36, 0.22), vec3(1.0, 0.68, 0.40), smoothstep(0.0, 0.09, sEf)), vec3(0.97, 0.97, 0.96), dia);
  vec2 ds = normalize(uSol.xz + vec2(1e-5));
  vec2 dd = normalize(d.xz + vec2(1e-5));
  float lado = 0.5 + 0.5*max(dot(dd, ds), 0.0);
  float base = mix(0.16, 0.62, dia);
  vec3 sombra = mix(vec3(base*0.92, base*0.96, base*1.06), fondo, 0.25);
  float alumbra = encendida*mix(uLuz*lado, 0.85, dia);
  vec3 col = mix(sombra, luzAlta, clamp(alumbra, 0.0, 1.0));
  col *= mix(1.0, 0.74, smoothstep(u, u + 0.22, n)*(indice == 2 ? 0.3 : 1.0));
  col = mix(fondo, col, 0.35 + 0.65*lejos);
  return vec4(col, dens*opaca*(0.25 + 0.75*lejos));
}
void main(){
  vec3 d = normalize(vDir);
  vec3 col = cieloBase(d);
  // disco del sol
  float ang = acos(clamp(dot(d, uSol), -1.0, 1.0));
  float disco = 1.0 - smoothstep(0.0082, 0.0096, ang);
  col = mix(col, mix(vec3(1.0, 0.55, 0.30), vec3(1.0, 0.95, 0.84), smoothstep(0.0, 0.20, uSol.y)), disco);
  vec3 fondo = cieloBase(normalize(vec3(d.x, 0.03, d.z)));
  vec4 c;
  c = capa(d, 2, 10.0, vec2(26.0, 6.0), 0.10, 0.62, 260.0, fondo); col = mix(col, c.rgb, c.a);
  c = capa(d, 1, 4.5, vec2(6.0, 4.2), 0.05, 0.90, 170.0, fondo);  col = mix(col, c.rgb, c.a);
  c = capa(d, 0, 1.6, vec2(2.8, 2.3), 0.04, 0.97, 110.0, fondo);  col = mix(col, c.rgb, c.a);
  // lluvia: velo gris
  float gris = dot(col, vec3(0.3, 0.55, 0.15));
  col = mix(col, vec3(gris*0.9), uLluvia*0.55);
  gl_FragColor = vec4(col, 1.0);
}`;

const TERRENO_VERT = /* glsl */ `
uniform float uExag;
varying vec3 vPos;
varying vec3 vN;
varying float vAlt;
const float REF = ${R_EFECTIVO.toFixed(1)};
void main(){
  float d2 = position.x*position.x + position.z*position.z;
  vec3 p = vec3(position.x, position.y*uExag - d2/(2.0*REF), position.z);
  vAlt = position.y;
  vPos = p;
  vN = normalize(vec3(normal.x*uExag, normal.y, normal.z*uExag));
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;

const TERRENO_FRAG = /* glsl */ `
precision highp float;
varying vec3 vPos;
varying vec3 vN;
varying float vAlt;
uniform sampler2D uAlturas;
uniform vec2 uCentroUV;
uniform float uKmPorUV;
uniform float uHueco;
uniform float uBorde;
uniform float uLuzSol;
uniform vec3 uColorSol;
uniform vec3 uAmbiente;
uniform float uNiebla;
uniform float uNieblaCielo;
uniform float uCurvas;
uniform float uCurvasLejos;
uniform float uGanancia;
uniform vec3 uFondo;
const float REF = ${R_EFECTIVO.toFixed(1)};
${GLSL_CIELO}
float alturaEn(vec2 xz, out float dentro){
  vec2 uv = uCentroUV + xz/uKmPorUV;
  dentro = step(0.0, uv.x)*step(uv.x, 1.0)*step(0.0, uv.y)*step(uv.y, 1.0);
  return texture2D(uAlturas, uv).r;
}
// ¿Le da el sol a este punto, o lo tapa una montaña? Se recorre el relieve hacia el sol.
float sombra(){
  if (uSol.y <= 0.0 || uLuzSol <= 0.0) return 1.0;
  float plano = length(uSol.xz);
  vec2 dir = uSol.xz/max(plano, 1e-4);
  float pend = uSol.y/max(plano, 1e-4);
  float t = 0.09;
  float s = 1.0;
  for (int i = 0; i < 40; i++){
    float dentro;
    float h = alturaEn(vPos.xz + dir*t, dentro);
    if (dentro < 0.5) break;
    float libre = vAlt + 0.015 + pend*t + t*t/(2.0*REF) - h;
    s = min(s, 0.5 + libre/(0.02*t + 0.01));
    if (s <= 0.0) break;
    t += max(0.11, t*0.13);
  }
  return clamp(s, 0.0, 1.0);
}
void main(){
  float radio = max(abs(vPos.x), abs(vPos.z));
  if (uHueco > 0.0 && radio < uHueco) discard;
  vec3 n = normalize(vN);
  float directa = clamp(dot(n, uSol), 0.0, 1.0)*sombra()*uLuzSol;
  vec3 albedo = mix(vec3(0.27, 0.275, 0.27), vec3(0.40, 0.395, 0.38), smoothstep(0.0, 4.2, vAlt));
  if (vAlt < 0.0005) albedo = vec3(0.085, 0.105, 0.125);
  vec3 col = albedo*(uAmbiente*(0.72 + 0.28*n.y) + uColorSol*directa*2.1)*uGanancia;
  if (uCurvas > 0.0){
    float c = vAlt/0.25;
    float l = 1.0 - smoothstep(0.0, fwidth(c)*1.3, abs(fract(c - 0.5) - 0.5));
    col += l*uCurvas*0.035*step(0.0005, vAlt)*exp(-length(vPos - cameraPosition)*uCurvasLejos);
  }
  float dist = length(vPos - cameraPosition);
  vec3 haciaAlla = normalize(vPos - cameraPosition);
  vec3 bruma = mix(uFondo, cieloBase(normalize(vec3(haciaAlla.x, 0.025, haciaAlla.z))), uNieblaCielo);
  col = mix(col, bruma, 1.0 - exp(-dist*uNiebla));
  col = mix(col, uFondo, smoothstep(uBorde*0.78, uBorde, length(vPos.xz))*(1.0 - uNieblaCielo));
  gl_FragColor = vec4(col, 1.0);
}`;

const GLOBO_VERT = /* glsl */ `
varying vec3 vN;
void main(){ vN = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

const GLOBO_FRAG = /* glsl */ `
precision highp float;
varying vec3 vN;
uniform sampler2D uMapa;
uniform vec3 uSolGlobo;
uniform float uHayMapa;
const float PI = 3.14159265;
void main(){
  vec3 n = normalize(vN);
  float lon = atan(-n.z, n.x);
  float lat = asin(clamp(n.y, -1.0, 1.0));
  float tierra = texture2D(uMapa, vec2(lon/(2.0*PI) + 0.5, lat/PI + 0.5)).r*uHayMapa;
  float luz = dot(n, uSolGlobo);
  float dia = smoothstep(-0.10, 0.14, luz);
  vec3 mar = mix(vec3(0.066, 0.072, 0.078), vec3(0.112, 0.124, 0.136), dia);
  vec3 suelo = mix(vec3(0.150, 0.155, 0.158), vec3(0.420, 0.418, 0.405), dia);
  vec3 col = mix(mar, suelo, tierra);
  // retícula cada 15 grados
  vec2 g = vec2(lon, lat)*(180.0/PI)/15.0;
  vec2 fg = abs(fract(g - 0.5) - 0.5)/max(fwidth(g), vec2(1e-5));
  float reticula = 1.0 - min(min(fg.x, fg.y), 1.0);
  col += reticula*0.030*smoothstep(0.98, 0.90, abs(n.y));
  // la línea donde ahora mismo se pone o sale el sol
  float linea = 1.0 - smoothstep(0.0, fwidth(luz)*1.4, abs(luz));
  col = mix(col, vec3(0.878, 0.627, 0.290), linea*0.85);
  gl_FragColor = vec4(col, 1.0);
}`;

// ---------- Mapa de tierra del globo ----------

async function cargarTierra() {
  const topo = await (await fetch(TIERRA_URL)).json();
  const { scale, translate } = topo.transform;
  const arcos = topo.arcs.map((arco) => {
    let x = 0;
    let y = 0;
    return arco.map(([dx, dy]) => {
      x += dx;
      y += dy;
      return [x * scale[0] + translate[0], y * scale[1] + translate[1]];
    });
  });
  const ancho = 2048;
  const alto = 1024;
  const lienzo = Object.assign(document.createElement('canvas'), { width: ancho, height: alto });
  const ctx = lienzo.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, ancho, alto);
  ctx.fillStyle = '#fff';
  // Un anillo que cruza el meridiano 180 se desenrolla (si no, deja una raya de lado
  // a lado del mapa) y se dibuja también corrido una vuelta a cada lado.
  const anillo = (indices) => {
    const puntos = [];
    let previo = null;
    let vuelta = 0;
    for (const i of indices) {
      for (const [lon, lat] of i >= 0 ? arcos[i] : arcos[~i].slice().reverse()) {
        if (previo && Math.abs(lat) < 89 && Math.abs(previo[1]) < 89) {
          const salto = lon - previo[0];
          if (salto > 180) vuelta -= 360;
          else if (salto < -180) vuelta += 360;
        }
        previo = [lon, lat];
        puntos.push([lon + vuelta, lat]);
      }
    }
    for (const corrido of [-360, 0, 360]) {
      puntos.forEach(([lon, lat], k) => {
        const x = ((lon + corrido + 180) / 360) * ancho;
        const y = ((90 - lat) / 180) * alto;
        if (k === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.closePath();
    }
  };
  for (const geo of topo.objects.land.geometries) {
    const poligonos = geo.type === 'Polygon' ? [geo.arcs] : geo.arcs;
    for (const poligono of poligonos) {
      ctx.beginPath();
      for (const a of poligono) anillo(a);
      ctx.fill('evenodd');
    }
  }
  const textura = new THREE.CanvasTexture(lienzo);
  textura.minFilter = THREE.LinearFilter;
  textura.magFilter = THREE.LinearFilter;
  textura.generateMipmaps = false;
  textura.wrapS = THREE.RepeatWrapping;
  return textura;
}

// ---------- Escena ----------

export function crearEscena(lienzo, { alPintar = () => {}, alFallar = () => {} } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas: lienzo, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(FONDO, 1);
  lienzo.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    alFallar();
  });

  const e = {
    vista: 'globo',
    ancho: 1,
    alto: 1,
    globo: { lat: 10, lon: -60, dist: 4.2, sol: new THREE.Vector3(1, 0, 0), lugar: null },
    pov: { rumbo: 250, cabeceo: 12, campo: 58 },
    aire: { rumbo: 250, cabeceo: 48, dist: 70 },
    ojoKm: 0,
    sol: { azimut: 250, altura: 10 },
    hayRelieve: false,
    animacion: null,
    sucio: true,
  };

  // ----- Globo -----
  const escenaGlobo = new THREE.Scene();
  const camGlobo = new THREE.PerspectiveCamera(30, 1, 0.1, 50);
  const uGlobo = { uMapa: { value: null }, uSolGlobo: { value: e.globo.sol }, uHayMapa: { value: 0 } };
  const esfera = new THREE.Mesh(
    new THREE.SphereGeometry(1, 128, 96),
    new THREE.ShaderMaterial({ uniforms: uGlobo, vertexShader: GLOBO_VERT, fragmentShader: GLOBO_FRAG }),
  );
  escenaGlobo.add(esfera);
  const marca = new THREE.Group();
  const punto = new THREE.Mesh(new THREE.CircleGeometry(0.012, 32), new THREE.MeshBasicMaterial({ color: ACENTO }));
  const aro = new THREE.Mesh(
    new THREE.RingGeometry(0.03, 0.0335, 64),
    new THREE.MeshBasicMaterial({ color: ACENTO, transparent: true, opacity: 0.8 }),
  );
  marca.add(punto, aro);
  marca.visible = false;
  escenaGlobo.add(marca);
  cargarTierra()
    .then((t) => {
      uGlobo.uMapa.value = t;
      uGlobo.uHayMapa.value = 1;
      pedir();
    })
    .catch(() => {});

  // ----- Local -----
  const escenaLocal = new THREE.Scene();
  const camLocal = new THREE.PerspectiveCamera(58, 1, 0.001, 3000);
  const solLocal = new THREE.Vector3(0, 0.2, -1).normalize();
  const comunes = { uSol: { value: solLocal }, uLuz: { value: 0.6 }, uAire: { value: 0.8 } };
  const uCielo = {
    ...comunes,
    uUmbral: { value: new Float32Array(15).fill(1.2) },
    uSemilla: { value: 1 },
    uRumbo: { value: 0.4 },
    uLluvia: { value: 0 },
  };
  const cielo = new THREE.Mesh(
    new THREE.SphereGeometry(1, 48, 32),
    new THREE.ShaderMaterial({
      uniforms: uCielo,
      vertexShader: CIELO_VERT,
      fragmentShader: CIELO_FRAG,
      side: THREE.BackSide,
      depthTest: false,
      depthWrite: false,
    }),
  );
  cielo.renderOrder = -10;
  cielo.frustumCulled = false;
  escenaLocal.add(cielo);

  const uTerreno = {
    ...comunes,
    uExag: { value: 1 },
    uAlturas: { value: null },
    uCentroUV: { value: new THREE.Vector2(0.5, 0.5) },
    uKmPorUV: { value: 78 },
    uBorde: { value: 150 },
    uLuzSol: { value: 1 },
    uColorSol: { value: new THREE.Color(1, 0.9, 0.8) },
    uAmbiente: { value: new THREE.Color(0.4, 0.45, 0.5) },
    uNiebla: { value: 0.012 },
    uNieblaCielo: { value: 1 },
    uCurvas: { value: 0 },
    uCurvasLejos: { value: 0 },
    uGanancia: { value: 1 },
    uFondo: { value: new THREE.Color(FONDO) },
  };
  const terreno = new THREE.Group();
  escenaLocal.add(terreno);

  // trayectoria del sol en el cielo (un punto cada diez minutos)
  const trayecto = new THREE.Points(
    new THREE.BufferGeometry(),
    new THREE.PointsMaterial({ color: ACENTO, size: 2.5, sizeAttenuation: false, transparent: true, opacity: 0.75 }),
  );
  const trayectoHoras = new THREE.Points(
    new THREE.BufferGeometry(),
    new THREE.PointsMaterial({ color: ACENTO, size: 5.5, sizeAttenuation: false }),
  );
  trayecto.frustumCulled = false;
  trayectoHoras.frustumCulled = false;
  escenaLocal.add(trayecto, trayectoHoras);

  // vista aérea: dónde estás y el rayo hacia el sol
  const aqui = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), new THREE.MeshBasicMaterial({ color: ACENTO }));
  const rayo = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, -1)]),
    new THREE.LineBasicMaterial({ color: ACENTO }),
  );
  const rayoSuelo = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, -1)]),
    new THREE.LineBasicMaterial({ color: ACENTO, transparent: true, opacity: 0.35, depthTest: false }),
  );
  rayo.frustumCulled = false;
  rayoSuelo.frustumCulled = false;
  escenaLocal.add(aqui, rayo, rayoSuelo);

  function pedir() {
    e.sucio = true;
  }

  // ----- Relieve -----
  function ponerRelieve(relieve) {
    for (const malla of [...terreno.children]) {
      terreno.remove(malla);
      malla.geometry.dispose();
      malla.material.dispose();
    }
    if (uTerreno.uAlturas.value) uTerreno.uAlturas.value.dispose();
    e.hayRelieve = Boolean(relieve);
    if (!relieve) return pedir();

    const { origen, niveles } = relieve;
    const N = 257;
    niveles.forEach((nivel, k) => {
      const pos = new Float32Array(N * N * 3);
      for (let f = 0; f < N; f++) {
        const fy = Math.round((f * (nivel.lado - 1)) / (N - 1));
        for (let c = 0; c < N; c++) {
          const cx = Math.round((c * (nivel.lado - 1)) / (N - 1));
          const g = dePixelMundo(nivel.x0 + cx + 0.5, nivel.y0 + fy + 0.5, nivel.z);
          const l = aLocal(g.lat, g.lon, origen);
          const i = (f * N + c) * 3;
          pos[i] = l.este;
          pos[i + 1] = nivel.datos[fy * nivel.lado + cx] / 1000;
          pos[i + 2] = -l.norte;
        }
      }
      const indices = new Uint32Array((N - 1) * (N - 1) * 6);
      let p = 0;
      for (let f = 0; f < N - 1; f++) {
        for (let c = 0; c < N - 1; c++) {
          const a = f * N + c;
          indices.set([a, a + N, a + 1, a + 1, a + N, a + N + 1], p);
          p += 6;
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setIndex(new THREE.BufferAttribute(indices, 1));
      geo.computeVertexNormals();
      const material = new THREE.ShaderMaterial({
        uniforms: { ...uTerreno, uHueco: { value: k === 0 ? 0 : niveles[k - 1].mitadKm * 0.965 } },
        vertexShader: TERRENO_VERT,
        fragmentShader: TERRENO_FRAG,
      });
      const malla = new THREE.Mesh(geo, material);
      malla.frustumCulled = false;
      terreno.add(malla);
    });

    // alturas del nivel medio, para las sombras de las montañas
    const medio = niveles[Math.min(1, niveles.length - 1)];
    const medias = new Uint16Array(medio.lado * medio.lado);
    for (let i = 0; i < medias.length; i++) medias[i] = THREE.DataUtils.toHalfFloat(medio.datos[i] / 1000);
    const textura = new THREE.DataTexture(medias, medio.lado, medio.lado, THREE.RedFormat, THREE.HalfFloatType);
    textura.minFilter = THREE.LinearFilter;
    textura.magFilter = THREE.LinearFilter;
    textura.needsUpdate = true;
    uTerreno.uAlturas.value = textura;
    const centro = aPixelMundo(origen.lat, origen.lon, medio.z);
    uTerreno.uCentroUV.value.set((centro.x - medio.x0) / medio.lado, (centro.y - medio.y0) / medio.lado);
    uTerreno.uKmPorUV.value = medio.lado * medio.kmPorPx;
    uTerreno.uBorde.value = niveles[niveles.length - 1].mitadKm;
    e.ojoKm = relieve.alturaOjos / 1000;
    e.aire.dist = 70;
    pedir();
  }

  // ----- Sol y cielo -----
  function ponerSol({ azimut, altura, subsolar }) {
    e.sol = { azimut, altura };
    solLocal.copy(enLocal(azimut, altura));
    if (subsolar) e.globo.sol.copy(enGlobo(subsolar.lat, subsolar.lon));
    const s = Math.sin(altura * RAD);
    const dia = suave(-0.12, 0.14, s);
    uTerreno.uColorSol.value.setRGB(1, mezcla(0.55, 0.95, suave(0, 0.35, s)), mezcla(0.3, 0.86, suave(0, 0.35, s)));
    uTerreno.uAmbiente.value.setRGB(mezcla(0.075, 0.42, dia), mezcla(0.085, 0.46, dia), mezcla(0.12, 0.53, dia));
    // desde arriba las nubes no se dibujan: la sombra de las montañas se ve entera
    uTerreno.uLuzSol.value = suave(-0.6, 5, altura) * (e.vista === 'arriba' ? 1 : e.atenuacion);
    pedir();
  }
  e.atenuacion = 1;

  function ponerTrayecto(puntos) {
    const r = 1500;
    const todos = [];
    const horas = [];
    for (const p of puntos) {
      const v = enLocal(p.azimut, p.altura).multiplyScalar(r);
      (p.hora ? horas : todos).push(v);
    }
    trayecto.geometry.setFromPoints(todos);
    trayectoHoras.geometry.setFromPoints(horas);
    pedir();
  }

  /** Nubes, luz y aire de un escenario del pronóstico. */
  function ponerCielo({ local, horizonte, luz, aire, rumboHebras, semilla }) {
    const umbrales = uCielo.uUmbral.value;
    CAPAS.forEach((capa, i) => {
      KM_HORIZONTE.forEach((km, j) => {
        let valor = local ? local[capa] : 0;
        if (km > 0 && horizonte && horizonte.length) {
          const cerca = horizonte.reduce((a, b) => (Math.abs(b.km - km) < Math.abs(a.km - km) ? b : a));
          if (typeof cerca[capa] === 'number') valor = cerca[capa];
        }
        umbrales[i * 5 + j] = umbralDe((valor ?? 0) / 100);
      });
    });
    comunes.uLuz.value = limitar(luz ?? 0.6, 0, 1);
    comunes.uAire.value = limitar(aire ?? 0.8, 0, 1);
    uCielo.uSemilla.value = (semilla ?? 1) % 97;
    uCielo.uRumbo.value = ((rumboHebras ?? 25) * RAD) % (2 * Math.PI);
    const lluvia = local && (local.lluviaAhoraMm ?? 0) >= 0.2;
    uCielo.uLluvia.value = lluvia ? 1 : 0;
    const tapa = local ? Math.max(local.bajas ?? 0, (local.medias ?? 0) * 0.8, (local.altas ?? 0) * 0.35) / 100 : 0;
    e.atenuacion = 1 - 0.8 * tapa;
    e.niebla = mezcla(0.03, 0.008, comunes.uAire.value) * (lluvia ? 1.8 : 1);
    uTerreno.uNiebla.value = e.vista === 'arriba' ? 0 : e.niebla;
    ponerSol({ ...e.sol });
  }

  // ----- Cámaras -----
  function distanciaGlobo() {
    const medio = Math.tan((camGlobo.fov * RAD) / 2) * Math.min(1, camGlobo.aspect);
    return 1.16 / Math.sin(Math.atan(medio));
  }

  function colocar() {
    if (e.vista === 'globo') {
      camGlobo.position.copy(enGlobo(e.globo.lat, e.globo.lon).multiplyScalar(e.globo.dist));
      camGlobo.up.set(0, 1, 0);
      camGlobo.lookAt(0, 0, 0);
      if (e.globo.lugar) {
        const n = enGlobo(e.globo.lugar.lat, e.globo.lugar.lon);
        marca.position.copy(n).multiplyScalar(1.002);
        marca.lookAt(n.clone().multiplyScalar(2));
        const k = limitar((e.globo.dist - 1) / 3.2, 0.12, 1.4);
        marca.scale.setScalar(k);
      }
      return;
    }
    const ojoY = e.ojoKm * uTerreno.uExag.value;
    if (e.vista === 'pov') {
      camLocal.fov = e.pov.campo;
      camLocal.near = 0.001;
      camLocal.far = 3000;
      camLocal.position.set(0, ojoY, 0);
      camLocal.up.set(0, 1, 0);
      camLocal.lookAt(enLocal(e.pov.rumbo, e.pov.cabeceo).add(camLocal.position));
    } else {
      camLocal.fov = 36;
      camLocal.near = Math.max(0.05, e.aire.dist * 0.02);
      camLocal.far = 3000;
      const mira = enLocal(e.aire.rumbo, -e.aire.cabeceo);
      camLocal.position.set(0, ojoY, 0).addScaledVector(mira, -e.aire.dist);
      camLocal.up.set(0, 1, 0);
      camLocal.lookAt(0, ojoY, 0);
      aqui.position.set(0, ojoY, 0);
      aqui.scale.setScalar(e.aire.dist * 0.008);
      const lejos = enLocal(e.sol.azimut, Math.max(e.sol.altura, -2)).multiplyScalar(e.aire.dist * 1.6);
      rayo.geometry.setFromPoints([new THREE.Vector3(0, ojoY, 0), lejos.clone().add(new THREE.Vector3(0, ojoY, 0))]);
      rayoSuelo.geometry.setFromPoints([new THREE.Vector3(0, ojoY, 0), lejos.clone().add(new THREE.Vector3(0, ojoY, 0))]);
    }
    camLocal.updateProjectionMatrix();
  }

  function aplicarVista() {
    const pov = e.vista === 'pov';
    cielo.visible = pov;
    trayecto.visible = pov;
    trayectoHoras.visible = pov;
    aqui.visible = rayo.visible = rayoSuelo.visible = e.vista === 'arriba';
    uTerreno.uExag.value = pov ? 1 : 1.6;
    uTerreno.uNieblaCielo.value = pov ? 1 : 0;
    uTerreno.uCurvas.value = pov ? 0.7 : 1;
    uTerreno.uCurvasLejos.value = pov ? 0.06 : 0;
    uTerreno.uGanancia.value = pov ? 1 : 1.55;
    uTerreno.uNiebla.value = pov ? (e.niebla ?? 0.012) : 0;
    if (e.sol) uTerreno.uLuzSol.value = suave(-0.6, 5, e.sol.altura) * (pov ? e.atenuacion : 1);
  }

  function campoPov() {
    const horizontal = 62 * RAD;
    const v = (2 * Math.atan(Math.tan(horizontal / 2) / camLocal.aspect)) / RAD;
    return limitar(v, 36, 68);
  }

  function redimensionar() {
    const caja = lienzo.parentElement.getBoundingClientRect();
    const ancho = Math.max(1, Math.round(caja.width));
    const alto = Math.max(1, Math.round(caja.height));
    if (ancho === e.ancho && alto === e.alto) return;
    e.ancho = ancho;
    e.alto = alto;
    renderer.setSize(ancho, alto, false);
    camGlobo.aspect = camLocal.aspect = ancho / alto;
    camGlobo.updateProjectionMatrix();
    if (!e.zoomPov) e.pov.campo = campoPov();
    if (!e.manual) e.pov.cabeceo = e.pov.campo * 0.27;
    if (!e.zoomGlobo) e.globo.dist = distanciaGlobo();
    pedir();
  }

  // ----- Animaciones -----
  function animar(ms, paso) {
    return new Promise((listo) => {
      const reducido = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (reducido || ms <= 0) {
        paso(1);
        pedir();
        return listo();
      }
      // una animación nueva termina la anterior de golpe, para que nadie se quede esperándola
      if (e.animacion) {
        const previa = e.animacion;
        e.animacion = null;
        previa.paso(1);
        previa.listo();
      }
      e.animacion = { inicio: performance.now(), ms, paso, listo };
    });
  }

  function giroCorto(desde, hasta) {
    return ((((hasta - desde) % 360) + 540) % 360) - 180;
  }

  /** Gira el globo hasta dejar el lugar al frente. */
  function volarA(lat, lon, ms = 1400) {
    e.globo.lugar = { lat, lon };
    marca.visible = true;
    const de = { ...e.globo };
    const dLon = giroCorto(de.lon, lon);
    const latFin = limitar(lat * 0.85, -70, 70);
    const distFin = e.zoomGlobo ? de.dist : distanciaGlobo();
    return animar(ms, (t) => {
      const k = facil(t);
      e.globo.lon = de.lon + dLon * k;
      e.globo.lat = mezcla(de.lat, latFin, k);
      e.globo.dist = mezcla(de.dist, distFin, k);
    });
  }

  async function ponerVista(vista, { animada = true } = {}) {
    if (vista !== 'globo' && !e.hayRelieve) return false;
    if (vista === e.vista) return true;
    const antes = e.vista;
    if (animada && antes === 'globo' && e.globo.lugar) {
      const de = { ...e.globo };
      const dLon = giroCorto(de.lon, e.globo.lugar.lon);
      await animar(900, (t) => {
        const k = facil(t);
        e.globo.lon = de.lon + dLon * k;
        e.globo.lat = mezcla(de.lat, e.globo.lugar.lat, k);
        e.globo.dist = mezcla(de.dist, 1.35, k);
      });
    }
    if (animada) {
      lienzo.style.opacity = '0';
      await new Promise((r) => setTimeout(r, 180));
    }
    e.vista = vista;
    if (vista === 'globo' && !e.zoomGlobo) e.globo.dist = distanciaGlobo();
    aplicarVista();
    pedir();
    lienzo.style.opacity = '1';
    return true;
  }

  // ----- Gestos -----
  const punteros = new Map();
  let pellizco = 0;
  lienzo.addEventListener('pointerdown', (ev) => {
    punteros.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (ev.pointerType === 'mouse') lienzo.setPointerCapture(ev.pointerId);
    if (punteros.size === 2) {
      const [a, b] = [...punteros.values()];
      pellizco = Math.hypot(a.x - b.x, a.y - b.y);
    }
  });
  const soltar = (ev) => {
    punteros.delete(ev.pointerId);
    pellizco = 0;
  };
  lienzo.addEventListener('pointerup', soltar);
  lienzo.addEventListener('pointercancel', soltar);
  lienzo.addEventListener('pointerleave', (ev) => {
    if (ev.pointerType !== 'mouse') soltar(ev);
  });
  function acercar(factor) {
    if (e.vista === 'globo') {
      e.globo.dist = limitar(e.globo.dist * factor, 1.25, 9);
      e.zoomGlobo = true;
    } else if (e.vista === 'pov') {
      e.pov.campo = limitar(e.pov.campo * factor, 14, 75);
      e.zoomPov = true;
    } else {
      e.aire.dist = limitar(e.aire.dist * factor, 6, 420);
    }
    pedir();
  }
  lienzo.addEventListener('pointermove', (ev) => {
    const antes = punteros.get(ev.pointerId);
    if (!antes) return;
    const dx = ev.clientX - antes.x;
    const dy = ev.clientY - antes.y;
    antes.x = ev.clientX;
    antes.y = ev.clientY;
    if (punteros.size === 2) {
      const [a, b] = [...punteros.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pellizco > 0 && d > 0) acercar(pellizco / d);
      pellizco = d;
      return;
    }
    const tactil = ev.pointerType !== 'mouse';
    if (e.vista === 'globo') {
      const k = (e.globo.dist - 0.9) * 0.16;
      e.globo.lon -= dx * k;
      if (!tactil) e.globo.lat = limitar(e.globo.lat + dy * k, -85, 85);
    } else if (e.vista === 'pov') {
      const k = e.pov.campo / e.alto;
      e.pov.rumbo = (((e.pov.rumbo - dx * k) % 360) + 360) % 360;
      if (!tactil) e.pov.cabeceo = limitar(e.pov.cabeceo + dy * k, -25, 70);
      e.manual = true;
    } else {
      e.aire.rumbo = (((e.aire.rumbo - dx * 0.35) % 360) + 360) % 360;
      if (!tactil) e.aire.cabeceo = limitar(e.aire.cabeceo + dy * 0.3, 12, 86);
    }
    pedir();
  });
  lienzo.addEventListener(
    'wheel',
    (ev) => {
      // en una sola columna la rueda mueve la página; solo acerca con Ctrl (pellizco del panel táctil)
      if (!(ev.ctrlKey || window.innerWidth >= 980)) return;
      ev.preventDefault();
      acercar(Math.exp(ev.deltaY * 0.0012));
    },
    { passive: false },
  );

  // ----- Ciclo -----
  let vivo = true;
  function ciclo(ahora) {
    if (!vivo) return;
    requestAnimationFrame(ciclo);
    if (e.animacion) {
      const a = e.animacion;
      const t = limitar((ahora - a.inicio) / a.ms, 0, 1);
      a.paso(t);
      e.sucio = true;
      if (t >= 1) {
        e.animacion = null;
        a.listo();
      }
    }
    if (!e.sucio) return;
    e.sucio = false;
    colocar();
    if (e.vista === 'globo') renderer.render(escenaGlobo, camGlobo);
    else renderer.render(escenaLocal, camLocal);
    alPintar(estado());
  }

  function estado() {
    const campoV = camLocal.fov;
    return {
      vista: e.vista,
      rumbo: e.vista === 'pov' ? e.pov.rumbo : e.aire.rumbo,
      cabeceo: e.vista === 'pov' ? e.pov.cabeceo : -e.aire.cabeceo,
      campoV,
      campoH: (2 * Math.atan(Math.tan((campoV * RAD) / 2) * camLocal.aspect)) / RAD,
      hayRelieve: e.hayRelieve,
    };
  }

  /** Dónde cae en pantalla una dirección del cielo (fracciones 0–1) o null si queda fuera. */
  function proyectar(azimut, altura) {
    if (e.vista !== 'pov') return null;
    const v = enLocal(azimut, altura).multiplyScalar(100).add(camLocal.position).project(camLocal);
    if (v.z > 1 || Math.abs(v.x) > 1.05 || Math.abs(v.y) > 1.05) return null;
    return { x: (v.x + 1) / 2, y: (1 - v.y) / 2 };
  }

  new ResizeObserver(redimensionar).observe(lienzo.parentElement);
  redimensionar();
  aplicarVista();
  requestAnimationFrame(ciclo);

  return {
    ponerRelieve,
    ponerSol,
    ponerTrayecto,
    ponerCielo,
    ponerVista,
    volarA,
    proyectar,
    estado,
    pedir,
    /** Apunta la mirada (vista desde los ojos) y la cámara aérea hacia un rumbo. */
    mirarA(azimut, { forzar = false } = {}) {
      if (!forzar && e.manual) return;
      e.pov.rumbo = azimut;
      e.aire.rumbo = azimut;
      pedir();
    },
    /** La brújula del celular manda sobre la mirada. */
    seguirRumbo(azimut) {
      e.pov.rumbo = azimut;
      pedir();
    },
    soltarMirada() {
      e.manual = false;
    },
    destruir() {
      vivo = false;
      renderer.dispose();
    },
  };
}
