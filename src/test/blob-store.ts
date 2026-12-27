import { createHmac } from "node:crypto";
import http from "node:http";

/**
 * A stand-in for Vercel Blob, with no test library in it so a browser can use it too. It
 * enforces the limits of a signed upload link the way @vercel/blob 2.9.0 signs them and
 * the documentation describes them. How the real service answers a private upload to a
 * public store is not documented, so both possible answers are covered: "public-refuses"
 * and "public-accepts".
 */
export const STORE = "teststore";
export const TOKEN = `vercel_blob_rw_${STORE}_SuperSecretValue`;
export type StoreMode = "private" | "public-refuses" | "public-accepts" | "down" | "denied";

export const files = new Map<string, Buffer>();
/** Days after which the store deletes a file by itself, for files that have such a limit. */
export const expires = new Map<string, number>();
export const requests: { method: string; host: string; path: string; headers: http.IncomingHttpHeaders }[] = [];
export const settings = {
  mode: "private" as StoreMode,
  /** Refuse this many uploads from browsers, as if the connection or the service failed. */
  failUploads: 0,
  /** Runs before each request is answered. */
  before: null as null | ((req: { method: string; path: string }) => unknown),
  /** Files are sent in two halves, and the second waits for this. */
  secondHalf: null as null | Promise<void>,
  /** Every file read never ends. Counts what was sent. */
  endless: false,
  sent: 0,
  /** The most files a list gives at once. */
  pageSize: 1000,
};
export const linkTo = (pathname: string, access = "private") =>
  `https://${STORE}.${access}.blob.vercel-storage.com/${pathname}`;

const hmac = (key: string, text: string) => createHmac("sha256", key).update(text).digest("base64url");
const signingKey = (delegation: string) => hmac("the service's own key", delegation);
const CONTENT_TYPES: Record<string, string> = { pdf: "application/pdf", txt: "text/plain", html: "text/html" };

/** Why a signed link does not allow this upload, or null if it does. */
function refuseSigned(url: URL, method: string, body: Buffer): [number, string, string] | null {
  const q = url.searchParams;
  const delegation = q.get("vercel-blob-delegation") ?? "";
  const [payload, seal] = delegation.split(".");
  if (seal !== hmac("the service's own seal", payload)) return [403, "forbidden", "Bad delegation"];
  const pathname = q.get("pathname") ?? "";
  const operation = method === "PUT" ? "put" : method === "DELETE" ? "delete" : "get";
  const lines = [`operation=${operation}`, `pathname=${pathname}`];
  for (const [key, value] of q) {
    if (key.startsWith("vercel-blob-") && !/delegation|signature/.test(key)) lines.push(`${key}=${value}`);
  }
  if (q.get("vercel-blob-signature") !== hmac(signingKey(delegation), lines.sort().join("\n"))) {
    return [403, "forbidden", "Bad signature"];
  }
  const scope = JSON.parse(Buffer.from(payload, "base64url").toString());
  if (!scope.operations.includes(operation)) return [403, "forbidden", "Operation not allowed"];
  if (scope.pathname !== pathname) return [400, "bad_request", '"pathname" does not match the token payload'];
  const until = Math.min(scope.validUntil, Number(q.get("vercel-blob-valid-until") ?? Infinity));
  if (Date.now() > until) return [403, "forbidden", "Token expired"];
  const type = CONTENT_TYPES[pathname.split(".").pop()!] ?? "application/octet-stream";
  for (const list of [scope.allowedContentTypes, q.get("vercel-blob-allowed-content-types")?.split(",")]) {
    if (list && !list.includes(type)) return [400, "bad_request", `contentType ${type} is not allowed`];
  }
  const limit = Math.min(scope.maximumSizeInBytes ?? Infinity, Number(q.get("vercel-blob-maximum-size-in-bytes") ?? Infinity));
  if (body.length > limit) return [400, "bad_request", `the file length cannot be greater than ${limit}`];
  if (q.get("vercel-blob-allow-overwrite") !== "true" && files.has(linkTo(pathname))) {
    return [400, "bad_request", "This blob already exists"];
  }
  return null;
}

