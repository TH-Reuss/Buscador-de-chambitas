// Autenticación del conector MCP. TypeScript PURO (lo usan la Edge Function y los tests de Node).
// claude.ai, con la opción "API key", manda la clave en `Authorization: Bearer <clave>`; también se
// acepta `x-api-key` y `Authorization` sin prefijo. Nunca se lee la clave de la URL.

export function claveRecibida(headers: Headers): string | null {
  const directa = headers.get('x-api-key')?.trim();
  if (directa) return directa;
  const auth = headers.get('authorization')?.trim();
  if (!auth) return null;
  const clave = auth.replace(/^bearer\s+/i, '').trim();
  return clave && !/^bearer$/i.test(clave) ? clave : null;
}

// Comparación en tiempo constante (no filtra cuántos caracteres coinciden). Sin secret → siempre false.
export function claveValida(recibida: string | null, esperada: string): boolean {
  if (!esperada || !recibida) return false;
  const a = new TextEncoder().encode(recibida);
  const b = new TextEncoder().encode(esperada);
  let dif = a.length ^ b.length;
  for (let i = 0; i < b.length; i++) dif |= (a[i] ?? 0) ^ b[i];
  return dif === 0;
}
