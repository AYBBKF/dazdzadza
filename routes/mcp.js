/**
 * Streamable HTTP MCP route: POST/GET/DELETE /mcp
 *
 * A fresh McpServer + StreamableHTTPServerTransport is created per request
 * (sessionIdGenerator: undefined = stateless mode). This is the pattern the
 * MCP SDK recommends for horizontally-scaled deployments: any request can
 * land on any PM2 worker / VPS instance without needing shared session
 * state, which is what lets this design scale to thousands of websites
 * behind a load balancer.
 */

import { Router } from 'express';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { registerHyperlinksSeoTools } from '../lib/tools.js';

const router = Router();

/**
 * Builds a fresh McpServer instance with all HYPERLINKS SEO tools registered.
 */
function buildServer() {
	const server = new McpServer({
		name: 'hyperlinks-seo-mcp-server',
		version: '2.0.0'
	});

	registerHyperlinksSeoTools(server);

	return server;
}

function jsonRpcMethodNotAllowed(res) {
	res.writeHead(405, { 'Content-Type': 'application/json' }).end(
		JSON.stringify({
			jsonrpc: '2.0',
			error: { code: -32000, message: 'Method not allowed.' },
			id: null
		})
	);
}

router.post('/', async (req, res) => {
	try {
		const server = buildServer();
		const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });

		await server.connect(transport);
		await transport.handleRequest(req, res, req.body);

		res.on('close', () => {
			transport.close();
			server.close();
		});
	} catch (err) {
		console.error('Error handling MCP request:', err);
		if (!res.headersSent) {
			res.status(500).json({
				jsonrpc: '2.0',
				error: { code: -32603, message: 'Internal server error' },
				id: null
			});
		}
	}
});

router.get('/', (req, res) => jsonRpcMethodNotAllowed(res));
router.delete('/', (req, res) => jsonRpcMethodNotAllowed(res));

export default router;
