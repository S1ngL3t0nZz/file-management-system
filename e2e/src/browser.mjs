import fs from 'node:fs';
import { chromium } from 'playwright-core';

const WINDOWS_CHROME_PATHS = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
];

const WINDOWS_EDGE_PATHS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
];

function stripTrailingSlashes(url) {
  return String(url || '').trim().replace(/\/+$/, '');
}

export function getConfig() {
  const baseUrl = stripTrailingSlashes(process.env.E2E_BASE_URL || 'http://localhost:8080');
  const apiUrl = stripTrailingSlashes(process.env.E2E_API_URL || baseUrl);
  const headless = process.env.E2E_HEADLESS !== 'false';
  const channel = (process.env.E2E_CHANNEL || process.env.E2E_BROWSER_CHANNEL || '').trim();
  const browserPath = (process.env.E2E_BROWSER_PATH || '').trim();
  const rawTimeout = Number(process.env.E2E_TIMEOUT_MS);
  const timeoutMs = Number.isFinite(rawTimeout) && rawTimeout > 0 ? rawTimeout : 10000;

  return {
    baseUrl,
    apiUrl,
    headless,
    channel,
    browserPath,
    timeoutMs,
  };
}

export async function launchBrowser(options = {}) {
  const config = getConfig();
  const headless = options.headless ?? config.headless;
  const requestedChannel = (options.channel ?? config.channel).trim();
  const requestedPath = (options.browserPath ?? config.browserPath).trim();
  const attempts = [];

  if (requestedPath) {
    try {
      const browser = await chromium.launch({
        executablePath: requestedPath,
        headless,
      });
      return { browser, launcher: `executablePath:${requestedPath}` };
    } catch (error) {
      attempts.push(`executablePath(${requestedPath}): ${error?.message || String(error)}`);
    }
  }

  const channels = requestedChannel ? [requestedChannel] : ['chrome', 'msedge'];
  for (const channel of channels) {
    try {
      const browser = await chromium.launch({
        channel,
        headless,
      });
      return { browser, launcher: `channel:${channel}` };
    } catch (error) {
      attempts.push(`channel(${channel}): ${error?.message || String(error)}`);
    }
  }

  let fallbackPaths;
  if (requestedChannel === 'chrome') {
    fallbackPaths = WINDOWS_CHROME_PATHS;
  } else if (requestedChannel === 'msedge') {
    fallbackPaths = WINDOWS_EDGE_PATHS;
  } else {
    fallbackPaths = [
      WINDOWS_CHROME_PATHS[0],
      ...WINDOWS_EDGE_PATHS,
      WINDOWS_CHROME_PATHS[1],
    ];
  }

  for (const executablePath of fallbackPaths) {
    if (!fs.existsSync(executablePath)) {
      attempts.push(`path(${executablePath}): not found`);
      continue;
    }
    try {
      const browser = await chromium.launch({
        executablePath,
        headless,
      });
      return { browser, launcher: `executablePath:${executablePath}` };
    } catch (error) {
      attempts.push(`path(${executablePath}): ${error?.message || String(error)}`);
    }
  }

  throw new Error(
    `Failed to launch local Chrome/Edge browser without downloading binaries. Attempts:\n- ${attempts.join('\n- ')}`,
  );
}
