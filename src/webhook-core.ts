import {
  DEFAULT_WEBHOOK_TOLERANCE_SECONDS,
  MAX_WEBHOOK_TOLERANCE_SECONDS,
  MIN_WEBHOOK_TOLERANCE_SECONDS,
  PAYMOS_WEBHOOK_SIGNATURE_HEADER,
} from "./constants.js";

const MAX_WEBHOOK_HEADER_LENGTH = 8_192;
const MAX_WEBHOOK_SIGNATURES = 16;

const textEncoder = new TextEncoder();
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;
const NON_PRINTABLE_ASCII_RE = /[^\x20-\x7e]/;
const HEX_64_RE = /^[0-9a-fA-F]{64}$/;
const SAFE_HEADER_KEY_RE = /^[A-Za-z0-9_-]+$/;
const LEADING_ZERO_DIGITS_RE = /^0\d+/;
const BARE_WEBHOOK_PREFIX_RE = /^whsec_(?:(?:live|test)_)?$/i;
const REDACTED = "[REDACTED]";
const CREDENTIAL_PATTERN =
  /(?:(?<![A-Za-z0-9])(?:(?:pk|rk|sk)_(?:live|test)_[A-Za-z0-9_+/=-]{3,}|whsec_[A-Za-z0-9_+/=-]{3,})|(?<![A-Za-z0-9_])sk_[A-Za-z0-9_+/=-]{6,})(?![A-Za-z0-9_+/=-])/gi;
const AUTH_HEADER_PATTERN = /(HMAC-SHA256\s+)[^\s,"'}]+/gi;

export interface ParsedWebhookHeader {
  readonly timestamp: number;
  readonly signatures: readonly string[];
}

export interface SignWebhookHeaderInput {
  secret: string;
  rawBody: string | Uint8Array;
  timestamp?: number;
  secondarySecret?: string;
}

export interface SignedWebhookHeaderResult {
  readonly timestamp: number;
  readonly signature: string;
  readonly secondarySignature?: string;
  readonly header: string;
}

export interface VerifyWebhookSignatureInput {
  secret: string | undefined | null;
  signatureHeader: string | undefined | null;
  rawBody: string | Uint8Array;
  /** Optional secondary secret for verifying headers during a 24-hour secret rotation window. */
  previousSecret?: string | null;
  nowSeconds?: number;
  toleranceSeconds?: number;
}

export type WebhookVerificationFailureReason =
  | "empty_secret"
  | "invalid_secret"
  | "invalid_body"
  | "invalid_tolerance"
  | "invalid_timestamp"
  | "malformed_header"
  | "timestamp_skew"
  | "signature_mismatch";

export type WebhookVerificationResult =
  | {
      readonly valid: true;
      readonly timestamp: number;
      /** Signed age (`nowSeconds - timestamp`): positive for past timestamps, negative for future timestamps. */
      readonly ageSeconds: number;
      /** Absolute timestamp drift (`Math.abs(nowSeconds - timestamp)`). */
      readonly skewSeconds: number;
      readonly matchedSignature: string;
      readonly matchedIndex: number;
      readonly signatureCount: number;
    }
  | {
      readonly valid: false;
      readonly reason: WebhookVerificationFailureReason;
      readonly message: string;
      readonly timestamp?: number;
      readonly ageSeconds?: number;
      readonly skewSeconds?: number;
    };

export function isStringOrBytes(input: unknown): input is string | Uint8Array {
  return typeof input === "string" || input instanceof Uint8Array;
}

export function toBytes(input: string | Uint8Array): Uint8Array<ArrayBuffer> {
  if (typeof input === "string") {
    const encoded = textEncoder.encode(input);
    const out = new Uint8Array(encoded.byteLength);
    out.set(encoded);
    return out;
  }
  if (input instanceof Uint8Array) {
    const out = new Uint8Array(input.byteLength);
    out.set(input);
    return out;
  }
  throw new TypeError("Input must be a string or Uint8Array.");
}

export function concatBytes(a: Uint8Array, b: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(a.byteLength + b.byteLength);
  out.set(a, 0);
  out.set(b, a.byteLength);
  return out;
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i]!.toString(16).padStart(2, "0");
  }
  return out;
}

export function hexToBytes(hex: string): Uint8Array | null {
  if (hex.length === 0 || hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) {
    return null;
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

/**
 * Constant-time comparison for equal-length byte arrays via full XOR accumulation without early exit.
 */
export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i]! ^ b[i]!;
  }
  return diff === 0;
}

/**
 * Redacts explicit secrets and recognizable Paymos credential patterns before logging or display.
 */
