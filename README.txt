# Void

Void is a polished in-site browser shell:
- `index.html` = frontend UI
- `worker.js` = backend proxy for Cloudflare Workers

## Quick setup
1. Create a Cloudflare Worker.
2. Paste in `worker.js` and deploy it.
3. Copy the Worker URL.
4. In `index.html`, set:
   `window.VOID_BACKEND = "https://your-worker-url.workers.dev";`
5. Open `index.html` locally or host it anywhere static.

## Notes
- Best for static and lightly dynamic sites.
- Some sites with strict CSP, login flows, anti-bot systems, or complex JS apps may not work.
- Use only for pages you are allowed to access.


Advanced worker upgrade notes:
- Rewrites more tag types: iframe, source, object, poster, srcset, inline styles, style tags
- Intercepts dynamic fetch/XHR requests
- Intercepts pushState/replaceState and window.open
- Rewrites dynamic nodes added after page load with a MutationObserver
- Handles GET forms inside Void and attempts POST forms in-place

Limits:
- Some game sites with strict anti-bot checks, service workers, WebSockets, DRM, or hard origin checks can still fail
- Login-heavy apps may still break
- Canvas/WebGL games can work better than before, but not every site will


Critical fix:
- Fixed a Worker crash caused by the style tag rewriter
- Do not open index.html with file:// because browsers treat local files as unique origins
- Use any static host or a local server instead
