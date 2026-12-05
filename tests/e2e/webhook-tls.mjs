/**
 * Self-signed certificate for the E2E webhook receiver (https://localhost:3103).
 * Both the support servers (which serve it) and bootstrap.mjs (which trusts it
 * through NODE_EXTRA_CA_CERTS) call this; whoever comes first creates it, and
 * the atomic directory rename keeps a concurrent caller from mixing two pairs.
 * A pair that expires within a day is moved aside (also by rename, so only one
 * caller does it) and made again, since nothing else clears this directory.
 */
import { execFileSync } from "node:child_process";
import { X509Certificate } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const WEBHOOK_TLS_DIR = path.join(process.cwd(), "tests", "e2e", ".runtime", "webhook-tls");
export const WEBHOOK_RECEIVER_PORT = 3103;

export function ensureWebhookCert() {
  const cert = path.join(WEBHOOK_TLS_DIR, "cert.pem");
  const key = path.join(WEBHOOK_TLS_DIR, "key.pem");
  if (fs.existsSync(cert) && expiresSoon(cert)) {
    try {
      fs.renameSync(WEBHOOK_TLS_DIR, `${WEBHOOK_TLS_DIR}-expired-${process.pid}-${Date.now()}`);
    } catch {
      // another process moved it first
    }
  }
  if (!fs.existsSync(cert)) {
    fs.mkdirSync(path.dirname(WEBHOOK_TLS_DIR), { recursive: true });
    const tmp = fs.mkdtempSync(`${WEBHOOK_TLS_DIR}-`);
    execFileSync("openssl", [
      "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "7", "-subj", "/CN=localhost",
      "-addext", "subjectAltName=DNS:localhost", "-keyout", path.join(tmp, "key.pem"), "-out", path.join(tmp, "cert.pem"),
    ], { stdio: "ignore" });
    try {
      fs.renameSync(tmp, WEBHOOK_TLS_DIR);
    } catch {
      fs.rmSync(tmp, { recursive: true, force: true }); // the other process won
    }
  }
  return { cert, key };
}

function expiresSoon(file) {
  try {
    return new Date(new X509Certificate(fs.readFileSync(file)).validTo).getTime() - Date.now() < 86_400_000;
  } catch {
    return true;
  }
}