export function redactSecrets(input: string, secrets: readonly string[] = []): string {
  if (typeof input !== "string" || input.length === 0) {
    return input;
  }
  let output = input;
  for (const secret of secrets) {
    if (typeof secret === "string" && secret.length > 0) {
      const jsonEscaped = JSON.stringify(secret).slice(1, -1);
      if (jsonEscaped !== secret && jsonEscaped.length > 0) {
        output = output.split(jsonEscaped).join(REDACTED);
      }
      output = output.split(secret).join(REDACTED);
    }
  }
  output = output.replace(AUTH_HEADER_PATTERN, `$1${REDACTED}`);
  output = output.replace(CREDENTIAL_PATTERN, REDACTED);
  return output;
}

export function classifyWebhookSecret(secret: unknown): "valid" | "empty" | "invalid" {
  if (typeof secret !== "string" || secret.trim() === "") {
    return "empty";
  }
  if (CONTROL_CHARS_RE.test(secret)) {
    return "invalid";
  }
  if (BARE_WEBHOOK_PREFIX_RE.test(secret.trim())) {
    return "invalid";
  }
  return "valid";
}

export function assertValidWebhookSecret(secret: unknown, label = "Webhook secret"): string {
  const verdict = classifyWebhookSecret(secret);
  if (verdict === "empty") {
    throw new TypeError(`${label} must be a non-empty string.`);
  }
  if (verdict === "invalid") {
    throw new TypeError(
      `${label} must not be a bare prefix or contain control characters.`,
    );
  }
  return secret as string;
}

export function assertValidTimestamp(timestamp: unknown, label = "Webhook timestamp"): number {
  if (typeof timestamp !== "number" || !Number.isSafeInteger(timestamp) || timestamp < 0) {
    throw new TypeError(`${label} must be a non-negative integer Unix timestamp.`);
  }
  return timestamp;
}

interface ProcessWithRandomBuiltin {
  versions?: { node?: string };
  getBuiltinModule?: (id: string) => unknown;
}

/**
 * Generates an ephemeral in-memory Sandbox webhook secret for local Storybook simulation.
 * Requires a cryptographically secure random source (`crypto.getRandomValues` or Node `node:crypto` `randomBytes`).
 * Never persisted to storage or transmitted outside the browser session.
 */
export function generateEphemeralTestSecret(): string {
  const bytes = new Uint8Array(24);
  if (globalThis.crypto && typeof globalThis.crypto.getRandomValues === "function") {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    const proc = (globalThis as { process?: ProcessWithRandomBuiltin }).process;
    const nodeCrypto =
      proc?.versions?.node && typeof proc.getBuiltinModule === "function"
        ? (proc.getBuiltinModule("node:crypto") as { randomBytes?: (size: number) => Uint8Array } | undefined)
        : undefined;
    if (nodeCrypto && typeof nodeCrypto.randomBytes === "function") {
      bytes.set(nodeCrypto.randomBytes(24));
    } else {
      throw new Error(
        "Cryptographically secure random generator (crypto.getRandomValues or node:crypto randomBytes) is required.",
      );
    }
  }
  return `${"whsec"}_${"test"}_${bytesToHex(bytes)}`;
}

/**
 * Strictly parses a Paymos `X-Webhook-Signature` header (`t={unix},v1={64-hex}[,v1={64-hex}]`).
 * Fails closed on empty headers, oversized headers, leading/trailing spaces, spaces before commas,
 * non-ASCII/control characters, malformed segments, duplicate or non-integer `t=`,
 * leading-zero timestamps, non-64-hex `v1=` values, or missing `v1=`.
 */
export function parseWebhookSignatureHeader(
  header: string | null | undefined,
): ParsedWebhookHeader | null {
  if (
    typeof header !== "string" ||
    header.length === 0 ||
    header.length > MAX_WEBHOOK_HEADER_LENGTH ||
    NON_PRINTABLE_ASCII_RE.test(header) ||
    header.startsWith(" ") ||
    header.endsWith(" ")
  ) {
    return null;
  }

  let timestamp: number | undefined;
  let timestampCount = 0;
  const signatures: string[] = [];
  const rawParts = header.split(",");

  for (let i = 0; i < rawParts.length; i += 1) {
    const rawPart = rawParts[i]!;
    if (rawPart.length === 0 || rawPart.endsWith(" ")) {
      return null;
    }

    let part = rawPart;
    if (i === 0) {
      if (part.startsWith(" ")) {
        return null;
      }
    } else if (part.startsWith(" ")) {
      // Allow at most one single ASCII space immediately after a comma (e.g. "t=..., v1=...").
      part = part.slice(1);
      if (part.length === 0 || part.startsWith(" ")) {
        return null;
      }
    }

    const separator = part.indexOf("=");
    if (separator < 1) {
      return null;
    }
    const key = part.slice(0, separator);
    const value = part.slice(separator + 1);
    if (key === "" || value === "" || !SAFE_HEADER_KEY_RE.test(key) || /\s/.test(value)) {
      return null;
    }

    if (key === "t") {
      timestampCount += 1;
      if (timestampCount > 1 || !/^\d+$/.test(value) || LEADING_ZERO_DIGITS_RE.test(value)) {
        return null;
      }
      const parsedTimestamp = Number(value);
      if (!Number.isSafeInteger(parsedTimestamp) || parsedTimestamp < 0) {
        return null;
      }
      timestamp = parsedTimestamp;
    } else if (key === "v1") {
      if (!HEX_64_RE.test(value) || signatures.length >= MAX_WEBHOOK_SIGNATURES) {
        return null;
      }
      signatures.push(value);
    }
  }

  if (timestamp === undefined || timestampCount !== 1 || signatures.length === 0) {
    return null;
  }

  return { timestamp, signatures };
}

