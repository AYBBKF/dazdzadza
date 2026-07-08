# HYPERLINKS SEO MCP Server (production, multi-tenant)

A production-ready MCP server that lets Claude (or Codex, or any MCP client) manage
blog posts across every WordPress website connected to HYPERLINKS SEO — designed to
scale to thousands of sites.

```
Claude / Codex
      |
      v
HYPERLINKS SEO MCP Server   (this project — Streamable HTTP and/or stdio)
      |
      v
Firebase Firestore          (source of truth: website URLs + per-site API tokens)
      |
      v
WordPress websites          (each running the HYPERLINKS SEO plugin)
```

**Website tokens are never stored in `.env` or anywhere in this codebase.** Every
tool call that needs to talk to a WordPress site reads that site's token from
Firestore at request time, uses it for exactly one HTTP call, and never includes it
in any response. The only secrets in `.env` are the Firebase Admin service account
credentials.

This is a companion project to (not a replacement for) the **HYPERLINKS SEO
WordPress plugin**. The plugin must be version **1.1.0 or later** — earlier versions
only implement `status` and `create-post`; this server's `update_post`, `delete_post`,
and `list_posts` tools require the `update-post`, `delete-post`, and `list-posts`
endpoints added in 1.1.0.

---

## Project structure

```
hyperlinks-seo-mcp-server-pro/
├── server.js                — Streamable HTTP entry point (production, PM2-managed)
├── stdio-server.js          — stdio entry point (Claude Desktop local MCP)
├── ecosystem.config.cjs     — optional PM2 cluster config
├── routes/
│   ├── mcp.js                — POST/GET/DELETE /mcp (Streamable HTTP transport)
│   └── health.js             — GET /health (uptime checks / load balancer probes)
├── lib/
│   ├── firebase.js           — Firebase Admin init + Firestore access (only place apiToken is read)
│   ├── wordpress-client.js   — HTTP client for the WordPress plugin's REST API
│   ├── tools.js               — all 7 MCP tools, shared by both transports
│   ├── validation.js          — zod input schemas, one per tool
│   └── rateLimiter.js         — in-memory per-website rate limiting
├── package.json
├── .env.example
└── README.md
```

---

## 1. Firebase setup

### 1.1 Create the project and a service account

1. In the [Firebase Console](https://console.firebase.google.com), create a project (or use an existing one) and enable **Firestore Database**.
2. Go to **Project Settings > Service Accounts > Generate new private key**. This downloads a JSON file containing `project_id`, `client_email`, and `private_key`.
3. Copy those three values into your `.env` (see `.env.example`). Keep the `\n` sequences in the private key exactly as downloaded — `lib/firebase.js` converts them back to real newlines automatically.

### 1.2 Firestore schema

Collection: **`websites`**

| Field            | Type      | Notes                                                             |
| ---------------- | --------- | ------------------------------------------------------------------ |
| `userId`          | string    | Owning SaaS user/account id.                                       |
| `websiteName`     | string    | Human-readable site name.                                          |
| `websiteUrl`      | string    | Full site URL, no trailing slash, e.g. `https://example.com`.      |
| `apiToken`        | string    | The token from the site's HYPERLINKS SEO WordPress admin page.     |
| `pluginVersion`   | string    | Last known plugin version (auto-updated by `check_connection`).    |
| `status`          | string    | `"approved"`, `"pending"`, or `"suspended"`. Only `"approved"` sites can receive MCP tool calls. |
| `mcpConnected`    | boolean   | Auto-updated by `check_connection`.                                |
| `dr`               | number    | Domain Rating (from your SEO data provider).                       |
| `da`               | number    | Domain Authority.                                                  |
| `organicTraffic`  | number    | Estimated organic traffic.                                         |
| `creditsPerPost`  | number    | Your SaaS's internal credit cost for posting to this site.         |
| `language`         | string    | e.g. `"en"`.                                                        |
| `country`          | string    | e.g. `"US"`.                                                        |
| `niche`            | string    | e.g. `"technology"`.                                                |
| `createdAt`        | timestamp |                                                                      |
| `updatedAt`        | timestamp | Auto-updated by `check_connection`.                                 |

The document ID is the `website_id` every MCP tool expects. A website only becomes
usable by the MCP tools once you (or your SaaS's admin/approval flow) set
`status: "approved"`.

### 1.3 Firestore security rules

This server accesses Firestore with the Admin SDK, which bypasses security rules
entirely — so make sure your Firestore rules deny all *client-side* (non-admin)
reads/writes to the `websites` collection, since it contains API tokens:

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /websites/{websiteId} {
      allow read, write: if false; // only the Admin SDK (this server) may touch this collection
    }
  }
}
```

---

## 2. Local development

```bash
npm install
cp .env.example .env   # fill in your Firebase credentials
npm start               # runs server.js on http://localhost:3000
```

Health check: `curl http://localhost:3000/health`

