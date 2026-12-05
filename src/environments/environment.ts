import { resolveLunchMoneyApiBase } from './resolve-api-base';

export interface Environment {
  production: boolean;
  lunchmoneyApiBase: string;
}

export const environment: Environment = {
  production: true,
  lunchmoneyApiBase: resolveLunchMoneyApiBase(),
};
