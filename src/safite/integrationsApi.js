/**
 * Read-only client for the official SAFITE Integrations API (x-api-key).
 * Does NOT need the login session, so it works even when the JWT expired.
 * Note: the manifests route is /sistrans/manifests (plural); the PDF says /sistrans/manifest.
 */

const BASE = (process.env.SAFITE_INTEGRATIONS_URL || 'https://integrations-api.safiteapp.com').replace(/\/$/, '');

export class SafiteIntegrationsError extends Error {
  constructor(message, statusCode = null) {
    super(message);
    this.name = 'SafiteIntegrationsError';
    this.statusCode = statusCode;
  }
}

export function isIntegrationsConfigured() {
  return Boolean(process.env.SAFITE_API_KEY);
}

const isoDate = (d) => d.toISOString().slice(0, 10);
const clean = (v) => (typeof v === 'string' ? v.trim() : v);
const hasRadicado = (v) => Boolean(v && String(v).trim() && String(v).trim() !== '0');

async function get(path, { headers = {}, timeoutMs = 25000 } = {}) {
  const key = process.env.SAFITE_API_KEY;
  if (!key) throw new SafiteIntegrationsError('Falta SAFITE_API_KEY.');

  const res = await fetch(`${BASE}${path}`, {
    headers: { 'x-api-key': key, Accept: 'application/json', ...headers },
    signal: AbortSignal.timeout(timeoutMs),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok || json?.code !== 200) {
    throw new SafiteIntegrationsError(
      `Integrations API ${path} respondió ${res.status}: ${json?.message || 'sin detalle'}`,
      res.status
    );
  }
  return json.data;
}

/** Manifests issued in [from, to] (YYYY-MM-DD). Without dates: last 15 days. */
export async function listManifests({ from, to, timeoutMs } = {}) {
  const headers = from && to ? { fechaInicio: from, fechaFin: to } : {};
  const data = await get('/sistrans/manifests', { headers, timeoutMs });
  return Array.isArray(data) ? data : [];
}

/**
 * Finds a manifest by number (matches manifestNumber or internal id).
 * Looks in the last 15 days first, then in the last `extendedDays`.
 */
export async function findManifest(numero, { extendedDays = 45 } = {}) {
  const target = String(numero).trim();
  const match = (m) => String(clean(m.manifestNumber)) === target || String(clean(m.id)) === target;

  let found = (await listManifests()).find(match);
  if (!found && extendedDays > 15) {
    const to = new Date();
    const from = new Date(Date.now() - extendedDays * 864e5);
    found = (await listManifests({ from: isoDate(from), to: isoDate(to) })).find(match);
  }
  return found || null;
}

/** Maps an Integrations API manifest to the orchestrator's summary shape. */
export function toResumen(numeroManifiesto, m) {
  const autorizado = hasRadicado(m.rndcAuthorization);
  const stops = Array.isArray(m.stops) ? m.stops : Array.isArray(m.remittances) ? m.remittances : null;
  return {
    numeroManifiesto,
    placa: clean(m.vehiclePlate),
    conductor: clean(m.driverName),
    origen: clean(m.originCity),
    destino: clean(m.destinationCity),
    estadoSafite: clean(m.status),
    manifiestoAutorizadoRndc: autorizado,
    radicadoManifiestoRndc: autorizado ? clean(m.rndcAuthorization) : null,
    cumplidoRndc: hasRadicado(m.rndcAuthCompleted) ? clean(m.rndcAuthCompleted) : null,
    todasRemesasFirmadas: null, // not exposed by the Integrations API
    totalRemesas: stops ? stops.length : null,
    remesas: [],
    fuente: 'integrations',
  };
}

/** Read-only summary straight from the Integrations API. Throws if not found. */
export async function resumenDesdeIntegraciones(numeroManifiesto) {
  const m = await findManifest(numeroManifiesto);
  if (!m) throw new Error(`No encontré el manifiesto #${numeroManifiesto} en Safite (últimos 45 días).`);
  return toResumen(numeroManifiesto, m);
}

/**
 * Official RNDC authorization number for a manifest, or null.
 * Best effort: returns { checked: false } if the API is not configured or fails.
 */
export async function radicadoOficial(numeroManifiesto) {
  if (!isIntegrationsConfigured()) return { checked: false };
  try {
    const m = await findManifest(numeroManifiesto);
    if (!m) return { checked: true, found: false, radicado: null };
    return { checked: true, found: true, radicado: hasRadicado(m.rndcAuthorization) ? clean(m.rndcAuthorization) : null };
  } catch (err) {
    console.warn(`[Integrations] No se pudo verificar el radicado de #${numeroManifiesto}: ${err.message}`);
    return { checked: false, error: err.message };
  }
}
