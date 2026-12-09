import type { NextApiRequest, NextApiResponse } from "next";

const UPSTREAM: Record<string, string> = {
  www: "https://www.everything.gripe",
  oauth: "https://oauth.everything.gripe",
};

/**
 * Same-origin gateway so the browser never XHR-hits SSO-protected
 * *.everything.gripe hosts (cross-project Vercel SSO breaks CORS).
 * Server attaches VERCEL_AUTOMATION_BYPASS_SECRET outbound only.
 */
const handler = async (request: NextApiRequest, response: NextApiResponse) => {
  const hostKey = String(request.query.host || "");
  const base = UPSTREAM[hostKey];
  if (!base) {
    response.status(400).json({ Error: "Unknown gateway host" });
    return;
  }

  const pathParam = request.query.path;
  // Path segments are already decoded by Next; keep host:entity colons intact.
  const path = Array.isArray(pathParam)
    ? pathParam.join("/")
    : pathParam
      ? String(pathParam)
      : "";

  // Rebuild query string without the dynamic route params.
  const inbound = new URL(request.url || "/", "http://localhost");
  inbound.searchParams.delete("host");
  inbound.searchParams.delete("path");
  const search = inbound.search;

  const target = `${base}/${path}${search}`.replace(/([^:]\/)\/+/g, "$1");
  const bypassSecret = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
  const auth = request.headers.authorization;

  const requestContentType = String(request.headers["content-type"] || "");
  let body: string | undefined;
  if (request.method && !["GET", "HEAD"].includes(request.method)) {
    if (typeof request.body === "string") {
      body = request.body;
    } else if (request.body && typeof request.body === "object") {
      body = requestContentType.includes("application/x-www-form-urlencoded")
        ? new URLSearchParams(
            Object.entries(request.body as Record<string, string>).map(
              ([k, v]) => [k, v == null ? "" : String(v)]
            )
          ).toString()
        : JSON.stringify(request.body);
    }
  }

  try {
    const upstream = await fetch(target, {
      method: request.method,
      headers: {
        ...(auth ? { Authorization: auth } : {}),
        ...(bypassSecret
          ? { "x-vercel-protection-bypass": bypassSecret }
          : {}),
        ...(requestContentType
          ? { "Content-Type": requestContentType }
          : {}),
        "user-agent": "everything-troddit-gw/0.1",
      },
      body,
    });

    // Distinct name from requestContentType — SWC/minify TDZ if both are `contentType`.
    const upstreamContentType = upstream.headers.get("content-type") || "";
    response.status(upstream.status);
    if (upstreamContentType.includes("application/json")) {
      try {
        response.json(await upstream.json());
      } catch {
        response.send(await upstream.text());
      }
    } else {
      response.setHeader("content-type", upstreamContentType || "text/plain");
      response.send(await upstream.text());
    }
  } catch (err) {
    response.status(502).json({
      Error: "Gateway error",
      message: err instanceof Error ? err.message : String(err),
    });
  }
};

export default handler;
