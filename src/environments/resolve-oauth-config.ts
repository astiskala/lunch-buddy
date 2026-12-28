import { runtimeEnv as runtimeEnvironment } from './runtime-env.generated';
import { DEFAULT_API_BASE } from './resolve-api-base';

// The client ID identifies the app and is not a secret.
const DEFAULT_CLIENT_ID = 'oauth_68b7a290-678e-474b-8877-dfa0b476894a';
const DEFAULT_ISSUER = 'https://api.lunchmoney.app';

type MaybeEnvironment = Record<string, string | undefined>;

type OAuthEnvironmentKey =
  | 'NG_APP_LUNCHMONEY_OAUTH_CLIENT_ID'
  | 'NG_APP_LUNCHMONEY_OAUTH_ISSUER'
  | 'NG_APP_LUNCHMONEY_OAUTH_API_BASE';

declare const process: { env?: MaybeEnvironment } | undefined;

export interface LunchMoneyOAuthConfig {
  clientId: string;
  issuer: string;
  /**
   * API base that accepts tokens from this issuer.
   */
  apiBase: string;
}

const readValue = (key: OAuthEnvironmentKey): string | undefined => {
  let fromImportMeta: string | undefined;
  try {
    const meta = import.meta as { env?: MaybeEnvironment } | undefined;
    fromImportMeta = meta?.env?.[key];
  } catch {
    fromImportMeta = undefined;
  }

  let fromProcess: string | undefined;
  try {
    fromProcess = process?.env?.[key];
  } catch {
    fromProcess = undefined;
  }

  const globalCandidate = globalThis as typeof globalThis &
    Partial<Record<OAuthEnvironmentKey, string>> & {
      process?: { env?: MaybeEnvironment };
    };

  const value =
    fromImportMeta ??
    fromProcess ??
    runtimeEnvironment[key] ??
    globalCandidate[key] ??
    globalCandidate.process?.env?.[key];

  const trimmed = value?.trim();
  return trimmed === '' ? undefined : trimmed;
};

const trimTrailingSlashes = (value: string): string => {
  let result = value;
  while (result.endsWith('/')) {
    result = result.slice(0, -1);
  }
  return result;
};

export const resolveLunchMoneyOAuthConfig = (): LunchMoneyOAuthConfig => {
  const issuer = trimTrailingSlashes(
    readValue('NG_APP_LUNCHMONEY_OAUTH_ISSUER') ?? DEFAULT_ISSUER
  );

  return {
    clientId:
      readValue('NG_APP_LUNCHMONEY_OAUTH_CLIENT_ID') ?? DEFAULT_CLIENT_ID,
    issuer,
    apiBase: trimTrailingSlashes(
      readValue('NG_APP_LUNCHMONEY_OAUTH_API_BASE') ?? DEFAULT_API_BASE
    ),
  };
};
