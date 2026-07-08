/**
 * Simple health check route, used by PM2 / Nginx / uptime monitors and
 * load balancers to confirm the process is alive without touching Firebase
 * or any WordPress site.
 */

import { Router } from 'express';

const router = Router();

router.get('/', (req, res) => {
	res.status(200).json({
		status: 'ok',
		service: 'hyperlinks-seo-mcp-server',
		timestamp: new Date().toISOString()
	});
});

export default router;
