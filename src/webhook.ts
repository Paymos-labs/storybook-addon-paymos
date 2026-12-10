import {
  assertValidTimestamp,
  assertValidWebhookSecret,
  bytesToHex,
  concatBytes,
  constantTimeEqual,
  isStringOrBytes,
  matchCandidateSignatures,
  prepareVerification,
  toBytes,
  type SignedWebhookHeaderResult,
  type SignWebhookHeaderInput,
  type VerifyWebhookSignatureInput,
  type WebhookVerificationResult,
} from "./webhook-core.js";

export {
  classifyWebhookSecret,
  constantTimeEqual,
  generateEphemeralTestSecret,
  parseWebhookSignatureHeader,
  redactSecrets,
  signWebhookHeader,
  signWebhookPayload,
  verifyWebhookSignature,
  type ParsedWebhookHeader,
  type SignedWebhookHeaderResult,
  type SignWebhookHeaderInput,
  type VerifyWebhookSignatureInput,
  type WebhookVerificationFailureReason,
  type WebhookVerificationResult,
} from "./webhook-core.js";

interface NodeCryptoLike {
  createHmac(
    algorithm: string,
    key: Uint8Array,
  ): {
    update(data: Uint8Array): { digest(): Uint8Array };
  };
  timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean;
}

interface ProcessWithBuiltin {
  versions?: { node?: string };
  getBuiltinModule?: (id: string) => unknown;
}

function getNodeCrypto(): NodeCryptoLike | null {
  const proc = (globalThis as { process?: ProcessWithBuiltin }).process;
  if (!proc?.versions?.node) {
    return null;
  }
  if (typeof proc.getBuiltinModule === "function") {
    const mod = proc.getBuiltinModule("node:crypto") as Partial<NodeCryptoLike> | undefined;
    if (mod && typeof mod.createHmac === "function" && typeof mod.timingSafeEqual === "function") {
      return mod as NodeCryptoLike;
    }
  }
  return null;
}

// Pure-TypeScript FIPS 180-4 SHA-256 + RFC 2104 HMAC-SHA256 fallback so sync helpers remain
// bundler-safe (zero static node:* imports) and work in browsers as well as older Node runtimes.
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

function sha256Pure(message: Uint8Array): Uint8Array {
  const bitLen = message.length * 8;
  const paddedLength = Math.ceil((message.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLength);
  padded.set(message, 0);
  padded[message.length] = 0x80;

  const view = new DataView(padded.buffer);
  const highBits = Math.floor(bitLen / 0x1_0000_0000);
  const lowBits = bitLen >>> 0;
  view.setUint32(paddedLength - 8, highBits, false);
  view.setUint32(paddedLength - 4, lowBits, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15]!, 7) ^ rotr(w[i - 15]!, 18) ^ (w[i - 15]! >>> 3);
      const s1 = rotr(w[i - 2]!, 17) ^ rotr(w[i - 2]!, 19) ^ (w[i - 2]! >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i]! + w[i]!) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  outView.setUint32(20, h5, false);
  outView.setUint32(24, h6, false);
  outView.setUint32(28, h7, false);
  return out;
}

/** @internal Exposed for cross-engine test parity verification. */
export function hmacSha256Pure(keyBytes: Uint8Array, data: Uint8Array): Uint8Array {
  const blockSize = 64;
  const normalizedKey = new Uint8Array(blockSize);
  if (keyBytes.length > blockSize) {
    normalizedKey.set(sha256Pure(keyBytes), 0);
  } else {
    normalizedKey.set(keyBytes, 0);
  }

  const innerPad = new Uint8Array(blockSize + data.length);
  const outerPad = new Uint8Array(blockSize + 32);
  for (let i = 0; i < blockSize; i += 1) {
    innerPad[i] = normalizedKey[i]! ^ 0x36;
    outerPad[i] = normalizedKey[i]! ^ 0x5c;
  }
  innerPad.set(data, blockSize);
  outerPad.set(sha256Pure(innerPad), blockSize);
  return sha256Pure(outerPad);
}

