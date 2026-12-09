/**
 * Next.js server startup hook.
 * Forces IPv4-first DNS resolution in Node.js so Windows networks with broken IPv6
 * routes never time out when verifying Google / Firebase tokens or fetching fonts.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const dns = await import("node:dns");
    dns.setDefaultResultOrder("ipv4first");
  }
}
