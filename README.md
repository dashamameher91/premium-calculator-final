# Premium Calculator — Vercel + Upstox

This version is Vercel-ready and uses Upstox OAuth. Expiry dates are loaded automatically from Upstox Option Contracts API for NIFTY 50.

Required Vercel environment variables:
- `UPSTOX_CLIENT_ID`
- `UPSTOX_CLIENT_SECRET`
- `UPSTOX_REDIRECT_URI`

Set `UPSTOX_REDIRECT_URI` to:
`https://YOUR-VERCEL-DOMAIN/api/auth/upstox/callback`

Do not commit API secrets to GitHub.
