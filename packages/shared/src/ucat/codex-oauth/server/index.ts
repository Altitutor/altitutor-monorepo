import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, Json } from '../../..'

type AdminClient = SupabaseClient<Database>
type OAuthAccountRow = Pick<Database['public']['Tables']['ucat_ai_generation_oauth_accounts']['Row'], 'id' | 'updated_at'>

type EncryptedSecret = {
  v: 1
  alg: 'aes-256-gcm'
  iv: string
  tag: string
  ciphertext: string
}

type CodexTokens = {
  accessToken: string
  refreshToken?: string | null
  idToken?: string | null
  expiresAt?: number | null
  accountId: string
}

const DEFAULT_CLIENT_ID = 'app_EMoamEEZ73f0CkXaXp7hrann'
const DEFAULT_ISSUER = 'https://auth.openai.com'
export const CODEX_BASE_URL = 'https://chatgpt.com/backend-api/codex'
const REFRESH_MARGIN_MS = 5 * 60 * 1000

function encryptionKey(): Buffer {
  const raw = process.env.UCAT_CODEX_OAUTH_ENCRYPTION_KEY
  if (!raw) {
    throw new Error('UCAT_CODEX_OAUTH_ENCRYPTION_KEY is not configured')
  }

  const maybeBase64 = Buffer.from(raw, 'base64')
  if (maybeBase64.length === 32 && maybeBase64.toString('base64').replace(/=+$/u, '') === raw.replace(/=+$/u, '')) {
    return maybeBase64
  }

  if (Buffer.byteLength(raw, 'utf8') === 32) {
    return Buffer.from(raw, 'utf8')
  }

  return createHash('sha256').update(raw).digest()
}

export function encryptSecret(value: string): EncryptedSecret {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv)
  const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
  return {
    v: 1,
    alg: 'aes-256-gcm',
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    ciphertext: ciphertext.toString('base64'),
  }
}

function decryptSecret(secret: Json): string | null {
  if (!secret) return null
  if (typeof secret !== 'object' || Array.isArray(secret) ||
    secret.v !== 1 || secret.alg !== 'aes-256-gcm' ||
    typeof secret.iv !== 'string' || typeof secret.tag !== 'string' || typeof secret.ciphertext !== 'string') {
    throw new Error('Unsupported Codex OAuth token encryption format')
  }
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), Buffer.from(secret.iv, 'base64'))
  decipher.setAuthTag(Buffer.from(secret.tag, 'base64'))
  return Buffer.concat([
    decipher.update(Buffer.from(secret.ciphertext, 'base64')),
    decipher.final(),
  ]).toString('utf8')
}

function decodeBase64Url(value: string): string | null {
  try {
    const base64 = value.replace(/-/g, '+').replace(/_/g, '/')
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4)
    return Buffer.from(padded, 'base64').toString('utf8')
  } catch {
    return null
  }
}

function parseJwtClaims(token?: string | null): Record<string, unknown> | null {
  if (!token) return null
  const [, payload] = token.split('.')
  if (!payload) return null
  const decoded = decodeBase64Url(payload)
  if (!decoded) return null
  try {
    const parsed = JSON.parse(decoded)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

export function deriveAccountId(tokens: Pick<CodexTokens, 'accessToken' | 'idToken'> & { accountId?: string | null }): string | null {
  if (tokens.accountId) return tokens.accountId
  for (const token of [tokens.idToken, tokens.accessToken]) {
    const claims = parseJwtClaims(token)
    const auth = claims?.['https://api.openai.com/auth']
    if (auth && typeof auth === 'object' && !Array.isArray(auth)) {
      const accountId = (auth as { chatgpt_account_id?: unknown }).chatgpt_account_id
      if (typeof accountId === 'string' && accountId.trim()) return accountId
    }
  }
  return null
}

async function refreshTokens(tokens: CodexTokens): Promise<CodexTokens | null> {
  if (!tokens.refreshToken) return null
  const response = await fetch(`${DEFAULT_ISSUER}/oauth/token`, {
    method: 'POST',
    signal: AbortSignal.timeout(10_000),
    redirect: 'error',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: tokens.refreshToken,
      client_id: DEFAULT_CLIENT_ID,
      scope: 'openid profile email offline_access',
    }).toString(),
  })
  if (!response.ok) return null

  const payload = (await response.json()) as {
    access_token?: string
    refresh_token?: string
    id_token?: string
    expires_in?: number
  }
  if (!payload.access_token) return null

  const next: CodexTokens = {
    accessToken: payload.access_token,
    refreshToken: payload.refresh_token ?? tokens.refreshToken,
    idToken: payload.id_token ?? tokens.idToken,
    expiresAt: Date.now() + (payload.expires_in ?? 3600) * 1000,
    accountId: tokens.accountId,
  }
  next.accountId = deriveAccountId(next) ?? tokens.accountId
  return next
}

