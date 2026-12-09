import { createCipheriv, createDecipheriv, randomBytes, scrypt } from "node:crypto";
import { promisify } from "node:util";
import { join } from "node:path";
import { readJson, writeJson } from "./files.mjs";

export const secretNames = ["ANTHROPIC_API_KEY", "FAL_KEY", "GEMINI_API_KEY", "ELEVENLABS_API_KEY"];
const derive = promisify(scrypt);
const keyFor = (password, salt) => derive(password, salt, 32, { N: 65536, r: 8, p: 1, maxmem: 128 * 1024 ** 2 });
const aad = Buffer.from("AI Video Factory portable vault v1");
const vaultPath = (paths) => join(paths.config, "vault.json");

export async function readVault(paths, password) {
  const box = await readJson(vaultPath(paths), null);
  if (!box) return null;
  if (box.schema !== 1) throw new Error("Unsupported vault format.");
  const key = await keyFor(password, Buffer.from(box.salt, "base64"));
  try {
    const cipher = createDecipheriv("aes-256-gcm", key, Buffer.from(box.nonce, "base64"));
    cipher.setAAD(aad);
    cipher.setAuthTag(Buffer.from(box.tag, "base64"));
    return JSON.parse(Buffer.concat([cipher.update(Buffer.from(box.data, "base64")), cipher.final()]).toString("utf8"));
  } catch {
    throw new Error("Senha incorreta ou cofre alterado.");
  } finally { key.fill(0); }
}

export async function writeVault(paths, password, values) {
  if (typeof password !== "string" || password.length < 8 || password.length > 512) throw new Error("Use uma senha mestra de 8 a 512 caracteres.");
  const secrets = Object.fromEntries(Object.entries(values).filter(([name, value]) => secretNames.includes(name) && typeof value === "string" && value.length <= 8192 && value.trim()));
  const salt = randomBytes(32);
  const nonce = randomBytes(12);
  const key = await keyFor(password, salt);
  try {
    const cipher = createCipheriv("aes-256-gcm", key, nonce);
    cipher.setAAD(aad);
    const data = Buffer.concat([cipher.update(JSON.stringify(secrets)), cipher.final()]);
    await writeJson(vaultPath(paths), {
      schema: 1, salt: salt.toString("base64"), nonce: nonce.toString("base64"),
      tag: cipher.getAuthTag().toString("base64"), data: data.toString("base64"),
    });
    return secrets;
  } finally { key.fill(0); }
}
