import { test } from 'node:test';
import assert from 'node:assert/strict';
import { claveRecibida, claveValida } from '../supabase/functions/_shared/auth';

const h = (o: Record<string, string>) => new Headers(o);

test('lee la clave del header x-api-key', () => {
  assert.equal(claveRecibida(h({ 'x-api-key': 'abc' })), 'abc');
});

test('lee la clave de Authorization: Bearer (lo que manda claude.ai con "API key")', () => {
  assert.equal(claveRecibida(h({ authorization: 'Bearer abc' })), 'abc');
  assert.equal(claveRecibida(h({ authorization: 'bearer   abc ' })), 'abc');
});

test('acepta Authorization sin prefijo', () => {
  assert.equal(claveRecibida(h({ authorization: 'abc' })), 'abc');
});

test('x-api-key tiene prioridad; sin headers no hay clave', () => {
  assert.equal(claveRecibida(h({ 'x-api-key': 'uno', authorization: 'Bearer dos' })), 'uno');
  assert.equal(claveRecibida(h({})), null);
  assert.equal(claveRecibida(h({ authorization: 'Bearer ' })), null);
});

test('claveValida compara exacto y sin secret siempre rechaza', () => {
  assert.equal(claveValida('abc', 'abc'), true);
  assert.equal(claveValida('abd', 'abc'), false);
  assert.equal(claveValida('ab', 'abc'), false);
  assert.equal(claveValida('abc', ''), false);
  assert.equal(claveValida(null, 'abc'), false);
});
