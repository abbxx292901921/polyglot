// Single/multiple PNG & JSON character card import using js/png-parser.js.
// Handles name conflicts (ask: overwrite / keep copy / skip), avatar resizing
// (512px webp/jpeg), and auto-creating linked lorebooks when cards embed them.

import {
  parsePNGCard,
  parseCharacterJSON,
  normalizeCharacter,
  fileToAvatarDataURL
} from "../../../js/png-parser.js";

export const CARD_ACCEPT = "image/png,application/json,.png,.json";

async function parseSingleFile(file) {
  const name = String(file?.name || "card");
  const isPng = file?.type === "image/png" || /\.png$/i.test(name);
  let raw;
  let avatar = "";
  if (isPng) {
    const buf = await file.arrayBuffer();
    raw = await parsePNGCard(buf);
    try {
      avatar = await fileToAvatarDataURL(file);
    } catch {
      avatar = "";
    }
  } else {
    const text = await file.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      throw new Error("File is not valid JSON.");
    }
    raw = parseCharacterJSON(json);
  }
  const normalized = normalizeCharacter(raw);
  if (avatar && !normalized.avatar) normalized.avatar = avatar;
  else if (avatar) normalized.avatar = avatar;
  const book = raw?.data?.character_book || raw?.character_book || null;
  const bookEntries = Array.isArray(book?.entries)
    ? book.entries.map((e, i) => ({
        keys: Array.isArray(e.keys) ? e.keys.filter(Boolean).map(String) : (Array.isArray(e.key) ? e.key.filter(Boolean).map(String) : []),
        content: String(e.content || ""),
        enabled: e.enabled !== false,
        insertion_order: Number(e.insertion_order ?? e.order ?? i) || i
      })).filter((e) => e.keys.length && e.content.trim())
    : [];
  return {
    fileName: name,
    character: {
      ...normalized,
      name: String(normalized.name || name.replace(/\.[^.]+$/, "") || "Imported").trim().slice(0, 80),
      favorite: 0
    },
    bookName: book?.name || `${normalized.name || "Character"} Lore`,
    bookEntries
  };
}

export async function importCharacterFiles(files, { repo, dialogs }) {
  const list = Array.from(files || []);
  if (!list.length) return { imported: [], skipped: [], errors: [] };
  const existing = await repo.getCharacters();
  const byName = new Map(existing.map((c) => [String(c.name || "").trim().toLowerCase(), c]));
  const imported = [];
  const skipped = [];
  const errors = [];

  for (const file of list) {
    try {
      const parsed = await parseSingleFile(file);
      let record = parsed.character;
      const key = record.name.toLowerCase();
      const dup = byName.get(key);
      if (dup) {
        const action = await dialogs.actionSheet({
          title: `“${record.name}” already exists`,
          message: `From ${parsed.fileName}`,
          actions: [
            { value: "copy", label: "Import as a copy", icon: "plus" },
            { value: "replace", label: "Update existing character", icon: "edit" },
            { value: "skip", label: "Skip this card", icon: "close" }
          ]
        });
        if (!action || action === "skip") {
          skipped.push(parsed.fileName);
          continue;
        }
        if (action === "replace") {
          record = { ...dup, ...record, id: dup.id, favorite: dup.favorite ? 1 : 0 };
        } else {
          let suffix = 2;
          while (byName.has(`${record.name} (${suffix})`.toLowerCase())) suffix++;
          record = { ...record, name: `${record.name} (${suffix})` };
        }
      }
      const charId = await repo.saveCharacter(record);
      byName.set(record.name.toLowerCase(), { ...record, id: charId });
      let loreCount = 0;
      if (parsed.bookEntries.length && charId != null) {
        await repo.saveLorebook({
          name: parsed.bookName,
          character_id: charId,
          enabled: 1,
          entries: parsed.bookEntries
        });
        loreCount = parsed.bookEntries.length;
      }
      imported.push({ id: charId, name: record.name, loreCount, fileName: parsed.fileName });
    } catch (e) {
      errors.push(`${file?.name || "file"}: ${e?.message || "Import failed"}`);
    }
  }
  return { imported, skipped, errors };
}