To test the stdio transport locally (e.g. with the MCP Inspector):

```bash
npx @modelcontextprotocol/inspector node stdio-server.js
```

(Make sure the same Firebase env vars are set in that terminal first.)

---

## 3. VPS deployment

### 3.1 Get the code onto the server

```bash
# on the VPS
git clone <your-repo-url> hyperlinks-seo-mcp-server
cd hyperlinks-seo-mcp-server
npm install --omit=dev
cp .env.example .env
nano .env   # fill in your Firebase credentials
```

### 3.2 Run with PM2

Simple, single-instance (matches the exact command requested):

```bash
npm install -g pm2
pm2 start server.js --name hyperlinks-seo-mcp
pm2 save
pm2 startup   # follow the printed instructions to survive VPS reboots
```

For multi-core scaling (recommended once you have real traffic):

```bash
pm2 start ecosystem.config.cjs
pm2 save
```

`routes/mcp.js` builds a fresh, stateless `McpServer` per request, so PM2's
round-robin load balancing across cluster workers works with no extra
configuration — there's no session affinity requirement.

Useful PM2 commands:

```bash
pm2 logs hyperlinks-seo-mcp     # tail logs
pm2 restart hyperlinks-seo-mcp  # after deploying new code
pm2 monit                       # live CPU/memory dashboard
```

### 3.3 Nginx reverse proxy

Create `/etc/nginx/sites-available/hyperlinks-seo-mcp`:

```nginx
server {
    listen 80;
    server_name mcp.yourdomain.com;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        # Streamable HTTP can hold connections open for SSE notifications;
        # don't let Nginx time them out too aggressively.
        proxy_read_timeout 300s;
    }
}
```

```bash
ln -s /etc/nginx/sites-available/hyperlinks-seo-mcp /etc/nginx/sites-enabled/
nginx -t && systemctl reload nginx
```

**Recommended: gate the `/mcp` endpoint at the Nginx layer.** Per the spec this
server's `.env` contains only Firebase credentials — there's no separate MCP-level
API key baked into the app itself. In production, add HTTP Basic Auth (or an IP
allowlist, or a client-certificate requirement) in front of it so only your actual
Claude/Codex integration can reach `/mcp`:

```bash
apt-get install -y apache2-utils
htpasswd -c /etc/nginx/.htpasswd-mcp hyperlinks-seo-client
```

```nginx
location /mcp {
    auth_basic "HYPERLINKS SEO MCP";
    auth_basic_user_file /etc/nginx/.htpasswd-mcp;
    proxy_pass http://127.0.0.1:3000;
    # ...same proxy_set_header lines as above...
}
```

Leave `/health` outside the `auth_basic` block so uptime monitors can still reach it
unauthenticated.

### 3.4 SSL with Let's Encrypt

```bash
apt-get install -y certbot python3-certbot-nginx
certbot --nginx -d mcp.yourdomain.com
```

Certbot edits the Nginx config to redirect port 80 to 443 and auto-renews via a
systemd timer — no further action needed.

---

## 4. Connecting Claude

### 4.1 Claude Desktop (stdio, local)

Claude Desktop spawns `stdio-server.js` as a child process — this does **not**
require the VPS deployment above at all; it can run entirely on your own machine
pointed at the same Firebase project.

Edit `claude_desktop_config.json`:

- **Windows:** `%APPDATA%\Claude\claude_desktop_config.json`
- **macOS:** `~/Library/Application Support/Claude/claude_desktop_config.json`

