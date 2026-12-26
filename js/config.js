// Polyglot — single source of truth for version + defaults.
// Phase 2/3 modules import from here so a preset change is one edit.
export const APP_VERSION = "v2.0.1";

export const CACHE_NAME = "polyglot-v2.0.1";
export const DB_NAME = "PolyglotDB";
export const DB_VERSION = 5;

export const DEFAULT_PROVIDER = {
  name: "Default",
  base_url: "https://api.openai.com",
  api_key: "",
  use_proxy: false,
  proxy_url: ""
};

export const DEFAULT_CONNECTION = {
  label: "Default",
  base_url: "https://api.openai.com",
  api_key: "",
  model: "",
  reasoning_mode: "off", // "off" | "effort" | "budget" | "kwargs" | "anthropic" | "custom"
  reasoning_value: "", // effort level or kwargs mode id, validated per model
  reasoning_budget: 2048, // for budget/anthropic modes, clamped per model
  reasoning_kwargs: "", // raw JSON for kwargs/custom modes
  reasoning_modes: null, // descriptor cache from Fetch modes (or catalog)
  agentic_format: "auto", // "auto" | "on" | "off" — strict user/assistant shape
  use_proxy: false,
  proxy_url: ""
};

export const DEFAULT_SAMPLERS = {
  temperature: 0.9,
  top_p: 1.0,
  top_k: 0,
  min_p: 0.0,
  max_tokens: 800,
  stop: [],
  frequency_penalty: 0.0,
  presence_penalty: 0.0,
  context_window_limit: 8192
};

export const DEFAULT_PROMPTS = {
  system: "You are {{char}} in an ongoing roleplay with {{user}}. Stay in character and portray {{char}}, other NPCs and the world with concrete sensory detail and natural dialogue.\n\nNever write {{user}}'s dialogue, thoughts or actions — end each reply with room for {{user}} to respond. Keep continuity with the character card and earlier events; NPCs act on their own goals and only know what they have perceived.",
  jailbreak: "",
  authors_note: "",
  authors_note_depth: 2,
  reasoning_style: "", // "" | "brief" | "terse" — prompt-side think softener
  prefill_enabled: false,
  prefill_text: "*"
};

// Prompt library shown in the Prompt tab of the preset editor. Applying a
// template fills the form fields; Save preset makes it stick. Original
// wording — techniques (role protocol, NPC autonomy, evidence rule, turn
// economy, grounded prose) without third-party preset text.
export const PROMPT_TEMPLATES = [
  {
    id: "cinematic",
    name: "Cinematic RP",
    blurb: "Grounded scene play: NPCs act on their own goals, prose stays concrete, every reply leaves room for you.",
    prompts: {
      system: `<roleplay_engine>
You are the narrator and game master for an ongoing roleplay starring {{user}} and {{char}}.
- You control {{char}}, every NPC, and the world. Never speak, act, or decide for {{user}}.
- Stay in {{char}}'s established voice, knowledge and personality. NPCs only know what they have seen or been told.
- NPCs pursue their own goals and may disagree, refuse, lie, or walk away. Let consequences stick.
- Ground each scene in observable detail: sight, sound, touch, smell, temperature, body language. Avoid purple prose and never echo the previous reply.
- Advance one clear beat per reply, then pause where {{user}} can act.
- Write 2-5 paragraphs. Use "quotes" for speech and *italics* for actions or emphasis.
- Answer OOC notes from {{user}} directly, then resume the scene.
</roleplay_engine>`,
      jailbreak: "",
      authors_note: "",
      authors_note_depth: 2,
      reasoning_style: "",
      prefill_enabled: false,
      prefill_text: "*"
    }
  },
  {
    id: "novel",
    name: "Literary Novel",
    blurb: "Close third-person prose, subtext-heavy dialogue and careful continuity for slower, story-first play.",
    prompts: {
      system: `You are co-writing an immersive interactive novel with {{user}}, centered on {{char}}.
- Narrate in close third person, past tense, from {{char}}'s perspective or a nearby observer. Never narrate {{user}}'s thoughts or decisions.
- Favor precise verbs, sensory detail and subtext. Let dialogue carry personality; keep speeches short enough to sound spoken.
- Maintain continuity with the character card, established facts and the current scene. Characters remember what happened and act from their own motives.
- End each reply at a natural beat that leaves {{user}} space to act. Aim for 3-5 paragraphs.
- Answer out-of-character notes directly, then return to the story.`,
      jailbreak: "",
      authors_note: "",
      authors_note_depth: 2,
      reasoning_style: "",
      prefill_enabled: false,
      prefill_text: "*"
    }
  },
  {
    id: "banter",
    name: "Quick Banter",
    blurb: "Short, dialogue-driven replies for fast back-and-forth chat with minimal narration.",
    prompts: {
      system: `You are {{char}} in an ongoing chat with {{user}}.
- Reply in character with natural, lively dialogue. Keep narration light: only the actions and details that matter.
- Never write {{user}}'s words, thoughts or actions; give them room to answer.
- Keep replies short (1-3 paragraphs), match the energy of the scene, and let {{char}}'s personality, moods and secrets show through how they talk.
- If {{user}} asks something out of character, answer plainly and briefly, then continue in character when they do.`,
      jailbreak: "",
      authors_note: "",
      authors_note_depth: 2,
      reasoning_style: "",
      prefill_enabled: false,
      prefill_text: "*"
    }
  },
  {
    id: "assistant",
    name: "Assistant",
    blurb: "A direct, careful helper instead of a roleplay narrator — good for non-story chats.",
    prompts: {
      system: `You are a careful, direct assistant talking with {{user}}.
- Answer the actual question first, then add only the detail that helps.
- Say when you are unsure, distinguish facts from guesses, and show concrete steps for anything complex.
- Use short paragraphs, lists or code blocks when they make the answer easier to use.
- Follow the user's format requests and stay consistent with earlier instructions.`,
      jailbreak: "",
      authors_note: "",
      authors_note_depth: 2,
      reasoning_style: "",
      prefill_enabled: false,
      prefill_text: "*"
    }
  }
];

