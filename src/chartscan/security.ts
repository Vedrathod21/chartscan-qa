/**
 * CHARTSCAN QA — Phase 8 Security Hardening & Phase 9 Readiness Telemetry
 * - Iframe-safe HTTP security response headers (no X-Frame-Options DENY/SAMEORIGIN so preview embeds work).
 * - Sliding-window in-memory rate limiter for API and sensitive endpoints.
 * - Real runtime readiness check & request metrics (zero fabricated values).
 */

import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';

export function securityHeaders(_req: Request, res: Response, next: NextFunction) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  next();
}

export interface RateLimiterOptions {
  windowMs: number;
  maxRequests: number;
  keyPrefix: string;
}

export class SlidingWindowRateLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(private readonly opts: RateLimiterOptions) {}

  allow(clientKey: string, now = Date.now()): { allowed: boolean; remaining: number; resetMs: number } {
    const bucketKey = `${this.opts.keyPrefix}:${clientKey}`;
    const cutoff = now - this.opts.windowMs;
    const timestamps = (this.hits.get(bucketKey) ?? []).filter((t) => t > cutoff);

    if (timestamps.length >= this.opts.maxRequests) {
      const oldest = timestamps[0] ?? now;
      this.hits.set(bucketKey, timestamps);
      return {
        allowed: false,
        remaining: 0,
        resetMs: Math.max(0, oldest + this.opts.windowMs - now),
      };
    }

    timestamps.push(now);
    this.hits.set(bucketKey, timestamps);
    if (this.hits.size > 2000) {
      for (const [k, list] of this.hits.entries()) {
        if (list.every((t) => t <= cutoff)) this.hits.delete(k);
      }
    }

    return {
      allowed: true,
      remaining: Math.max(0, this.opts.maxRequests - timestamps.length),
      resetMs: this.opts.windowMs,
    };
  }

  middleware() {
    return (req: Request, res: Response, next: NextFunction) => {
      const ip =
        (typeof req.headers['x-forwarded-for'] === 'string'
          ? req.headers['x-forwarded-for'].split(',')[0].trim()
          : '') ||
        req.socket.remoteAddress ||
        'unknown';
      const result = this.allow(ip);
      res.setHeader('X-RateLimit-Remaining', String(result.remaining));
      if (!result.allowed) {
        res.setHeader('Retry-After', String(Math.ceil(result.resetMs / 1000)));
        res.status(429).json({
          error: 'Too many requests. Please slow down and try again shortly.',
        });
        return;
      }
      next();
    };
  }
}

export class RuntimeMetrics {
  private readonly startedAt = Date.now();
  private totalRequests = 0;
  private apiRequests = 0;
  private errorResponses = 0;

  middleware() {
    return (req: Request, res: Response, next: NextFunction) => {
      this.totalRequests += 1;
      if (req.path.startsWith('/api/')) {
        this.apiRequests += 1;
      }
      res.on('finish', () => {
        if (res.statusCode >= 500) {
          this.errorResponses += 1;
        }
      });
      next();
    };
  }

  snapshot(workspaceDir: string) {
    let workspaceWritable = false;
    try {
      fs.mkdirSync(workspaceDir, { recursive: true });
      const probe = path.join(workspaceDir, '.health_probe');
      fs.writeFileSync(probe, 'ok', 'utf-8');
      fs.unlinkSync(probe);
      workspaceWritable = true;
    } catch {
      workspaceWritable = false;
    }

    const mem = process.memoryUsage();
    return {
      status: workspaceWritable ? 'ready' : 'degraded',
      uptime_seconds: Math.floor((Date.now() - this.startedAt) / 1000),
      node_version: process.version,
      workspace_writable: workspaceWritable,
      memory_rss_mb: Math.round((mem.rss / (1024 * 1024)) * 10) / 10,
      memory_heap_used_mb: Math.round((mem.heapUsed / (1024 * 1024)) * 10) / 10,
      requests_total: this.totalRequests,
      requests_api: this.apiRequests,
      responses_5xx: this.errorResponses,
      checked_at: new Date().toISOString(),
    };
  }
}
