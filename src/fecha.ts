// Utilidades de fechas de publicación. Funciones puras (sin red ni reloj global):
// "ahora" se inyecta para poder probarlas con una fecha fija.
//
// Las fechas se manejan como texto ISO "YYYY-MM-DD" en hora LOCAL del usuario
// (los portales muestran "hace 2 días" según el día calendario de Chile).

const MS_DIA = 24 * 60 * 60 * 1000;

function dos(n: number): string {
  return String(n).padStart(2, '0');
}

// Date → "YYYY-MM-DD" usando el día calendario local.
function aISO(d: Date): string {
  return `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}`;
}

// Día calendario local de `ahora` como "YYYY-MM-DD".
export function hoyISO(ahora: Date = new Date()): string {
  return aISO(ahora);
}

// Arma "YYYY-MM-DD" validando que la fecha exista (rechaza 31-02, mes 13, etc.).
function armarISO(anio: number, mes: number, dia: number): string | undefined {
  const d = new Date(anio, mes - 1, dia);
  if (d.getFullYear() !== anio || d.getMonth() !== mes - 1 || d.getDate() !== dia) return undefined;
  return aISO(d);
}

// Fecha ISO de hace `dias` días contados desde `ahora`.
function restarDias(ahora: Date, dias: number): string {
  const d = new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate() - dias);
  return aISO(d);
}

// Minúsculas, sin tildes y con espacios colapsados.
function limpiar(texto: string): string {
  return texto
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// Textos relativos en español: "Hoy", "Ayer", "Hace 3 días", "Hace 2 horas",
// "Publicada ayer", "Actualizado hace 4 días", "Más de 30 días".
// "Más de N días" no da fecha exacta: se toma N+1 días (cota mínima de antigüedad).
export function parseFechaRelativa(texto: string, ahora: Date = new Date()): string | undefined {
  const t = limpiar(texto ?? '');
  if (!t) return undefined;

  const mas = t.match(/mas de (\d+) dias?/);
  if (mas) return restarDias(ahora, Number(mas[1]) + 1);

  if (/\bayer\b/.test(t)) return restarDias(ahora, 1);
  if (/\bhoy\b/.test(t)) return restarDias(ahora, 0);

  // Horas y minutos pueden cruzar la medianoche ("hace 20 horas" a mediodía = ayer).
  // "hace un día / una hora" se escribe con palabra en vez de número: cuenta como 1.
  const n = t.replace(/\bhace (un|una) /, 'hace 1 ');
  const horas = n.match(/hace (\d+) (hora|horas|h)\b/);
  if (horas) return aISO(new Date(ahora.getTime() - Number(horas[1]) * 60 * 60 * 1000));
  const minutos = n.match(/hace (\d+) (minuto|minutos|min)\b/);
  if (minutos) return aISO(new Date(ahora.getTime() - Number(minutos[1]) * 60 * 1000));

  const dias = n.match(/hace (\d+) dias?/);
  if (dias) return restarDias(ahora, Number(dias[1]));
  const semanas = n.match(/hace (\d+) semanas?/);
  if (semanas) return restarDias(ahora, Number(semanas[1]) * 7);
  const meses = n.match(/hace (\d+) mes(es)?\b/);
  if (meses) return restarDias(ahora, Number(meses[1]) * 30);

  return undefined;
}

// "2026-12-20" → "2026-12-20". Con hora y zona ("...T02:00:00Z", "...-03:00") se convierte
// al día calendario LOCAL del usuario (2026-12-21T02:00:00Z en Chile = 2026-12-20).
// Con hora pero sin zona se asume que ya es local y se toma solo la fecha.
export function parseFechaISO(texto?: string | null): string | undefined {
  const t = (texto ?? '').trim();
  const m = t.match(/^(\d{4})-(\d{2})-(\d{2})(?:$|[T\s])/);
  if (!m) return undefined;
  const dia = armarISO(Number(m[1]), Number(m[2]), Number(m[3]));
  if (!dia) return undefined;
  if (/(?:\d|\s)(Z|[+-]\d{2}(?::?\d{2})?)$/i.test(t) && /[T\s]\d{2}:/.test(t)) {
    const d = new Date(t.replace(/^(\d{4}-\d{2}-\d{2})\s+/, '$1T'));
    if (!Number.isNaN(d.getTime())) return aISO(d);
  }
  return dia;
}

// Segundos desde 1970 (formato de GetOnBoard) → fecha ISO.
export function fechaDesdeUnix(segundos?: number | null): string | undefined {
  if (typeof segundos !== 'number' || !Number.isFinite(segundos) || segundos <= 0) return undefined;
  return aISO(new Date(segundos * 1000));
}

// "05-12-2026" o "5/12/2026" (día primero, como se usa en Chile) → fecha ISO.
export function parseFechaDMY(texto?: string | null): string | undefined {
  const m = (texto ?? '').trim().match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (!m) return undefined;
  return armarISO(Number(m[3]), Number(m[2]), Number(m[1]));
}

const MESES = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
];

// "30 de Diciembre de 2026" (formato de ChileTrabajos) → fecha ISO.
export function parseFechaLarga(texto?: string | null): string | undefined {
  const m = limpiar(texto ?? '').match(/^(\d{1,2}) de ([a-z]+) de (\d{4})$/);
  if (!m) return undefined;
  const mes = MESES.indexOf(m[2]) + 1;
  return mes ? armarISO(Number(m[3]), mes, Number(m[1])) : undefined;
}

// Prueba todos los formatos de texto conocidos.
export function parseFecha(texto?: string | null, ahora: Date = new Date()): string | undefined {
  if (!texto) return undefined;
  return parseFechaISO(texto) ?? parseFechaDMY(texto) ?? parseFechaLarga(texto) ?? parseFechaRelativa(texto, ahora);
}

// Mapea el texto de fecha de una tarjeta a los campos de OfertaCruda.
// `aproximada` marca la fecha como estimación (Laborum); solo se marca si hay fecha.
// Sin fecha interpretable devuelve {} (la oferta queda con fecha desconocida).
export function fechaOferta(
  texto?: string | null,
  aproximada = false,
  ahora: Date = new Date()
): { publicada_en?: string; fecha_aproximada?: boolean } {
  const publicada_en = parseFecha(texto, ahora);
  if (!publicada_en) return {};
  return aproximada ? { publicada_en, fecha_aproximada: true } : { publicada_en };
}

// Días calendario transcurridos desde la fecha ISO hasta `ahora` (mínimo 0).
export function diasDesde(iso: string, ahora: Date = new Date()): number {
  const [a, m, d] = iso.split('-').map(Number);
  const antes = new Date(a, m - 1, d).getTime();
  const hoy = new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate()).getTime();
  return Math.max(0, Math.round((hoy - antes) / MS_DIA));
}

// Para portales con filtros fijos (1, 3, 7, 15, 30 días...): el tramo MÁS CHICO
// que cubre `dias`. Si `dias` supera el mayor tramo (o no hay), no hay tramo
// y no se debe pedir filtro en la URL.
export function elegirTramo<T extends number>(dias: number | undefined, tramos: T[]): T | undefined {
  if (dias === undefined) return undefined;
  return [...tramos].sort((a, b) => a - b).find((t) => t >= dias);
}
