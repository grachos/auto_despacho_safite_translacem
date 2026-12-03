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

async function call(name, url, { method = 'GET', headers = {}, body, timeoutMs = 20000 } = {}) {
  const started = Date.now();
  try {
    const res = await fetch(url, { method, headers, body, signal: AbortSignal.timeout(timeoutMs) });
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
  const form = (o) => new URLSearchParams(o).toString();
  const formHeaders = {
    Accept: 'application/json',
    'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
    'X-Requested-With': 'XMLHttpRequest',
  };
  const manifiesto = String(req.query.manifiesto || '');
  const consultEndpoint = `${APP}/Sistrans/Viajes/OrdenCargue/Consultar`;
  const consultBody = form({ numeroManifiesto: manifiesto });
  const ik = { 'x-api-key': key };

  const results = await Promise.all([
    // A) integrations API. "Missing Authentication Token" from API Gateway usually means route not deployed.
    call('A1 billing (solo hoy, 50 s)', `${INTEGRATIONS}/sistrans/billing`, {
      headers: { ...ik, fechaInicio: today, fechaFin: today }, timeoutMs: 50000,
    }),
    call('A2 GET /sistrans/manifest (sin fechas)', `${INTEGRATIONS}/sistrans/manifest`, { headers: ik }),
    call('A3 GET /sistrans/manifests', `${INTEGRATIONS}/sistrans/manifests`, { headers: ik }),
    call('A4 GET /reports/<manifiestos>', `${INTEGRATIONS}/reports/3F4B58F5-B632-4F1F-89EE-D0A4B0AC42ED`, {
      headers: ik, timeoutMs: 50000,
    }),
    call('A5 billing con llave falsa (control)', `${INTEGRATIONS}/sistrans/billing`, {
      headers: { 'x-api-key': 'invalid-key-control' }, timeoutMs: 15000,
    }),
    // B) app API (the one the agent uses with the session JWT), read-only "Consultar"
    call('B0 app Consultar sin credenciales (control)', consultEndpoint, { method: 'POST', headers: formHeaders, body: consultBody }),
    call('B1 app Consultar con x-api-key', consultEndpoint, {
      method: 'POST', headers: { ...formHeaders, ...ik }, body: consultBody,
    }),
    call('B2 app Consultar con Bearer <api key>', consultEndpoint, {
      method: 'POST', headers: { ...formHeaders, Authorization: `Bearer ${key}` }, body: consultBody,
    }),
  ]);

  return res.status(200).json({ note: 'Solo lecturas. Endpoint temporal de diagnóstico.', results });
}
