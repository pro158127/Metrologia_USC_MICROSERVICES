import assert from 'node:assert/strict';
import test from 'node:test';
import { bitacoraRawToDtoSchema } from '../src/routes/usuarios.schemas.js';

test('el resumen visible de auditoría conserva el motivo y no devuelve campos secretos crudos', () => {
  const resultado = bitacoraRawToDtoSchema.parse({
    createdAt: new Date('2026-12-15T12:00:00.000Z'),
    action: 'SOFT_DELETE',
    tableName: 'recepcion_equipo_detalles',
    ip: '127.0.0.1',
    details: {
      before: { instrumento: 'Termohigrómetro QA' },
      after: { estadoCalibracion: 'NO_CALIBRABLE' },
      motivo: 'Daño físico reportado durante la recepción.',
      clientSecret: 'valor-no-debe-exponerse',
    },
    usuarios: { NOMBRE_COMPLETO: 'Técnico QA', roles: { NOMBRE_ROL: 'Técnico' } },
  });

  assert.match(resultado.detalle, /Termohigrómetro QA/);
  assert.match(resultado.detalle, /NO_CALIBRABLE/);
  assert.match(resultado.detalle, /Daño físico reportado/);
  assert.doesNotMatch(resultado.detalle, /valor-no-debe-exponerse/);
});

test('el resumen visible de auditoría identifica el técnico previo y el nuevo', () => {
  const resultado = bitacoraRawToDtoSchema.parse({
    action: 'ASSIGNMENT_UPDATE',
    tableName: 'ordenes_trabajo',
    details: {
      asignaciones: [{
        idDetalle: 18,
        instrumento: 'Bomba de infusión',
        asignadoAnterior: 'Técnico anterior',
        asignadoNuevo: 'Técnico asignado',
      }],
    },
  });

  assert.match(resultado.detalle, /Bomba de infusión/);
  assert.match(resultado.detalle, /Técnico anterior → Técnico asignado/);
});
