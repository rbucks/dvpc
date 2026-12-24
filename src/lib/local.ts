/**
 * True only where we are sure this is a developer's machine or a test. Production, preview
 * deployments and anything unrecognised count as deployed.
 */
export function isLocal(): boolean {
  const { NODE_ENV, VERCEL_ENV } = process.env;
  return (
    (NODE_ENV === "development" || NODE_ENV === "test") &&
    (!VERCEL_ENV || VERCEL_ENV === "development")
  );
}
