// 100% Web-Crypto Authentication, RBAC & Session Manager (Node + Cloudflare Workers compatible)

export type UserRole = 'admin' | 'marketer';

export interface SessionUser {
  username: string;
  displayName: string;
  role: UserRole;
  source: 'env' | 'store';
}

export interface AuthSessionPayload {
  sub: string;
  displayName: string;
  role: UserRole;
  source: 'env' | 'store';
  iat: number;
  exp: number;
}

export interface StoredCredentialRecord {
  username: string;
  displayName: string;
  salt: string;
  hash: string;
  createdAt: number;
}

export interface StoredAuthRegistry {
  admin?: StoredCredentialRecord;
  marketers: StoredCredentialRecord[];
}

export interface KvLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, ttlSeconds?: number): Promise<void>;
}

export interface AuthEnvLike {
  ADMIN_USERNAME?: string;
  ADMIN_EMAIL?: string;
  ADMIN_PASSWORD?: string;
  MARKETER_USERNAME?: string;
  MARKETER_EMAIL?: string;
  MARKETER_PASSWORD?: string;
  MARKETER_ACCOUNTS?: string;
  AUTH_SECRET?: string;
}

export const AUTH_COOKIE_NAME = 'pl_session';
export const AUTH_STORE_KEY = 'auth:setup:v1';
export const AUTH_SIGNING_KEY_KV = 'auth:signing-key:v1';
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days

