# DUBBER STUDIOS V2 — Hybrid Storage Setup

Official branding: **DUBBER STUDIOS**  
Copyright: **© 2027 Development by KIMSAN**  
Developer: https://t.me/kim_san145

This repository preserves the existing React/TypeScript dubbing studio and adds an opt-in V2 backend API for MongoDB Atlas, Cloudflare R2, JWT authentication, and user-to-user video transfer. Existing `/api/dub/*` dubbing routes remain available.

## Architecture

- **MongoDB Atlas:** users, file metadata, transfer requests, notifications, and shares.
- **Cloudflare R2:** durable original and shared video objects. Browser uploads use short-lived presigned URLs; R2 credentials stay on the server.
- **Render Persistent Disk:** temporary FFmpeg workspace and intermediate render files. Set `DUB_STORAGE_DIR=/var/data/dubber-studios`.
- **Existing AI pipeline:** current FFmpeg, transcription, translation, TTS, subtitle and render routes are retained.

## Local setup

1. Install Node.js 22+ and FFmpeg.
2. Copy `.env.example` to `.env` and fill in the secrets.
3. Create a MongoDB Atlas database and a Cloudflare R2 bucket.
4. Create an R2 API token with object read/write/delete permissions scoped to the bucket.
5. Run `npm install`.
6. Run `npm run dev`.
7. Open `http://localhost:3000/api/v2/status` to inspect integration configuration.

## Render setup

The included `render.yaml` defines the web service and a 20 GB persistent disk. Add the secret values in Render Dashboard:

- `MONGODB_URI`
- `JWT_SECRET` (use a unique random secret, 32+ characters)
- `R2_ACCOUNT_ID`
- `R2_ACCESS_KEY_ID`
- `R2_SECRET_ACCESS_KEY`
- `R2_ENDPOINT` (format: `https://<account-id>.r2.cloudflarestorage.com`)
- `GEMINI_API_KEY`

`R2_BUCKET_NAME` and `MONGODB_DB_NAME` have defaults in the blueprint. Confirm the disk is mounted at `/var/data` before deploying. Do not commit `.env`, API keys, database credentials, or R2 credentials.

## V2 API

All routes are under `/api/v2`.

- `GET /status` — integration configuration status.
- `POST /auth/register` — `{ "username", "email", "password" }`.
- `POST /auth/login` — `{ "login", "password" }`; returns a JWT.
- `GET /auth/me` — current account (Bearer token).
- `POST /files/presign-upload` — `{ "filename", "contentType", "size" }`; returns an R2 presigned PUT URL.
- `POST /files/complete-upload` — `{ "fileId" }`; verifies the object exists in R2.
- `GET /files` — current user's ready files.
- `DELETE /files/:fileId` — delete an owned file when no accepted transfer is active.
- `POST /transfers` — `{ "fileId", "recipientUsername" }`.
- `GET /transfers` — sent and received transfers.
- `POST /transfers/:transferId/respond` — `{ "accept": true|false }`.
- `GET /transfers/:transferId/download` — returns a short-lived signed download URL for an accepted transfer.

Send `Authorization: Bearer <token>` for all authenticated routes. A client uploading to R2 must PUT the file bytes to the returned `uploadUrl` with the returned `Content-Type`, then call `/files/complete-upload`.

## Important implementation notes

- V2 auth and file-transfer APIs are backend endpoints. The existing studio UI is preserved; dedicated login, library, notification, and transfer screens still need to be wired to these endpoints.
- Existing AI render jobs and imported-video records are still in-memory Maps in the legacy `/api/dub/*` pipeline. This V2 package does not claim those jobs are restart-resumable yet. A durable worker/queue migration is a separate required production-hardening step.
- Current legacy video upload remains capped at 500 MB. The new R2 presign API accepts metadata up to 20 GB, but the browser uploader must implement multipart uploads for large files before relying on that upper limit in production.
- Configure MongoDB network access and R2 CORS to allow your frontend origin. Never expose R2 secrets in Vite `VITE_*` variables.
- Add rate limiting, email verification, password reset, malware scanning, retention policies, and transfer revocation before opening public registration broadly.

## Build

- `npm run build` — frontend production build.
- `npm run lint` — TypeScript check (the existing repository may surface pre-existing type issues; resolve them before release).
- `npm start` — production API server.
