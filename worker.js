export default {
  async fetch(request, env, ctx) {
    const reqUrl = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, { headers: corsHeaders() });
    }

    if (reqUrl.pathname === "/") {
      return text("Void advanced worker online");
    }

    if (reqUrl.pathname !== "/go") {
      return text("Not found", 404);
    }

    const rawTarget = reqUrl.searchParams.get("url");
    if (!rawTarget) return text("Missing ?url=", 400);

    let target;
    try {
      target = new URL(rawTarget);
      if (!/^https?:$/.test(target.protocol)) throw new Error("Bad protocol");
    } catch {
      return text("Invalid target URL", 400);
    }

    const upstreamReq = await buildUpstreamRequest(request, target);
    let upstream;
    try {
      upstream = await fetch(upstreamReq, { redirect: "follow" });
    } catch (err) {
      return text(`Upstream fetch failed: ${String(err && err.message || err)}`, 502);
    }

    const contentType = upstream.headers.get("content-type") || "";
    const headers = filteredResponseHeaders(upstream.headers);

    if (isHtml(contentType)) {
      const rewritten = new HTMLRewriter()
        .on("head", new HeadInjector(target, reqUrl.origin))
        .on("a[href]", new URLAttrRewriter(target, reqUrl.origin, "href"))
        .on("link[href]", new URLAttrRewriter(target, reqUrl.origin, "href"))
        .on("img[src]", new URLAttrRewriter(target, reqUrl.origin, "src"))
        .on("script[src]", new URLAttrRewriter(target, reqUrl.origin, "src"))
        .on("iframe[src]", new URLAttrRewriter(target, reqUrl.origin, "src"))
        .on("embed[src]", new URLAttrRewriter(target, reqUrl.origin, "src"))
        .on("source[src]", new URLAttrRewriter(target, reqUrl.origin, "src"))
        .on("video[src]", new URLAttrRewriter(target, reqUrl.origin, "src"))
        .on("audio[src]", new URLAttrRewriter(target, reqUrl.origin, "src"))
        .on("track[src]", new URLAttrRewriter(target, reqUrl.origin, "src"))
        .on("input[src]", new URLAttrRewriter(target, reqUrl.origin, "src"))
        .on("object[data]", new URLAttrRewriter(target, reqUrl.origin, "data"))
        .on("form[action]", new FormRewriter(target, reqUrl.origin))
        .on("[style]", new InlineStyleRewriter(target, reqUrl.origin))
        .on("style", new StyleTagRewriter(target, reqUrl.origin))
        .on("[srcset]", new SrcsetRewriter(target, reqUrl.origin))
        .transform(new Response(upstream.body, {
          status: upstream.status,
          statusText: upstream.statusText,
          headers
        }));

      return rewritten;
    }

    if (isCss(contentType)) {
      const css = await upstream.text();
      return new Response(rewriteCssUrls(css, target, reqUrl.origin), {
        status: upstream.status,
        statusText: upstream.statusText,
        headers
      });
    }

    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers
    });
  }
};

async function buildUpstreamRequest(request, target) {
  const method = request.method.toUpperCase();
  const headers = filteredRequestHeaders(request.headers, target);

  const init = {
    method,
    headers,
    redirect: "follow"
  };

  if (!["GET", "HEAD"].includes(method)) {
    init.body = request.body;
    init.duplex = "half";
  }

  return new Request(target.toString(), init);
}

function filteredRequestHeaders(incoming, target) {
  const out = new Headers();

  for (const [k, v] of incoming.entries()) {
    const key = k.toLowerCase();
    if ([
      "host",
      "cf-connecting-ip",
      "cf-ipcountry",
      "cf-ray",
      "x-forwarded-for",
      "x-real-ip",
      "content-length",
      "accept-encoding",
      "origin",
      "referer",
      "cookie",
      "sec-fetch-site",
      "sec-fetch-mode",
      "sec-fetch-dest",
      "sec-fetch-user",
      "sec-ch-ua",
      "sec-ch-ua-mobile",
      "sec-ch-ua-platform"
    ].includes(key)) continue;
    out.set(k, v);
  }

  out.set("user-agent", incoming.get("user-agent") || "Mozilla/5.0 VoidBrowser/2.0");
  out.set("accept-language", incoming.get("accept-language") || "en-US,en;q=0.9");
  out.set("origin", `${target.protocol}//${target.host}`);
  out.set("referer", `${target.protocol}//${target.host}/`);
  return out;
}

function filteredResponseHeaders(incoming) {
  const out = new Headers();
  for (const [k, v] of incoming.entries()) {
    const key = k.toLowerCase();
    if ([
      "content-security-policy",
      "content-security-policy-report-only",
      "x-frame-options",
      "frame-options",
      "permissions-policy",
      "report-to",
      "nel",
      "cross-origin-opener-policy",
      "cross-origin-embedder-policy",
      "cross-origin-resource-policy",
      "clear-site-data"
    ].includes(key)) continue;
    if (key === "location") continue;
    out.set(k, v);
  }
  for (const [k, v] of Object.entries(corsHeaders())) out.set(k, v);
  out.set("cache-control", "no-store");
  return out;
}

