const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"

function randomInt(max: number) {
  const buf = new Uint32Array(1)
  crypto.getRandomValues(buf)
  return buf[0] % max
}

export function uid(prefix: string) {
  const bytes = new Uint8Array(8)
  crypto.getRandomValues(bytes)
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")
  return `${prefix}_${hex}`
}

export function joinCode() {
  let code = ""
  for (let i = 0; i < 6; i += 1) {
    code += CODE_CHARS[randomInt(CODE_CHARS.length)]
  }
  return code
}

export function nowIso() {
  return new Date().toISOString()
}

/** Ids the browser makes up front, so a retried save cannot create a second row. */
export function isClientId(prefix: string, id: string) {
  return id.startsWith(`${prefix}_`) && /^[0-9a-f]{16}$/.test(id.slice(prefix.length + 1))
}

/** Today on this device's calendar, not in UTC. */
export function todayIsoDate() {
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, "0")
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}
