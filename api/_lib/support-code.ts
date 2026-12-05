import { isValidSupportCode, normalizeSupportCode } from './utils';

export function normalizeValidSupportCode(value: string): string | undefined {
  const supportCode = normalizeSupportCode(value);
  return isValidSupportCode(supportCode) ? supportCode : undefined;
}
