// Local vault file helpers for v2 (Settings → Data & Backup and the preview
// notice). Everything stays on the device: the vault is serialized by
// repo.exportVault() and handed to the browser as a Blob download. Import reads
// a picked File, checks the size cap and JSON shape, then repo.importVault()
// runs the preflight + rollback pipeline. Vault contents (which may include
// API keys when the user opts in) are never logged or announced.

import { downloadText } from "../dom.js";
import { STORAGE, writeString } from "../store.js";
import { MAX_VAULT_BYTES } from "../repo.js";
import { info as logInfo, err as logErr } from "../../../js/diagnostics.js";

export const VAULT_ACCEPT = "application/json,.json";

export function todayStamp(date = new Date()) {
  const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function vaultFilename(date = new Date()) {
  return `polyglot-vault-${todayStamp(date)}.json`;
}

export function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

const TABLE_LABELS = {
  characters: "characters",
  personas: "personas",
  chats: "chats",
  messages: "messages",
  lorebooks: "memory books",
  presets: "presets",
  providers: "providers",
  regex_rules: "regex rules",
  stages: "stages",
  chat_stage_state: "stage state",
  minigames: "minigames"
};

// Count rows per table in a vault file. Only numeric counts leave this
// function: row contents (and any keys) never reach UI or logs.
export function countTables(tables = {}) {
  const out = {};
  for (const [name, label] of Object.entries(TABLE_LABELS)) {
    const rows = tables?.[name];
    const n = Array.isArray(rows) ? rows.length : 0;
    if (n) out[label] = n;
  }
  return out;
}

export function vaultSummary(data) {
  const counts = countTables(data?.tables || {});
  return Object.entries(counts).map(([label, n]) => `${n} ${label}`);
}

export function readLastExport() {
  try {
    return localStorage.getItem(STORAGE.lastExport) || "";
  } catch {
    return "";
  }
}

export function markExported(iso = new Date().toISOString()) {
  try {
    writeString(STORAGE.lastExport, iso);
  } catch { /* private mode: the download still happened */ }
  return iso;
}

export function formatStamp(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  try {
    return d.toLocaleString(undefined, {
      year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit"
    });
  } catch {
    return d.toISOString().replace("T", " ").slice(0, 16);
  }
}

export async function exportVaultFile(repo, { includeKeys = false, download = true } = {}) {
  const data = await repo.exportVault(!!includeKeys);
  const text = JSON.stringify(data, null, 2);
  const filename = vaultFilename();
  const exportedAt = new Date().toISOString();
  if (download) {
    const ok = downloadText(filename, text, "application/json");
    if (!ok) {
      logErr("E_UI_EXPORT", "vault download was blocked by the browser");
      throw new Error("E_UI_EXPORT: the browser blocked the download. Try again or open the page in Safari/Chrome.");
    }
  }
  markExported(exportedAt);
  logInfo("E_UI_EXPORT", `vault exported (keys ${includeKeys ? "included" : "stripped"}), ${text.length} bytes`);
  return {
    filename,
    bytes: text.length,
    exportedAt,
    counts: countTables(data.tables || {})
  };
}

// Read a picked File into a parsed JSON object without touching storage yet.
export async function readVaultFile(file) {
  const size = Number(file?.size || 0);
  if (size > MAX_VAULT_BYTES) {
    throw new Error("E_VAULT_SIZE: vault is larger than 64 MB.");
  }
  let text;
  try {
    text = await file.text();
  } catch (e) {
    throw new Error(`E_UI_IMPORT: could not read the file (${e?.message || "read failed"}).`);
  }
  if (text.length > MAX_VAULT_BYTES) {
    throw new Error("E_VAULT_SIZE: vault is larger than 64 MB.");
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("E_VAULT_JSON: file is not valid JSON — it may be truncated. Pick a full Polyglot vault export.");
  }
  return { data, byteLength: text.length };
}
