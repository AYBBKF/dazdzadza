/**
 * Thin HTTP client for the HYPERLINKS SEO WordPress plugin's REST API.
 *
 * Every function here takes the target site's URL and API token explicitly
 * (both read from Firestore by the caller — see lib/firebase.js) rather than
 * from environment variables, since this server talks to thousands of
 * different WordPress sites, each with its own token.
 *
 * All requests carry the `X-Hyperlinks-SEO-Token` header the plugin expects.
 * None of these functions ever log or return the token itself.
 */

const REQUEST_TIMEOUT_MS = 15000;

/**
 * Performs a fetch() against a HYPERLINKS SEO WordPress REST endpoint with a
 * timeout and consistent error/response shape.
 *
 * @param {string} websiteUrl Base site URL, no trailing slash required.
 * @param {string} apiToken The site's permanent HYPERLINKS SEO token.
 * @param {string} path REST path, e.g. "/wp-json/hyperlinks-seo/v1/status".
 * @param {RequestInit} [options]
 * @returns {Promise<{ok: boolean, status: number, data: any}>}
 */
async function callWordPress(websiteUrl, apiToken, path, options = {}) {
	const baseUrl = (websiteUrl || '').replace(/\/+$/, '');
	const url = `${baseUrl}${path}`;

	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

	try {
		const response = await fetch(url, {
			...options,
			signal: controller.signal,
			headers: {
				'Content-Type': 'application/json',
				'X-Hyperlinks-SEO-Token': apiToken,
				...(options.headers || {})
			}
		});

		let data;
		try {
			data = await response.json();
		} catch (err) {
			data = { message: 'Non-JSON response from WordPress site.' };
		}

		return { ok: response.ok, status: response.status, data };
	} catch (err) {
		if (err.name === 'AbortError') {
			return { ok: false, status: 0, data: { message: `Request timed out after ${REQUEST_TIMEOUT_MS}ms.` } };
		}
		return { ok: false, status: 0, data: { message: err.message || 'Network error contacting WordPress site.' } };
	} finally {
		clearTimeout(timeout);
	}
}

/**
 * GET /wp-json/hyperlinks-seo/v1/status
 *
 * @param {string} websiteUrl
 * @param {string} apiToken
 */
export function checkStatus(websiteUrl, apiToken) {
	return callWordPress(websiteUrl, apiToken, '/wp-json/hyperlinks-seo/v1/status', { method: 'GET' });
}

/**
 * POST /wp-json/hyperlinks-seo/v1/create-post
 *
 * @param {string} websiteUrl
 * @param {string} apiToken
 * @param {object} payload { title, content, status, backlink_url, anchor_text, category?, tags? }
 */
export function createPost(websiteUrl, apiToken, payload) {
	return callWordPress(websiteUrl, apiToken, '/wp-json/hyperlinks-seo/v1/create-post', {
		method: 'POST',
		body: JSON.stringify(payload)
	});
}

/**
 * PUT /wp-json/hyperlinks-seo/v1/update-post/{id}
 *
 * @param {string} websiteUrl
 * @param {string} apiToken
 * @param {number|string} postId
 * @param {object} payload Any subset of { title, content, status, backlink_url, anchor_text, category, tags }
 */
export function updatePost(websiteUrl, apiToken, postId, payload) {
	return callWordPress(websiteUrl, apiToken, `/wp-json/hyperlinks-seo/v1/update-post/${encodeURIComponent(postId)}`, {
		method: 'PUT',
		body: JSON.stringify(payload)
	});
}

/**
 * DELETE /wp-json/hyperlinks-seo/v1/delete-post/{id}
 *
 * @param {string} websiteUrl
 * @param {string} apiToken
 * @param {number|string} postId
 */
export function deletePost(websiteUrl, apiToken, postId) {
	return callWordPress(websiteUrl, apiToken, `/wp-json/hyperlinks-seo/v1/delete-post/${encodeURIComponent(postId)}`, {
		method: 'DELETE'
	});
}

/**
 * GET /wp-json/hyperlinks-seo/v1/list-posts
 *
 * @param {string} websiteUrl
 * @param {string} apiToken
 * @param {{page?: number, perPage?: number, status?: string}} [query]
 */
export function listPosts(websiteUrl, apiToken, query = {}) {
	const params = new URLSearchParams();

	if (query.page) params.set('page', String(query.page));
	if (query.perPage) params.set('per_page', String(query.perPage));
	if (query.status) params.set('status', query.status);

	const qs = params.toString();
	const path = `/wp-json/hyperlinks-seo/v1/list-posts${qs ? `?${qs}` : ''}`;

	return callWordPress(websiteUrl, apiToken, path, { method: 'GET' });
}