async function loadTokensForProvider(admin: AdminClient, providerId: string) {
  const { data, error } = await admin
    .from('ucat_ai_generation_oauth_accounts')
    .select('id, account_id, access_token_ciphertext, refresh_token_ciphertext, id_token_ciphertext, expires_at, updated_at')
    .eq('provider_id', providerId)
    .eq('status', 'connected')
    .maybeSingle()

  if (error || !data) {
    throw new Error('Codex OAuth account is not connected for this provider')
  }

  const accessToken = decryptSecret(data.access_token_ciphertext)
  if (!accessToken) {
    throw new Error('Codex OAuth access token is missing')
  }

  return {
    account: data,
    tokens: {
      accessToken,
      refreshToken: decryptSecret(data.refresh_token_ciphertext),
      idToken: decryptSecret(data.id_token_ciphertext),
      expiresAt: data.expires_at ? new Date(data.expires_at).getTime() : null,
      accountId: data.account_id,
    },
  }
}

async function saveRefreshedTokens(admin: AdminClient, account: OAuthAccountRow, tokens: CodexTokens) {
  const { data, error } = await admin
    .from('ucat_ai_generation_oauth_accounts')
    .update({
      access_token_ciphertext: encryptSecret(tokens.accessToken),
      refresh_token_ciphertext: tokens.refreshToken ? encryptSecret(tokens.refreshToken) : null,
      id_token_ciphertext: tokens.idToken ? encryptSecret(tokens.idToken) : null,
      expires_at: tokens.expiresAt ? new Date(tokens.expiresAt).toISOString() : null,
      account_id: tokens.accountId,
      status: 'connected',
      last_error: null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', account.id)
    .eq('status', 'connected')
    .eq('updated_at', account.updated_at)
    .select('id')
    .maybeSingle()
  if (error) throw error
  return Boolean(data)
}

async function markRefreshFailed(admin: AdminClient, account: OAuthAccountRow) {
  await admin
    .from('ucat_ai_generation_oauth_accounts')
    .update({
      status: 'refresh_failed',
      last_error: 'Codex OAuth token refresh failed',
      updated_at: new Date().toISOString(),
    })
    .eq('id', account.id)
    .eq('status', 'connected')
    .eq('updated_at', account.updated_at)
}

export async function getFreshCodexTokens(admin: AdminClient, providerId: string): Promise<Pick<CodexTokens, 'accessToken' | 'accountId'>> {
  const { account, tokens } = await loadTokensForProvider(admin, providerId)
  const expiresAt = tokens.expiresAt ?? 0
  if (expiresAt && expiresAt > Date.now() + REFRESH_MARGIN_MS) {
    return { accessToken: tokens.accessToken, accountId: tokens.accountId }
  }

  const refreshed = await refreshTokens(tokens)
  if (!refreshed) {
    if (expiresAt && expiresAt <= Date.now()) {
      await markRefreshFailed(admin, account)
      throw new Error('Codex OAuth access token expired and refresh failed')
    }
    return { accessToken: tokens.accessToken, accountId: tokens.accountId }
  }

  const stored = await saveRefreshedTokens(admin, account, refreshed)
  const currentTokens = stored ? refreshed : (await loadTokensForProvider(admin, providerId)).tokens
  return { accessToken: currentTokens.accessToken, accountId: currentTokens.accountId }
}
