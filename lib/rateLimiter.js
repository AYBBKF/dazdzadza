/**
 * Lightweight in-memory sliding-window rate limiter.
 *
 * Used inside lib/tools.js to throttle per-website tool calls (mainly the
 * WordPress-mutating ones: create_blog_post, update_post, delete_post),
 * independent of whichever transport (HTTP or stdio) the call came through.
 *
 * This complements — it does not replace — the HTTP-layer rate limiting in
 * server.js (express-rate-limit), which protects the whole server from
 * request floods before they even reach MCP tool dispatch.
 *
 * SCALING NOTE: this limiter's state lives in the process's memory. That's
 * fine for a single Node process, but if you run this server as a PM2
 * cluster with multiple workers (recommended for "thousands of websites"
 * scale), each worker has its own independent counters, so the effective
 * limit becomes (per-worker limit × worker count). For a hard global limit
 * across all workers, replace the Map below with a shared store such as
 * Redis (e.g. the `rate-limit-redis` package) — the checkRateLimit()
 * function signature is intentionally small so that swap is a one-file change.
 */

const DEFAULT_MAX_REQUESTS = Number(process.env.TOOL_RATE_LIMIT_MAX || 30);
const DEFAULT_WINDOW_MS = Number(process.env.TOOL_RATE_LIMIT_WINDOW_MS || 60_000);

/** @type {Map<string, {windowStart: number, count: number}>} */
const buckets = new Map();

// Periodically drop buckets that haven't been touched recently, so long-running
// processes serving thousands of distinct website_id keys don't leak memory.
const SWEEP_INTERVAL_MS = 5 * 60_000;
setInterval(() => {
	const now = Date.now();
	for (const [key, bucket] of buckets.entries()) {
		if (now - bucket.windowStart > DEFAULT_WINDOW_MS * 2) {
			buckets.delete(key);
		}
	}
}, SWEEP_INTERVAL_MS).unref();

/**
 * Checks and records one "hit" against the given key's rate limit bucket.
 *
 * @param {string} key Identifier to rate limit on, e.g. `post:{websiteId}`.
 * @param {{max?: number, windowMs?: number}} [options]
 * @returns {{allowed: boolean, retryAfterMs: number}}
 */
export function checkRateLimit(key, options = {}) {
	const max = options.max ?? DEFAULT_MAX_REQUESTS;
	const windowMs = options.windowMs ?? DEFAULT_WINDOW_MS;
	const now = Date.now();

	let bucket = buckets.get(key);

	if (!bucket || now - bucket.windowStart >= windowMs) {
		bucket = { windowStart: now, count: 0 };
		buckets.set(key, bucket);
	}

	bucket.count += 1;

	if (bucket.count > max) {
		return { allowed: false, retryAfterMs: windowMs - (now - bucket.windowStart) };
	}

	return { allowed: true, retryAfterMs: 0 };
}
