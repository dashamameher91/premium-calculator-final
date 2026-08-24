const https = require("https");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { URL, URLSearchParams } = require("url");

const CLIENT_ID = process.env.UPSTOX_CLIENT_ID;
const CLIENT_SECRET = process.env.UPSTOX_CLIENT_SECRET;
const REDIRECT_URI = process.env.UPSTOX_REDIRECT_URI;

const INDEX_HTML = path.join(__dirname, "public", "index.html");

function send(res, code, obj) {
  res.statusCode = code;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(obj));
}

function redirect(res, url, extraHeaders = {}) {
  res.statusCode = 302;
  res.setHeader("Location", url);
  for (const [k, v] of Object.entries(extraHeaders)) res.setHeader(k, v);
  res.end();
}

function request(method, urlString, headers = {}, body = null) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlString);
    const req = https.request({
      hostname: u.hostname,
      path: u.pathname + u.search,
      method,
      headers
    }, r => {
      let data = "";
      r.on("data", c => data += c);
      r.on("end", () => resolve({ status: r.statusCode || 500, body: data }));
    });
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

function parseCookies(req) {
  const header = req.headers.cookie || "";
  const out = {};
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i > -1) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function tokenFromRequest(req) {
  return parseCookies(req).upstox_access_token || null;
}

async function upstoxGet(url, token) {
  return request("GET", url, {
    Accept: "application/json",
    Authorization: `Bearer ${token}`
  });
}

async function handler(req, res) {
  try {
    const u = new URL(req.url, `https://${req.headers.host || "localhost"}`);
    const token = tokenFromRequest(req);

    if (u.pathname === "/") {
      const html = fs.readFileSync(INDEX_HTML);
      res.statusCode = 200;
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      return res.end(html);
    }

    if (u.pathname === "/auth/upstox") {
      if (!CLIENT_ID || !CLIENT_SECRET || !REDIRECT_URI) {
        return send(res, 500, { error: "Upstox environment variables are not configured." });
      }
      const auth = new URL("https://api.upstox.com/v2/login/authorization/dialog");
      auth.searchParams.set("response_type", "code");
      auth.searchParams.set("client_id", CLIENT_ID);
      auth.searchParams.set("redirect_uri", REDIRECT_URI);
      auth.searchParams.set("state", crypto.randomBytes(16).toString("hex"));
      return redirect(res, auth.toString());
    }

    if (u.pathname === "/api/auth/upstox/callback") {
      const code = u.searchParams.get("code");
      if (!code) return send(res, 400, { error: "Missing authorization code" });

      const body = new URLSearchParams({
        code,
        client_id: CLIENT_ID,
        client_secret: CLIENT_SECRET,
        redirect_uri: REDIRECT_URI,
        grant_type: "authorization_code"
      }).toString();

      const r = await request(
        "POST",
        "https://api.upstox.com/v2/login/authorization/token",
        {
          "Content-Type": "application/x-www-form-urlencoded",
          "Content-Length": Buffer.byteLength(body),
          Accept: "application/json"
        },
        body
      );

      if (r.status !== 200) {
        return send(res, r.status, { error: "Token exchange failed", details: r.body });
      }

      const d = JSON.parse(r.body);
      const cookie = `upstox_access_token=${encodeURIComponent(d.access_token)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=86400`;
      return redirect(res, "/?connected=1", { "Set-Cookie": cookie });
    }

    if (u.pathname === "/api/status") {
      return send(res, 200, { connected: Boolean(token) });
    }

    if (u.pathname === "/api/expiries") {
      if (!token) return send(res, 401, { error: "Not connected" });
      const instrumentKey = u.searchParams.get("instrument_key") || "NSE_INDEX|Nifty 50";
      const r = await upstoxGet(
        `https://api.upstox.com/v2/option/contract?instrument_key=${encodeURIComponent(instrumentKey)}`,
        token
      );
      let payload;
      try { payload = JSON.parse(r.body); } catch { payload = { status: "error", data: [] }; }
      if (r.status !== 200) return send(res, r.status, payload);
      const dates = [...new Set((payload.data || []).map(x => x.expiry).filter(Boolean))].sort();
      return send(res, 200, { status: "success", data: dates });
    }

    if (u.pathname === "/api/option-chain") {
      if (!token) return send(res, 401, { error: "Not connected" });
      const instrumentKey = u.searchParams.get("instrument_key") || "NSE_INDEX|Nifty 50";
      const expiry = u.searchParams.get("expiry_date");
      if (!expiry) return send(res, 400, { error: "expiry_date required" });

      const r = await upstoxGet(
        `https://api.upstox.com/v2/option/chain?instrument_key=${encodeURIComponent(instrumentKey)}&expiry_date=${encodeURIComponent(expiry)}`,
        token
      );
      let payload;
      try { payload = JSON.parse(r.body); } catch { payload = { status: "error", data: [] }; }
      return send(res, r.status, payload);
    }

    if (u.pathname === "/api/option-greek") {
      if (!token) return send(res, 401, { error: "Not connected" });
      const key = u.searchParams.get("instrument_key");
      if (!key) return send(res, 400, { error: "instrument_key required" });

      const r = await upstoxGet(
        `https://api.upstox.com/v3/market-quote/option-greek?instrument_key=${encodeURIComponent(key)}`,
        token
      );
      let payload;
      try { payload = JSON.parse(r.body); } catch { payload = { status: "error", data: [] }; }
      return send(res, r.status, payload);
    }

    return send(res, 404, { error: "Not found" });
  } catch (err) {
    console.error(err);
    return send(res, 500, { error: "Internal server error", details: err.message });
  }
}

module.exports = handler;

// Local development support.
if (require.main === module) {
  const http = require("http");
  const PORT = process.env.PORT || 3000;
  http.createServer(handler).listen(PORT, () => console.log(`http://localhost:${PORT}`));
}
