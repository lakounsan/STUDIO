# DUBBER STUDIOS deployment

The primary deployment target is Render using the included `render.yaml` and Dockerfile. Configure the environment secrets described in `V2_SETUP.md` before deploying.

The app can also be built as a Vite frontend on Vercel, with `/api/*` proxied to the Render backend at `https://dubber-studios.onrender.com`. If your Render service URL changes, update `vercel.json` to match it.

Health check: `https://dubber-studios.onrender.com/api/health`  
V2 integration status: `https://dubber-studios.onrender.com/api/v2/status`

For full setup, storage configuration, API routes, and current limitations, read `V2_SETUP.md`.