function corsHeaders() {
  return {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET,HEAD,POST,PUT,PATCH,DELETE,OPTIONS",
    "access-control-allow-headers": "*"
  };
}

function text(msg, status = 200) {
  return new Response(msg, {
    status,
    headers: {
      "content-type": "text/plain; charset=UTF-8",
      ...corsHeaders()
    }
  });
}

function isHtml(ct) {
  return /text\/html|application\/xhtml\+xml/i.test(ct);
}
function isCss(ct) {
  return /text\/css/i.test(ct);
}

function safeAbs(base, value) {
  try {
    return new URL(value, base).toString();
  } catch {
    return value;
  }
}

function shouldSkipUrl(v) {
  if (!v) return true;
  const s = String(v).trim();
  return (
    !s ||
    s.startsWith("#") ||
    s.startsWith("javascript:") ||
    s.startsWith("mailto:") ||
    s.startsWith("tel:") ||
    s.startsWith("data:") ||
    s.startsWith("blob:")
  );
}

function makeProxyUrl(origin, absoluteUrl) {
  return `${origin}/go?url=${encodeURIComponent(absoluteUrl)}`;
}

function rewriteMaybeUrl(value, base, origin) {
  if (shouldSkipUrl(value)) return value;
  const abs = safeAbs(base, value);
  return makeProxyUrl(origin, abs);
}

