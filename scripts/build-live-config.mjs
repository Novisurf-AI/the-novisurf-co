#!/usr/bin/env node
/**
 * Build-time static config generator for /live and /live/view (zero Vercel Functions).
 *
 * Reads Vercel Environment Variables at build time:
 *   - ABLY_SUBSCRIBE_KEY (or NEXT_PUBLIC_ABLY_SUBSCRIBE_KEY): public subscribe-only key for viewers
 *   - DEEPGRAM_API_KEY: presenter Deepgram Nova-3 key
 *   - ABLY_PUBLISH_KEY: presenter Ably publish+subscribe key
 *   - GOOGLE_TRANSLATE_KEY: presenter Google Cloud Translation v2 key
 *   - HOST_PASSWORD: host unlock password (defaults to "CYSTAL26")
 *
 * Encrypts the presenter keys with PBKDF2-SHA256 (250k iterations) + AES-256-GCM
 * into public/live-config.json (gitignored, generated fresh on every build).
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_PATH = path.resolve(__dirname, "..", "public", "live-config.json");

const ITERATIONS = 250000;
const password = (process.env.HOST_PASSWORD || "CYSTAL26").trim();
const ablySubscribeKey = (
  process.env.ABLY_SUBSCRIBE_KEY ||
  process.env.NEXT_PUBLIC_ABLY_SUBSCRIBE_KEY ||
  ""
).trim();

const hostPayload = {
  v: "ok",
  dg: (process.env.DEEPGRAM_API_KEY || "").trim(),
  ably: (process.env.ABLY_PUBLISH_KEY || "").trim(),
  gt: (process.env.GOOGLE_TRANSLATE_KEY || "").trim(),
};

const salt = crypto.randomBytes(16);
const iv = crypto.randomBytes(12);
const key = crypto.pbkdf2Sync(password, salt, ITERATIONS, 32, "sha256");

const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
const plaintext = Buffer.from(JSON.stringify(hostPayload), "utf8");
const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
const authTag = cipher.getAuthTag();
// Web Crypto AES-GCM expects ciphertext || 16-byte authTag
const ctWithTag = Buffer.concat([encrypted, authTag]);

const config = {
  ablySubscribeKey,
  enc: {
    alg: "PBKDF2-AES-GCM",
    iter: ITERATIONS,
    salt: salt.toString("base64"),
    iv: iv.toString("base64"),
    ct: ctWithTag.toString("base64"),
  },
};

fs.writeFileSync(OUT_PATH, JSON.stringify(config) + "\n", "utf8");
const configured = [
  ablySubscribeKey && "ABLY_SUBSCRIBE_KEY",
  hostPayload.dg && "DEEPGRAM_API_KEY",
  hostPayload.ably && "ABLY_PUBLISH_KEY",
  hostPayload.gt && "GOOGLE_TRANSLATE_KEY",
].filter(Boolean);

console.log(
  `[live-config] Generated public/live-config.json (${configured.length ? configured.join(", ") : "no env keys set; manual input fallback enabled"})`
);
