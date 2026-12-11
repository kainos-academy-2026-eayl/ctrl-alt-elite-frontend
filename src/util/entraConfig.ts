const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface EntraConfig {
  tenantId: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

export function entraConfig(env: NodeJS.ProcessEnv): EntraConfig | undefined {
  if (
    env.ENTRA_STAFF_ENABLED === undefined ||
    env.ENTRA_STAFF_ENABLED === 'false'
  )
    return undefined;
  if (env.ENTRA_STAFF_ENABLED !== 'true')
    throw new Error('ENTRA_STAFF_ENABLED must be true or false.');
  const {
    ENTRA_TENANT_ID: tenantId,
    ENTRA_CLIENT_ID: clientId,
    ENTRA_CLIENT_SECRET: clientSecret,
    ENTRA_REDIRECT_URI: redirectUri,
  } = env;
  if (
    !tenantId ||
    !uuid.test(tenantId) ||
    !clientId ||
    !uuid.test(clientId) ||
    !clientSecret ||
    !redirectUri
  ) {
    throw new Error(
      'Entra tenant, client, client secret and redirect URI must be configured.',
    );
  }
  const url = new URL(redirectUri);
  if (
    (url.protocol !== 'https:' &&
      !(url.protocol === 'http:' && url.hostname === 'localhost')) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== '/auth/microsoft/callback'
  )
    throw new Error(
      'ENTRA_REDIRECT_URI must be the HTTPS Microsoft callback URL (localhost HTTP is permitted).',
    );
  return {
    tenantId: tenantId.toLowerCase(),
    clientId: clientId.toLowerCase(),
    clientSecret,
    redirectUri,
  };
}
