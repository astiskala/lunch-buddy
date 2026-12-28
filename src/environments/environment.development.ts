import { resolveLunchMoneyApiBase } from './resolve-api-base';

export const environment = {
  production: false,
  lunchmoneyApiBase: resolveLunchMoneyApiBase(),
};
