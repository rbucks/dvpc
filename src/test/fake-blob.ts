import type { AddressInfo } from "node:net";
import { createRequire } from "node:module";
import { vi } from "vitest";
import { resetStore, server, settings, TOKEN, type StoreMode } from "./blob-store";

/**
 * Connects the app to the stand-in store. The real @vercel/blob package runs unchanged; its
 * requests go to a local server instead of vercel.com and *.blob.vercel-storage.com.
 */
export { expires, files, linkTo, requests, settings, STORE, TOKEN } from "./blob-store";
export const setStore = (mode: StoreMode) => (settings.mode = mode);

const blobPackage = createRequire(import.meta.url).resolve("@vercel/blob");
const undici = createRequire(blobPackage)("undici");

/** A request a browser makes to storage itself: it carries no sign-in of ours. */
export const fromBrowser = (url: string, init: { method: string; body?: Uint8Array; headers?: Record<string, string> }) =>
  undici.fetch(url, init) as Promise<Response>;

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
export const resetFakeBlob = resetStore;

/** Runs the app as it runs on Vercel, with or without a connected store. */
export function deployed(env: Record<string, string | undefined> = {}) {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("VERCEL_ENV", "production");
  vi.stubEnv("BLOB_READ_WRITE_TOKEN", TOKEN);
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
}
