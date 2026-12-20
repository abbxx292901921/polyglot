// Per-chat JSON export & import (matches v1 format verbatim:
// { app: "Polyglot", kind: "chat", version: 1, exported_at, character, chat, messages }).
// Import matches character by name (case-insensitive) or creates one, mints
// fresh chat & message IDs, and remaps parent_id / swipe_group_id / active_leaf_id.

import { downloadText } from "../dom.js";
import { MAX_CHAT_BYTES } from "../repo.js";
import { todayStamp } from "./vault-files.js";
import { exportChatWorld, importChatWorld } from "./story-brain.js";

function slug(name) {
  return String(name || "chat")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "chat";
}

export async function exportChatFile(repo, chatId) {
  const [chats, characters, messages] = await Promise.all([
    repo.getChats(),
    repo.getCharacters(),
    repo.getMessages(chatId)
  ]);
  const chat = chats.find((c) => c.id === chatId);
  if (!chat) throw new Error("E_CHAT_EXPORT: chat not found.");
  const character = characters.find((c) => c.id === chat.character_id) || null;
  const payload = {
    app: "Polyglot",
    kind: "chat",
    version: 1,
    exported_at: new Date().toISOString(),
    character: character ? {
      name: character.name || "Character",
      description: character.description || "",
      personality: character.personality || "",
      scenario: character.scenario || "",
      first_mes: character.first_mes || "",
      mes_example: character.mes_example || "",
      system_prompt: character.system_prompt || "",
      avatar: character.avatar || ""
    } : null,
    chat: {
      title: chat.title || "Conversation",
      active_leaf_id: chat.active_leaf_id ?? null,
      created_at: chat.created_at || Date.now(),
      updated_at: chat.updated_at || Date.now()
    },
    messages: (messages || []).map((m) => ({
      id: m.id,
      role: m.role,
      content: m.content || "",
      reasoning_content: m.reasoning_content || "",
      parent_id: m.parent_id ?? null,
      swipe_group_id: m.swipe_group_id ?? null,
      swipe_active: m.swipe_active ? 1 : 0,
      timestamp: m.timestamp || Date.now()
    })),
    world: exportChatWorld(chatId)
  };
  const filename = `polyglot-chat-${slug(character?.name || chat.title)}-${todayStamp()}.json`;
  const ok = downloadText(filename, JSON.stringify(payload, null, 2), "application/json");
  if (!ok) throw new Error("E_CHAT_EXPORT: browser blocked the download.");
  return { filename, count: payload.messages.length };
}

export async function readChatFile(file) {
  const size = Number(file?.size || 0);
  if (size > MAX_CHAT_BYTES) throw new Error("E_CHAT_SIZE: chat file exceeds 10 MB.");
  const text = await file.text();
  if (text.length > MAX_CHAT_BYTES) throw new Error("E_CHAT_SIZE: chat file exceeds 10 MB.");
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("E_CHAT_JSON: file is not valid JSON.");
  }
  if (!data || typeof data !== "object" || data.kind !== "chat" || !Array.isArray(data.messages)) {
    throw new Error("E_CHAT_SHAPE: not a Polyglot chat export file.");
  }
  return data;
}

export async function importChatData(repo, data, { fallbackCharacterId = null, personaId = null } = {}) {
  const chars = await repo.getCharacters();
  let characterId = fallbackCharacterId;
  let createdCharacter = false;
  if (data.character?.name) {
    const targetName = String(data.character.name).trim().toLowerCase();
    const match = chars.find((c) => String(c.name || "").trim().toLowerCase() === targetName);
    if (match) {
      characterId = match.id;
    } else {
      characterId = await repo.saveCharacter({
        name: String(data.character.name).trim().slice(0, 80),
        description: String(data.character.description || ""),
        personality: String(data.character.personality || ""),
        scenario: String(data.character.scenario || ""),
        first_mes: String(data.character.first_mes || ""),
        mes_example: String(data.character.mes_example || ""),
        system_prompt: String(data.character.system_prompt || ""),
        avatar: typeof data.character.avatar === "string" && /^data:image\//.test(data.character.avatar) ? data.character.avatar : "",
        favorite: 0
      });
      createdCharacter = true;
    }
  }
  if (characterId == null) {
    characterId = await repo.saveCharacter({ name: "Imported Character", favorite: 0 });
    createdCharacter = true;
  }

  const chatTitle = String(data.chat?.title || "Imported chat").trim() || "Imported chat";
  const chatId = await repo.saveChat({
    character_id: characterId,
    persona_id: personaId ?? null,
    title: chatTitle,
    active_leaf_id: null,
    created_at: Number(data.chat?.created_at) || Date.now(),
    updated_at: Date.now()
  });

  const sorted = [...data.messages].sort((a, b) => (Number(a.timestamp) || 0) - (Number(b.timestamp) || 0));
  const idMap = new Map();
  const groupMap = new Map();
  const seed = Date.now();
  let importedCount = 0;

  for (const m of sorted) {
    if (!m || typeof m !== "object") continue;
    const role = m.role === "user" ? "user" : m.role === "system" ? "system" : "assistant";
    const newParent = m.parent_id != null && idMap.has(m.parent_id) ? idMap.get(m.parent_id) : null;
    let newGroup = null;
    if (m.swipe_group_id != null) {
      const gk = String(m.swipe_group_id);
      if (!groupMap.has(gk)) groupMap.set(gk, `g${seed}_${groupMap.size}`);
      newGroup = groupMap.get(gk);
    }
    const newId = await repo.saveMessage({
      chat_id: chatId,
      role,
      content: String(m.content || ""),
      reasoning_content: String(m.reasoning_content || ""),
      parent_id: newParent,
      swipe_group_id: newGroup,
      swipe_active: m.swipe_active ? 1 : 0,
      timestamp: Number(m.timestamp) || (seed + importedCount)
    });
    if (m.id != null) idMap.set(m.id, newId);
    importedCount++;
  }

  const oldLeaf = data.chat?.active_leaf_id;
  const newLeaf = oldLeaf != null && idMap.has(oldLeaf)
    ? idMap.get(oldLeaf)
    : (idMap.size ? [...idMap.values()][idMap.size - 1] : null);
  await repo.saveChat({
    id: chatId,
    character_id: characterId,
    persona_id: personaId ?? null,
    title: chatTitle,
    active_leaf_id: newLeaf,
    updated_at: Date.now()
  });
  if (data.world) {
    importChatWorld(chatId, data.world, idMap);
  }

  return { chatId, characterId, createdCharacter, count: importedCount, title: chatTitle };
}
