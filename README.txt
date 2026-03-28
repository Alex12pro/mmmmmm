# Void Vercel Fix

This version removes the Cloudflare worker dependency and fixes the 1042 problem by running the UI and proxy on the same Vercel project.

## Structure
- public/index.html
- api/go.js
- vercel.json

## Deploy
1. Upload this folder to Vercel
2. Deploy
3. Open the deployed site

## Important
- Do not open index.html with file://
- Some heavy sites and some game sites may still fail because proxy rewriting is never perfect
