# ReviewPilot backend

This standalone NestJS service queues pull-request reviews, runs four focused Gemini review agents, and publishes one GitHub review with inline comments.

## Requirements

- Node.js 20+
- Docker Compose
- A GitHub App installed on the repositories to review
- A Gemini API key

## Local setup

Run these commands from this directory (the backend repository root; in the workspace, run `cd backend` first).

1. Copy `.env.example` to `.env` and set the GitHub App ID, private key, webhook secret, Gemini API key, and GitHub sign-in settings.
2. Start the local dependencies: `docker compose up -d`.
3. Install packages: `npm ci`.
4. Generate Prisma Client and apply the checked-in migrations: `npm run prisma:generate` then `npm run prisma:deploy`.
5. Start the API: `npm run start:dev`.
6. In another terminal, start the worker: `npm run start:worker:dev`.

The GitHub App needs **Pull requests: read/write**, **Contents: read**, and **Metadata: read** repository permissions, plus a webhook subscribed to `pull_request`. Point the webhook to `POST /webhooks/github`. The API returns `202` after a valid event is accepted by BullMQ.

The worker also runs as a standalone process with `npm run start:worker`. To run the API and worker in one process, use `npm run start:combined`.

## Web dashboard

The React/Vite dashboard is maintained in a separate `frontend` folder/repository. For local sign-in, set `GITHUB_OAUTH_CALLBACK_URL=http://localhost:3000/auth/github/callback` and use the same callback URL in your GitHub App settings. Start the API with `npm run start:dev`, then run the frontend from its folder or checkout using `npm ci` and `npm run dev`. The Vite server proxies dashboard and authentication requests to `http://localhost:3000`; set `FRONTEND_ORIGIN` if the dashboard is served from a different origin.

Users sign in with the GitHub App's OAuth client ID and secret. The backend encrypts OAuth tokens in PostgreSQL, stores only a hash of the browser session token, and scopes dashboard queries to repositories the signed-in user can access through the installed app. Set `SESSION_ENCRYPTION_KEY` to a base64-encoded 32-byte key; generate one with `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`.

### Deploying the backend on Render

Deploy this repository as a Render Web Service. For a no-cost setup, run the API and queue worker together in this service; you do not need a separate Background Worker. Create Render PostgreSQL and Key Value services, then set `DATABASE_URL` to the PostgreSQL internal URL and `REDIS_URL` to the Key Value connection string. The app accepts Render's `redis://` and `rediss://` URLs.

Use `npm ci && npm run prisma:generate && npm run build` as the build command and `npm run start:combined` as the start command. Set these environment variables on the Web Service:

- `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`: from the GitHub App settings.
- `GITHUB_OAUTH_CALLBACK_URL`: `https://<your-api-service>.onrender.com/auth/github/callback`.
- `SESSION_ENCRYPTION_KEY`: a persistent base64-encoded 32-byte key; do not rotate it while sessions exist.
- `FRONTEND_URL` and `FRONTEND_ORIGIN`: the exact HTTPS URL of the Render Static Site.
- `NODE_ENV=production` and `COOKIE_SAME_SITE=none` so the browser can send the session cookie from the separate Render Static Site to the API. Render serves these services over HTTPS, as required for `SameSite=None`.

Set the GitHub App's **Callback URL** to exactly the same `GITHUB_OAUTH_CALLBACK_URL` and its webhook URL to `https://<your-api-service>.onrender.com/webhooks/github`. Set `FRONTEND_URL` and `FRONTEND_ORIGIN` to the URL of the separately deployed frontend. Run `npm run prisma:deploy` against Render PostgreSQL once before processing reviews.

Render's free Web Services spin down after 15 minutes without inbound traffic and can take about a minute to start again. The combined worker therefore only processes jobs while that Web Service is running; a dedicated always-on Background Worker requires a paid Render instance.

The dashboard uses `GET /api/dashboard`, `GET /api/reviews`, `GET /api/reviews/:reviewId`, and `POST /api/reviews/:reviewId/findings/:findingId/feedback`.

## Repository review configuration

Add `.reviewpilot.yml` to a repository to override defaults:

```yaml
min_confidence: 0.7
max_comments: 8
ignored_files:
  - "generated/**"
extra_instructions: "Prioritize backwards compatibility."
```

`min_confidence` must be between 0 and 1, and `max_comments` between 0 and 30. Environment defaults (`REVIEW_MIN_CONFIDENCE`, `REVIEW_MAX_COMMENTS`) apply when the repository omits these values; built-in defaults are used if neither source sets them. Invalid configuration causes the job to fail and be retried rather than silently ignored.

## Environment

See `.env.example`. `GITHUB_PRIVATE_KEY` accepts a PEM value with literal `\n` sequences. `LANGFUSE_PUBLIC_KEY` and `LANGFUSE_SECRET_KEY` are optional; configure both to enable trace submission.

## Checks

Run `npm test` and `npm run build`.

The webhook endpoint verifies GitHub's HMAC-SHA256 signature against the exact raw request body. Queue job IDs and the database uniqueness key deduplicate reviews by repository, pull request, and head SHA. Review comments are restricted to added diff lines, and the worker checks the head SHA again before publishing.
