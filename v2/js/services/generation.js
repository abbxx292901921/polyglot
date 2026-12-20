// Unified generation service for Polyglot v2.
// Replaces v1's six duplicated generation flows with one AbortController-owned
// state machine: send, regenerate, retryFromUser, continue, impersonate, stop.
// Handles offline echo fallback, pending elapsed timing (700ms + 30s hint),
// incremental streaming callbacks, Stop without persisting partials, error
// preservation + Retry metadata, and clean background recovery.
// API keys are never logged or included in error strings.

import { sendChat } from "../../../js/api-client.js";
import { info as logInfo, warn as logWarn, err as logErr } from "../../../js/diagnostics.js";
import { buildChatContext, autoTitleFromText, isDefaultChatTitle, characterLabel, personaLabel } from "./context.js";
import {
  chainInfo,
  planRegenerate,
  planRetryFromUser,
  planContinue
} from "../../../js/chat-tree.js";
import {
  getWorldState,
  buildDirectorBlock,
  parseWorldDelta,
  applyWorldDelta,
  saveWorldSnapshot
} from "./story-brain.js";

// Hide any in-progress <world>...</world> block while tokens stream.
function hidePendingWorldTag(text) {
  const s = String(text ?? "");
  const idx = s.search(/<world\b/i);
  return idx >= 0 ? s.slice(0, idx).trimEnd() : s;
}

function offlineEcho(mode, { character, persona, userText, seedText }) {
  const cName = characterLabel(character);
  const pName = personaLabel(persona);
  if (mode === "impersonate") {
    return `[Offline echo] ${pName} pauses, studying ${cName} closely before speaking again.`;
  }
  if (mode === "continue") {
    return `${seedText ? " " : ""}[Offline echo — no model configured] ${cName} continues the moment softly, waiting for your provider and model in Library → Presets.`;
  }
  const snippet = String(userText || "").trim().slice(0, 120);
  return `[Offline echo — no model configured] ${cName} heard${snippet ? `: “${snippet}”` : " you"}. Add a provider, API key and model in Library → Presets to stream live replies.`;
}

function scrubError(msg, secretKey) {
  let out = String(msg || "Generation failed.");
  if (secretKey && secretKey.length >= 4) {
    out = out.split(secretKey).join("[redacted]");
  }
  return out.slice(0, 420);
}

