# React + Vite

## Connect the frontend to the backend

Copy `.env.example` to `.env.local` and set `VITE_API_BASE_URL` to the backend API base URL. For local development, start the backend on port `4000` and the Vite frontend on port `5173`, then configure `FRONTEND_ORIGIN=http://localhost:5173` in `server/.env`. Apply the database migrations before using signup, sign in, or password reset. For production, use managed PostgreSQL and set the pooled `DATABASE_URL` and direct `DIRECT_URL` only in the backend host's secret settings. To send welcome and password-reset emails, configure `RESEND_API_KEY` and `RESEND_FROM_EMAIL` in the backend environment after verifying your sender domain. Browser authentication uses an HTTP-only cookie, so the frontend requests include credentials automatically.

For Vercel deployments, set `VITE_API_BASE_URL` in the Vercel project's Production and Preview environment settings to the deployed backend API URL, such as `https://api.example.com/api/v1`. This repository's `vercel.json` sends unmatched paths to the SPA, so leaving this unset makes API requests receive `index.html` instead of JSON. Vite embeds this public URL in the frontend bundle, so redeploy after changing the Vercel setting; never put database credentials or private keys in a `VITE_` variable.

This template provides a minimal setup to get React working in Vite with HMR and some Oxlint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the Oxlint configuration

If you are developing a production application, we recommend using TypeScript with type-aware lint rules enabled. Check out the [TS template](https://github.com/vitejs/vite/tree/main/packages/create-vite/template-react-ts) for information on how to integrate TypeScript and Oxlint's TypeScript related rules in your project.
