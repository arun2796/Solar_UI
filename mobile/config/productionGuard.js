// Checks for production builds (used by app.config.ts; tested by src/lib/productionGuard.test.mts).
// Plain CommonJS so the Expo config loader can always require it.

/** Placeholders and development addresses that must never be baked into a production app (checked case-insensitively). */
const BLOCKED = ['replace-with', 'your-api', 'example.com', 'example.net', 'example.org', 'localhost', '127.0.0.1', '0.0.0.0', '10.0.2.2', '192.168.', '.local']

/** Why `url` cannot be the API address of a production build, or null when it can. */
function productionApiUrlProblem(url) {
  const u = String(url ?? '').trim()
  if (!u) return 'EXPO_PUBLIC_API_URL is empty'
  if (!/^https:\/\//i.test(u)) return `EXPO_PUBLIC_API_URL must be https:// (got "${u}")`
  let host
  try { host = new URL(u).hostname.toLowerCase() } catch { return `EXPO_PUBLIC_API_URL is not a valid address (got "${u}")` }
  const lower = u.toLowerCase()
  const hit = BLOCKED.find(b => lower.includes(b) || host.includes(b))
  if (hit) return `EXPO_PUBLIC_API_URL is a placeholder or development address ("${u}" contains "${hit}"); use the deployed HTTPS API`
  return null
}

module.exports = { productionApiUrlProblem, BLOCKED }
