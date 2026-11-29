import { deriveAccountId } from '@altitutor/shared/ucat/codex-oauth/server';

export { deriveAccountId, encryptSecret } from '@altitutor/shared/ucat/codex-oauth/server';

export type CodexOAuthTokens = {
  accessToken: string;
  refreshToken?: string | null;
  idToken?: string | null;
  expiresAt?: number | null;
  accountId?: string | null;
};

const DEFAULT_CLIENT_ID = 'app_EMoamEEZ73f0CkXaXp7hrann';
const DEFAULT_ISSUER = 'https://auth.openai.com';

export async function startCodexDeviceFlow(): Promise<{
  deviceAuthId: string;
  userCode: string;
  verificationUrl: string;
  intervalSeconds: number;
}> {
  const response = await fetch(`${DEFAULT_ISSUER}/api/accounts/deviceauth/usercode`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_id: DEFAULT_CLIENT_ID }),
  });

  if (!response.ok) {
    throw new Error(`Failed to start Codex OAuth device flow: ${await response.text()}`);
  }

  const json = (await response.json()) as {
    device_auth_id?: string;
    user_code?: string;
    interval?: number | string;
  };

  if (!json.device_auth_id || !json.user_code) {
    throw new Error('Codex OAuth device flow did not return a device code');
  }

  const intervalSeconds = typeof json.interval === 'number' ? json.interval : Number.parseInt(json.interval ?? '5', 10);
  return {
    deviceAuthId: json.device_auth_id,
    userCode: json.user_code,
    verificationUrl: `${DEFAULT_ISSUER}/codex/device`,
    intervalSeconds: Number.isFinite(intervalSeconds) ? intervalSeconds : 5,
  };
}

async function exchangeAuthorizationCode(params: {
  authorizationCode: string;
  codeVerifier: string;
}): Promise<CodexOAuthTokens> {
  const response = await fetch(`${DEFAULT_ISSUER}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code: params.authorizationCode,
      redirect_uri: `${DEFAULT_ISSUER}/deviceauth/callback`,
      client_id: DEFAULT_CLIENT_ID,
      code_verifier: params.codeVerifier,
    }).toString(),
  });

  if (!response.ok) {
    throw new Error(`Codex OAuth token exchange failed: ${await response.text()}`);
  }

  const token = (await response.json()) as {
    access_token?: string;
    refresh_token?: string;
    id_token?: string;
    expires_in?: number;
  };

  if (!token.access_token) {
    throw new Error('Codex OAuth token exchange did not return an access token');
  }

  const tokens: CodexOAuthTokens = {
    accessToken: token.access_token,
    refreshToken: token.refresh_token ?? null,
    idToken: token.id_token ?? null,
    expiresAt: Date.now() + (token.expires_in ?? 3600) * 1000,
  };
  tokens.accountId = deriveAccountId(tokens);
  return tokens;
}

export async function completeCodexDeviceFlow(params: {
  deviceAuthId: string;
  userCode: string;
}): Promise<CodexOAuthTokens | null> {
  const response = await fetch(`${DEFAULT_ISSUER}/api/accounts/deviceauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      device_auth_id: params.deviceAuthId,
      user_code: params.userCode,
    }),
  });

  if (response.status === 403 || response.status === 404) return null;

  if (!response.ok) {
    throw new Error(`Codex OAuth device authorization failed: ${await response.text()}`);
  }

  const grant = (await response.json()) as {
    authorization_code?: string;
    code_verifier?: string;
  };

  if (!grant.authorization_code || !grant.code_verifier) {
    throw new Error('Codex OAuth authorization grant was incomplete');
  }

  return exchangeAuthorizationCode({
    authorizationCode: grant.authorization_code,
    codeVerifier: grant.code_verifier,
  });
}
