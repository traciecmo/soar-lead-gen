// Server-mode entry: calls the HTTP API with session cookie + CSRF token.
import { startApp } from './app.js';

let csrf = null;
async function req(path, body, method = 'POST') {
  const res = await fetch(path, { method, credentials: 'same-origin', headers: { 'Content-Type': 'application/json', ...(csrf ? { 'X-CSRF-Token': csrf } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let j = {};
  try { j = await res.json(); } catch {}
  if (!res.ok) { const e = new Error(j?.error?.message || `Request failed (${res.status})`); e.code = j?.error?.code; e.details = j?.error?.details; e.status = res.status; throw e; }
  return j;
}
const api = {
  mode: 'server',
  async session() { const j = await req('/api/session', null, 'GET'); csrf = j.csrf; return j; },
  async login(email, password) { const j = await req('/api/login', { email, password }); csrf = j.csrf; return j; },
  async logout() { await req('/api/logout', {}); csrf = null; },
  async changePassword(current, next) { return req('/api/password', { current, next }); },
  async createUser(email, name) { return req('/api/users', { email, name }); },
  async call(method, ...args) { return (await req('/api/rpc', { method, args })).result; },
};
startApp(api);
