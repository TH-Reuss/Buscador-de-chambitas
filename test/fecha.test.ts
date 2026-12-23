// Zona fija para tests deterministas de conversión a día local (ver abajo).
process.env.TZ = 'America/Santiago';

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  fechaOferta,
  parseFechaRelativa,
  parseFechaISO,
  fechaDesdeUnix,
  parseFechaDMY,
  parseFecha,
  diasDesde,
  elegirTramo,
} from '../src/fecha';

// "Ahora" fijo para que los tests no dependan del reloj: 23-dic-2026, mediodía local.
const AHORA = new Date(2026, 11, 23, 12, 0, 0);

describe('parseFechaRelativa()', () => {
  test('hoy y variantes dan la fecha de hoy', () => {
    assert.equal(parseFechaRelativa('Hoy', AHORA), '2026-12-23');
    assert.equal(parseFechaRelativa('Publicada hoy', AHORA), '2026-12-23');
  });

  test('ayer y variantes dan la fecha de ayer', () => {
    assert.equal(parseFechaRelativa('Ayer', AHORA), '2026-12-22');
    assert.equal(parseFechaRelativa('Publicada ayer', AHORA), '2026-12-22');
  });

  test('"Hace N horas / hora / minutos" cae hoy si no cruza la medianoche', () => {
    assert.equal(parseFechaRelativa('Hace 1 hora', AHORA), '2026-12-23');
    assert.equal(parseFechaRelativa('Hace 5 horas', AHORA), '2026-12-23');
    assert.equal(parseFechaRelativa('Hace 30 minutos', AHORA), '2026-12-23');
  });

  test('"Hace N horas" que cruzan la medianoche caen ayer', () => {
    assert.equal(parseFechaRelativa('Hace 20 horas', AHORA), '2026-12-22');
  });

  test('"Hace N días / día" resta días calendario', () => {
    assert.equal(parseFechaRelativa('Hace 3 días', AHORA), '2026-12-20');
    assert.equal(parseFechaRelativa('hace 1 dia', AHORA), '2026-12-22');
  });

  test('cruza fin de mes y de año', () => {
    assert.equal(parseFechaRelativa('Hace 25 días', AHORA), '2026-11-28');
    assert.equal(parseFechaRelativa('Hace 30 días', AHORA), '2026-11-23');
    assert.equal(parseFechaRelativa('Hace 23 días', new Date(2027, 0, 5, 9)), '2026-12-13');
  });

  test('ignora mayúsculas, tildes y espacios repetidos', () => {
    assert.equal(parseFechaRelativa('  HACE   2   DÍAS ', AHORA), '2026-12-21');
    assert.equal(parseFechaRelativa('Hace  2\n días', AHORA), '2026-12-21');
  });

  test('"Actualizado hace N días" se entiende igual', () => {
    assert.equal(parseFechaRelativa('Actualizado hace 4 días', AHORA), '2026-12-19');
    assert.equal(parseFechaRelativa('Actualizada hoy', AHORA), '2026-12-23');
  });

  test('"más de N días" se toma como N+1 días (cota mínima de antigüedad)', () => {
    assert.equal(parseFechaRelativa('Más de 30 días', AHORA), '2026-11-22');
    assert.equal(parseFechaRelativa('Actualizado hace más de 15 días', AHORA), '2026-12-07');
  });

  test('semanas y meses', () => {
    assert.equal(parseFechaRelativa('Hace 2 semanas', AHORA), '2026-12-09');
    assert.equal(parseFechaRelativa('Hace 1 mes', AHORA), '2026-11-23');
  });

  test('números escritos con palabras ("un", "una")', () => {
    assert.equal(parseFechaRelativa('Hace un día', AHORA), '2026-12-22');
    assert.equal(parseFechaRelativa('hace una hora', AHORA), '2026-12-23');
    assert.equal(parseFechaRelativa('Hace un minuto', AHORA), '2026-12-23');
    assert.equal(parseFechaRelativa('Hace una semana', AHORA), '2026-12-16');
    assert.equal(parseFechaRelativa('Hace un mes', AHORA), '2026-11-23');
    assert.equal(parseFechaRelativa('Actualizado hace un día', AHORA), '2026-12-22');
  });

  test('semanas y meses en plural (1 mes = 30 días, 1 semana = 7 días)', () => {
    assert.equal(parseFechaRelativa('Hace 3 meses', AHORA), '2026-09-24');
    assert.equal(parseFechaRelativa('Hace 1 semana', AHORA), '2026-12-16');
  });

  test('texto no reconocible devuelve undefined', () => {
    assert.equal(parseFechaRelativa('Nuevo', AHORA), undefined);
    assert.equal(parseFechaRelativa('', AHORA), undefined);
    assert.equal(parseFechaRelativa('Jornada completa', AHORA), undefined);
  });
});

