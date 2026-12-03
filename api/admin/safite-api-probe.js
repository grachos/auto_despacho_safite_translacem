/**
 * GET /api/admin/safite-api-probe   (header x-admin-key)
 * TEMPORARY diagnostic: checks what SAFITE_API_KEY can do. READ-ONLY calls only.
 *  A) Integrations API (documented): /sistrans/manifest, /sistrans/billing
 *  B) App API (api.app.safiteapp.com, normally JWT): does it accept the API key
 *     instead of the login token on a read-only listing endpoint?
 * Never returns the key; bodies are summarized/truncated.
 */

import { requireAdmin } from '../../src/auth/guards.js';

const INTEGRATIONS = 'https://integrations-api.safiteapp.com';
const APP = (process.env.SAFITE_API_URL || 'https://api.app.safiteapp.com/index.php').replace(/\/$/, '');

async function call(name, url, { method = 'GET', headers = {}, body } = {}) {
  const started = Date.now();
  try {
    const res = await fetch(url, { method, headers, body, signal: AbortSignal.timeout(20000) });
    const text = await res.text();
    let summary;
    try {
      const json = JSON.parse(text);
      const data = json?.data ?? json;
      summary = {
        topKeys: Object.keys(json || {}).slice(0, 10),
        code: json?.code,
        status: json?.status,
        message: typeof json?.message === 'string' ? json.message.slice(0, 200) : undefined,
        dataType: Array.isArray(data) ? 'array' : typeof data,
        dataCount: Array.isArray(data) ? data.length : undefined,
        firstItemKeys: Array.isArray(data) && data[0] ? Object.keys(data[0]).slice(0, 30) : undefined,
      };
    } catch {
      summary = { nonJson: text.replace(/\s+/g, ' ').slice(0, 200) };
    }
    return { name, httpStatus: res.status, ms: Date.now() - started, ...summary };
  } catch (err) {
    return { name, error: err.message, ms: Date.now() - started };
  }
}

export default async function handler(req, res) {
  if (!requireAdmin(req, res)) return;
  const key = process.env.SAFITE_API_KEY;
  if (!key) return res.status(503).json({ error: 'Falta SAFITE_API_KEY en Vercel.' });

  const today = new Date().toISOString().slice(0, 10);
  const from = new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10);
  const form = (o) => new URLSearchParams(o).toString();
  const formHeaders = {
    Accept: 'application/json',
    'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
    'X-Requested-With': 'XMLHttpRequest',
  };
  const listEndpoint = `${APP}/Sistrans/Viajes/BusquedaManifiestos/Listar`;
  const listBody = form({ limit: 1, start: 0 });

  const results = await Promise.all([
    // A) documented integrations API
    call('A1 integrations /sistrans/manifest', `${INTEGRATIONS}/sistrans/manifest`, {
      headers: { 'x-api-key': key, fechaInicio: from, fechaFin: today },
    }),
    call('A2 integrations /manifest', `${INTEGRATIONS}/manifest`, {
      headers: { 'x-api-key': key, fechaInicio: from, fechaFin: today },
    }),
    call('A3 integrations /sistrans/billing', `${INTEGRATIONS}/sistrans/billing`, {
      headers: { 'x-api-key': key, fechaInicio: from, fechaFin: today },
    }),
    // B) app API with the API key instead of the session JWT (read-only listing)
    call('B0 app API sin credenciales (control)', listEndpoint, { method: 'POST', headers: formHeaders, body: listBody }),
    call('B1 app API con x-api-key', listEndpoint, {
      method: 'POST', headers: { ...formHeaders, 'x-api-key': key }, body: listBody,
    }),
    call('B2 app API con Bearer <api key>', listEndpoint, {
      method: 'POST', headers: { ...formHeaders, Authorization: `Bearer ${key}` }, body: listBody,
    }),
  ]);

  return res.status(200).json({ note: 'Solo lecturas. Endpoint temporal de diagnóstico.', results });
}