```json
{
  "mcpServers": {
    "hyperlinks-seo": {
      "command": "node",
      "args": ["/absolute/path/to/hyperlinks-seo-mcp-server-pro/stdio-server.js"],
      "env": {
        "FIREBASE_PROJECT_ID": "your-firebase-project-id",
        "FIREBASE_CLIENT_EMAIL": "your-service-account@your-project.iam.gserviceaccount.com",
        "FIREBASE_PRIVATE_KEY": "-----BEGIN PRIVATE KEY-----\nYOUR_KEY_HERE\n-----END PRIVATE KEY-----\n"
      }
    }
  }
}
```

Restart Claude Desktop fully (quit and reopen), then try: *"list my HYPERLINKS SEO
websites"* or *"check the connection for website X and create a draft post about Y
with a backlink to Z."*

### 4.2 Claude (web / Cowork / mobile) — remote custom connector (HTTP)

This requires the VPS deployment (step 3) to be live and reachable over HTTPS.

1. Go to **Customize > Connectors** (claude.ai/customize/connectors).
2. Click **"+"**, then **"Add custom connector"**.
3. Enter your server's MCP URL: `https://mcp.yourdomain.com/mcp`
4. If you set up Nginx Basic Auth (recommended above), include the credentials in
   the URL or configure them per your Claude plan's connector auth options.
5. Click **"Add"**, then enable the connector for your conversation.

---

## 5. Tool reference

All tools validate their input via zod (see `lib/validation.js`) before any handler
code runs. All WordPress-calling tools reject websites whose Firestore `status` is
not `"approved"`.

| Tool | Input | Notes |
| --- | --- | --- |
| `list_websites` | — | Approved websites only. Returns id, name, url, DR, traffic, niche, language. Never returns `apiToken`. |
| `get_website` | `website_id` | Full sanitized website record. Never returns `apiToken`. |
| `check_connection` | `website_id` | Calls the plugin's `/status` endpoint; updates `mcpConnected`/`pluginVersion` in Firestore. |
| `create_blog_post` | `website_id, title, content, status, backlink_url, anchor_text, category?, tags?` | `content` must literally contain `backlink_url` and `anchor_text`. Rate-limited per website. |
| `update_post` | `website_id, post_id, title?, content?, status?, backlink_url?, anchor_text?, category?, tags?` | Only supplied fields are changed. Rate-limited per website. |
| `delete_post` | `website_id, post_id` | Trashes the post (WordPress default). Rate-limited per website. |
| `list_posts` | `website_id, page?, per_page?, status?` | Paginated; `status` is `draft`, `publish`, or `any`. |

---

## 6. Security summary

- `apiToken` and Firebase credentials are never included in any tool response — enforced centrally in `lib/firebase.js`'s `sanitizeWebsite()`.
- Every WordPress-calling tool checks `status === "approved"` before doing anything (`lib/tools.js`'s `loadApprovedWebsiteOrError()`).
- Every tool input is validated against a zod schema (`lib/validation.js`) before the handler runs.
- Errors are always returned as structured JSON (`{ content: [...], isError: true }` for tool errors; JSON-RPC error envelopes for transport-level HTTP errors) — never raw stack traces.
- Two layers of rate limiting: `express-rate-limit` per-IP at the HTTP layer (`server.js`), and a per-website sliding window around mutating WordPress calls (`lib/rateLimiter.js`).
- `helmet()` sets standard security headers; TLS itself is terminated by Nginx.
- **Known scaling caveat:** `lib/rateLimiter.js` keeps its counters in the process's memory. Under PM2 cluster mode, each worker has independent counters, so the effective per-website limit multiplies by worker count. For a hard global limit across all workers/VPS instances, swap it for a shared store like Redis (`rate-limit-redis`) — the function signature is intentionally small to make that a one-file change.
- **Known auth caveat:** per the spec, `.env` contains only Firebase credentials — there is no separate MCP-level API key built into the app. The `/mcp` endpoint should be gated at the Nginx layer (Basic Auth, IP allowlist, or client certs — see section 3.3) in any real production deployment.
