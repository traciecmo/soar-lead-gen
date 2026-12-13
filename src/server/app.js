// HTTP layer: authentication, sessions, CSRF, security headers and a whitelisted RPC surface over the
// service layer. All authorization happens in services.js; this file only establishes who the caller is.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, normalize, extname } from 'node:path';
import { AppError, uid, normEmail } from '../core/util.js';
import { hashPassword, verifyPassword, verifyAgainstDummy, newToken, tokenHash, safeEqual, generatePassword, redact } from './security.js';

const SESSION_TTL_MS = 12 * 3600 * 1000;
const IDLE_MS = 2 * 3600 * 1000;
const MAX_FAILS = 5;
const LOCK_MS = 15 * 60 * 1000;

// Methods callable from the browser. Each is (ctx, ...args) on Platform and enforces its own permissions.
export const RPC_METHODS = new Set([
  'listWorkspaces', 'createWorkspace', 'listUsers', 'verifyAuditChain', 'me', 'setMember', 'listMembers',
  'getSettings', 'updateSettings', 'setCredential', 'removeCredential', 'testConnection', 'listConnections',
  'listIcps', 'createIcp', 'updateIcp', 'archiveIcp', 'installStarterProfiles',
  'importFile', 'listDatasets', 'searchCompanies', 'searchContacts', 'getCompany', 'getContact', 'saveSearch', 'listSavedSearches', 'deleteSavedSearch',
  'usageSummary', 'estimateEnrichment', 'requestEnrichment', 'approveJob', 'cancelJob', 'listJobs', 'getJob',
  'saveProspect', 'listProspects', 'getProspect', 'updateProspect', 'qualifyProspect', 'approveProspect', 'deleteProspect',
  'correctField', 'findDuplicates', 'mergeRecords', 'addNote', 'createTask', 'updateTask', 'listTasks', 'createList', 'updateList', 'listLists', 'deleteList',
  'generateResearch', 'generateDraft', 'updateDraft',
  'previewExport', 'requestExport', 'approveExport', 'downloadExport', 'confirmCsvImported', 'listExports',
  'requestCrmSync', 'approveCrmSync', 'listCrmBatches',
  'addSuppression', 'importSuppressions', 'listSuppressions', 'removeSuppression', 'createPrivacyRequest', 'listPrivacyRequests', 'resolvePrivacyRequest', 'runRetention',
  'listAudit', 'overview',
]);

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.woff2': 'font/woff2' };

