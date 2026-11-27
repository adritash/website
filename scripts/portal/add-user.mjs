#!/usr/bin/env node
// Portal onboarding helper. Nothing is sent anywhere or written to disk; copy the output into Vercel.
//
//   npm run portal:add-user -- --new-secrets
//       prints PORTAL_SESSION_SECRET and PORTAL_INGEST_SECRET
//   npm run portal:add-user -- --new-workspace acme --name "Acme Ltd"
//       prints a PORTAL_WORKSPACES entry with its own ingest secret (one per customer)
//   npm run portal:add-user -- --email you@example.com --name "Raj" [--workspace adritash] [--role owner] [--platform-admin]
//   npm run portal:add-user -- --email ana@acme.com --name "Ana" --workspace acme --role viewer [--projects ACME,acme/api]
//       prompts for a password (not echoed), hashes it with scrypt, creates an authenticator (TOTP) secret
//       and prints a PORTAL_USERS entry. Add --no-totp to skip the authenticator code (not recommended).
import { randomBytes, scryptSync } from "node:crypto";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    email: { type: "string" },
    name: { type: "string" },
    role: { type: "string", default: "owner" },
    workspace: { type: "string", default: "adritash" },
    projects: { type: "string" },
    "platform-admin": { type: "boolean", default: false },
    "new-workspace": { type: "string" },
    "no-totp": { type: "boolean", default: false },
    "new-secrets": { type: "boolean", default: false },
  },
});

if (values["new-secrets"]) {
  console.log(`PORTAL_SESSION_SECRET=${randomBytes(32).toString("base64url")}`);
  console.log(`PORTAL_INGEST_SECRET=${randomBytes(32).toString("base64url")}`);
  process.exit(0);
}

if (values["new-workspace"]) {
  const id = values["new-workspace"].trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{1,39}$/.test(id)) {
    console.error("Workspace id: 2-40 lowercase letters, digits or dashes.");
    process.exit(1);
  }
  const ws = { id, name: values.name ?? id, ingestSecret: randomBytes(32).toString("base64url"), timeZone: "Asia/Kolkata", aliases: {} };
  console.log("Add this object to the PORTAL_WORKSPACES JSON array in Vercel:\n");
  console.log(JSON.stringify(ws));
  console.log("\nGive the customer's agent these two settings (in its .env):");
  console.log(`  SITE_SNAPSHOT_WORKSPACE=${id}`);
  console.log(`  SITE_SNAPSHOT_SECRET=${ws.ingestSecret}`);
  process.exit(0);
}

if (!values.email) {
  console.error("Usage: npm run portal:add-user -- --email you@example.com --name \"Your name\"");
  process.exit(1);
}

function ask(prompt) {
  return new Promise((resolve) => {
    const stdin = process.stdin;
    process.stdout.write(prompt);
    let input = "";
    stdin.setRawMode?.(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    const onData = (ch) => {
      if (ch === "\u0003") process.exit(130);
      if (ch === "\r" || ch === "\n") {
        stdin.setRawMode?.(false);
        stdin.pause();
        stdin.off("data", onData);
        process.stdout.write("\n");
        resolve(input);
      } else if (ch === "\u007f") input = input.slice(0, -1);
      else input += ch;
    };
    stdin.on("data", onData);
  });
}

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function base32(buf) {
  let bits = 0, value = 0, out = "";
  for (const b of buf) {
    value = (value << 8) | b; bits += 8;
    while (bits >= 5) { out += ALPHABET[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

const password = await ask("Password (min 12 characters): ");
if (password.length < 12) { console.error("Password must be at least 12 characters."); process.exit(1); }
const again = await ask("Repeat password: ");
if (password !== again) { console.error("Passwords did not match."); process.exit(1); }

const salt = randomBytes(16);
const hash = scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
const email = values.email.trim().toLowerCase();
const membership = { workspace: values.workspace, role: values.role === "viewer" || values.role === "client" ? "viewer" : "owner" };
if (values.projects) membership.projects = values.projects.split(",").map((s) => s.trim()).filter(Boolean);
const user = {
  id: email.replace(/[^a-z0-9]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "") || "user",
  email,
  name: values.name ?? email,
  passwordHash: ["scrypt", 16384, 8, 1, salt.toString("base64url"), hash.toString("base64url")].join(":"),
  sessionVersion: 1,
  memberships: [membership],
};
if (values["platform-admin"]) user.platformAdmin = true;
let totp;
if (!values["no-totp"]) {
  totp = base32(randomBytes(20));
  user.totpSecret = totp;
}

console.log("\nAdd this object to the PORTAL_USERS JSON array (Vercel → Settings → Environment Variables, mark it Sensitive).");
console.log("To give an existing person access to another workspace, add a membership to their entry instead.\n");
console.log(JSON.stringify(user));
if (totp) {
  const label = encodeURIComponent(`ADRITASH Portal:${email}`);
  console.log("\nAdd it to your authenticator app (1Password, Google Authenticator, Authy…):");
  console.log(`  Setup key: ${totp}`);
  console.log(`  or this URI: otpauth://totp/${label}?secret=${totp}&issuer=ADRITASH%20Portal&digits=6&period=30`);
}
console.log("\nKeep this output private and clear your terminal afterwards.");
