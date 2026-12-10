import { describe, expect, it } from "vitest";
import {
  classifyWebhookSecret,
  constantTimeEqual,
  generateEphemeralTestSecret,
  hmacSha256Pure,
  parseWebhookSignatureHeader,
  redactSecrets,
  signWebhookHeader,
  signWebhookHeaderSync,
  signWebhookPayload,
  signWebhookPayloadSync,
  verifyWebhookSignature,
  verifyWebhookSignatureSync,
} from "../src/webhook.js";

function makeFixtureSecret(kind: "test" | "live" | "sdk", suffix: string): string {
  return ["whsec", kind, suffix].join("_");
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

describe("webhook signing and verification — conformance, security, and cross-runtime parity", () => {
  const secretPrimary = makeFixtureSecret("test", "storybook_primary_fixture");
  const secretSecondary = makeFixtureSecret("test", "storybook_secondary_fixture");
  const sampleBody =
    '{"event_id":"evt_sbx_1","event_type":"invoice.paid","version":1,"occurred_at":1760000060,"data":{"invoice_id":"inv_1","status":"paid"}}';
  const fixedNow = 1_760_000_060;

  it("verifies official Paymos sdk-conformance invoice vector in async, sync, and pure engines", async () => {
    const conformanceSecret = makeFixtureSecret("sdk", "fixture");
    const header =
      "t=1700000000,v1=a4fa25190387f446a419bb30ab7e77845a420ca711044b55c4e2cc9cb0face4c";
    const rawBody =
      '{"event_id":"evt_invoice_raw","event_type":"invoice.paid","version":1,"occurred_at":1700000000,"data":{"invoice_id":"inv_1","status":"paid","is_test":false,"payment":{"network":"TON","currency":"USDT","address":"0:ca6e321c7cce9ecedf0a8ca2492ec8592494aa5fb5ce0387dff96ef6af982a3e","contract_address":"0:b113a994b5024a16719f69139328eb759596c38a25f59028b146fecdc3621dfe","expected":"10.50"}}}';

    const asyncResult = await verifyWebhookSignature({
      secret: conformanceSecret,
      signatureHeader: header,
      rawBody,
      nowSeconds: 1_700_000_000,
    });
    const syncResult = verifyWebhookSignatureSync({
      secret: conformanceSecret,
      signatureHeader: header,
      rawBody,
      nowSeconds: 1_700_000_000,
    });
    const pureHex = bytesToHex(
      hmacSha256Pure(
        new TextEncoder().encode(conformanceSecret),
        new TextEncoder().encode(`1700000000.${rawBody}`),
      ),
    );

    expect(asyncResult.valid).toBe(true);
    expect(syncResult).toEqual(asyncResult);
    expect(`t=1700000000,v1=${pureHex}`).toBe(header);
  });

  it("verifies official Paymos sdk-conformance withdrawal and channel deposit vectors", async () => {
    const conformanceSecret = makeFixtureSecret("sdk", "fixture");
    const vectors = [
      {
        header:
          "t=1700000000,v1=d2ddcc287aa77e0270f4a75af04e9f4008306ad8bb6f57803e6dc706875eac26",
        rawBody:
          '{"event_id":"evt_withdrawal_raw","event_type":"withdrawal.completed","version":1,"occurred_at":1700000000,"data":{"withdrawal_id":"wdr_1","status":"completed","is_test":false,"network":"TON","currency":"USDT","amount":"10.50","destination_address":"0:ca6e321c7cce9ecedf0a8ca2492ec8592494aa5fb5ce0387dff96ef6af982a3e"}}',
      },
      {
        header:
          "t=1700000000,v1=65304a7b178cf3585bd4dbf8896e7819539aa23a66b566f12142cc0f601e304b",
        rawBody:
          '{"event_id":"evt_channel_deposit_raw","event_type":"payment_channel.deposit.confirmed","version":1,"occurred_at":1700000000,"data":{"id":"pcd_1","status":"confirmed","is_test":false,"network":"TON","currency":"USDT","gross":"10.50","contract_address":"0:b113a994b5024a16719f69139328eb759596c38a25f59028b146fecdc3621dfe","source_address":"0:ca6e321c7cce9ecedf0a8ca2492ec8592494aa5fb5ce0387dff96ef6af982a3e","destination_address":"0:ca6e321c7cce9ecedf0a8ca2492ec8592494aa5fb5ce0387dff96ef6af982a3e"}}',
      },
    ];

    for (const v of vectors) {
      expect(
        (
          await verifyWebhookSignature({
            secret: conformanceSecret,
            signatureHeader: v.header,
            rawBody: v.rawBody,
            nowSeconds: 1_700_000_000,
          })
        ).valid,
      ).toBe(true);
      expect(
        verifyWebhookSignatureSync({
          secret: conformanceSecret,
          signatureHeader: v.header,
          rawBody: v.rawBody,
          nowSeconds: 1_700_000_000,
        }).valid,
      ).toBe(true);
    }
  });

  it("matches Web Crypto, Node crypto, and pure-TS HMAC for empty body, multibyte UTF-8, Uint8Array, and >64-byte keys", async () => {
    const longSecret = `${secretPrimary}_${"k".repeat(96)}`;
    const payloads: Array<string | Uint8Array> = [
      "",
      '{"note":"Оплата USDT — €49.00 🚀"}',
      new TextEncoder().encode(sampleBody),
    ];

    for (const body of payloads) {
      const asyncSig = await signWebhookPayload(longSecret, fixedNow, body);
      const syncSig = signWebhookPayloadSync(longSecret, fixedNow, body);
      const rawBytes = typeof body === "string" ? new TextEncoder().encode(body) : body;
      const prefixBytes = new TextEncoder().encode(`${fixedNow}.`);
      const combined = new Uint8Array(prefixBytes.length + rawBytes.length);
      combined.set(prefixBytes, 0);
      combined.set(rawBytes, prefixBytes.length);
      const pureSig = bytesToHex(hmacSha256Pure(new TextEncoder().encode(longSecret), combined));

      expect(asyncSig).toMatch(/^[0-9a-f]{64}$/);
      expect(syncSig).toBe(asyncSig);
      expect(pureSig).toBe(asyncSig);
    }
  });

  it("signs dual-v1 rotation headers identically in async and sync modes", async () => {
    const signedAsync = await signWebhookHeader({
      secret: secretPrimary,
      secondarySecret: secretSecondary,
      rawBody: sampleBody,
      timestamp: fixedNow,
    });
    const signedSync = signWebhookHeaderSync({
      secret: secretPrimary,
      secondarySecret: secretSecondary,
      rawBody: sampleBody,
      timestamp: fixedNow,
    });

    expect(signedSync).toEqual(signedAsync);
    expect(signedAsync.header).toBe(
      `t=${fixedNow},v1=${signedAsync.signature},v1=${signedAsync.secondarySignature}`,
    );
  });

  it("verifies both first and second v1 signatures in a dual-v1 rotation header", async () => {
    const signed = await signWebhookHeader({
      secret: secretPrimary,
      secondarySecret: secretSecondary,
      rawBody: sampleBody,
      timestamp: fixedNow,
    });

    const matchFirst = await verifyWebhookSignature({
      secret: secretPrimary,
      signatureHeader: signed.header,
      rawBody: sampleBody,
      nowSeconds: fixedNow + 10,
    });
    expect(matchFirst).toMatchObject({
      valid: true,
      matchedIndex: 0,
      signatureCount: 2,
      ageSeconds: 10,
      skewSeconds: 10,
    });

    const matchSecond = verifyWebhookSignatureSync({
      secret: secretSecondary,
      signatureHeader: signed.header,
      rawBody: sampleBody,
      nowSeconds: fixedNow - 15,
    });
    expect(matchSecond).toMatchObject({
      valid: true,
      matchedIndex: 1,
      signatureCount: 2,
      ageSeconds: -15,
      skewSeconds: 15,
    });
  });

  it("verifies headers signed with previousSecret when provided during key rotation", async () => {
    const signedWithOld = await signWebhookHeader({
      secret: secretSecondary,
      rawBody: sampleBody,
      timestamp: fixedNow,
    });

    expect(
      (
        await verifyWebhookSignature({
          secret: secretPrimary,
          previousSecret: secretSecondary,
          signatureHeader: signedWithOld.header,
          rawBody: sampleBody,
          nowSeconds: fixedNow,
        })
      ).valid,
    ).toBe(true);

    expect(
      verifyWebhookSignatureSync({
        secret: secretPrimary,
        previousSecret: secretSecondary,
        signatureHeader: signedWithOld.header,
        rawBody: sampleBody,
        nowSeconds: fixedNow,
      }).valid,
    ).toBe(true);
  });

  it("accepts timestamps at exact past and future tolerance boundaries", async () => {
    const signed = await signWebhookHeader({
      secret: secretPrimary,
      rawBody: sampleBody,
      timestamp: fixedNow,
    });

    expect(
      (
        await verifyWebhookSignature({
          secret: secretPrimary,
          signatureHeader: signed.header,
          rawBody: sampleBody,
          nowSeconds: fixedNow + 300,
          toleranceSeconds: 300,
        })
      ).valid,
    ).toBe(true);

    expect(
      verifyWebhookSignatureSync({
        secret: secretPrimary,
        signatureHeader: signed.header,
        rawBody: sampleBody,
        nowSeconds: fixedNow - 300,
        toleranceSeconds: 300,
      }).valid,
    ).toBe(true);
  });

  it("rejects stale replay attacks beyond toleranceSeconds", async () => {
    const signed = await signWebhookHeader({
      secret: secretPrimary,
      rawBody: sampleBody,
      timestamp: fixedNow,
    });

    const stale = await verifyWebhookSignature({
      secret: secretPrimary,
      signatureHeader: signed.header,
      rawBody: sampleBody,
      nowSeconds: fixedNow + 301,
      toleranceSeconds: 300,
    });
    expect(stale).toMatchObject({
      valid: false,
      reason: "timestamp_skew",
      timestamp: fixedNow,
      ageSeconds: 301,
      skewSeconds: 301,
    });
  });

  it("rejects future clock drift beyond toleranceSeconds", async () => {
    const signed = await signWebhookHeader({
      secret: secretPrimary,
      rawBody: sampleBody,
      timestamp: fixedNow,
    });

    const future = verifyWebhookSignatureSync({
      secret: secretPrimary,
      signatureHeader: signed.header,
      rawBody: sampleBody,
      nowSeconds: fixedNow - 301,
      toleranceSeconds: 300,
    });
    expect(future).toMatchObject({
      valid: false,
      reason: "timestamp_skew",
      timestamp: fixedNow,
      ageSeconds: -301,
      skewSeconds: 301,
    });
  });

  it("supports toleranceSeconds: 0 for exact timestamp matching", async () => {
    const signed = await signWebhookHeader({
      secret: secretPrimary,
      rawBody: sampleBody,
      timestamp: fixedNow,
    });

    expect(
      verifyWebhookSignatureSync({
        secret: secretPrimary,
        signatureHeader: signed.header,
        rawBody: sampleBody,
        nowSeconds: fixedNow,
        toleranceSeconds: 0,
      }).valid,
    ).toBe(true);

    expect(
      verifyWebhookSignatureSync({
        secret: secretPrimary,
        signatureHeader: signed.header,
        rawBody: sampleBody,
        nowSeconds: fixedNow + 1,
        toleranceSeconds: 0,
      }),
    ).toMatchObject({ valid: false, reason: "timestamp_skew" });
  });

  it("rejects negative, NaN, float, Infinity, and >86400 toleranceSeconds", async () => {
    const signed = await signWebhookHeader({
      secret: secretPrimary,
      rawBody: sampleBody,
      timestamp: fixedNow,
    });

    for (const badTolerance of [-1, Number.NaN, Number.POSITIVE_INFINITY, 1.5, 86_401]) {
      expect(
        await verifyWebhookSignature({
          secret: secretPrimary,
          signatureHeader: signed.header,
          rawBody: sampleBody,
          nowSeconds: fixedNow,
          toleranceSeconds: badTolerance,
        }),
      ).toMatchObject({ valid: false, reason: "invalid_tolerance" });
    }
  });

  it("rejects invalid nowSeconds and non-string/non-Uint8Array rawBody", async () => {
    const signed = await signWebhookHeader({
      secret: secretPrimary,
      rawBody: sampleBody,
      timestamp: fixedNow,
    });

    for (const badNow of [-1, Number.NaN, Number.POSITIVE_INFINITY, 1760000060.5]) {
      expect(
        verifyWebhookSignatureSync({
          secret: secretPrimary,
          signatureHeader: signed.header,
          rawBody: sampleBody,
          nowSeconds: badNow,
        }),
      ).toMatchObject({ valid: false, reason: "invalid_timestamp" });
    }

    expect(
      await verifyWebhookSignature({
        secret: secretPrimary,
        signatureHeader: signed.header,
        rawBody: { broken: true } as unknown as string,
        nowSeconds: fixedNow,
      }),
    ).toMatchObject({ valid: false, reason: "invalid_body" });
  });

  it("rejects tampered body bytes and wrong signing secrets with signature_mismatch", async () => {
    const signed = await signWebhookHeader({
      secret: secretPrimary,
      rawBody: sampleBody,
      timestamp: fixedNow,
    });

    expect(
      await verifyWebhookSignature({
        secret: secretPrimary,
        signatureHeader: signed.header,
        rawBody: sampleBody.replace("inv_1", "inv_2"),
        nowSeconds: fixedNow,
      }),
    ).toMatchObject({ valid: false, reason: "signature_mismatch" });

    expect(
      verifyWebhookSignatureSync({
        secret: secretSecondary,
        signatureHeader: signed.header,
        rawBody: sampleBody,
        nowSeconds: fixedNow,
      }),
    ).toMatchObject({ valid: false, reason: "signature_mismatch" });
  });

  it("rejects missing, duplicate, float, negative, leading-zero, or garbage timestamps in header", () => {
    const hex = "a".repeat(64);
    for (const bad of [
      null,
      undefined,
      "",
      "   ",
      `v1=${hex}`,
      `t=1760000060,t=1760000060,v1=${hex}`,
      `t=1760000060.5,v1=${hex}`,
      `t=-1760000060,v1=${hex}`,
      `t=+1760000060,v1=${hex}`,
      `t=01760000060,v1=${hex}`,
      `t=1760000060abc,v1=${hex}`,
      `t=NaN,v1=${hex}`,
    ]) {
      expect(parseWebhookSignatureHeader(bad)).toBeNull();
    }
  });

  it("rejects malformed v1 hex lengths, non-hex chars, CRLF injection, empty segments, and DoS limits", () => {
    const hex = "a".repeat(64);
    for (const bad of [
      "t=1760000060",
      `t=1760000060,v1=${"a".repeat(63)}`,
      `t=1760000060,v1=${"a".repeat(65)}`,
      `t=1760000060,v1=0x${"a".repeat(62)}`,
      `t=1760000060,v1=${"g".repeat(64)}`,
      `t=1760000060,,v1=${hex}`,
      `t=1760000060,v1=${hex},`,
      `t=1760000060,v1=${hex}\r\nX-Injected: 1`,
      `t=1760000060,v1=${hex.slice(0, 32)} ${hex.slice(32)}`,
      `t=1760000060,${Array.from({ length: 17 }, () => `v1=${hex}`).join(",")}`,
      `t=1760000060,v1=${hex},pad=${"x".repeat(8200)}`,
      ` t=1760000060,v1=${hex}`, // leading space
      `t=1760000060,v1=${hex} `, // trailing space
      `t=1760000060 ,v1=${hex}`, // space before comma
      `t=1760000060,  v1=${hex}`, // multiple spaces after comma
      `t=1760000060,\u00a0v1=${hex}`, // Unicode NBSP
      `t =1760000060,v1=${hex}`, // space around =
    ]) {
      expect(parseWebhookSignatureHeader(bad)).toBeNull();
    }
    // Single ASCII space immediately after comma is allowed
    expect(parseWebhookSignatureHeader(`t=1760000060, v1=${hex}`)).toEqual({
      timestamp: 1_760_000_060,
      signatures: [hex],
    });
  });

  it("normalizes uppercase 64-char hex v1 signatures and tolerates safe unknown version keys", async () => {
    const signed = await signWebhookHeader({
      secret: secretPrimary,
      rawBody: sampleBody,
      timestamp: fixedNow,
    });
    const upperHeader = `t=${fixedNow},v2=future_sig_value,v1=${signed.signature.toUpperCase()}`;

    const res = await verifyWebhookSignature({
      secret: secretPrimary,
      signatureHeader: upperHeader,
      rawBody: sampleBody,
      nowSeconds: fixedNow,
    });
    expect(res).toMatchObject({
      valid: true,
      matchedSignature: signed.signature.toLowerCase(),
      signatureCount: 1,
    });
  });

  it("rejects empty secrets, bare whsec prefixes, and control characters in both signing and verification", async () => {
    const barePrefixes = [
      "whsec_",
      `${"whsec"}_${"live"}_`,
      `${"whsec"}_${"test"}_`,
      `  ${"whsec"}_${"live"}_  `,
      `${"WHSEC"}_${"TEST"}_`,
    ];

    expect(classifyWebhookSecret("")).toBe("empty");
    expect(classifyWebhookSecret("   ")).toBe("empty");
    expect(classifyWebhookSecret(`${secretPrimary}\n`)).toBe("invalid");

    for (const bare of barePrefixes) {
      expect(classifyWebhookSecret(bare)).toBe("invalid");
      await expect(
        signWebhookHeader({ secret: bare, rawBody: sampleBody, timestamp: fixedNow }),
      ).rejects.toThrow();
      expect(() =>
        signWebhookHeaderSync({ secret: bare, rawBody: sampleBody, timestamp: fixedNow }),
      ).toThrow();
      expect(
        await verifyWebhookSignature({
          secret: bare,
          signatureHeader: `t=${fixedNow},v1=${"a".repeat(64)}`,
          rawBody: sampleBody,
          nowSeconds: fixedNow,
        }),
      ).toMatchObject({ valid: false, reason: "invalid_secret" });
    }
  });

  it("never leaks webhook secrets in verification results or thrown error messages", async () => {
    const sensitiveSecret = makeFixtureSecret("live", "never_echo_this_secret_value_999");

    const mismatch = await verifyWebhookSignature({
      secret: sensitiveSecret,
      signatureHeader: `t=${fixedNow},v1=${"0".repeat(64)}`,
      rawBody: sampleBody,
      nowSeconds: fixedNow,
    });
    expect(JSON.stringify(mismatch)).not.toContain(sensitiveSecret);
    expect(JSON.stringify(mismatch)).not.toContain("never_echo_this_secret_value_999");

    const invalidCtrl = `${sensitiveSecret}\n`;
    try {
      signWebhookHeaderSync({ secret: invalidCtrl, rawBody: sampleBody, timestamp: fixedNow });
      expect.unreachable("should have thrown");
    } catch (err) {
      expect(String(err)).not.toContain("never_echo_this_secret_value_999");
    }
  });

  it("compares byte arrays in constant time without false positives", () => {
    const a = new Uint8Array([1, 2, 3, 4]);
    const b = new Uint8Array([1, 2, 3, 4]);
    const diffLast = new Uint8Array([1, 2, 3, 5]);
    const diffFirst = new Uint8Array([0, 2, 3, 4]);
    const shorter = new Uint8Array([1, 2, 3]);

    expect(constantTimeEqual(a, b)).toBe(true);
    expect(constantTimeEqual(a, diffLast)).toBe(false);
    expect(constantTimeEqual(a, diffFirst)).toBe(false);
    expect(constantTimeEqual(a, shorter)).toBe(false);
  });

  it("redacts credentials and generates unique ephemeral Sandbox test secrets", () => {
    const dynSecret = makeFixtureSecret("test", "redact_me_please_123");
    const scrubbed = redactSecrets(
      `Authorization: HMAC-SHA256 pk_test_1:sigvalue secret=${dynSecret}`,
      [dynSecret],
    );
    expect(scrubbed).not.toContain(dynSecret);
    expect(scrubbed).not.toContain("sigvalue");
    expect(scrubbed).toContain("[REDACTED]");

    const eph1 = generateEphemeralTestSecret();
    const eph2 = generateEphemeralTestSecret();
    expect(eph1).toMatch(/^whsec_test_[0-9a-f]{48}$/);
    expect(eph2).toMatch(/^whsec_test_[0-9a-f]{48}$/);
    expect(eph1).not.toBe(eph2);
  });

  it("falls back to node:crypto randomBytes when crypto.getRandomValues is absent and throws if no CSPRNG exists", () => {
    const origCrypto = Object.getOwnPropertyDescriptor(globalThis, "crypto");
    const origProc = Object.getOwnPropertyDescriptor(globalThis, "process");
    try {
      Object.defineProperty(globalThis, "crypto", {
        value: undefined,
        configurable: true,
        writable: true,
      });
      // Falls back to node:crypto randomBytes
      const fromNode = generateEphemeralTestSecret();
      expect(fromNode).toMatch(/^whsec_test_[0-9a-f]{48}$/);

      // Fails closed if neither Web Crypto nor node:crypto CSPRNG exists
      Object.defineProperty(globalThis, "process", {
        value: undefined,
        configurable: true,
        writable: true,
      });
      expect(() => generateEphemeralTestSecret()).toThrow(/Cryptographically secure random/);
    } finally {
      if (origCrypto) Object.defineProperty(globalThis, "crypto", origCrypto);
      if (origProc) Object.defineProperty(globalThis, "process", origProc);
    }
  });
});
