import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const COOKIE_NAME = 't09_commander';
const SESSION_SECONDS = 12 * 60 * 60;
type RequestLike = { headers: Record<string, string | string[] | undefined>; protocol?: string; raw?: { socket?: any } };

function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}
function cookieToken(header: string | string[] | undefined): string {
  const raw = Array.isArray(header) ? header[0] : header;
  for (const item of String(raw ?? '').split(';')) {
    const separator = item.indexOf('=');
    if (separator >= 0 && item.slice(0, separator).trim() === COOKIE_NAME) return decodeURIComponent(item.slice(separator + 1).trim());
  }
  return '';
}
function secureRequest(req: RequestLike): boolean {
  const forwarded = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim().toLowerCase();
  return req.protocol === 'https' || forwarded === 'https' || Boolean(req.raw?.socket?.encrypted);
}

export function createCommanderAuth(password: string | undefined) {
  const configuredPassword = String(password ?? '').trim();
  const required = configuredPassword.length > 0;
  const key = Buffer.from(`t09-commander-session-v1:${configuredPassword}`);
  const sign = (payload: string) => createHmac('sha256', key).update(payload).digest('base64url');

  function issue(now = Date.now()): string {
    const payload = Buffer.from(JSON.stringify({ sub: 'commander', iat: now, exp: now + SESSION_SECONDS * 1000, nonce: randomBytes(12).toString('base64url') })).toString('base64url');
    return `${payload}.${sign(payload)}`;
  }
  function valid(token: string, now = Date.now()): boolean {
    if (!required || !token) return !required;
    const parts = token.split('.');
    if (parts.length !== 2) return false;
    const expected = Buffer.from(sign(parts[0]));
    const actual = Buffer.from(parts[1]);
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return false;
    try {
      const payload = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
      return payload.sub === 'commander' && Number(payload.iat) <= now + 30_000 && Number(payload.exp) > now;
    } catch { return false; }
  }
  function tokenFor(req: RequestLike): string {
    const header = req.headers['x-commander-token'];
    const bearer = Array.isArray(header) ? header[0] : header;
    return String(bearer || cookieToken(req.headers.cookie));
  }
  function cookie(req: RequestLike, token: string, clear = false): string {
    const parts = [`${COOKIE_NAME}=${clear ? '' : encodeURIComponent(token)}`, 'Path=/', 'HttpOnly', 'SameSite=Strict'];
    if (secureRequest(req)) parts.push('Secure');
    parts.push(clear ? 'Max-Age=0' : `Max-Age=${SESSION_SECONDS}`);
    return parts.join('; ');
  }
  return {
    required,
    authenticate: (req: RequestLike) => !required || valid(tokenFor(req)),
    isValidToken: (token: string) => valid(token),
    login: (candidate: string, now?: number) => required && safeEqual(candidate, configuredPassword) ? issue(now) : null,
    tokenFor,
    cookie,
  };
}

export const commanderCookieName = COOKIE_NAME;
