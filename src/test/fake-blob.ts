import http from "node:http";
import type { AddressInfo } from "node:net";
import { createRequire } from "node:module";
import { vi } from "vitest";

/**
 * A stand-in for Vercel Blob. The real @vercel/blob package runs unchanged; its requests
 * are sent to this local server instead of vercel.com and *.blob.vercel-storage.com.
 * How the real service answers a private upload to a public store is not documented, so
 * both possible answers are covered: "public-refuses" and "public-accepts".
 */
export const STORE = "teststore";
export const TOKEN = `vercel_blob_rw_${STORE}_SuperSecretValue`;
export type StoreMode = "private" | "public-refuses" | "public-accepts" | "down" | "denied";

export const files = new Map<string, Buffer>();
export const requests: { method: string; host: string; path: string; headers: http.IncomingHttpHeaders }[] = [];
let mode: StoreMode = "private";
export const setStore = (m: StoreMode) => (mode = m);

const blobPackage = createRequire(import.meta.url).resolve("@vercel/blob");
const undici = createRequire(blobPackage)("undici");

const server = http.createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const body = Buffer.concat(chunks);
  const host = String(req.headers["x-real-origin"]);
  const url = new URL(req.url!, `https://${host}`);
  requests.push({ method: req.method!, host, path: url.pathname + url.search, headers: req.headers });
  const json = (status: number, data: unknown) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(data));
  };
  const signedIn = String(req.headers.authorization ?? "").startsWith("Bearer ");

  if (host === "vercel.com") {
    if (mode === "down") return json(503, { error: { code: "service_unavailable" } });
    if (mode === "denied" || !signedIn) return json(403, { error: { code: "forbidden" } });
    if (req.method === "POST") {
      for (const u of JSON.parse(body.toString()).urls) files.delete(u);
      return json(200, {});
    }
    // The old package sends no access header: that upload is public.
    const wantsPrivate = req.headers["x-vercel-blob-access"] === "private";
    if (wantsPrivate && mode === "public-refuses") {
      return json(400, {
        error: { code: "bad_request", message: `Store https://${STORE}.public.blob.vercel-storage.com is public (${TOKEN})` },
      });
    }
    let pathname = url.searchParams.get("pathname") ?? url.pathname.replace("/api/blob/", "");
    if (req.headers["x-add-random-suffix"] === "1") pathname = pathname.replace(/\.pdf$/, "-Rand0m.pdf");
    const access = wantsPrivate && mode === "private" ? "private" : "public";
    const link = `https://${STORE}.${access}.blob.vercel-storage.com/${pathname}`;
    files.set(link, body);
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
  res.end(file);
});

let previous: unknown;
export async function startFakeBlob() {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  class Redirect extends undici.Agent {
    dispatch(opts: { origin: string | URL; headers?: object }, handler: unknown) {
      const { host } = new URL(opts.origin);
      const own = opts.headers ?? {};
      const headers = Array.isArray(own)
        ? [...own, "x-real-origin", host]
        : { ...own, "x-real-origin": host };
      return super.dispatch({ ...opts, origin, headers }, handler);
    }
  }
  previous = undici.getGlobalDispatcher();
  undici.setGlobalDispatcher(new Redirect());
}
export async function stopFakeBlob() {
  undici.setGlobalDispatcher(previous);
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
}
export function resetFakeBlob() {
  mode = "private";
  files.clear();
  requests.length = 0;
}

/** Runs the app as it runs on Vercel, with or without a connected store. */
export function deployed(env: Record<string, string | undefined> = {}) {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("VERCEL_ENV", "production");
  vi.stubEnv("BLOB_READ_WRITE_TOKEN", TOKEN);
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
}