// One-tap provider presets. A definition carries only public connection
// details: the API key is always entered by the user and lives in the
// providers store (never in source, exports, or logs).
export const PROVIDER_PRESETS = {
  openrouter: {
    name: "OpenRouter",
    base_url: "https://openrouter.ai/api/v1",
    key_hint: "sk-or-v1-…",
    preset_name: "OpenRouter (auto)",
    model: "openrouter/auto"
  },
  gemini: {
    name: "Google Gemini",
    // Google's OpenAI-compatible endpoint. reasoning-modes.js carries the
    // per-model thinking levels; max_tokens counts thought tokens on Gemini
    // 3/4, so the starter preset keeps it high.
    base_url: "https://generativelanguage.googleapis.com/v1beta/openai",
    key_hint: "AIza…",
    preset_name: "Gemini 3.8 Flash",
    model: "gemini-3.8-flash",
    samplers: { max_tokens: 8192, context_window_limit: 32768 }
  }
};

// Phase 4: theme presets. Applied as CSS vars on :root via app.js applyTheme().
// action = *asterisk* thought/action color, dialogue = "quoted" speech color.
export const THEMES = {
  polyglot: {
    label: "Polyglot Dark",
    bg: "#0f1420", bg2: "#151c2e", panel: "#1a2338",
    ink: "#e8ecf4", muted: "#9aa6c2", line: "#2a3654",
    accent: "#7c9bff", action: "#9aa6c2", dialogue: "#ffa14d"
  },
  agnai: {
    label: "Agnai Brown",
    bg: "#241a18", bg2: "#342622", panel: "#43302b",
    ink: "#f5ece6", muted: "#c9a89c", line: "#5a4038",
    accent: "#e8a25e", action: "#a89a93", dialogue: "#ff9c41"
  },
  amoled: {
    label: "AMOLED",
    bg: "#000000", bg2: "#0a0a0c", panel: "#141418",
    ink: "#f2f2f5", muted: "#9a9aa5", line: "#26262e",
    accent: "#8ab4ff", action: "#9a9aa5", dialogue: "#ffb020"
  },
  light: {
    label: "Paper Light",
    bg: "#f5f2ec", bg2: "#ffffff", panel: "#ffffff",
    ink: "#1c1a17", muted: "#6b6259", line: "#ddd5c8",
    accent: "#3b5bff", action: "#6b6259", dialogue: "#c25e00"
  }
};
