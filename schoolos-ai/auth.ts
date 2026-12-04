import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { users, type Role } from './school.ts';

export class RequestError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new RequestError(400, 'Expected an object.');
  return value as Record<string, unknown>;
}

export function fields(input: Record<string, unknown>, allowed: string[]) {
  if (Object.keys(input).some(key => !allowed.includes(key))) throw new RequestError(400, 'The request contains unsupported fields.');
}

export function string(value: unknown, label: string, max: number, optional = false): string {
  if (optional && (value === undefined || value === '')) return '';
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) {
    throw new RequestError(400, `Enter a valid ${label} (up to ${max} characters).`);
  }
  return value.trim();
}

export async function json(req: IncomingMessage, limit = 16_000) {
  if (req.headers['content-type']?.split(';')[0]?.trim() !== 'application/json') {
    throw new RequestError(415, 'Send an application/json request.');
  }
  let size = 0;
  const chunks: Buffer[] = [];
  if (Number(req.headers['content-length']) > limit) throw new RequestError(413, 'The request is too large.');
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) throw new RequestError(413, 'The request is too large.');
    chunks.push(chunk);
  }
  try { return object(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
  catch { throw new RequestError(400, 'Send a valid JSON object.'); }
}

export function secretMatches(value: unknown, expected: string) {
  if (typeof value !== 'string' || value.length > 512 || !expected) return false;
  const digest = (text: string) => createHash('sha256').update(text).digest();
  return timingSafeEqual(digest(value), digest(expected));
}

export const devParentLogin = () => process.env.NODE_ENV === 'development' && process.env.DEMO_MODE !== 'false';

export function staffPassword(role: Exclude<Role, 'parent'>) {
  return process.env['SCHOOLOS_' + role.toUpperCase() + '_PASSWORD'] ??
    (process.env.NODE_ENV === 'production' ? '' : users[role].password);
}

type Identity = { role: Role; name: string; parentId?: string };
type Session = Identity & { csrf: string; expires: number };

export function createSessions(ttl = 8 * 60 * 60 * 1000, now = Date.now) {
  const sessions = new Map<string, Session>();
  const challenges = new Map<string, { identity: string; expires: number }>();
  const attempts = new Map<string, { remaining: number; expires: number }>();
  const loginWindow = 15 * 60 * 1000;
  const prune = () => {
    const time = now();
    for (const [key, session] of sessions) if (session.expires <= time) sessions.delete(key);
    for (const [key, challenge] of challenges) if (challenge.expires <= time) challenges.delete(key);
    for (const [key, attempt] of attempts) if (attempt.expires <= time) attempts.delete(key);
  };
  const grant = (identity: Identity, oldToken?: string) => {
    if (oldToken) sessions.delete(oldToken);
    const token = randomBytes(32).toString('hex');
    const session = { ...identity, csrf: randomBytes(32).toString('hex'), expires: now() + ttl };
    sessions.set(token, session);
    return { token, session };
  };
  const get = (token?: string) => {
    if (!token) return;
    const session = sessions.get(token);
    if (session && session.expires > now()) return session;
    sessions.delete(token);
  };
  const allowLogin = (address: string, mobile?: string, phase: 'verify' | 'send' = 'verify') => {
    prune();
    const keys = [phase + ':ip:' + address, ...(mobile ? [phase + ':mobile:' + mobile] : [])];
    const limits = keys.map((key, i) => attempts.get(key) ?? { remaining: i ? 8 : 30, expires: now() + loginWindow });
    if (limits.some(limit => limit.remaining <= 0)) throw new RequestError(429, 'Too many login attempts. Try again in 15 minutes.');
    keys.forEach((key, i) => {
      limits[i].remaining--;
      attempts.set(key, limits[i]);
    });
  };
  return {
    grant, get, allowLogin, prune,
    issueOtp(identity: string, previous?: string) {
      if (previous) challenges.delete(previous);
      const token = randomBytes(32).toString('hex');
      challenges.set(token, { identity, expires: now() + otpLifetime * 1000 });
      return token;
    },
    matchesOtp(token: string | undefined, identity: string) {
      const challenge = token ? challenges.get(token) : undefined;
      return challenge?.identity === identity && challenge.expires > now();
    },
    verifiedMobile(mobile: string, challenge: string) {
      challenges.delete(challenge);
      attempts.delete('verify:mobile:' + mobile);
      attempts.delete('send:mobile:' + mobile);
    },
    revoke: (token: string) => sessions.delete(token)
  };
}

export function checkOrigin(req: IncomingMessage) {
  const origin = req.headers.origin;
  const port = req.socket.localPort;
  const configured = process.env.SCHOOLOS_ORIGIN;
  const allowed = configured ? [configured] : [`http://127.0.0.1:${port}`, `http://localhost:${port}`];
  if (req.headers['sec-fetch-site'] === 'cross-site' || (origin && !allowed.includes(origin))) {
    throw new RequestError(403, 'This request must come from the SchoolPulse workspace.');
  }
}

export const otpLifetime = 5 * 60;
export function sessionCookie(token: string, maxAge: number, purpose: 'session' | 'otp' = 'session') {
  const secure = process.env.NODE_ENV === 'production' || process.env.SCHOOLOS_ORIGIN?.startsWith('https://');
  const name = purpose === 'otp' ? 'schoolpulse_otp' : 'schoolpulse';
  return `${name}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
}
