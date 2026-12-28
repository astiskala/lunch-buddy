#!/usr/bin/env node
/**
 * @fileoverview Installs Playwright browsers while avoiding unsupported system
 * dependency installs in CI environments such as Vercel.
 */

import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const skipExplicitly =
  ['1', 'true'].includes(
    String(process.env.PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD ?? '').toLowerCase()
  ) || process.env.PLAYWRIGHT_SKIP_INSTALL === '1';

if (skipExplicitly) {
  console.log('Skipping Playwright browser download (explicit opt-out).');
  process.exit(0);
}

const isVercel = Boolean(process.env.VERCEL);
const isLinux = process.platform === 'linux';
const shouldInstallDeps = isLinux && !isVercel;

if (isVercel) {
  console.log('Skipping Playwright browser download on Vercel builds.');
  process.exit(0);
}

const playwright = fileURLToPath(import.meta.resolve('@playwright/test/cli'));

const runInstall = args =>
  spawnSync(process.execPath, [playwright, ...args], {
    stdio: 'inherit',
    shell: false,
  });

const tryInstall = (args, allowFallback) => {
  const result = runInstall(args);

  if (result.error) {
    console.error('Failed to execute Playwright CLI:', result.error);
    process.exit(1);
  }

  if ((result.status ?? 0) === 0) {
    return;
  }

  if (allowFallback) {
    console.warn(
      'Playwright install with system dependencies failed; retrying without --with-deps.'
    );
    tryInstall(['install', 'chromium'], false);
    return;
  }

  process.exit(result.status ?? 1);
};

const initialArgs = shouldInstallDeps
  ? ['install', '--with-deps', 'chromium']
  : ['install', 'chromium'];

tryInstall(initialArgs, shouldInstallDeps);