function rewriteCssUrls(cssText, base, origin) {
  return String(cssText).replace(/url\((['"]?)(.*?)\1\)/gi, (_, q, raw) => {
    const v = String(raw || "").trim();
    if (shouldSkipUrl(v)) return `url(${q}${v}${q})`;
    return `url(${q}${makeProxyUrl(origin, safeAbs(base, v))}${q})`;
  });
}

function rewriteSrcset(srcset, base, origin) {
  return String(srcset).split(",").map(part => {
    const seg = part.trim();
    if (!seg) return seg;
    const pieces = seg.split(/\s+/);
    const rawUrl = pieces.shift();
    if (!rawUrl || shouldSkipUrl(rawUrl)) return seg;
    return [makeProxyUrl(origin, safeAbs(base, rawUrl)), ...pieces].join(" ");
  }).join(", ");
}

class HeadInjector {
  constructor(base, origin) {
    this.base = base;
    this.origin = origin;
  }
  element(el) {
    el.append(`
<meta name="referrer" content="no-referrer">
<base href="${escapeHtml(this.base.toString())}">
<script>
(() => {
  const VOID_BASE = ${JSON.stringify(this.base.toString())};
  const VOID_ORIGIN = ${JSON.stringify(this.origin)};
  const VOID_PREFIX = VOID_ORIGIN.replace(/\\/+$/, "") + "/go?url=";

  const abs = (u) => {
    try { return new URL(u, VOID_BASE).toString(); }
    catch { return u; }
  };
  const shouldSkip = (u) => {
    if (!u) return true;
    const s = String(u).trim();
    return !s || s.startsWith("#") || s.startsWith("javascript:") || s.startsWith("mailto:") || s.startsWith("tel:") || s.startsWith("data:") || s.startsWith("blob:");
  };
  const proxify = (u) => shouldSkip(u) ? u : (VOID_PREFIX + encodeURIComponent(abs(u)));

  const navTo = (u, push = true) => {
    if (shouldSkip(u)) return;
    const absolute = abs(u);
    if (window.top !== window.self) {
      parent.postMessage({ type: "VOID_NAVIGATE", url: absolute, push }, "*");
    } else {
      location.href = proxify(absolute);
    }
  };

  const oldFetch = window.fetch;
  window.fetch = function(input, init) {
    try {
      if (typeof input === "string") input = proxify(input);
      else if (input instanceof URL) input = proxify(input.toString());
      else if (input && input.url) input = new Request(proxify(input.url), input);
    } catch {}
    return oldFetch.call(this, input, init);
  };

  const XHROpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function(method, url, ...rest) {
    try { url = proxify(url); } catch {}
    return XHROpen.call(this, method, url, ...rest);
  };

  const origOpen = window.open;
  window.open = function(url, target, features) {
    if (url && (!target || target === "_self")) {
      navTo(url, true);
      return null;
    }
    return origOpen.call(window, proxify(url), target, features);
  };

  try {
    const assign = window.location.assign.bind(window.location);
    const replace = window.location.replace.bind(window.location);
    window.location.assign = (u) => navTo(u, true);
    window.location.replace = (u) => navTo(u, false);
  } catch {}

  const pushState = history.pushState.bind(history);
  const replaceState = history.replaceState.bind(history);
  history.pushState = function(state, title, url) {
    if (url) {
      navTo(url, true);
      return;
    }
    return pushState(state, title, url);
  };
  history.replaceState = function(state, title, url) {
    if (url) {
      navTo(url, false);
      return;
    }
    return replaceState(state, title, url);
  };

  const rewriteNode = (root) => {
    if (!root || !root.querySelectorAll) return;
    root.querySelectorAll("[href],[src],[action],[poster],[data],[srcset],[style]").forEach((el) => {
      ["href","src","action","poster","data"].forEach((attr) => {
        const v = el.getAttribute(attr);
        if (v && !shouldSkip(v)) el.setAttribute(attr, proxify(v));
      });
      const ss = el.getAttribute("srcset");
      if (ss) {
        const rewritten = ss.split(",").map(part => {
          const seg = part.trim();
          if (!seg) return seg;
          const pieces = seg.split(/\\s+/);
          const raw = pieces.shift();
          if (!raw || shouldSkip(raw)) return seg;
          return [proxify(raw), ...pieces].join(" ");
        }).join(", ");
        el.setAttribute("srcset", rewritten);
      }
      const style = el.getAttribute("style");
      if (style && /url\\(/i.test(style)) {
        el.setAttribute("style", style.replace(/url\\((['"]?)(.*?)\\1\\)/gi, (m, q, raw) => {
          return shouldSkip(raw) ? m : "url(" + q + proxify(raw) + q + ")";
        }));
      }
      if (el.tagName === "FORM") {
        const target = (el.getAttribute("target") || "").toLowerCase();
        if (target && target !== "_self") el.setAttribute("target", "_self");
      }
    });
  };

  rewriteNode(document);

  const observer = new MutationObserver((mutations) => {
    for (const m of mutations) {
      for (const n of m.addedNodes) {
        if (n.nodeType === 1) rewriteNode(n);
      }
    }
  });
  observer.observe(document.documentElement || document, { childList: true, subtree: true });

  document.addEventListener("click", (e) => {
    const a = e.target && e.target.closest ? e.target.closest("a[href]") : null;
    if (!a) return;
    const href = a.getAttribute("href");
    const target = (a.getAttribute("target") || "").toLowerCase();
    if (shouldSkip(href)) return;
    e.preventDefault();
    if (target && target !== "_self") {
      navTo(href, true);
    } else {
      navTo(href, true);
    }
  }, true);

  document.addEventListener("submit", async (e) => {
    const f = e.target;
    if (!(f instanceof HTMLFormElement)) return;
    e.preventDefault();
    const method = (f.getAttribute("method") || "GET").toUpperCase();
    const action = abs(f.getAttribute("action") || location.href);

    if (method === "GET") {
      const fd = new FormData(f);
      const u = new URL(action);
      for (const [k, v] of fd.entries()) u.searchParams.append(k, v);
      navTo(u.toString(), true);
      return;
    }

    try {
      const res = await fetch(proxify(action), {
        method,
        body: new FormData(f)
      });
      const text = await res.text();
      document.open();
      document.write(text);
      document.close();
    } catch (err) {
      console.error("Void form submit failed", err);
      navTo(action, true);
    }
  }, true);

  window.addEventListener("message", (e) => {
    if (!e.data || e.data.type !== "VOID_SET_BASE" || !e.data.url) return;
  });

  try {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.getRegistrations().then(regs => regs.forEach(r => r.unregister())).catch(() => {});
    }
  } catch {}
})();
</script>
`, { html: true });
  }
}

class URLAttrRewriter {
  constructor(base, origin, attr) {
    this.base = base;
    this.origin = origin;
    this.attr = attr;
  }
  element(el) {
    const v = el.getAttribute(this.attr);
    if (!v || shouldSkipUrl(v)) return;
    el.setAttribute(this.attr, rewriteMaybeUrl(v, this.base, this.origin));

    if (el.tagName === "A") {
      const target = (el.getAttribute("target") || "").toLowerCase();
      if (target && target !== "_self") el.setAttribute("target", "_self");
    }
  }
}

class FormRewriter {
  constructor(base, origin) {
    this.base = base;
    this.origin = origin;
  }
  element(el) {
    const action = el.getAttribute("action") || this.base.toString();
    el.setAttribute("action", rewriteMaybeUrl(action, this.base, this.origin));
    const target = (el.getAttribute("target") || "").toLowerCase();
    if (target && target !== "_self") el.setAttribute("target", "_self");
  }
}

class InlineStyleRewriter {
  constructor(base, origin) {
    this.base = base;
    this.origin = origin;
  }
  element(el) {
    const v = el.getAttribute("style");
    if (!v || !/url\(/i.test(v)) return;
    el.setAttribute("style", rewriteCssUrls(v, this.base, this.origin));
  }
}

class StyleTagRewriter {
  constructor(base, origin) {
    this.base = base;
    this.origin = origin;
    this.buffer = "";
  }
  text(t) {
    this.buffer += t.text;
    t.remove();
  }
  end(tag) {
    tag.append(rewriteCssUrls(this.buffer, this.base, this.origin), { html: false });
  }
}

class SrcsetRewriter {
  constructor(base, origin) {
    this.base = base;
    this.origin = origin;
  }
  element(el) {
    const v = el.getAttribute("srcset");
    if (!v) return;
    el.setAttribute("srcset", rewriteSrcset(v, this.base, this.origin));
  }
}

function escapeHtml(s) {
  return String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