export const server = http.createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const body = Buffer.concat(chunks);
  const host = String(req.headers["x-real-origin"] ?? "vercel.com");
  const url = new URL(req.url!, `https://${host}`);
  const { mode } = settings;
  if (req.headers.origin) {
    res.setHeader("access-control-allow-origin", req.headers.origin);
    res.setHeader("access-control-allow-methods", "PUT");
    res.setHeader("access-control-allow-headers", "content-type, x-vercel-blob-access");
  }
  if (req.method === "OPTIONS") return res.writeHead(204).end();
  requests.push({ method: req.method!, host, path: url.pathname + url.search, headers: req.headers });
  await settings.before?.({ method: req.method!, path: url.pathname + url.search });
  const json = (status: number, data: unknown) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(data));
  };
  const fail = (status: number, code: string, message?: string) => json(status, { error: { code, message } });
  const signedIn = String(req.headers.authorization ?? "").startsWith("Bearer ");

  if (host === "vercel.com") {
    if (mode === "down") return fail(503, "service_unavailable");
    const signedLink = url.searchParams.has("vercel-blob-signature");
    if (signedLink) {
      if (settings.failUploads > 0) {
        settings.failUploads--;
        return fail(503, "service_unavailable");
      }
      const refused = refuseSigned(url, req.method!, body);
      if (refused) return fail(...refused);
    } else if (mode === "denied" || !signedIn) return fail(403, "forbidden");

    if (url.pathname.endsWith("/signed-token")) {
      const payload = Buffer.from(JSON.stringify({ storeId: STORE, ...JSON.parse(body.toString()) })).toString("base64url");
      const delegationToken = `${payload}.${hmac("the service's own seal", payload)}`;
      return json(200, {
        delegationToken,
        clientSigningToken: signingKey(delegationToken),
        validUntil: JSON.parse(body.toString()).validUntil,
      });
    }
    if (req.method === "GET" && !url.searchParams.has("url")) {
      // A list, in pages. The cursor is the number of files already sent.
      const from = Number(url.searchParams.get("cursor") ?? 0);
      const upTo = from + Math.min(Number(url.searchParams.get("limit") ?? 1000), settings.pageSize);
      const all = [...files].map(([link, file]) => ({
        url: link, downloadUrl: `${link}?download=1`, pathname: new URL(link).pathname.slice(1),
        size: file.length, uploadedAt: new Date(0).toISOString(), etag: '"e1"',
      }));
      const hasMore = upTo < all.length;
      return json(200, { blobs: all.slice(from, upTo), hasMore, cursor: hasMore ? String(upTo) : undefined });
    }
    if (req.method === "GET") {
      const pathname = url.searchParams.get("url") ?? "";
      const file = files.get(linkTo(pathname));
      return file ? json(200, { url: linkTo(pathname), pathname, size: file.length }) : fail(404, "not_found");
    }
    if (req.method === "POST") {
      for (const u of JSON.parse(body.toString()).urls) {
        files.delete(u);
        files.delete(linkTo(u));
      }
      return json(200, {});
    }
    // The old package sends no access header: that upload is public.
    const wantsPrivate = signedLink || req.headers["x-vercel-blob-access"] === "private";
    if (wantsPrivate && mode === "public-refuses") {
      return fail(400, "bad_request", `Store https://${STORE}.public.blob.vercel-storage.com is public (${TOKEN})`);
    }
    let pathname = url.searchParams.get("pathname") ?? url.pathname.replace("/api/blob/", "");
    if (req.headers["x-add-random-suffix"] === "1") pathname = pathname.replace(/\.pdf$/, "-Rand0m.pdf");
    const link = linkTo(pathname, wantsPrivate && mode === "private" ? "private" : "public");
    if (!signedLink && files.has(link) && req.headers["x-allow-overwrite"] !== "1") {
      return fail(400, "bad_request", "This blob already exists");
    }
    files.set(link, body);
    expires.delete(link);
    const days = url.searchParams.get("vercel-blob-ttl-days");
    if (days) expires.set(link, Number(days));
    return json(200, {
      url: link, downloadUrl: `${link}?download=1`, pathname,
      contentType: "application/pdf", contentDisposition: "inline", etag: '"e1"',
    });
  }

  if (mode === "down") return json(503, {});
  if (host.includes(".private.") && !signedIn) return json(403, {});
  const file = files.get(`https://${host}${url.pathname}`);
  if (!file) return json(404, {});
  const headers = { "content-type": "text/html", etag: '"e1"', "cache-control": "public, max-age=2592000" };
  if (req.headers["if-none-match"] === '"e1"') {
    res.writeHead(304, headers);
    return res.end();
  }
  res.writeHead(200, headers);
  if (settings.endless) {
    const chunk = Buffer.alloc(1024 * 1024, "%PDF-");
    while (!res.destroyed) {
      settings.sent += chunk.length;
      if (!res.write(chunk)) {
        await new Promise<void>((r) => {
          res.once("drain", r);
          res.once("close", r);
        });
      }
    }
    return;
  }
  if (settings.secondHalf) {
    const half = Math.ceil(file.length / 2);
    res.write(file.subarray(0, half));
    await settings.secondHalf;
    return res.end(file.subarray(half));
  }
  res.end(file);
});

export function resetStore() {
  Object.assign(settings, {
    mode: "private", failUploads: 0, before: null, secondHalf: null, endless: false, sent: 0, pageSize: 1000,
  });
  files.clear();
  expires.clear();
  requests.length = 0;
}
