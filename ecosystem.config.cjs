/**
 * Optional PM2 process file for multi-core cluster deployment.
 *
 * Basic usage (single instance) still works without this file at all:
 *   pm2 start server.js --name hyperlinks-seo-mcp
 *
 * For production scale across all CPU cores on the VPS, use this file instead:
 *   pm2 start ecosystem.config.cjs
 *
 * Because routes/mcp.js builds a fresh, stateless McpServer per request
 * (sessionIdGenerator: undefined), any request can be handled by any cluster
 * worker — there's no session affinity requirement, so PM2's built-in
 * round-robin load balancing across instances works out of the box.
 */

module.exports = {
	apps: [
		{
			name: 'hyperlinks-seo-mcp',
			script: 'server.js',
			exec_mode: 'cluster',
			instances: 'max', // one worker per CPU core
			env: {
				NODE_ENV: 'production'
			},
			max_memory_restart: '300M',
			out_file: './logs/out.log',
			error_file: './logs/error.log',
			merge_logs: true,
			time: true
		}
	]
};
