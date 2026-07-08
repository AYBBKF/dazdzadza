/**
 * HYPERLINKS SEO MCP Server — production HTTP entry point.
 *
 * Architecture:
 *
 *   Claude / Codex
 *         |
 *         v
 *   HYPERLINKS SEO MCP Server   <-- this process (Streamable HTTP on /mcp)
 *         |
 *         v
 *   Firebase Firestore          <-- website records + per-site API tokens
 *         |
 *         v
 *   WordPress websites          <-- each running the HYPERLINKS SEO plugin
 *
 * This process never stores a website's API token in memory longer than a
 * single tool call, and never reads tokens from environment variables — see
 * lib/firebase.js and lib/tools.js. The only secrets in .env are the
 * Firebase Admin service account credentials.
 *
 * Run in production with PM2:
 *   pm2 start server.js --name hyperlinks-seo-mcp
 * or, for multi-core clustering:
 *   pm2 start ecosystem.config.cjs
 *
 * See README.md for full VPS + Nginx + SSL + PM2 deployment instructions.
 */

// Loads .env into process.env when present. In production, real env vars
// set by PM2/your hosting platform always take precedence — dotenv only
// fills in values that aren't already set.
import 'dotenv/config';

import express from 'express';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { createMcpExpressApp } from '@modelcontextprotocol/sdk/server/express.js';
import mcpRouter from './routes/mcp.js';
import healthRouter from './routes/health.js';

const PORT = Number(process.env.PORT || 3000);

// Fail fast and loudly if Firebase credentials are missing, rather than
// letting the first tool call fail with a confusing error deep in lib/firebase.js.
for (const key of ['FIREBASE_PROJECT_ID', 'FIREBASE_CLIENT_EMAIL', 'FIREBASE_PRIVATE_KEY']) {
	if (!process.env[key]) {
		console.error(`Missing required environment variable: ${key}`);
		process.exit(1);
	}
}

// createMcpExpressApp() enables DNS-rebinding protection by default when
// bound to localhost/127.0.0.1. In production this process sits behind
// Nginx (see README.md) on a fixed public hostname, so we bind broadly here.
const app = createMcpExpressApp({ host: '0.0.0.0' });

// Standard security headers (HSTS, X-Content-Type-Options, etc). TLS itself
// is terminated by Nginx in front of this process — see README.md.
app.use(helmet());

app.use(express.json({ limit: '2mb' }));

// First line of defense against request floods, applied to every route
// before it reaches MCP tool dispatch or Firestore/WordPress calls. This is
// intentionally coarse (per-IP); lib/rateLimiter.js adds a second, finer
// per-website limit around the WordPress-mutating tools specifically.
const globalLimiter = rateLimit({
	windowMs: Number(process.env.HTTP_RATE_LIMIT_WINDOW_MS || 60_000),
	max: Number(process.env.HTTP_RATE_LIMIT_MAX || 120),
	standardHeaders: true,
	legacyHeaders: false,
	message: { jsonrpc: '2.0', error: { code: -32000, message: 'Too many requests. Please slow down.' }, id: null }
});
app.use(globalLimiter);

app.use('/health', healthRouter);
app.use('/mcp', mcpRouter);

app.listen(PORT, () => {
	console.log(`HYPERLINKS SEO MCP server listening on port ${PORT}`);
	console.log(`MCP endpoint: http://localhost:${PORT}/mcp`);
	console.log(`Health check: http://localhost:${PORT}/health`);
});

// Graceful shutdown for PM