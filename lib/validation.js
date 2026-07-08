/**
 * Zod input schemas for every MCP tool.
 *
 * Keeping these in one file (instead of inline in lib/tools.js) means the
 * validation rules for each tool have a single source of truth, are easy to
 * audit for security review, and can be reused elsewhere (e.g. a future
 * plain-REST admin API) without duplicating the rules.
 *
 * The MCP SDK (McpServer#registerTool) validates incoming tool-call
 * arguments against these shapes automatically before our handler code ever
 * runs, so malformed input is rejected at the protocol layer.
 */

import * as z from 'zod';

const websiteId = z.string().min(1).describe('The Firestore document id of the website.');

const postStatus = z
	.enum(['draft', 'publish'])
	.default('draft')
	.describe('Whether to save the post as a draft or publish it immediately.');

const tags = z
	.union([z.array(z.string()), z.string()])
	.optional()
	.describe('Optional tags, as an array of strings or a comma-separated string.');

export const listWebsitesInputSchema = {};

export const getWebsiteInputSchema = {
	website_id: websiteId
};

export const checkConnectionInputSchema = {
	website_id: websiteId
};

export const createBlogPostInputSchema = {
	website_id: websiteId,
	title: z.string().min(1).describe('Post title.'),
	content: z
		.string()
		.min(1)
		.describe(
			'Full HTML post content. Must contain backlink_url and anchor_text somewhere inside it, e.g. <a href="{backlink_url}">{anchor_text}</a>.'
		),
	status: postStatus,
	backlink_url: z.string().url().describe('The backlink URL that must appear inside content.'),
	anchor_text: z.string().min(1).describe('The anchor text that must appear inside content.'),
	category: z.string().optional().describe('Optional category name.'),
	tags
};

export const updatePostInputSchema = {
	website_id: websiteId,
	post_id: z.union([z.string(), z.number()]).describe('The WordPress post ID to update.'),
	title: z.string().min(1).optional().describe('New post title, if changing it.'),
	content: z
		.string()
		.min(1)
		.optional()
		.describe('New post content, if changing it. If backlink_url/anchor_text are also provided, both must appear inside it.'),
	status: z.enum(['draft', 'publish']).optional().describe('New post status, if changing it.'),
	backlink_url: z.string().url().optional().describe('New backlink URL, if changing it.'),
	anchor_text: z.string().min(1).optional().describe('New anchor text, if changing it.'),
	category: z.string().optional().describe('New category name, if changing it.'),
	tags
};

export const deletePostInputSchema = {
	website_id: websiteId,
	post_id: z.union([z.string(), z.number()]).describe('The WordPress post ID to delete.')
};

export const listPostsInputSchema = {
	website_id: websiteId,
	page: z.number().int().min(1).default(1).describe('Page number, starting at 1.'),
	per_page: z.number().int().min(1).max(100).default(10).describe('Number of posts per page (max 100).'),
	status: z.enum(['draft', 'publish', 'any']).default('any').describe('Filter posts by status.')
};
