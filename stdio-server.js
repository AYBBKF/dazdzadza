/**
 * HYPERLINKS SEO MCP Server — local entry point for Claude Desktop (stdio transport).
 *
 * Unlike server.js, this starts no HTTP server, no port, and no Express app.
 * Claude Desktop spawns this script as a child process and talks to it over
 * stdin/stdout using the MCP stdio transport.
 *
 * It uses the exact same lib/tools.js as server.js, backed by the same
 * Firebase Firestore "websites" collection — there is nothing website-specific
 * hardcoded here. A single Claude Desktop user can call list_websites() to
 * see every approved site and then operate on whichever website_id they choose.
 *
 * IMPORTANT: stdout is reserved entirely for MCP JSON-RPC protocol messages.
 * Never console.log() in this file or anything it imports — only
 * console.error(), which goes to stderr and is safe for diagnostics.
 *
 * Configure it with the same three Firebase environment variables as
 * server.js (see README.md for the exact claude_desktop_config.json):
 *   FIREBASE_PROJECT_ID
 *   FIREBASE_CLIENT_EMAIL
 *   FIREBASE_PRIVATE_KEY
 */

// Loads .env into process.env when present (useful for manual/local runs).
// When Claude Desktop spawns this process, it supplies env vars directly via
// claude_desktop_config.json's "env" block, which dotenv will not override.
import 'dotenv/config';

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { registerHyperlinksSeoTools } from './lib/tools.js';

for (const key of ['FIREBASE_PROJECT_ID', 'FIREBASE_CLIENT_EMAIL', 'FIREBASE_PRIVATE_KEY']) {
	if (!process.env[key]) {
		// stderr only — never stdout in a stdio MCP server.
		console.error(`Missing required environment variable: ${key}`);
		process.exit(1);
	}
}

const server = new McpServer({
	name: 'hyperlinks-seo-mcp-server',
	version: '2.0.0'
});

registerHyperlinksSeoTools(server);

const transport = new StdioServerTransport();

// Connecting the transport hooks it up to stdin/stdout and keeps the proces