/**
 * Self-signed certificate for the E2E webhook receiver (https://localhost:3103).
 * Both the support servers (which serve it) and bootstrap.mjs (which trusts it
 * through NODE_EXTRA_CA_CERTS) call this; whoever comes first creates it, and
 * the atomic directory rename keeps a concurrent caller from mixing two pairs.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export const WEBHOOK_TLS_DIR = path.join(process.cwd(), "tests", "e2e", ".runtime", "webhook-tls");
export const WEBHOOK_RECEIVER_PORT = 3103;

export function ensureWebhookCert() {
  const cert = path.join(WEBHOOK_TLS_DIR, "cert.pem");
  const key = path.join(WEBHOOK_TLS_DIR, "key.pem");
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