describe('fechas absolutas', () => {
  test('parseFechaISO acepta YYYY-MM-DD y fecha-hora ISO', () => {
    assert.equal(parseFechaISO('2026-12-20'), '2026-12-20');
    assert.equal(parseFechaISO('2026-12-20T10:30:00Z'), '2026-12-20');
  });

  // Estos tests fijan TZ=America/Santiago (verano, UTC-3) al inicio de este archivo
  // para no depender de la zona de la máquina: cada archivo corre en su propio proceso.
  test('parseFechaISO con hora y offset/Z da el día calendario LOCAL', () => {
    assert.equal(parseFechaISO('2026-12-21T02:00:00Z'), '2026-12-20');
    assert.equal(parseFechaISO('2026-12-21T02:00:00+00:00'), '2026-12-20');
    assert.equal(parseFechaISO('2026-12-21T00:00:00.000Z'), '2026-12-20');
    assert.equal(parseFechaISO('2026-12-20T23:30:00-03:00'), '2026-12-20');
    assert.equal(parseFechaISO('2026-12-21T03:00:00Z'), '2026-12-21');
    assert.equal(parseFechaISO('2026-12-20T10:30:00'), '2026-12-20'); // sin offset = ya es local
    assert.equal(parseFechaISO('2026-12-21 02:00:00+00:00'), '2026-12-20');
  });

  test('parseFechaISO rechaza basura y fechas imposibles', () => {
    assert.equal(parseFechaISO('20 dic 2026'), undefined);
    assert.equal(parseFechaISO('2026-13-40'), undefined);
    assert.equal(parseFechaISO(''), undefined);
    assert.equal(parseFechaISO(undefined), undefined);
  });

  test('fechaDesdeUnix convierte segundos a fecha ISO', () => {
    const seg = Math.floor(new Date(2026, 11, 20, 15, 0, 0).getTime() / 1000);
    assert.equal(fechaDesdeUnix(seg), '2026-12-20');
  });

  test('fechaDesdeUnix rechaza valores no numéricos', () => {
    assert.equal(fechaDesdeUnix(undefined), undefined);
    assert.equal(fechaDesdeUnix(NaN), undefined);
    assert.equal(fechaDesdeUnix(0), undefined);
  });

  test('parseFechaDMY acepta dd-mm-yyyy y dd/mm/yyyy', () => {
    assert.equal(parseFechaDMY('05-12-2026'), '2026-12-05');
    assert.equal(parseFechaDMY('5/1/2026'), '2026-01-05');
    assert.equal(parseFechaDMY('31-02-2026'), undefined);
    assert.equal(parseFechaDMY('2026-12-05'), undefined);
  });

  test('parseFecha prueba todos los formatos de texto', () => {
    assert.equal(parseFecha('2026-12-20', AHORA), '2026-12-20');
    assert.equal(parseFecha('20-12-2026', AHORA), '2026-12-20');
    assert.equal(parseFecha('Hace 2 días', AHORA), '2026-12-21');
    assert.equal(parseFecha('???', AHORA), undefined);
  });
});

describe('diasDesde()', () => {
  test('cuenta días calendario', () => {
    assert.equal(diasDesde('2026-12-23', AHORA), 0);
    assert.equal(diasDesde('2026-12-22', AHORA), 1);
    assert.equal(diasDesde('2026-12-16', AHORA), 7);
    assert.equal(diasDesde('2025-12-23', AHORA), 365);
  });

  test('una fecha futura da 0 (no negativo)', () => {
    assert.equal(diasDesde('2026-12-30', AHORA), 0);
  });
});

describe('elegirTramo()', () => {
  const tramos = [1, 3, 7, 15, 30];
  test('devuelve el tramo más chico que cubre N días', () => {
    assert.equal(elegirTramo(1, tramos), 1);
    assert.equal(elegirTramo(2, tramos), 3);
    assert.equal(elegirTramo(7, tramos), 7);
    assert.equal(elegirTramo(8, tramos), 15);
    assert.equal(elegirTramo(30, tramos), 30);
  });

  test('si N excede el mayor tramo, no hay tramo', () => {
    assert.equal(elegirTramo(31, tramos), undefined);
  });

  test('sin días, no hay tramo', () => {
    assert.equal(elegirTramo(undefined, tramos), undefined);
  });
});

describe('fechaOferta() — mapeo texto → publicada_en / fecha_aproximada', () => {
  test('Computrabajo: "Hace  2  días", "Ayer" y "Más de 30 días"', () => {
    assert.deepEqual(fechaOferta('Hace  2  días', false, AHORA), { publicada_en: '2026-12-21' });
    assert.deepEqual(fechaOferta('Ayer', false, AHORA), { publicada_en: '2026-12-22' });
    assert.deepEqual(fechaOferta('Más de 30 días', false, AHORA), { publicada_en: '2026-11-22' });
  });

  test('beBee: datetime ISO', () => {
    assert.deepEqual(fechaOferta('2026-12-20', false, AHORA), { publicada_en: '2026-12-20' });
  });

  test('Trabajando: "Publicada hoy" y "Hace 3 días"', () => {
    assert.deepEqual(fechaOferta('Publicada hoy', false, AHORA), { publicada_en: '2026-12-23' });
    assert.deepEqual(fechaOferta('Hace 3 días', false, AHORA), { publicada_en: '2026-12-20' });
  });

  test('Laborum: la fecha es aproximada ("más de 15 días" = 16 días)', () => {
    assert.deepEqual(fechaOferta('Actualizado hace más de 15 días', true, AHORA), {
      publicada_en: '2026-12-07',
      fecha_aproximada: true,
    });
  });

  test('texto vacío o desconocido: sin fecha ni marca de aproximada', () => {
    assert.deepEqual(fechaOferta('', true, AHORA), {});
    assert.deepEqual(fechaOferta('algo raro', false, AHORA), {});
  });
});