function getSubtleCrypto(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error("Web Crypto API (crypto.subtle) is required for async webhook signing.");
  }
  return subtle;
}

async function hmacSha256BytesWebCrypto(
  secret: string,
  payload: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array<ArrayBuffer>> {
  const subtle = getSubtleCrypto();
  const key = await subtle.importKey(
    "raw",
    toBytes(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const digest = await subtle.sign("HMAC", key, payload);
  return new Uint8Array(digest);
}

/**
 * Computes a lowercase 64-char hex HMAC-SHA256 signature over `${timestamp}.${rawBody}` using Web Crypto.
 */
export async function signWebhookPayload(
  secret: string,
  timestamp: number,
  rawBody: string | Uint8Array,
): Promise<string> {
  const validSecret = assertValidWebhookSecret(secret);
  const validTimestamp = assertValidTimestamp(timestamp);
  if (!isStringOrBytes(rawBody)) {
    throw new TypeError("Webhook rawBody must be a string or Uint8Array.");
  }
  const payload = concatBytes(toBytes(`${validTimestamp}.`), toBytes(rawBody));
  const digest = await hmacSha256BytesWebCrypto(validSecret, payload);
  return bytesToHex(digest);
}

/**
 * Builds a canonical Paymos `X-Webhook-Signature` header (`t=<unix>,v1=<hex>[,v1=<hex>]`) using Web Crypto.
 * Supports an optional `secondarySecret` to simulate 24-hour dual-`v1=` secret rotation.
 */
export async function signWebhookHeader(
  input: SignWebhookHeaderInput,
): Promise<SignedWebhookHeaderResult> {
  if (input === null || typeof input !== "object") {
    throw new TypeError("signWebhookHeader input must be an object.");
  }
  const timestamp = input.timestamp ?? Math.floor(Date.now() / 1000);
  const signature = await signWebhookPayload(input.secret, timestamp, input.rawBody);
  const parts = [`t=${timestamp}`, `v1=${signature}`];
  let secondarySignature: string | undefined;

  if (input.secondarySecret !== undefined) {
    secondarySignature = await signWebhookPayload(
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

export interface PreparedVerificationContext {
  readonly secret: string;
  readonly previousSecret?: string;
  readonly parsed: ParsedWebhookHeader;
  readonly payload: Uint8Array<ArrayBuffer>;
  readonly ageSeconds: number;
  readonly skewSeconds: number;
}

export function prepareVerification(
  input: VerifyWebhookSignatureInput,
): { ok: true; context: PreparedVerificationContext } | { ok: false; result: WebhookVerificationResult } {
  if (input === null || typeof input !== "object") {
    return {
      ok: false,
      result: {
        valid: false,
        reason: "malformed_header",
        message: "Webhook verification input must be an object.",
      },
    };
  }

  const secretVerdict = classifyWebhookSecret(input.secret);
  if (secretVerdict === "empty") {
    return {
      ok: false,
      result: {
        valid: false,
        reason: "empty_secret",
        message: "Webhook signing secret is required.",
      },
    };
  }
  if (secretVerdict === "invalid") {
    return {
      ok: false,
      result: {
        valid: false,
        reason: "invalid_secret",
        message: "Webhook signing secret must not be a bare prefix or contain control characters.",
      },
    };
  }

  let validatedPreviousSecret: string | undefined;
  if (input.previousSecret !== undefined && input.previousSecret !== null) {
    const prevVerdict = classifyWebhookSecret(input.previousSecret);
    if (prevVerdict !== "valid") {
      return {
        ok: false,
        result: {
          valid: false,
          reason: prevVerdict === "empty" ? "empty_secret" : "invalid_secret",
          message: "Previous webhook signing secret must be a valid non-empty secret.",
        },
      };
    }
    validatedPreviousSecret = input.previousSecret;
  }

  if (!isStringOrBytes(input.rawBody)) {
    return {
      ok: false,
      result: {
        valid: false,
        reason: "invalid_body",
        message: "Webhook rawBody must be a string or Uint8Array.",
      },
    };
  }

  const toleranceSeconds = input.toleranceSeconds ?? DEFAULT_WEBHOOK_TOLERANCE_SECONDS;
  if (
    typeof toleranceSeconds !== "number" ||
    !Number.isSafeInteger(toleranceSeconds) ||
    toleranceSeconds < MIN_WEBHOOK_TOLERANCE_SECONDS ||
    toleranceSeconds > MAX_WEBHOOK_TOLERANCE_SECONDS
  ) {
    return {
      ok: false,
      result: {
        valid: false,
        reason: "invalid_tolerance",
        message: `Replay tolerance must be an integer between ${MIN_WEBHOOK_TOLERANCE_SECONDS} and ${MAX_WEBHOOK_TOLERANCE_SECONDS} seconds.`,
      },
    };
  }

  const nowSeconds = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (typeof nowSeconds !== "number" || !Number.isSafeInteger(nowSeconds) || nowSeconds < 0) {
    return {
      ok: false,
      result: {
        valid: false,
        reason: "invalid_timestamp",
        message: "Reference Unix timestamp must be a non-negative integer.",
      },
    };
  }

  const parsed = parseWebhookSignatureHeader(input.signatureHeader);
  if (!parsed) {
    return {
      ok: false,
      result: {
        valid: false,
        reason: "malformed_header",
        message: `Malformed ${PAYMOS_WEBHOOK_SIGNATURE_HEADER} header.`,
      },
    };
  }

  const ageSeconds = nowSeconds - parsed.timestamp;
  const skewSeconds = Math.abs(ageSeconds);
  if (skewSeconds > toleranceSeconds) {
    const direction = ageSeconds > 0 ? "stale" : "in the future";
    return {
      ok: false,
      result: {
        valid: false,
        reason: "timestamp_skew",
        message: `Webhook timestamp is ${skewSeconds}s ${direction}, exceeding the ${toleranceSeconds}s tolerance window.`,
        timestamp: parsed.timestamp,
        ageSeconds,
        skewSeconds,
      },
    };
  }

  const payload = concatBytes(toBytes(`${parsed.timestamp}.`), toBytes(input.rawBody));

  return {
    ok: true,
    context: {
      secret: input.secret as string,
      previousSecret: validatedPreviousSecret,
      parsed,
      payload,
      ageSeconds,
      skewSeconds,
    },
  };
}

export function matchCandidateSignatures(
  candidates: readonly string[],
  expectedDigests: readonly Uint8Array[],
  compareFn: (a: Uint8Array, b: Uint8Array) => boolean,
): { matchedIndex: number; matchedSignature: string } {
  let matchedIndex = -1;
  let matchedSignature = "";

  // Evaluate every candidate against every expected digest without short-circuiting.
  for (let index = 0; index < candidates.length; index += 1) {
    const candidateHex = candidates[index]!;
    if (candidateHex.length !== 64) {
      continue;
    }
    const candidateBytes = hexToBytes(candidateHex);
    if (candidateBytes === null) {
      continue;
    }
    for (let digestIdx = 0; digestIdx < expectedDigests.length; digestIdx += 1) {
      if (compareFn(candidateBytes, expectedDigests[digestIdx]!)) {
        if (matchedIndex === -1) {
          matchedIndex = index;
          matchedSignature = candidateHex.toLowerCase();
        }
      }
    }
  }

  return { matchedIndex, matchedSignature };
}

/**
 * Verifies a Paymos `X-Webhook-Signature` header (`t=<unix>,v1=<hex>[,v1=<hex>]`) fail-closed
 * offline using Web Crypto (`crypto.subtle`) and constant-time comparison.
 */
export async function verifyWebhookSignature(
  input: VerifyWebhookSignatureInput,
): Promise<WebhookVerificationResult> {
  const prepared = prepareVerification(input);
  if (!prepared.ok) {
    return prepared.result;
  }

  const { secret, previousSecret, parsed, payload, ageSeconds, skewSeconds } = prepared.context;
  const expectedDigests: Uint8Array[] = [await hmacSha256BytesWebCrypto(secret, payload)];
  if (previousSecret !== undefined) {
    expectedDigests.push(await hmacSha256BytesWebCrypto(previousSecret, payload));
  }

  const { matchedIndex, matchedSignature } = matchCandidateSignatures(
    parsed.signatures,
    expectedDigests,
    constantTimeEqual,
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