const encoder = new TextEncoder();
let ephemeralRuntimeSecret: string | null = null;

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(input: string): Uint8Array {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((input.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function randomBase64Url(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

async function sha256Bytes(value: string): Promise<Uint8Array> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  return new Uint8Array(digest);
}

export async function timingSafeEqualStrings(a: string, b: string): Promise<boolean> {
  const [da, db] = await Promise.all([sha256Bytes(a), sha256Bytes(b)]);
  let diff = 0;
  for (let i = 0; i < da.length; i++) {
    diff |= da[i] ^ db[i];
  }
  return diff === 0;
}

export async function hashPassword(password: string, existingSalt?: string): Promise<{ salt: string; hash: string }> {
  const salt = existingSalt || randomBase64Url(16);
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: encoder.encode(salt),
      iterations: 100000,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  return {
    salt,
    hash: bytesToBase64Url(new Uint8Array(bits)),
  };
}

export async function verifyPasswordHash(
  password: string,
  salt: string,
  expectedHash: string
): Promise<boolean> {
  const derived = await hashPassword(password, salt);
  return timingSafeEqualStrings(derived.hash, expectedHash);
}

async function getSigningSecret(env: AuthEnvLike, kv?: KvLike): Promise<string> {
  const configured = (env.AUTH_SECRET || '').trim();
  if (configured.length >= 16) {
    return configured;
  }
  if (kv) {
    try {
      const stored = await kv.get(AUTH_SIGNING_KEY_KV);
      if (stored && stored.length >= 24) {
        return stored;
      }
      const generated = randomBase64Url(36);
      await kv.put(AUTH_SIGNING_KEY_KV, generated);
      return generated;
    } catch {
      // fall through to runtime secret
    }
  }
  if (!ephemeralRuntimeSecret) {
    ephemeralRuntimeSecret = randomBase64Url(36);
  }
  return ephemeralRuntimeSecret;
}

async function hmacSign(message: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(message));
  return bytesToBase64Url(new Uint8Array(sig));
}

export async function signSessionToken(
  user: SessionUser,
  env: AuthEnvLike,
  kv?: KvLike
): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  const payload: AuthSessionPayload = {
    sub: user.username,
    displayName: user.displayName,
    role: user.role,
    source: user.source,
    iat: nowSec,
    exp: nowSec + SESSION_TTL_SECONDS,
  };
  const headerB64 = bytesToBase64Url(encoder.encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
  const payloadB64 = bytesToBase64Url(encoder.encode(JSON.stringify(payload)));
  const secret = await getSigningSecret(env, kv);
  const sigB64 = await hmacSign(`${headerB64}.${payloadB64}`, secret);
  return `${headerB64}.${payloadB64}.${sigB64}`;
}

export async function verifySessionToken(
  token: string,
  env: AuthEnvLike,
  kv?: KvLike
): Promise<SessionUser | null> {
  const parts = token.trim().split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;
  if (!headerB64 || !payloadB64 || !sigB64) return null;

  try {
    const secret = await getSigningSecret(env, kv);
    const expectedSig = await hmacSign(`${headerB64}.${payloadB64}`, secret);
    const sigMatch = await timingSafeEqualStrings(sigB64, expectedSig);
    if (!sigMatch) return null;

    const jsonStr = new TextDecoder().decode(base64UrlToBytes(payloadB64));
    const payload = JSON.parse(jsonStr) as AuthSessionPayload;
    const nowSec = Math.floor(Date.now() / 1000);
    if (!payload.sub || (payload.role !== 'admin' && payload.role !== 'marketer')) {
      return null;
    }
    if (!payload.exp || payload.exp < nowSec) {
      return null;
    }
    return {
      username: payload.sub,
      displayName: payload.displayName || payload.sub,
      role: payload.role,
      source: payload.source === 'store' ? 'store' : 'env',
    };
  } catch {
    return null;
  }
}

export function resolveEnvCredentials(env: AuthEnvLike): {
  admin: { username: string; password: string } | null;
  marketers: Array<{ username: string; password: string }>;
} {
  const adminPassword = (env.ADMIN_PASSWORD || '').trim();
  const adminUserRaw = (env.ADMIN_USERNAME || env.ADMIN_EMAIL || '').trim();
  const admin = adminPassword
    ? {
        username: adminUserRaw || 'admin',
        password: adminPassword,
      }
    : null;

  const marketers: Array<{ username: string; password: string }> = [];
  const primaryMarketerPass = (env.MARKETER_PASSWORD || '').trim();
  const primaryMarketerUser = (env.MARKETER_USERNAME || env.MARKETER_EMAIL || '').trim();
  if (primaryMarketerPass) {
    marketers.push({
      username: primaryMarketerUser || 'marketer',
      password: primaryMarketerPass,
    });
  }

  const extraList = (env.MARKETER_ACCOUNTS || '').trim();
  if (extraList) {
    for (const pair of extraList.split(',')) {
      const idx = pair.indexOf(':');
      if (idx <= 0) continue;
      const u = pair.slice(0, idx).trim();
      const p = pair.slice(idx + 1).trim();
      if (u && p && !marketers.some((m) => m.username.toLowerCase() === u.toLowerCase())) {
        marketers.push({ username: u, password: p });
      }
    }
  }

  return { admin, marketers };
}

export async function readAuthRegistry(kv?: KvLike): Promise<StoredAuthRegistry> {
  if (!kv) return { marketers: [] };
  try {
    const raw = await kv.get(AUTH_STORE_KEY);
    if (!raw) return { marketers: [] };
    const parsed = JSON.parse(raw) as StoredAuthRegistry;
    return {
      admin: parsed.admin,
      marketers: Array.isArray(parsed.marketers) ? parsed.marketers : [],
    };
  } catch {
    return { marketers: [] };
  }
}

export async function writeAuthRegistry(
  registry: StoredAuthRegistry,
  kv?: KvLike
): Promise<void> {
  if (!kv) {
    throw new Error('Persistent auth store is unavailable.');
  }
  await kv.put(AUTH_STORE_KEY, JSON.stringify(registry));
}

export async function getAuthStatusSummary(env: AuthEnvLike, kv?: KvLike) {
  const envCreds = resolveEnvCredentials(env);
  const registry = await readAuthRegistry(kv);
  const envAdminConfigured = Boolean(envCreds.admin);
  const storeAdminConfigured = Boolean(registry.admin);
  const envMarketerConfigured = envCreds.marketers.length > 0;
  const storeMarketersCount = registry.marketers.length;

  return {
    envAdminConfigured,
    storeAdminConfigured,
    needsBootstrap: !envAdminConfigured && !storeAdminConfigured,
    envMarketerConfigured,
    hasMarketerConfigured: envMarketerConfigured || storeMarketersCount > 0,
    adminUsernameHint: envCreds.admin?.username || registry.admin?.username || undefined,
    envMarketerUsernames: envCreds.marketers.map((m) => m.username),
    storeMarketers: registry.marketers.map((m) => ({
      username: m.username,
      displayName: m.displayName,
      createdAt: m.createdAt,
    })),
  };
}

export async function authenticateLogin(
  usernameInput: string,
  passwordInput: string,
  env: AuthEnvLike,
  kv?: KvLike
): Promise<SessionUser | null> {
  const uNorm = usernameInput.trim().toLowerCase();
  if (!uNorm || !passwordInput) return null;

  const envCreds = resolveEnvCredentials(env);
  const registry = await readAuthRegistry(kv);

  // 1. Check Environment Admin first (highest authority)
  if (envCreds.admin) {
    if (envCreds.admin.username.trim().toLowerCase() === uNorm) {
      const ok = await timingSafeEqualStrings(passwordInput, envCreds.admin.password);
      if (ok) {
        return {
          username: envCreds.admin.username,
          displayName: envCreds.admin.username,
          role: 'admin',
          source: 'env',
        };
      }
      return null;
    }
  } else if (registry.admin && registry.admin.username.trim().toLowerCase() === uNorm) {
    const ok = await verifyPasswordHash(
      passwordInput,
      registry.admin.salt,
      registry.admin.hash
    );
    if (ok) {
      return {
        username: registry.admin.username,
        displayName: registry.admin.displayName || registry.admin.username,
        role: 'admin',
        source: 'store',
      };
    }
    return null;
  }

  // 2. Check Environment Marketer(s)
  for (const m of envCreds.marketers) {
    if (m.username.trim().toLowerCase() === uNorm) {
      const ok = await timingSafeEqualStrings(passwordInput, m.password);
      if (ok) {
        return {
          username: m.username,
          displayName: m.username,
          role: 'marketer',
          source: 'env',
        };
      }
      return null;
    }
  }

  // 3. Check Store Marketer(s)
  for (const m of registry.marketers) {
    if (m.username.trim().toLowerCase() === uNorm) {
      const ok = await verifyPasswordHash(passwordInput, m.salt, m.hash);
      if (ok) {
        return {
          username: m.username,
          displayName: m.displayName || m.username,
          role: 'marketer',
          source: 'store',
        };
      }
      return null;
    }
  }

  return null;
}

export function parseCookies(cookieHeader: string | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    try {
      out[k] = decodeURIComponent(v);
    } catch {
      out[k] = v;
    }
  }
  return out;
}

export function buildSetSessionCookie(token: string, isHttps: boolean): string {
  const attrs = [
    `${AUTH_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'Path=/',
    `Max-Age=${SESSION_TTL_SECONDS}`,
  ];
  if (isHttps) {
    attrs.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }
  return attrs.join('; ');
}

export function buildClearSessionCookie(isHttps: boolean): string {
  const attrs = [
    `${AUTH_COOKIE_NAME}=`,
    'HttpOnly',
    'Path=/',
    'Max-Age=0',
  ];
  if (isHttps) {
    attrs.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }
  return attrs.join('; ');
}

export async function resolveRequestSession(params: {
  authorizationHeader?: string | null;
  cookieHeader?: string | null;
  method: string;
  originHeader?: string | null;
  hostHeader?: string | null;
  env: AuthEnvLike;
  kv?: KvLike;
}): Promise<{ user: SessionUser | null; csrfRejected?: boolean }> {
  const authHeader = (params.authorizationHeader || '').trim();
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    const bearerToken = authHeader.slice(7).trim();
    const user = await verifySessionToken(bearerToken, params.env, params.kv);
    return { user };
  }

  const cookies = parseCookies(params.cookieHeader);
  const cookieToken = cookies[AUTH_COOKIE_NAME];
  if (!cookieToken) return { user: null };

  // CSRF check when mutating via cookie without explicit Bearer token
  const mutating = !['GET', 'HEAD', 'OPTIONS'].includes(params.method.toUpperCase());
  if (mutating && params.originHeader && params.hostHeader) {
    try {
      const originHost = new URL(params.originHeader).host.toLowerCase();
      const reqHost = params.hostHeader.toLowerCase();
      if (originHost && reqHost && originHost !== reqHost) {
        return { user: null, csrfRejected: true };
      }
    } catch {
      return { user: null, csrfRejected: true };
    }
  }

  const user = await verifySessionToken(cookieToken, params.env, params.kv);
  return { user };
}

export function isAdminOnlyApiRoute(method: string, path: string): boolean {
  const m = method.toUpperCase();
  if (path.startsWith('/api/builder/')) return true;
  if (path.startsWith('/api/monitor/')) return true;
  if (path === '/api/demo/generate') return true;
  if (path === '/api/brand') return true;
  if (path.startsWith('/api/auth/team') || path.startsWith('/api/auth/marketers')) return true;
  if (/^\/api\/demo\/[^/]+\/(rehost|teardown|stats)$/.test(path)) return true;
  if (m === 'DELETE' && /^\/api\/demo\/[^/]+$/.test(path)) return true;
  return false;
}

export function isPublicApiRoute(method: string, path: string): boolean {
  const m = method.toUpperCase();
  if (
    path === '/api/auth/session' ||
    path === '/api/auth/login' ||
    path === '/api/auth/logout' ||
    path === '/api/auth/bootstrap'
  ) {
    return true;
  }
  if (m === 'POST' && /^\/api\/demo\/[^/]+\/view$/.test(path)) {
    return true;
  }
  return false;
}
