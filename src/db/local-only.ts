import { Client, type ClientConfig } from "pg";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

/**
 * Whether this configuration connects to a database on this computer. The driver itself
 * works out the host, so an address in a query string or in PGHOST counts as it would when
 * connecting. Anything else is not local: other names, several hosts, an address that
 * cannot be read, and socket folders, which can lead to a remote database through a proxy.
 */
export function isLocalDatabase(config: ClientConfig): boolean {
  try {
    return LOCAL_HOSTS.has(new Client(config).host);
  } catch {
    return false;
  }
}
