/**
 * Vercel Serverless Function handler for all `/api/*` routes.
 * Bundled by `npm run build:api` into `api/index.js` so Node.js ESM runs cleanly
 * on Vercel with zero extensionless TypeScript import errors (`ERR_MODULE_NOT_FOUND`).
 */

import type { IncomingMessage, ServerResponse } from 'node:http';
import { createChartScanApp } from './createApp';

const app = createChartScanApp();

function restoreRewrittenApiUrl(req: IncomingMessage) {
  const rawUrl = req.url ?? '/';
  if (!rawUrl.includes('__chartscan_path=')) return;

  try {
    const parsed = new URL(rawUrl, 'http://localhost');
    const matchedPath = parsed.searchParams.get('__chartscan_path');
    if (!matchedPath) return;
    parsed.searchParams.delete('__chartscan_path');

    const normalized = matchedPath.startsWith('/') ? matchedPath : `/${matchedPath}`;
    const rest = parsed.searchParams.toString();
    req.url = `/api${normalized}${rest ? `?${rest}` : ''}`;
  } catch {
    // Keep original req.url if URL parsing fails
  }
}

export default function handler(req: IncomingMessage, res: ServerResponse) {
  restoreRewrittenApiUrl(req);
  return app(req as Parameters<typeof app>[0], res as Parameters<typeof app>[1]);
}
