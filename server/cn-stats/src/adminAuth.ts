import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000
const SESSION_COOKIE_NAME = 'hexbuddy_admin_sid'
const PASSWORD_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*'

export interface AdminUserSession {
  username: string
  mustChangePassword: boolean
  expiresAt: number
}

export interface AdminBootstrapResult {
  username: string
  created: boolean
  bootstrapFilePath: string | null
}

export function ensureAdminAuthTables(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS admin_users (
      username TEXT PRIMARY KEY,
      password_hash TEXT NOT NULL,
      password_salt TEXT NOT NULL,
      must_change_password INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS admin_sessions (
      token_hash TEXT PRIMARY KEY,
      username TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_admin_sessions_expires ON admin_sessions(expires_at);
  `)
}

function hashPassword(password: string, salt: string): string {
  return scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex')
}

function hashSessionToken(token: string): string {
  return createHash('sha256').update(`hexbuddy-admin-session\n${token}`).digest('hex')
}

function generateStrongPassword(length = 24): string {
  const bytes = randomBytes(length)
  let out = ''
  for (let i = 0; i < length; i++) {
    out += PASSWORD_ALPHABET[bytes[i] % PASSWORD_ALPHABET.length]
  }
  return out
}

export function resolveBootstrapPasswordFile(dbPath: string, overridePath?: string): string | null {
  if (overridePath?.trim()) return overridePath.trim()
  if (dbPath === ':memory:') return null
  return join(dirname(dbPath), 'admin-initial-password.txt')
}

export function resolveReadOnlyTokenFile(dbPath: string): string | null {
  if (dbPath === ':memory:') return null
  return join(dirname(dbPath), 'admin-read-token.txt')
}

export function ensureReadOnlyAdminToken(
  dbPath: string,
  configuredToken?: string
): { token: string | null; tokenFilePath: string | null } {
  if (configuredToken?.trim()) {
    return { token: configuredToken.trim(), tokenFilePath: null }
  }
  const tokenFilePath = resolveReadOnlyTokenFile(dbPath)
  if (!tokenFilePath) return { token: null, tokenFilePath: null }
  if (existsSync(tokenFilePath)) {
    try {
      const existing = readFileSync(tokenFilePath, 'utf8')
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find((line) => line && !line.startsWith('#'))
      if (existing && existing.length >= 24) {
        return { token: existing, tokenFilePath }
      }
    } catch {}
  }
  const generated = `hb_ro_${randomBytes(24).toString('base64url')}`
  mkdirSync(dirname(tokenFilePath), { recursive: true, mode: 0o700 })
  writeFileSync(
    tokenFilePath,
    [
      '# HexBuddy Admin Console Read-Only API Token (GET /api/v1/admin/* only)',
      '# Safe for AI agents & local CLI diagnostics; cannot mutate status or change passwords.',
      generated,
      ''
    ].join('\n'),
    { encoding: 'utf8', mode: 0o600 }
  )
  return { token: generated, tokenFilePath }
}

export function ensureDefaultAdminUser(
  db: DatabaseSync,
  options: {
    dbPath: string
    defaultUsername?: string
    bootstrapFilePath?: string
    now?: number
  }
): AdminBootstrapResult {
  ensureAdminAuthTables(db)
  const username = (options.defaultUsername?.trim() || 'admin').slice(0, 32)
  const existing = db.prepare('SELECT username FROM admin_users LIMIT 1').get() as
    | { username: string }
    | undefined
  const bootstrapFilePath = resolveBootstrapPasswordFile(options.dbPath, options.bootstrapFilePath)
  if (existing) {
    return { username: existing.username, created: false, bootstrapFilePath }
  }
  const now = options.now ?? Date.now()
  const initialPassword = generateStrongPassword(24)
  const salt = randomBytes(16).toString('hex')
  const passwordHash = hashPassword(initialPassword, salt)
  db.prepare(
    `INSERT INTO admin_users (username, password_hash, password_salt, must_change_password, created_at, updated_at)
     VALUES (?, ?, ?, 1, ?, ?)`
  ).run(username, passwordHash, salt, now, now)

  if (bootstrapFilePath) {
    mkdirSync(dirname(bootstrapFilePath), { recursive: true, mode: 0o700 })
    const content = [
      '# HexBuddy Admin Console Initial Credentials (auto-generated on first boot)',
      '# This file is deleted automatically once you change the password in the web console.',
      `username=${username}`,
      `password=${initialPassword}`,
      `created_at=${new Date(now).toISOString()}`,
      ''
    ].join('\n')
    writeFileSync(bootstrapFilePath, content, { encoding: 'utf8', mode: 0o600 })
  }
  return { username, created: true, bootstrapFilePath }
}

export function verifyAdminLogin(
  db: DatabaseSync,
  username: string,
  password: string,
  now = Date.now()
): { token: string; session: AdminUserSession } | null {
  if (!username || !password || username.length > 64 || password.length > 256) return null
  const user = db
    .prepare(
      'SELECT username, password_hash, password_salt, must_change_password FROM admin_users WHERE username = ?'
    )
    .get(username) as
    | {
        username: string
        password_hash: string
        password_salt: string
        must_change_password: number
      }
    | undefined
  if (!user) return null
  const computed = Buffer.from(hashPassword(password, user.password_salt), 'hex')
  const stored = Buffer.from(user.password_hash, 'hex')
  if (computed.length !== stored.length || !timingSafeEqual(computed, stored)) return null

  const token = randomBytes(32).toString('base64url')
  const tokenHash = hashSessionToken(token)
  const expiresAt = now + SESSION_TTL_MS
  db.prepare('DELETE FROM admin_sessions WHERE expires_at < ?').run(now)
  db.prepare(
    'INSERT INTO admin_sessions (token_hash, username, created_at, expires_at) VALUES (?, ?, ?, ?)'
  ).run(tokenHash, user.username, now, expiresAt)

  return {
    token,
    session: {
      username: user.username,
      mustChangePassword: Boolean(user.must_change_password),
      expiresAt
    }
  }
}

export function readSessionCookie(cookieHeader: string | undefined): string | null {
  if (!cookieHeader) return null
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=')
    if (idx <= 0) continue
    const key = part.slice(0, idx).trim()
    if (key === SESSION_COOKIE_NAME) {
      const value = part.slice(idx + 1).trim()
      return value.length >= 20 && value.length <= 128 ? value : null
    }
  }
  return null
}

export function validateAdminSession(
  db: DatabaseSync,
  token: string | null,
  now = Date.now()
): AdminUserSession | null {
  if (!token) return null
  const tokenHash = hashSessionToken(token)
  const row = db
    .prepare(
      `SELECT s.username, s.expires_at, u.must_change_password
       FROM admin_sessions s
       JOIN admin_users u ON u.username = s.username
       WHERE s.token_hash = ?`
    )
    .get(tokenHash) as
    | { username: string; expires_at: number; must_change_password: number }
    | undefined
  if (!row || Number(row.expires_at) <= now) {
    if (row) db.prepare('DELETE FROM admin_sessions WHERE token_hash = ?').run(tokenHash)
    return null
  }
  return {
    username: row.username,
    mustChangePassword: Boolean(row.must_change_password),
    expiresAt: Number(row.expires_at)
  }
}

export function destroyAdminSession(db: DatabaseSync, token: string | null): void {
  if (!token) return
  db.prepare('DELETE FROM admin_sessions WHERE token_hash = ?').run(hashSessionToken(token))
}

export function changeAdminPassword(
  db: DatabaseSync,
  username: string,
  currentPassword: string,
  newPassword: string,
  bootstrapFilePath: string | null,
  keepToken: string | null,
  now = Date.now()
): { ok: boolean; error?: string } {
  if (typeof newPassword !== 'string' || newPassword.length < 10 || newPassword.length > 128) {
    return { ok: false, error: '新密码长度需在 10~128 位之间' }
  }
  const user = db
    .prepare('SELECT password_hash, password_salt FROM admin_users WHERE username = ?')
    .get(username) as { password_hash: string; password_salt: string } | undefined
  if (!user) return { ok: false, error: '账号不存在' }
  const computed = Buffer.from(hashPassword(currentPassword, user.password_salt), 'hex')
  const stored = Buffer.from(user.password_hash, 'hex')
  if (computed.length !== stored.length || !timingSafeEqual(computed, stored)) {
    return { ok: false, error: '当前密码不正确' }
  }
  const nextSalt = randomBytes(16).toString('hex')
  const nextHash = hashPassword(newPassword, nextSalt)
  db.prepare(
    'UPDATE admin_users SET password_hash = ?, password_salt = ?, must_change_password = 0, updated_at = ? WHERE username = ?'
  ).run(nextHash, nextSalt, now, username)
  if (keepToken) {
    db.prepare('DELETE FROM admin_sessions WHERE username = ? AND token_hash != ?').run(
      username,
      hashSessionToken(keepToken)
    )
  } else {
    db.prepare('DELETE FROM admin_sessions WHERE username = ?').run(username)
  }
  if (bootstrapFilePath && existsSync(bootstrapFilePath)) {
    try {
      unlinkSync(bootstrapFilePath)
    } catch {}
  }
  return { ok: true }
}

export function formatSessionSetCookie(token: string | null, secure: boolean): string {
  const attrs = [
    `${SESSION_COOKIE_NAME}=${token ?? ''}`,
    'Path=/api/v1/admin',
    'HttpOnly',
    'SameSite=Strict',
    token ? `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}` : 'Max-Age=0'
  ]
  if (secure) attrs.push('Secure')
  return attrs.join('; ')
}
