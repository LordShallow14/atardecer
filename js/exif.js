// Lector mínimo de EXIF para JPEG: ubicación, fecha y hora, y dirección de la cámara.
// No depende de nada. Si la foto no trae EXIF (WhatsApp y otras apps lo borran),
// devuelve null y la app usa otras fuentes.

const TAMANO = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };

/** Lee el EXIF de un ArrayBuffer o Uint8Array. Devuelve null si no hay nada útil. */
export function leerExif(datos) {
  try {
    const vista =
      datos instanceof ArrayBuffer
        ? new DataView(datos)
        : new DataView(datos.buffer, datos.byteOffset, datos.byteLength);
    const tiff = buscarTiff(vista);
    return tiff ? interpretar(vista, tiff.inicio, tiff.fin) : null;
  } catch {
    return null;
  }
}

function buscarTiff(v) {
  if (v.byteLength < 4 || v.getUint16(0) !== 0xffd8) return null;
  let p = 2;
  while (p + 4 <= v.byteLength) {
    if (v.getUint8(p) !== 0xff) return null;
    const marca = v.getUint8(p + 1);
    if (marca === 0xda || marca === 0xd9) return null; // empieza la imagen: ya no hay cabeceras
    const largo = v.getUint16(p + 2);
    if (marca === 0xe1 && largo >= 8 && p + 10 <= v.byteLength && v.getUint32(p + 4) === 0x45786966 && v.getUint16(p + 8) === 0) {
      return { inicio: p + 10, fin: Math.min(v.byteLength, p + 2 + largo) };
    }
    p += 2 + largo;
  }
  return null;
}

function leerIfd(v, base, pos, le, fin) {
  const campos = new Map();
  if (pos + 2 > fin) return campos;
  const cantidad = v.getUint16(pos, le);
  for (let i = 0; i < cantidad; i++) {
    const e = pos + 2 + i * 12;
    if (e + 12 > fin) break;
    const etiqueta = v.getUint16(e, le);
    const tipo = v.getUint16(e + 2, le);
    const n = v.getUint32(e + 4, le);
    const tam = TAMANO[tipo];
    if (!tam) continue;
    const total = tam * n;
    const dir = total <= 4 ? e + 8 : base + v.getUint32(e + 8, le);
    if (dir < 0 || dir + total > fin) continue;
    campos.set(etiqueta, leerValor(v, dir, tipo, n, le));
  }
  return campos;
}

function leerValor(v, dir, tipo, n, le) {
  if (tipo === 2) {
    let texto = '';
    for (let i = 0; i < n; i++) {
      const c = v.getUint8(dir + i);
      if (c === 0) break;
      texto += String.fromCharCode(c);
    }
    return texto.trim();
  }
  const valores = [];
  for (let i = 0; i < n; i++) {
    const d = dir + i * TAMANO[tipo];
    if (tipo === 1 || tipo === 7) valores.push(v.getUint8(d));
    else if (tipo === 3) valores.push(v.getUint16(d, le));
    else if (tipo === 4) valores.push(v.getUint32(d, le));
    else if (tipo === 9) valores.push(v.getInt32(d, le));
    else if (tipo === 5) valores.push(v.getUint32(d, le) / (v.getUint32(d + 4, le) || 1));
    else if (tipo === 10) valores.push(v.getInt32(d, le) / (v.getInt32(d + 4, le) || 1));
  }
  return valores;
}

function aGrados(valores, ref, negativos) {
  if (!Array.isArray(valores) || valores.length < 3) return null;
  const g = valores[0] + valores[1] / 60 + valores[2] / 3600;
  if (!Number.isFinite(g)) return null;
  return negativos.includes(String(ref || '').toUpperCase()) ? -g : g;
}

function partirFecha(texto) {
  const m = /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(texto || '');
  if (!m || m[1] === '0000') return null;
  return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}`;
}

function interpretar(v, inicio, fin) {
  const orden = v.getUint16(inicio);
  if (orden !== 0x4949 && orden !== 0x4d4d) return null;
  const le = orden === 0x4949;
  if (v.getUint16(inicio + 2, le) !== 42) return null;

  const ifd0 = leerIfd(v, inicio, inicio + v.getUint32(inicio + 4, le), le, fin);
  const dirExif = ifd0.get(0x8769);
  const dirGps = ifd0.get(0x8825);
  const exif = dirExif ? leerIfd(v, inicio, inicio + dirExif[0], le, fin) : new Map();
  const gps = dirGps ? leerIfd(v, inicio, inicio + dirGps[0], le, fin) : new Map();

  // Ubicación.
  let lat = aGrados(gps.get(2), gps.get(1), ['S']);
  let lon = aGrados(gps.get(4), gps.get(3), ['W', 'O']);
  const valida = lat !== null && lon !== null && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0);
  if (!valida) lat = lon = null;

  // Fecha y hora.
  const fechaLocal = partirFecha(exif.get(0x9003)) || partirFecha(exif.get(0x9004)) || partirFecha(ifd0.get(0x0132));
  const desfase = /^[+-]\d{2}:\d{2}$/.test(exif.get(0x9011) || '') ? exif.get(0x9011) : null;
  let instante = null;
  let origenHora = null;
  if (fechaLocal && desfase) {
    instante = new Date(`${fechaLocal}${desfase}`);
    origenHora = 'exif_con_zona';
  }
  if (!instante || Number.isNaN(instante.valueOf())) {
    instante = null;
    const dia = /^(\d{4}):(\d{2}):(\d{2})$/.exec(gps.get(0x1d) || '');
    const hora = gps.get(7);
    if (dia && Array.isArray(hora) && hora.length >= 3) {
      const utc = new Date(Date.UTC(+dia[1], +dia[2] - 1, +dia[3], hora[0], hora[1], Math.floor(hora[2])));
      // La hora GPS a veces queda vieja; solo se usa si cuadra con la de la cámara.
      const camara = fechaLocal ? new Date(`${fechaLocal}Z`) : null;
      const cuadra = !camara || Math.abs(utc - camara) <= 15 * 3600000;
      if (!Number.isNaN(utc.valueOf()) && cuadra) {
        instante = utc;
        origenHora = 'gps';
      }
    }
  }
  if (!instante && fechaLocal) {
    const local = new Date(fechaLocal); // se toma como hora local del dispositivo
    if (!Number.isNaN(local.valueOf())) {
      instante = local;
      origenHora = 'exif_sin_zona';
    }
  }

  // Dirección de la cámara.
  const rumbo = gps.get(0x11);
  let direccion = Array.isArray(rumbo) && Number.isFinite(rumbo[0]) ? ((rumbo[0] % 360) + 360) % 360 : null;
  if (direccion !== null && gps.get(0x11).length === 0) direccion = null;

  if (lat === null && !instante && direccion === null) return null;
  return { lat, lon, fechaLocal, desfase, instante, origenHora, direccion };
}
