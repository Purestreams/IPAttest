import { b64, decode } from "./profile.ts";

/** A canonical UTF-8 base64url header; only the signature authenticates its content. */
export function parseContext(header: string | null): string | undefined {
  if (header === null) return undefined;
  if (!/^[A-Za-z0-9_-]{1,86}$/.test(header))
    throw Error("Invalid context encoding");
  const raw = decode(header.replace(/-/g, "+").replace(/_/g, "/"));
  if (
    raw.length === 0 ||
    raw.length > 64 ||
    b64(raw.buffer)
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "") !== header
  )
    throw Error("Invalid context encoding");
  const text = new TextDecoder("utf-8", { fatal: true }).decode(raw);
  if (/[\u0000-\u001f\u007f]/.test(text))
    throw Error("Context cannot contain control characters");
  return text;
}
