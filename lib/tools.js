/**
 * Shared MCP tool definitions for the HYPERLINKS SEO server.
 *
 * Transport-agnostic: registerHyperlinksSeoTools(server) is called by both
 * server.js (Streamable HTTP) and stdio-server.js (Claude Desktop), so the
 * exact same validated, rate-limited, security-checked logic runs no matter
 * how the tool call arrived.
 *
 * Security rules enforced in this file (see README.md "Security" section):
 *   - apiToken and Firebase credentials are NEVER included in any tool result.
 *   - Every WordPress-calling tool rejects websites whose Firestore `status`
 *     is not "approved".
 *   - Every input is validated by the zod schemas in lib/validation.js
 *     before a handler even runs (enforced by the MCP SDK itself).
 *   - Mutating calls (create/update/delete) are rate-limited per website_id.
 */

import {
	listApprovedWebsites,
	getWebsiteSanitized,
	getWebsiteWithToken,
	isApproved,
	updateWebsiteMeta
} from './firebase.js';
import * as wp from './wordpress-client.js';
import { checkRateLimit } from './rateLimiter.js';
import {
	listWebsitesInputSchema,
	getWebsiteInputSchema,
	checkConnectionInputSchema,
	createBlogPostInputSchema,
	updatePostInputSchema,
	deletePostInputSchema,
	listPostsInputSchema
} from './validation.js';

/**
 * Builds a standard MCP tool error result. Never pass secrets into `message`.
 *
 * @param {string} message
 * @returns {{content: [{type: 'text', text: string}], isError: true}}
 */
function toolError(message) {
	return { content: [{ type: 'text', text: message }], isError: true };
}

/**
 * Builds a standard MCP tool success result with both a human-readable text
 * summary and machine-readable structured data.
 *
 * @param {string} text
 * @param {object} structured
 */
function toolSuccess(text, structured) {
	return { content: [{ type: 'text', text }], structuredContent: structured };
}

/**
 * Enforces the per-website rate limit for mutating WordPress calls. Returns
 * a tool error result if the caller should be blocked, or null if allowed.
 *
 * @param {string} action e.g. "create_blog_post"
 * @param {string} websiteId
 */
function enforceRateLimit(action, websiteId) {
	const result = checkRateLimit(`${action}:${websiteId}`);

	if (!result.allowed) {
		const retryAfterSeconds = Math.ceil(result.retryAfterMs / 1000);
		return toolError(`Rate limit exceeded for this website. Please retry in ${retryAfterSeconds}s.`);
	}

	return null;
}

/**
 * Loads a website's full record (including apiToken) and checks it exists
 * and is approved. Returns either { website } or { error: <tool error result> }.
 *
 * @param {string} websiteId
 */
async function loadApprovedWebsiteOrError(websiteId) {
	const website = await getWebsiteWithToken(websiteId);

	if (!website) {
		return { error: toolError(`No website found with id "${websiteId}".`) };
	}

	if (!isApproved(website)) {
		return { error: toolError(`Website "${websiteId}" is not approved. Current status: ${website.status ?? 'unknown'}.`) };
	}

	if (!website.apiToken) {
		return { error: toolError(`Website "${websiteId}" has no API token on file. Ask the site owner to reconnect the HYPERLINKS SEO plugin.`) };
	}

	return { website };
}

/**
 * Registers all seven HYPERLINKS SEO tools on the given McpServer instance.
 *
 * @param {import('@modelcontextprotocol/sdk/server/mcp.js').McpServer} server
 */
