export async function register() {
  if (process.env.NEXT_RUNTIME === "edge") return;
  const { warnIfTrustedProxyMissing } = await import("@/lib/client-ip");
  warnIfTrustedProxyMissing();
}
