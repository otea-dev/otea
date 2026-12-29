// Getting in with a passkey: what the sign-in page and the panel share. It is served without a
// session, so it holds nothing of the panel.

export class Failed extends Error {
  constructor(status, body) {
    super(body?.error ?? 'network');
    this.status = status;
    this.body = body ?? {};
  }
}

// A read, or with a body a write; what comes back is JSON.
export async function call(url, body) {
  let response;
  try {
    response = await fetch(
      url,
      body === undefined
        ? {}
        : {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
          },
    );
  } catch {
    throw new Failed(0);
  }
  const given = await response.json().catch(() => undefined);
  if (!response.ok || given === undefined) throw new Failed(response.status, given);
  return given;
}

const auth = (path, body) => call(`/admin/auth/${path}`, body);

export const supported = () =>
  Boolean(
    window.PublicKeyCredential?.parseCreationOptionsFromJSON &&
      window.PublicKeyCredential.parseRequestOptionsFromJSON &&
      window.PublicKeyCredential.prototype.toJSON &&
      navigator.credentials,
  );

export const UNSUPPORTED =
  'Este navegador no puede usar passkeys. Actualízalo o abre el panel en otro.';

// What a passkey made here is listed as.
function deviceName() {
  const agent = navigator.userAgent;
  const found = [
    [/iPhone/, 'iPhone'],
    [/iPad/, 'iPad'],
    [/Android/, 'Android'],
    [/Windows/, 'Windows'],
    [/Mac OS/, 'Mac'],
    [/Linux/, 'Linux'],
  ].find(([pattern]) => pattern.test(agent));
  return found?.[1] ?? 'Dispositivo';
}

async function assert(kind) {
  const options = await auth(`${kind}/options`, {});
  const credential = await navigator.credentials.get({
    publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(options),
  });
  await auth(`${kind}/verify`, { credential: credential.toJSON() });
}

export const signIn = () => assert('sign-in');
// Asked before a passkey is added or removed, when the last check is not recent.
export const checkAgain = () => assert('check');

// `setup` takes the code; `add` needs a session.
export async function register(kind, extra = {}) {
  const options = await auth(`${kind}/options`, extra);
  const credential = await navigator.credentials.create({
    publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(options),
  });
  await auth(`${kind}/verify`, { ...extra, name: deviceName(), credential: credential.toJSON() });
}

const MESSAGES = {
  code_refused: 'Ese código no sirve: está mal escrito, venció o ya se usó. Crea otro.',
  verification_failed: 'No se pudo comprobar la passkey. Prueba de nuevo.',
  bad_challenge: 'El intento tardó demasiado. Prueba de nuevo.',
  already_registered: 'Esa passkey ya está registrada.',
  rate_limited: 'Demasiados intentos. Espera un minuto.',
  last_passkey: 'Es tu único acceso: agrega otro antes de quitarlo.',
  not_found: 'Ese acceso ya no está.',
  signed_out: 'Tu sesión terminó. Vuelve a entrar para seguir.',
};

// What went wrong while getting in, from the browser or from the service.
export function whyNot(error) {
  if (error.name === 'NotAllowedError' || error.name === 'AbortError') {
    return 'No se usó ninguna passkey.';
  }
  if (error.name === 'InvalidStateError') return 'Este dispositivo ya tiene un acceso.';
  if (error.name === 'SecurityError') {
    return 'El navegador no permite usar una passkey en esta dirección.';
  }
  if (error.status === 0) return 'No hay conexión con el servicio.';
  return MESSAGES[error.message] ?? 'Algo falló. Prueba de nuevo.';
}
