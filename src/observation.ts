/** Optional Cloudflare request metadata; missing or malformed values are null. */
export function networkObservation(cf: unknown) {
  const data =
    cf && typeof cf === "object" ? (cf as Record<string, unknown>) : {};
  const asn =
    typeof data.asn === "number" &&
    Number.isSafeInteger(data.asn) &&
    data.asn >= 0 &&
    data.asn <= 4294967295
      ? data.asn
      : null;
  // Limit the JSON-encoded size to keep receipts within existing verifier limits.
  const org = data.asOrganization;
  const asOrganization =
    typeof org === "string" &&
    org.length > 0 &&
    JSON.stringify(org).length <= 160
      ? org
      : null;
  const country =
    typeof data.country === "string" && /^[A-Z]{2}$|^T1$/.test(data.country)
      ? data.country
      : null;
  const colo =
    typeof data.colo === "string" && /^[A-Z0-9]{3}$/.test(data.colo)
      ? data.colo
      : null;
  return { asn, asOrganization, country, colo };
}
