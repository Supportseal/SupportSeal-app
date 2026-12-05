/**
 * Self-signed certificate for the E2E webhook receiver (https://localhost:3103).
 * Both the support servers (which serve it) and bootstrap.mjs (which trusts it
 * through NODE_EXTRA_CA_CERTS) call this. A lock directory serializes the
 * check and the (re)creation, so concurrent callers always end up with the
 * same pair; a pair that expires within a day is replaced, since nothing
 * else clears this directory.
 */
import { execFileSync } from "node:child_process";
import { X509Certificate } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const WEBHOOK_TLS_DIR = path.join(process.cwd(), "tests", "e2e", ".runtime", "webhook-tls");
export const WEBHOOK_RECEIVER_PORT = 3103;

const LOCK_DIR = `${WEBHOOK_TLS_DIR}.lock`;
const STALE_LOCK_MS = 60_000;

export function ensureWebhookCert() {
  const cert = path.join(WEBHOOK_TLS_DIR, "cert.pem");
  const key = path.join(WEBHOOK_TLS_DIR, "key.pem");
  fs.mkdirSync(path.dirname(WEBHOOK_TLS_DIR), { recursive: true });
  withLock(() => {
    if (fs.existsSync(cert) && fs.existsSync(key) && !expiresSoon(cert)) return;
    const tmp = fs.mkdtempSync(`${WEBHOOK_TLS_DIR}-`);
    execFileSync("openssl", [
      "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "7", "-subj", "/CN=localhost",
      "-addext", "subjectAltName=DNS:localhost", "-keyout", path.join(tmp, "key.pem"), "-out", path.join(tmp, "cert.pem"),
    ], { stdio: "ignore" });
    fs.rmSync(WEBHOOK_TLS_DIR, { recursive: true, force: true });
    fs.renameSync(tmp, WEBHOOK_TLS_DIR);
  });
  return { cert, key };
}

function withLock(fn) {
  const deadline = Date.now() + 2 * STALE_LOCK_MS;
  for (;;) {
    try {
      fs.mkdirSync(LOCK_DIR);
      break;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      const age = Date.now() - (fs.statSync(LOCK_DIR, { throwIfNoEntry: false })?.mtimeMs ?? Date.now());
      if (age > STALE_LOCK_MS) fs.rmSync(LOCK_DIR, { recursive: true, force: true }); // a crashed holder
      if (Date.now() > deadline) throw new Error(`Timed out waiting for ${LOCK_DIR}`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    }
  }
  try {
    fn();
  } finally {
    fs.rmSync(LOCK_DIR, { recursive: true, force: true });
  }
}

function expiresSoon(file) {
  try {
    return new Date(new X509Certificate(fs.readFileSync(file)).validTo).getTime() - Date.now() < 86_400_000;
  } catch {
    return true;
  }
}
