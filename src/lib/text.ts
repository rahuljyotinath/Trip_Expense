/** Text from untrusted input, or "" when it is anything else. */
export function text(value: unknown) {
  return typeof value === "string" ? value : ""
}
