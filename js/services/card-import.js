// Single/multiple PNG & JSON character card import using js/png-parser.js.
// Handles name conflicts (ask: overwrite / keep copy / skip), avatar resizing
// (512px webp/jpeg), full V2/V3 metadata preservation, and auto-creating
// linked lorebooks when cards embed them.

import {
  parsePNGCard,
  parseCharacterJSON,
  normalizeCharacter,
  fileToAvatarDataURL
} from "../png-parser.js";

export const CARD_ACCEPT = "image/png,application/json,.png,.json";

function extractBookName(rawData, charName) {
  const d = rawData && typeof rawData === "object" ? rawData : {};
  const inner = d.data && typeof d.data === "object" ? d.data : d;
  const book = inner.character_book || inner.char_book || d.character_book || d.char_book || null;
  const name = typeof book?.name === "string" ? book.name.trim() : "";
  return name || `${charName || "Character"} Lore`;
}

function normalizeBookEntries(entries) {
  if (!Array.isArray(entries)) return [];
  return entries.map((e, i) => {
    const rawKeys = Array.isArray(e?.keys)
      ? e.keys
      : (typeof e?.keys === "string" ? e.keys.split(",") : []);
    const keys = rawKeys.map((k) => String(k ?? "").trim()).filter(Boolean);
    const content = String(e?.content || "").trim();
    return {
      keys,
      content,
      enabled: e?.enabled !== false,
      insertion_order: Number(e?.insertion_order ?? i) || i
    };
  }).filter((e) => e.content && e.keys.length);
}

export async function parseSingleCardFile(file) {
  const name = String(file?.name || "card");
  const isPng = file?.type === "image/png" || /\.png$/i.test(name);
  let rawData;
  let avatar = "";
  let kind = "json";

  if (isPng) {
    const buf = await file.arrayBuffer();
    const parsed = await parsePNGCard(buf);
    rawData = parsed.data;
    kind = parsed.kind || "chara";
    try {
      avatar = await fileToAvatarDataURL(file);
    } catch {
      avatar = "";
    }
  } else {
    const text = await file.text();
    const parsed = parseCharacterJSON(text);
    rawData = parsed.data;
    kind = parsed.kind || "json";
  }

  const { character, loreEntries } = normalizeCharacter(rawData);
  const fallbackName = name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim() || "Imported";
  const finalName = character.name && character.name !== "Imported"
    ? character.name
    : (character.name || fallbackName);

  return {
    fileName: name,
    kind,
    character: {
      ...character,
      name: String(finalName || fallbackName).trim().slice(0, 80) || "Imported",
      ...(avatar ? { avatar } : {}),
      favorite: 0
    },
    bookName: extractBookName(rawData, finalName),
    bookEntries: normalizeBookEntries(loreEntries)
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
      const parsed = await parseSingleCardFile(file);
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
          record = {
            ...dup,
            ...record,
            id: dup.id,
            avatar: record.avatar || dup.avatar || "",
            favorite: dup.favorite ? 1 : 0
          };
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
      imported.push({
        id: charId,
        name: record.name,
        loreCount,
        fileName: parsed.fileName,
        kind: parsed.kind,
        hasDesc: !!record.description?.trim(),
        hasFirstMes: !!record.first_mes?.trim(),
        altCount: Array.isArray(record.alternate_greetings) ? record.alternate_greetings.length : 0
      });
    } catch (e) {
      errors.push(`${file?.name || "file"}: ${e?.message || "Import failed"}`);
    }
  }
  return { imported, skipped, errors };
}
