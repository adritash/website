#!/usr/bin/env node
// Creates a PORTAL_USERS entry: prompts for a password (not echoed), hashes it with scrypt and
// generates a TOTP secret for an authenticator app. Nothing is sent anywhere or written to disk.
//
//   npm run portal:add-user -- --email you@example.com --name "Raj"
//   npm run portal:add-user -- --email client@example.com --name "Client" --role client --projects RELAY,adritash/website
//   add --no-totp to skip the authenticator code (not recommended)
import { randomBytes, scryptSync } from "node:crypto";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    email: { type: "string" },
    name: { type: "string" },
    role: { type: "string", default: "owner" },
    projects: { type: "string" },
    "no-totp": { type: "boolean", default: false },
    "new-secrets": { type: "boolean", default: false },
  },
});

if (values["new-secrets"]) {
  console.log(`PORTAL_SESSION_SECRET=${randomBytes(32).toString("base64url")}`);
  console.log(`PORTAL_INGEST_SECRET=${randomBytes(32).toString("base64url")}`);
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
const user = {
  id: email.split("@")[0].replace(/[^a-z0-9]/g, "") || "user",
  email,
  name: values.name ?? email,
  role: values.role === "client" ? "client" : "owner",
  passwordHash: ["scrypt", 16384, 8, 1, salt.toString("base64url"), hash.toString("base64url")].join(":"),
  sessionVersion: 1,
};
if (values.projects) user.projects = values.projects.split(",").map((s) => s.trim()).filter(Boolean);
let totp;
if (!values["no-totp"]) {
  totp = base32(randomBytes(20));
  user.totpSecret = totp;
}

console.log("\nAdd this object to the PORTAL_USERS JSON array (Vercel → Settings → Environment Variables, mark it Sensitive):\n");
console.log(JSON.stringify(user));
if (totp) {
  const label = encodeURIComponent(`ADRITASH Portal:${email}`);
  console.log("\nAdd it to your authenticator app (1Password, Google Authenticator, Authy…):");
  console.log(`  Setup key: ${totp}`);
  console.log(`  or this URI: otpauth://totp/${label}?secret=${totp}&issuer=ADRITASH%20Portal&digits=6&period=30`);
}
console.log("\nKeep this output private and clear your terminal afterwards.");