export function createGenerationService({ repo, store }) {
  const jobs = new Map(); // chatId -> active job state
  const listeners = new Set();

  function emit(chatId, snap) {
    for (const fn of [...listeners]) {
      try { fn(chatId, snap); } catch { /* subscriber errors stay local */ }
    }
  }

  function snapshot(job) {
    if (!job) return null;
    return {
      chatId: job.chatId,
      mode: job.mode,
      role: job.role,
      content: job.content,
      reasoning: job.reasoning,
      seedText: job.seedText,
      pending: job.pending,
      elapsedSec: job.elapsedSec,
      slowHint: job.slowHint,
      startedAt: job.startedAt,
      targetMsgId: job.targetMsgId
    };
  }

  function subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  function activeJob(chatId) {
    return snapshot(jobs.get(chatId) || null);
  }

  function isBusy(chatId) {
    if (chatId == null) return jobs.size > 0;
    return jobs.has(chatId);
  }

  function stop(chatId) {
    const targets = chatId != null ? [jobs.get(chatId)].filter(Boolean) : [...jobs.values()];
    let stopped = false;
    for (const job of targets) {
      job.stopped = true;
      try { job.controller.abort(); } catch { /* noop */ }
      stopped = true;
    }
    return stopped;
  }

  function cleanupJob(job) {
    if (job.pendingTimer) { clearTimeout(job.pendingTimer); job.pendingTimer = 0; }
    if (job.tickTimer) { clearInterval(job.tickTimer); job.tickTimer = 0; }
    if (jobs.get(job.chatId) === job) jobs.delete(job.chatId);
    emit(job.chatId, null);
  }

  async function runCompletion({
    chat,
    character,
    persona,
    preset,
    provider,
    lorebooks,
    regexRules,
    mode, // "send" | "regenerate" | "retry" | "continue" | "impersonate"
    role = "assistant",
    parentId = null,
    swipeGroupId = null,
    targetMsgId = null, // non-null when continuing/appending an assistant row
    seedText = "",
    history = [],
    extraScanText = "",
    extraDirective = "",
    onChunk = null,
    onReasoning = null
  }) {
    const chatId = chat.id;
    if (jobs.has(chatId)) stop(chatId);
    const controller = new AbortController();
    const job = {
      chatId,
      mode,
      role,
      controller,
      stopped: false,
      content: seedText || "",
      reasoning: "",
      seedText: seedText || "",
      pending: false,
      elapsedSec: 0,
      slowHint: false,
      startedAt: Date.now(),
      targetMsgId,
      pendingTimer: 0,
      tickTimer: 0
    };
    jobs.set(chatId, job);

    let firstData = false;
    const clearPending = () => {
      if (firstData) return;
      firstData = true;
      job.pending = false;
      job.slowHint = false;
      if (job.pendingTimer) { clearTimeout(job.pendingTimer); job.pendingTimer = 0; }
      if (job.tickTimer) { clearInterval(job.tickTimer); job.tickTimer = 0; }
    };
    job.pendingTimer = setTimeout(() => {
      if (firstData || job.stopped) return;
      job.pending = true;
      job.elapsedSec = Math.max(1, Math.round((Date.now() - job.startedAt) / 1000));
      emit(chatId, snapshot(job));
      job.tickTimer = setInterval(() => {
        if (firstData || job.stopped) return;
        job.elapsedSec = Math.max(1, Math.round((Date.now() - job.startedAt) / 1000));
        job.slowHint = job.elapsedSec >= 30;
        emit(chatId, snapshot(job));
      }, 1000);
    }, 700);

    emit(chatId, snapshot(job));

    const model = repo.presetModel(preset);
    const hasLiveModel = !!(provider?.base_url && model);
    const apiKey = provider?.api_key || "";
    const activeWorld = role === "assistant" ? getWorldState(chatId, history) : null;
    const directorBlock = activeWorld && activeWorld.enabled !== false && mode !== "impersonate"
      ? buildDirectorBlock(activeWorld, { history, includeSchema: hasLiveModel })
      : "";
    const mergedDirective = [extraDirective, directorBlock].filter((s) => s && s.trim()).join("\n\n");

    try {
      let replyText = "";
      let reasoningText = "";

      if (!hasLiveModel) {
        await new Promise((r) => setTimeout(r, 120));
        if (job.stopped) throw Object.assign(new Error("Stopped"), { name: "AbortError" });
        clearPending();
        const echo = offlineEcho(mode, {
          character,
          persona,
          userText: extraScanText,
          seedText: ""
        });
        replyText = echo;
        job.content = (seedText || "") + echo;
        emit(chatId, snapshot(job));
        if (onChunk) onChunk(echo, job.content);
        logInfo("E_GEN_ECHO", `offline echo (${mode})`);
      } else {
        const ctx = buildChatContext({
          character,
          persona,
          preset,
          lorebooks,
          regexRules,
          history,
          extraScanText,
          extraDirective: mergedDirective,
          prefill: mode === "continue" && seedText ? seedText : null
        });
        const res = await sendChat({
          provider,
          preset,
          messages: ctx.messages,
          signal: controller.signal,
          onResponse: (meta) => {
            logInfo("E_API_RES", `HTTP ${meta.status} ${meta.stream ? "stream" : "json"} ${meta.contentType.split(";")[0] || "?"} (${meta.host})`);
          },
          onNote: (note) => {
            logWarn("E_API_NOTE", scrubError(note, apiKey));
          },
          onContent: (chunk) => {
            clearPending();
            replyText += chunk;
            job.content = hidePendingWorldTag((seedText || "") + replyText);
            emit(chatId, snapshot(job));
            if (onChunk) onChunk(chunk, job.content);
          },
          onReasoning: (chunk) => {
            clearPending();
            reasoningText += chunk;
            job.reasoning = reasoningText;
            emit(chatId, snapshot(job));
            if (onReasoning) onReasoning(chunk, job.reasoning);
          }
        });
        if (res && typeof res.content === "string" && !replyText) {
          replyText = res.content;
          job.content = (seedText || "") + replyText;
        }
        if (res && typeof res.reasoning === "string" && !reasoningText) {
          reasoningText = res.reasoning;
          job.reasoning = reasoningText;
        }
      }

      if (job.stopped) {
        cleanupJob(job);
        return { status: "stopped", mode };
      }

      const rawFinal = mode === "continue" && seedText
        ? (seedText + replyText)
        : replyText;
      const parsedWorld = activeWorld && activeWorld.enabled !== false && mode !== "impersonate"
        ? parseWorldDelta(rawFinal)
        : { cleanText: rawFinal, delta: null };
      const finalContent = parsedWorld.cleanText;

      if (!String(finalContent || "").trim()) {
        throw new Error("E_API_FAIL: model returned an empty reply.");
      }

      let savedMsgId = targetMsgId;
      const now = Date.now();
      if (mode === "continue" && targetMsgId != null) {
        const existingRows = await repo.getMessages(chatId);
        const orig = existingRows.find((r) => r.id === targetMsgId);
        if (orig) {
          await repo.saveMessage({
            ...orig,
            content: finalContent,
            reasoning_content: reasoningText || orig.reasoning_content || ""
          });
          savedMsgId = orig.id;
        }
      } else {
        // When writing into a swipe group, clear swipe_active on siblings first.
        if (swipeGroupId != null) {
          const allRows = await repo.getMessages(chatId);
          for (const sib of allRows) {
            if (sib.swipe_group_id === swipeGroupId && sib.swipe_active === 1) {
              await repo.saveMessage({ ...sib, swipe_active: 0 });
            }
          }
        }
        savedMsgId = await repo.saveMessage({
          chat_id: chatId,
          role,
          content: finalContent,
          reasoning_content: reasoningText || "",
          parent_id: parentId ?? null,
          swipe_group_id: swipeGroupId ?? null,
          swipe_active: swipeGroupId != null ? 1 : 0,
          timestamp: now
        });
      }

      // Advance chat active_leaf_id to the newly saved/updated message.
      const freshChat = (await repo.getChats()).find((c) => c.id === chatId) || chat;
      if (savedMsgId != null) {
        await repo.saveChat({
          ...freshChat,
          active_leaf_id: savedMsgId,
          updated_at: now
        });
        if (activeWorld && activeWorld.enabled !== false && mode !== "impersonate") {
          const nextWorld = applyWorldDelta(
            activeWorld,
            parsedWorld.delta || (!hasLiveModel ? { tensionDelta: 8, tickClocks: activeWorld.clocks.length ? [{ label: activeWorld.clocks[0].label, by: 1 }] : [] } : null),
            { advanceTurn: true }
          );
          saveWorldSnapshot(chatId, savedMsgId, nextWorld);
        }
      }

      cleanupJob(job);
      return {
        status: "ok",
        mode,
        msgId: savedMsgId,
        content: finalContent,
        reasoning: reasoningText
      };
    } catch (e) {
      cleanupJob(job);
      if (job.stopped || e?.name === "AbortError") {
        logInfo("E_GEN_STOP", `generation stopped (${mode})`);
        return { status: "stopped", mode };
      }
      const message = scrubError(e?.message || e, apiKey);
      logErr("E_GEN_FAIL", `${mode}: ${message}`);
      return { status: "error", mode, error: message };
    }
  }

  async function loadCtx(chatId) {
    await repo.whenReady();
    const sel = store.get().selection;
    const t = await repo.tables();
    const chat = t.chats.find((c) => c.id === chatId);
    if (!chat) throw new Error("E_CHAT_MISSING: conversation no longer exists.");
    const character = t.characters.find((c) => c.id === chat.character_id) || null;
    const persona = t.personas.find((p) => p.id === sel.personaId)
      || t.personas.find((p) => p.id === chat.persona_id)
      || t.personas.find((p) => p.is_default)
      || t.personas[0] || null;
    const preset = t.presets.find((p) => p.id === sel.presetId) || t.presets[0] || null;
    const provider = t.providers.find((p) => p.id === sel.providerId) || t.providers[0] || null;
    const rows = await repo.getMessages(chatId);
    const info = chainInfo(rows, chat);
    return {
      tables: t,
      chat,
      character,
      persona,
      preset,
      provider,
      lorebooks: t.lorebooks || [],
      regexRules: t.regex || [],
      rows,
      info
    };
  }

  async function send(chatId, text, callbacks = {}) {
    const body = String(text || "").trim();
    if (!body) return { status: "empty" };
    const ctx = await loadCtx(chatId);
    const parentId = ctx.info.leafId ?? null;
    const now = Date.now();
    const userMsgId = await repo.saveMessage({
      chat_id: chatId,
      role: "user",
      content: body,
      reasoning_content: "",
      parent_id: parentId,
      swipe_group_id: null,
      swipe_active: 0,
      timestamp: now
    });
    const nextTitle = isDefaultChatTitle(ctx.chat.title)
      ? (autoTitleFromText(body) || ctx.chat.title)
      : ctx.chat.title;
    const updatedChat = {
      ...ctx.chat,
      title: nextTitle,
      active_leaf_id: userMsgId,
      updated_at: now
    };
    await repo.saveChat(updatedChat);
    const history = [...ctx.info.chain, { id: userMsgId, role: "user", content: body, parent_id: parentId }];
    return runCompletion({
      ...ctx,
      chat: updatedChat,
      mode: "send",
      role: "assistant",
      parentId: userMsgId,
      history,
      extraScanText: body,
      ...callbacks
    });
  }

  async function regenerate(chatId, item, callbacks = {}) {
    const ctx = await loadCtx(chatId);
    const plan = planRegenerate(ctx.info.chain, item);
    if (!plan) return { status: "empty" };
    if (plan.promoteSolo) {
      await repo.saveMessage(plan.promoteSolo);
    }
    const lastHist = plan.history[plan.history.length - 1];
    return runCompletion({
      ...ctx,
      mode: "regenerate",
      role: "assistant",
      parentId: lastHist?.id ?? null,
      swipeGroupId: plan.groupId,
      history: plan.history,
      ...callbacks
    });
  }

  async function retryFromUser(chatId, userMsgId, callbacks = {}) {
    const ctx = await loadCtx(chatId);
    const plan = planRetryFromUser(ctx.info.chain, userMsgId);
    const userMsg = ctx.rows.find((r) => r.id === userMsgId);
    return runCompletion({
      ...ctx,
      mode: "retry",
      role: "assistant",
      parentId: plan.anchorId,
      swipeGroupId: plan.groupId,
      history: plan.history,
      extraScanText: userMsg?.content || "",
      ...callbacks
    });
  }

  async function continueChat(chatId, callbacks = {}) {
    const ctx = await loadCtx(chatId);
    const plan = planContinue(ctx.info.chain);
    if (!plan) return { status: "empty" };
    if (plan.mode === "append") {
      return runCompletion({
        ...ctx,
        mode: "continue",
        role: "assistant",
        targetMsgId: plan.lastId,
        seedText: plan.seedText,
        history: ctx.info.chain,
        extraDirective: "Continue seamlessly from the exact end of the previous assistant message. Do not repeat what was already written.",
        ...callbacks
      });
    }
    return runCompletion({
      ...ctx,
      mode: "continue",
      role: "assistant",
      parentId: plan.lastId,
      history: ctx.info.chain,
      ...callbacks
    });
  }

  async function impersonate(chatId, steering = "", callbacks = {}) {
    const ctx = await loadCtx(chatId);
    const pName = personaLabel(ctx.persona);
    const cName = characterLabel(ctx.character);
    const steer = String(steering || "").trim();
    const directive = `Write the next message strictly as ${pName} (the user), speaking or acting toward ${cName}. Do not write ${cName}'s reply. Stay concise and natural.${steer ? ` Direction: ${steer}` : ""}`;
    return runCompletion({
      ...ctx,
      mode: "impersonate",
      role: "user",
      parentId: ctx.info.leafId ?? null,
      history: ctx.info.chain,
      extraDirective: directive,
      ...callbacks
    });
  }

  return {
    send,
    regenerate,
    retryFromUser,
    continueChat,
    impersonate,
    stop,
    isBusy,
    activeJob,
    subscribe
  };
}
