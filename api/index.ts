/**
 * Vercel Serverless Function entry point for all `/api/*` routes.
 * Reuses the shared Express app singleton across warm invocations.
 */

import { createChartScanApp } from '../src/server/createApp';

const app = createChartScanApp();

export default app;