export function registerHyperlinksSeoTools(server) {
	// ------------------------------------------------------------------
	// 1. list_websites
	// ------------------------------------------------------------------
	server.registerTool(
		'list_websites',
		{
			title: 'List approved HYPERLINKS SEO websites',
			description:
				'Returns every approved website connected to HYPERLINKS SEO. Never includes the API token. Use this to discover which website_id to pass to the other tools.',
			inputSchema: listWebsitesInputSchema
		},
		async () => {
			try {
				const websites = await listApprovedWebsites();

				const summary = websites.map((site) => ({
					website_id: site.id,
					website_name: site.websiteName,
					website_url: site.websiteUrl,
					dr: site.dr,
					organic_traffic: site.organicTraffic,
					niche: site.niche,
					language: site.language
				}));

				return toolSuccess(`Found ${summary.length} approved website(s).`, { websites: summary });
			} catch (err) {
				return toolError(`Failed to list websites: ${err.message}`);
			}
		}
	);

	// ------------------------------------------------------------------
	// 2. get_website
	// ------------------------------------------------------------------
	server.registerTool(
		'get_website',
		{
			title: 'Get HYPERLINKS SEO website details',
			description: 'Returns full details for a single website by id. Never includes the API token.',
			inputSchema: getWebsiteInputSchema
		},
		async ({ website_id }) => {
			try {
				const website = await getWebsiteSanitized(website_id);

				if (!website) {
					return toolError(`No website found with id "${website_id}".`);
				}

				return toolSuccess(`Website "${website.websiteName ?? website_id}" details retrieved.`, website);
			} catch (err) {
				return toolError(`Failed to get website: ${err.message}`);
			}
		}
	);

	// ------------------------------------------------------------------
	// 3. check_connection
	// ------------------------------------------------------------------
	server.registerTool(
		'check_connection',
		{
			title: 'Check HYPERLINKS SEO plugin connection',
			description: 'Verifies the WordPress site is reachable and the stored API token is valid.',
			inputSchema: checkConnectionInputSchema
		},
		async ({ website_id }) => {
			const { website, error } = await loadApprovedWebsiteOrError(website_id);
			if (error) return error;

			const result = await wp.checkStatus(website.websiteUrl, website.apiToken);

			if (!result.ok) {
				// Best-effort bookkeeping; a failed status check should not itself
				// throw if Firestore is briefly unavailable.
				await updateWebsiteMeta(website_id, { mcpConnected: false }).catch(() => {});

				return toolError(
					`Connection check failed (HTTP ${result.status}): ${result.data && result.data.message ? result.data.message : JSON.stringify(result.data)}`
				);
			}

			const pluginVersion = result.data.plugin_name ? result.data.plugin_version ?? null : null;

			await updateWebsiteMeta(website_id, {
				mcpConnected: true,
				...(result.data.plugin_version ? { pluginVersion: result.data.plugin_version } : {})
			}).catch(() => {});

			return toolSuccess(`Website "${website.websiteName ?? website_id}" is connected.`, {
				connected: true,
				plugin_version: pluginVersion,
				site_name: result.data.site_name ?? null,
				website_url: result.data.website ?? website.websiteUrl
			});
		}
	);

	// ------------------------------------------------------------------
	// 4. create_blog_post
	// ------------------------------------------------------------------
	server.registerTool(
		'create_blog_post',
		{
			title: 'Create a WordPress blog post with a backlink',
			description:
				'Creates a blog post on an approved website. The content must literally contain both backlink_url and anchor_text (e.g. as an <a> tag), or the WordPress site will reject the request.',
			inputSchema: createBlogPostInputSchema
		},
		async ({ website_id, ...payload }) => {
			const { website, error } = await loadApprovedWebsiteOrError(website_id);
			if (error) return error;

			const limited = enforceRateLimit('create_blog_post', website_id);
			if (limited) return limited;

			const result = await wp.createPost(website.websiteUrl, website.apiToken, payload);

			if (!result.ok) {
				return toolError(
					`Post creation failed (HTTP ${result.status}): ${result.data && result.data.message ? result.data.message : JSON.stringify(result.data)}`
				);
			}

			return toolSuccess(`Post created on "${website.websiteName ?? website_id}": ${result.data.post_url}`, {
				post_id: result.data.post_id,
				post_url: result.data.post_url,
				status: result.data.status
			});
		}
	);

	// ------------------------------------------------------------------
	// 5. delete_post
	// ------------------------------------------------------------------
	server.registerTool(
		'delete_post',
		{
			title: 'Delete a WordPress post',
			description: 'Deletes (trashes) a post on an approved website by post_id.',
			inputSchema: deletePostInputSchema
		},
		async ({ website_id, post_id }) => {
			const { website, error } = await loadApprovedWebsiteOrError(website_id);
			if (error) return error;

			const limited = enforceRateLimit('delete_post', website_id);
			if (limited) return limited;

			const result = await wp.deletePost(website.websiteUrl, website.apiToken, post_id);

			if (!result.ok) {
				return toolError(
					`Post deletion failed (HTTP ${result.status}): ${result.data && result.data.message ? result.data.message : JSON.stringify(result.data)}`
				);
			}

			return toolSuccess(`Post ${post_id} deleted on "${website.websiteName ?? website_id}".`, {
				post_id: result.data.post_id ?? post_id,
				status: result.data.status ?? 'deleted'
			});
		}
	);

	// ------------------------------------------------------------------
	// 6. update_post
	// ------------------------------------------------------------------
	server.registerTool(
		'update_post',
		{
			title: 'Update a WordPress post',
			description:
				'Updates one or more fields of an existing post on an approved website. If both content and backlink_url/anchor_text are supplied, the WordPress site will validate that the backlink and anchor text are present in the new content.',
			inputSchema: updatePostInputSchema
		},
		async ({ website_id, post_id, ...payload }) => {
			const { website, error } = await loadApprovedWebsiteOrError(website_id);
			if (error) return error;

			const limited = enforceRateLimit('update_post', website_id);
			if (limited) return limited;

			// Only send fields the caller actually supplied, so the WordPress
			// site can distinguish "leave unchanged" from "clear this field".
			const fieldsToUpdate = Object.fromEntries(Object.entries(payload).filter(([, value]) => value !== undefined));

			const result = await wp.updatePost(website.websiteUrl, website.apiToken, post_id, fieldsToUpdate);

			if (!result.ok) {
				return toolError(
					`Post update failed (HTTP ${result.status}): ${result.data && result.data.message ? result.data.message : JSON.stringify(result.data)}`
				);
			}

			return toolSuccess(`Post ${post_id} updated on "${website.websiteName ?? website_id}".`, {
				post_id: result.data.post_id ?? post_id,
				post_url: result.data.post_url,
				status: result.data.status
			});
		}
	);

	// ------------------------------------------------------------------
	// 7. list_posts
	// ------------------------------------------------------------------
	server.registerTool(
		'list_posts',
		{
			title: 'List WordPress posts',
			description: 'Lists recent posts on an approved website, with pagination and status filtering.',
			inputSchema: listPostsInputSchema
		},
		async ({ website_id, page, per_page, status }) => {
			const { website, error } = await loadApprovedWebsiteOrError(website_id);
			if (error) return error;

			const result = await wp.listPosts(website.websiteUrl, website.apiToken, { page, perPage: per_page, status });

			if (!result.ok) {
				return toolError(
					`Listing posts failed (HTTP ${result.status}): ${result.data && result.data.message ? result.data.message : JSON.stringify(result.data)}`
				);
			}

			return toolSuccess(`Found ${(result.data.posts || []).length} post(s) on "${website.websiteName ?? website_id}".`, result.data);
		}
	);
}