function hmacSha256BytesSync(secret: string, payload: Uint8Array): Uint8Array {
  const keyBytes = toBytes(secret);
  const nodeCrypto = getNodeCrypto();
  if (nodeCrypto) {
    return new Uint8Array(nodeCrypto.createHmac("sha256", keyBytes).update(payload).digest());
  }
  return hmacSha256Pure(keyBytes, payload);
}

function compareBytesSync(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) {
    return false;
  }
  const nodeCrypto = getNodeCrypto();
  if (nodeCrypto) {
    return nodeCrypto.timingSafeEqual(a, b);
  }
  return constantTimeEqual(a, b);
}

/**
 * Synchronously computes a lowercase 64-char hex HMAC-SHA256 signature over `${timestamp}.${rawBody}`.
 * Uses `node:crypto` (`createHmac`) when running in Node and falls back cleanly in browser runtimes.
 */
export function signWebhookPayloadSync(
  secret: string,
  timestamp: number,
  rawBody: string | Uint8Array,
): string {
  const validSecret = assertValidWebhookSecret(secret);
  const validTimestamp = assertValidTimestamp(timestamp);
  if (!isStringOrBytes(rawBody)) {
    throw new TypeError("Webhook rawBody must be a string or Uint8Array.");
  }
  const payload = concatBytes(toBytes(`${validTimestamp}.`), toBytes(rawBody));
  return bytesToHex(hmacSha256BytesSync(validSecret, payload));
}

/**
 * Synchronously builds a canonical Paymos `X-Webhook-Signature` header (`t=<unix>,v1=<hex>[,v1=<hex>]`).
 * Supports optional `secondarySecret` for dual-`v1=` key rotation testing.
 */
export function signWebhookHeaderSync(input: SignWebhookHeaderInput): SignedWebhookHeaderResult {
  if (input === null || typeof input !== "object") {
    throw new TypeError("signWebhookHeaderSync input must be an object.");
  }
  const timestamp = input.timestamp ?? Math.floor(Date.now() / 1000);
  const signature = signWebhookPayloadSync(input.secret, timestamp, input.rawBody);
  const parts = [`t=${timestamp}`, `v1=${signature}`];
  let secondarySignature: string | undefined;

  if (input.secondarySecret !== undefined) {
    secondarySignature = signWebhookPayloadSync(
      assertValidWebhookSecret(input.secondarySecret, "Secondary webhook secret"),
      timestamp,
      input.rawBody,
    );
    parts.push(`v1=${secondarySignature}`);
  }

  return secondarySignature !== undefined
    ? { timestamp, signature, secondarySignature, header: parts.join(",") }
    : { timestamp, signature, header: parts.join(",") };
}

/**
 * Synchronously verifies a Paymos `X-Webhook-Signature` header (`t=<unix>,v1=<hex>[,v1=<hex>]`)
 * fail-closed with constant-time byte comparison (`node:crypto` `timingSafeEqual` in Node).
 */
export function verifyWebhookSignatureSync(
  input: VerifyWebhookSignatureInput,
): WebhookVerificationResult {
  const prepared = prepareVerification(input);
  if (!prepared.ok) {
    return prepared.result;
  }

  const { secret, previousSecret, parsed, payload, ageSeconds, skewSeconds } = prepared.context;
  const expectedDigests: Uint8Array[] = [hmacSha256BytesSync(secret, payload)];
  if (previousSecret !== undefined) {
    expectedDigests.push(hmacSha256BytesSync(previousSecret, payload));
  }

  const { matchedIndex, matchedSignature } = matchCandidateSignatures(
    parsed.signatures,
    expectedDigests,
    compareBytesSync,
  );

  if (matchedIndex !== -1) {
    return {
      valid: true,
      timestamp: parsed.timestamp,
      ageSeconds,
      skewSeconds,
      matchedSignature,
      matchedIndex,
      signatureCount: parsed.signatures.length,
    };
  }

  return {
    valid: false,
    reason: "signature_mismatch",
    message: "Webhook signature did not match payload bytes.",
    timestamp: parsed.timestamp,
    ageSeconds,
    skewSeconds,
  };
}