export function createApp({ platform, store, publicDir, secureCookies = false, log = console.log }) {
  const cookieName = secureCookies ? '__Host-sl_session' : 'sl_session';

  function headers(res, extra = {}) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    if (secureCookies) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    for (const [k, v] of Object.entries(extra)) res.setHeader(k, v);
  }
  function send(res, status, body, extra) {
    headers(res, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra });
    res.writeHead(status);
    res.end(JSON.stringify(body));
  }
  async function readBody(req, limit) {
    if (Number(req.headers['content-length'] || 0) > limit) throw new AppError(413, 'too_large', 'Request too large.');
    const chunks = [];
    let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > limit) throw new AppError(413, 'too_large', 'Request too large.');
      chunks.push(c);
    }
    if (!chunks.length) return {};
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new AppError(400, 'bad_json', 'Malformed JSON.'); }
  }
  function cookies(req) {
    return Object.fromEntries(String(req.headers.cookie || '').split(';').map((c) => c.trim().split('=')).filter((p) => p[0]).map(([k, ...v]) => { try { return [k, decodeURIComponent(v.join('='))]; } catch { return [k, '']; } }));
  }
  async function session(req) {
    const tok = cookies(req)[cookieName];
    if (!tok) return null;
    const s = await store.findOne('sessions', { tokenHash: tokenHash(tok) });
    if (!s) return null;
    const now = Date.now();
    if (new Date(s.expiresAt).getTime() < now || new Date(s.lastSeenAt).getTime() + IDLE_MS < now) { await store.delete('sessions', s.id); return null; }
    const user = await store.get('users', s.userId);
    if (!user || user.disabled) return null;
    if (now - new Date(s.lastSeenAt).getTime() > 60000) await store.update('sessions', s.id, { lastSeenAt: new Date().toISOString() });
    return { s, user };
  }
  function setCookie(res, value, maxAgeS) {
    res.setHeader('Set-Cookie', `${cookieName}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeS}${secureCookies ? '; Secure' : ''}`);
  }
  async function throttle(key, ok) {
    const rec = await store.findOne('login_attempts', { key });
    const now = Date.now();
    if (ok) { if (rec) await store.delete('login_attempts', rec.id); return; }
    const fails = rec && now - new Date(rec.firstAt).getTime() < LOCK_MS ? rec.fails + 1 : 1;
    const doc = { key, fails, firstAt: fails === 1 ? new Date().toISOString() : rec.firstAt, lockedUntil: fails >= MAX_FAILS ? new Date(now + LOCK_MS).toISOString() : null };
    if (rec) await store.update('login_attempts', rec.id, doc); else await store.insert('login_attempts', { id: uid('la_'), ...doc });
  }
  async function locked(key) {
    const rec = await store.findOne('login_attempts', { key });
    return rec?.lockedUntil && new Date(rec.lockedUntil).getTime() > Date.now();
  }
  const pub = (u) => ({ id: u.id, name: u.name, email: u.email, orgRole: u.orgRole, orgId: u.orgId, mustChangePassword: !!u.mustChangePassword });

  async function api(req, res, url) {
    const path = url.pathname;
    if (req.method === 'POST' && path === '/api/login') {
      const b = await readBody(req, 10000);
      const email = normEmail(b.email);
      const key = `login:${email}`;
      if (await locked(key)) throw new AppError(429, 'locked', 'Too many attempts. Try again in 15 minutes.');
      const user = email ? await store.findOne('users', { emailKey: email }) : null;
      // Copying from a terminal often adds a space or line break at either end; those are never part of a password.
      const pw = String(b.password || '').replace(/^\s+|\s+$/g, '');
      const ok = user && !user.disabled ? verifyPassword(pw, user.passwordHash) : (verifyAgainstDummy(pw), false);
      await throttle(key, ok);
      if (!ok) { await platform.audit({ orgId: user?.orgId || 'unknown', user: user ? { id: user.id, orgId: user.orgId, name: user.name } : null }, 'auth.login_failed', {}).catch(() => {}); throw new AppError(401, 'bad_credentials', 'Email or password is incorrect.'); }
      // Rotate: remove other expired sessions for this user, then issue a fresh token.
      const tok = newToken();
      const csrf = newToken();
      await store.insert('sessions', { id: uid('se_'), tokenHash: tokenHash(tok), userId: user.id, csrf, createdAt: new Date().toISOString(), lastSeenAt: new Date().toISOString(), expiresAt: new Date(Date.now() + SESSION_TTL_MS).toISOString() });
      setCookie(res, tok, SESSION_TTL_MS / 1000);
      await platform.audit({ user }, 'auth.login', {});
      return send(res, 200, { user: pub(user), csrf });
    }
    const sess = await session(req);
    if (req.method === 'GET' && path === '/api/session') {
      if (!sess) return send(res, 401, { error: { code: 'unauthenticated', message: 'Sign in required.' } });
      return send(res, 200, { user: pub(sess.user), csrf: sess.s.csrf, server: { allowPaidProviders: platform.config.allowPaidProviders, allowLiveCrm: platform.config.allowLiveCrm, ai: !!platform.ai } });
    }
    if (!sess) throw new AppError(401, 'unauthenticated', 'Sign in required.');
    if (req.method !== 'POST') throw new AppError(405, 'method', 'Method not allowed.');
    // CSRF: double-submit token bound to the session, plus same-origin check.
    if (!safeEqual(req.headers['x-csrf-token'], sess.s.csrf)) throw new AppError(403, 'csrf', 'Security token missing or invalid. Reload the page.');
    const origin = req.headers.origin;
    if (origin && origin !== `${secureCookies ? 'https' : 'http'}://${req.headers.host}`) throw new AppError(403, 'origin', 'Cross-origin request blocked.');
    const ctx = { user: sess.user };
    if (path === '/api/logout') {
      await store.delete('sessions', sess.s.id);
      setCookie(res, '', 0);
      return send(res, 200, { ok: true });
    }
    if (path === '/api/password') {
      const b = await readBody(req, 10000);
      const key = `pw:${sess.user.id}`;
      if (await locked(key)) throw new AppError(429, 'locked', 'Too many attempts. Try again in 15 minutes.');
      const okPw = verifyPassword(b.current, sess.user.passwordHash);
      await throttle(key, okPw);
      if (!okPw) throw new AppError(400, 'bad_credentials', 'Current password is incorrect.');
      let h;
      try { h = hashPassword(String(b.next || '')); } catch (e) { throw new AppError(400, 'weak_password', e.message); }
      await store.update('users', sess.user.id, { passwordHash: h, mustChangePassword: false });
      for (const s of await store.find('sessions', { userId: sess.user.id })) if (s.id !== sess.s.id) await store.delete('sessions', s.id);
      await platform.audit(ctx, 'auth.password_changed', {});
      return send(res, 200, { ok: true });
    }
    if (path === '/api/users') {
      if (sess.user.orgRole !== 'owner') throw new AppError(403, 'forbidden', 'Only the organization owner can do this.');
      const b = await readBody(req, 10000);
      const temp = generatePassword();
      const u = await platform.createUser(ctx, { email: b.email, name: b.name, passwordHash: hashPassword(temp) });
      await store.update('users', u.id, { mustChangePassword: true });
      return send(res, 200, { user: u, temporaryPassword: temp, note: 'Share this once, through a secure channel. It must be changed at first sign-in.' });
    }
    if (path === '/api/rpc') {
      const b = await readBody(req, 27 * 1024 * 1024);
      if (!RPC_METHODS.has(b.method) || typeof platform[b.method] !== 'function') throw new AppError(404, 'unknown_method', 'Unknown operation.');
      if (sess.user.mustChangePassword) throw new AppError(403, 'password_change_required', 'Change your temporary password first.');
      const args = Array.isArray(b.args) ? b.args.slice(0, 5) : [];
      const result = await platform[b.method](ctx, ...args);
      return send(res, 200, { result: result ?? null });
    }
    throw new AppError(404, 'not_found', 'Not found.');
  }

  async function staticFile(req, res, url) {
    let p = url.pathname === '/' ? '/index.html' : url.pathname;
    try { p = decodeURIComponent(p); } catch { headers(res); res.writeHead(400); return res.end('Bad request'); }
    p = normalize(p).replace(/^([/\\])+/, '');
    if (p.includes('..') || !TYPES[extname(p)]) { headers(res); res.writeHead(404); return res.end('Not found'); }
    try {
      const buf = await readFile(join(publicDir, p));
      headers(res, { 'Content-Type': TYPES[extname(p)], 'Cache-Control': p === 'index.html' ? 'no-store' : 'public, max-age=300' });
      res.writeHead(200);
      res.end(buf);
    } catch { headers(res); res.writeHead(404); res.end('Not found'); }
  }

  return createServer(async (req, res) => {
    const t0 = Date.now();
    const url = new URL(req.url, 'http://local');
    try {
      if (url.pathname === '/healthz') { headers(res, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }); res.writeHead(200); res.end('ok'); }
      else if (url.pathname.startsWith('/api/')) await api(req, res, url);
      else if (req.method === 'GET') await staticFile(req, res, url);
      else { headers(res); res.writeHead(405); res.end(); }
    } catch (e) {
      if (e instanceof AppError) {
        // After an oversized body the rest of the upload is still on the socket: close the connection.
        if (e.status === 413) { res.setHeader('Connection', 'close'); res.on('finish', () => req.destroy()); }
        send(res, e.status, { error: { code: e.code, message: e.message, details: e.details } });
      }
      else { log(`[error] ${req.method} ${url.pathname}: ${redact(e?.stack || e)}`); send(res, 500, { error: { code: 'server_error', message: 'Something went wrong. It has been logged.' } }); }
    } finally {
      // Never log bodies, cookies or query strings.
      log(`${req.method} ${url.pathname} ${res.statusCode} ${Date.now() - t0}ms`);
    }
  });
}
