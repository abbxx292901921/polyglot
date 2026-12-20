// Style Lab: a live gallery of every v2 component, token and interaction.
// Opened at /v2/?lab=1 or from Settings. Everything shown here is real UI
// backed by the same store, theme, dialogs and renderer as the app.

import { el, icon, clear, timeAgo } from "../dom.js";
import { pageHeader } from "../components/header.js";
import { createCover, avatarNode } from "../components/avatar.js";
import { messageRow, createThoughtChip, variantPager } from "../components/message.js";
import { createComposer } from "../components/composer.js";
import { createThemePicker } from "../components/theme-picker.js";
import { segmented, switchControl } from "../components/segmented.js";
import { searchField } from "../components/search-field.js";
import { emptyState, hintRow } from "../components/empty-state.js";
import { setPrivacyShield, setSolid, updateToggles } from "../store.js";
import { applyTint } from "../services/palette.js";
import { createLiveRenderer } from "../../../js/rich-render.js";
import { V2_LABEL, V2_VERSION } from "../version.js";

const AVATAR_OPTIONS = [
  { value: "off", label: "Off" },
  { value: "header", label: "Beside" },
  { value: "background", label: "Backdrop" },
  { value: "both", label: "Both" }
];

const TOKENS = [
  ["--bg", "Background"],
  ["--bg2", "Background 2"],
  ["--panel", "Panel"],
  ["--ink", "Ink"],
  ["--muted", "Muted"],
  ["--line", "Line"],
  ["--accent", "Accent"],
  ["--action", "Action"],
  ["--dialogue", "Dialogue"],
  ["--danger", "Danger"],
  ["--bubble-user", "User bubble"],
  ["--bubble-ai", "Assistant bubble"]
];

const SAMPLE_REPLY = "*She leans against the door frame, arms folded, watching you with open amusement.*\n\n\"You made it. I was starting to think the storm had other plans for you.\"\n\nShe steps aside and nods toward the kitchen. **The kettle is already on**, and the whole room smells of lemon and warm bread.\n\n[[Come inside]] `take off your coat` — *she's already reaching for the cups.*";

function sampleAvatarDataUrl() {
  try {
    if (typeof document.createElement !== "function") return "";
    const c = document.createElement("canvas");
    if (!c || typeof c.getContext !== "function") return "";
    c.width = 160;
    c.height = 200;
    const g = c.getContext("2d");
    if (!g) return "";
    const grad = g.createLinearGradient(0, 0, 160, 200);
    grad.addColorStop(0, "#ffb36b");
    grad.addColorStop(0.52, "#ff6f91");
    grad.addColorStop(1, "#6f5bff");
    g.fillStyle = grad;
    g.fillRect(0, 0, 160, 200);
    g.fillStyle = "rgba(255,255,255,0.2)";
    g.beginPath();
    g.arc(116, 50, 46, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = "rgba(255,255,255,0.14)";
    g.beginPath();
    g.arc(42, 152, 60, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = "rgba(20,16,40,0.22)";
    g.beginPath();
    g.ellipse(80, 208, 84, 46, 0, 0, Math.PI * 2);
    g.fill();
    const url = c.toDataURL("image/png");
    return /^data:image\/png;base64,/i.test(url) ? url : "";
  } catch {
    return "";
  }
}

function section(title, note, ...children) {
  return el("section", { class: "lab-section" },
    el("h2", { class: "section-label", text: title }),
    note ? el("p", { class: "section-note", text: note }) : null,
    ...children
  );
}

function demoCard(title, sub, ...children) {
  return el("div", { class: "card lab-card" },
    title ? el("h3", { class: "card-title", text: title }) : null,
    sub ? el("p", { class: "card-sub", text: sub }) : null,
    el("div", { class: "lab-card-body" }, ...children)
  );
}

function buildTabDemo() {
  const items = [
    ["home", "Home", "home"],
    ["chars", "Characters", "characters"],
    ["chat", "Chat", "chat"],
    ["library", "Library", "library"]
  ];
  const root = el("div", {
    class: "tabbar glass lab-tabbar",
    role: "tablist",
    "aria-label": "Tab bar demo"
  });
  const lens = el("span", { class: "tab-lens", "aria-hidden": "true" });
  const buttons = [];
  let active = 2;
  const select = (index) => {
    active = index;
    root.style.setProperty("--tab-index", String(index));
    buttons.forEach((b, i) => {
      b.classList.toggle("active", i === index);
      b.setAttribute("aria-selected", i === index ? "true" : "false");
    });
  };
  items.forEach(([id, label, ic], i) => {
    const btn = el("button", {
      class: "tab",
      type: "button",
      role: "tab",
      "data-tab": id,
      onclick: () => select(i)
    },
      el("span", { class: "tab-icon", "aria-hidden": "true" }, icon(ic)),
      el("span", { class: "tab-label", text: label })
    );
    buttons.push(btn);
    root.appendChild(btn);
  });
  root.prepend(lens);
  select(active);
  return root;
}

function labelledField(id, label, input, hint, error) {
  return el("div", { class: "lab-field" },
    el("label", { class: "field-label", for: id, text: label }),
    input,
    hint ? el("p", { class: "field-hint", text: hint }) : null,
    error ? el("p", { class: "field-error", text: error }) : null
  );
}

export function mount(root, ctx) {
  const { store, theme, dialogs, palette, router } = ctx;
  let alive = true;
  let streamTimer = 0;
  let streamTokens = [];
  let streamIndex = 0;

  clear(root);
  const head = pageHeader({
    title: "Style Lab",
    eyebrow: V2_LABEL,
    back: () => router.leaveLab(),
    backLabel: "Back to app",
    actions: [
      el("button", {
        class: "icon-btn glass",
        type: "button",
        "aria-label": "Settings",
        onclick: () => router.openSettings()
      }, icon("settings"))
    ]
  });
  const content = el("div", { class: "view-narrow lab-content" });
  root.append(head.el, content);

  const now = Date.now();
  const sampleAvatar = sampleAvatarDataUrl();
  const mira = {
    id: "lab-mira",
    name: "Mira Voss",
    avatar: sampleAvatar || null,
    favorite: 1,
    description: "Lighthouse keeper with a dry sense of humour and a kettle that is always on.",
    updated_at: now - 3600 * 1000
  };
  const jun = {
    id: "lab-jun",
    name: "Jun Park",
    avatar: null,
    description: "Night-shift radio host who collects ordinary miracles.",
    updated_at: now - 7200 * 1000
  };
  const persona = { id: "lab-you", name: "Alex", description: "Curious traveller." };

  // --- Intro ---------------------------------------------------------------
  content.append(
    el("div", { class: "lab-intro" },
      el("div", { class: "chip-row" },
        el("span", { class: "tag tag-accent", text: V2_VERSION }),
        el("span", { class: "tag", text: "Afterglow" }),
        el("span", { class: "tag", text: "Live components" })
      ),
      el("h2", { class: "lab-intro-title", text: "Ink, art and liquid glass." }),
      el("p", {
        class: "lab-intro-text",
        text: "Every control below is the real thing: theme changes apply instantly, toggles write to the shared settings keys, dialogs are native sheets, and the composer streams into the live renderer."
      })
    )
  );

  // --- Floating tab bar ----------------------------------------------------
  const tabDemo = buildTabDemo();
  content.append(
    section("Floating tab bar",
      "Four tabs on a glass capsule with a sliding accent lens. Tap a tab to move the lens.",
      el("div", { class: "lab-stage" }, tabDemo),
      el("p", { class: "lab-caption", text: "In the app the bar hides while a full-screen page or the keyboard is open." })
    )
  );

  // --- Theme picker + tokens ----------------------------------------------
  const picker = createThemePicker({ store, theme });
  const tokenGrid = el("div", { class: "lab-token-grid" });
  const tokenValues = new Map();
  for (const [varName, label] of TOKENS) {
    const chip = el("span", { class: "lab-token-chip", "aria-hidden": "true" });
    chip.style.setProperty("background", `var(${varName})`);
    if (varName === "--ink" || varName === "--muted" || varName === "--line") {
      chip.classList.add("lab-token-chip-line");
    }
    const value = el("code", { class: "lab-token-value" });
    tokenValues.set(varName, value);
    tokenGrid.appendChild(el("div", { class: "lab-token" },
      chip,
      el("span", { class: "lab-token-text" },
        el("span", { class: "lab-token-label", text: label }),
        value
      )
    ));
  }
  const paintTokens = () => {
    let styles = null;
    try { styles = window.getComputedStyle(document.documentElement); } catch { styles = null; }
    for (const [varName] of TOKENS) {
      const node = tokenValues.get(varName);
      if (!node) continue;
      let text = "";
      try { text = styles ? styles.getPropertyValue(varName).trim() : ""; } catch { text = ""; }
      node.textContent = text || `var(${varName})`;
    }
  };

  content.append(
    section("Theme picker",
      "System follows iOS light and dark live. Custom exposes six colors and derives readable bubbles, code and danger tokens from them.",
      el("div", { class: "card lab-card" }, picker.el)
    ),
    section("Design tokens",
      "Colors are re-derived whenever the theme changes; character tints stay decorative.",
      tokenGrid
    )
  );

  // --- Preferences ---------------------------------------------------------
  const solidSwitch = switchControl({
    checked: store.get().prefs.solid,
    label: "Solid surfaces",
    onChange: (on) => setSolid(store, on)
  });
  const calmSwitch = switchControl({
    checked: !store.get().prefs.toggles.motion,
    label: "Calm motion",
    onChange: (on) => updateToggles(store, { motion: !on })
  });
  const privacySwitch = switchControl({
    checked: store.get().prefs.privacyShield,
    label: "Privacy shield",
    onChange: (on) => setPrivacyShield(store, on)
  });
  const avatarSeg = segmented({
    label: "Character avatar in chat",
    options: AVATAR_OPTIONS,
    value: store.get().prefs.toggles.avatar,
    onChange: (value) => updateToggles(store, { avatar: value })
  });
  const switchRow = (title, sub, control) => el("div", { class: "list-row switch-row" },
    el("span", { class: "list-text" },
      el("span", { class: "list-title", text: title }),
      el("span", { class: "list-sub", text: sub })
    ),
    control
  );
  const modeSeg = segmented({
    label: "Sample mode",
    options: [
      { value: "cozy", label: "Cozy" },
      { value: "cinematic", label: "Cinematic" },
      { value: "chaotic", label: "Chaotic" }
    ],
    value: "cozy",
    onChange: (value) => { modeStatus.textContent = `Mode: ${value}`; }
  });
  const modeStatus = el("p", { class: "status-line", text: "Mode: cozy" });

  content.append(
    section("Toggles & segmented controls",
      "These switches are wired to the real settings: Solid removes blur, Calm pauses motion, Privacy shield covers the app when it leaves the foreground.",
      el("div", { class: "list lab-card" },
        switchRow("Solid surfaces", "Remove blur and make glass bars opaque", solidSwitch.el),
        switchRow("Calm motion", "Pause transitions, animations and the live caret", calmSwitch.el),
        switchRow("Privacy shield", "Blur cover while the app is in the background", privacySwitch.el)
      ),
      demoCard("Avatar in chat", "Header, backdrop, both or off — the same values used by the Chat tab.", avatarSeg.el),
      demoCard("Segmented control", "A sliding thumb on a glass track; arrow keys move between options.", modeSeg.el, modeStatus)
    )
  );

  // --- Buttons, fields, chips ---------------------------------------------
  const btnToast = (label) => () => dialogs.toast(`${label} tapped`);
  const buttonsCard = demoCard("Buttons",
    "44px touch targets, spring press feedback, one accent action per group.",
    el("div", { class: "lab-row wrap" },
      el("button", { class: "btn btn-primary", type: "button", onclick: btnToast("Primary") },
        icon("plus", "icon icon-sm"), el("span", { text: "Primary" })),
      el("button", { class: "btn btn-secondary", type: "button", text: "Secondary", onclick: btnToast("Secondary") }),
      el("button", { class: "btn btn-ghost", type: "button", text: "Ghost", onclick: btnToast("Ghost") }),
      el("button", { class: "btn btn-danger", type: "button", onclick: btnToast("Danger") },
        icon("trash", "icon icon-sm"), el("span", { text: "Delete" }))
    ),
    el("div", { class: "lab-row wrap" },
      el("button", { class: "btn btn-secondary btn-sm", type: "button", text: "Small", onclick: btnToast("Small") }),
      el("button", { class: "btn btn-primary", type: "button", disabled: true, text: "Disabled" }),
      el("button", { class: "icon-btn", type: "button", "aria-label": "Add", onclick: btnToast("Icon") }, icon("plus")),
      el("button", { class: "icon-btn accent", type: "button", "aria-pressed": "true", "aria-label": "Favourite", onclick: btnToast("Favourite") }, icon("heart")),
      el("button", { class: "icon-btn danger", type: "button", "aria-label": "Remove", onclick: btnToast("Remove") }, icon("trash"))
    ),
    el("button", { class: "btn btn-secondary btn-block", type: "button", text: "Full-width secondary", onclick: btnToast("Block") })
  );

  const searchDemo = searchField({
    placeholder: "Search the shelf…",
    label: "Demo search",
    delay: 0,
    onInput: (text) => { searchStatus.textContent = text ? `Filtering for “${text}”` : "Type to filter the demo list."; }
  });
  const searchStatus = el("p", { class: "status-line", text: "Type to filter the demo list." });
  const fieldsCard = demoCard("Fields",
    "16px text keeps iOS from zooming on focus; inputs sit on a recessed panel color.",
    labelledField("lab-field-name", "Character name", el("input", {
      class: "input", id: "lab-field-name", type: "text", value: "Mira Voss",
      placeholder: "Name", autocomplete: "off", spellcheck: "false"
    }), "Shown on cards, chat bubbles and exports."),
    labelledField("lab-field-note", "First message", el("textarea", {
      class: "input", id: "lab-field-note", rows: 3, placeholder: "Write an opening line…"
    }), "Multiline fields grow with their content."),
    labelledField("lab-field-bad", "Base URL", el("input", {
      class: "input", id: "lab-field-bad", type: "url", value: "not-a-url", "aria-invalid": "true"
    }), null, "Enter a full URL such as https://api.example.com/v1."),
    el("div", { class: "lab-field" },
      el("span", { class: "field-label", text: "Search field" }),
      searchDemo.el,
      searchStatus
    )
  );

  const chipsCard = demoCard("Chips, tags & rows",
    "Compact metadata that stays readable in light and dark themes.",
    el("div", { class: "chip-row" },
      el("span", { class: "chip", text: "Streaming" }),
      el("span", { class: "chip chip-accent", text: "Active" }),
      el("span", { class: "chip chip-danger", text: "Offline" }),
      el("span", { class: "chip chip-mono", text: "E_MODES_FETCH" })
    ),
    el("div", { class: "chip-row" },
      el("span", { class: "tag", text: "Preview" }),
      el("span", { class: "tag tag-accent", text: V2_VERSION }),
      el("span", { class: "tag tag-danger", text: "Experimental" })
    ),
    el("div", { class: "list" },
      el("div", { class: "list-row has-icon" },
        el("span", { class: "list-icon" }, icon("palette")),
        el("span", { class: "list-text" },
          el("span", { class: "list-title", text: "List row with icon" }),
          el("span", { class: "list-sub", text: "Title, subtitle and optional trailing detail" })
        ),
        el("span", { class: "list-end", text: "2 min" }),
        el("span", { class: "list-chevron" }, icon("chevron-right", "icon icon-sm"))
      ),
      el("div", { class: "list-row" },
        el("span", { class: "list-text" },
          el("span", { class: "list-title", text: "Plain row" }),
          el("span", { class: "list-sub", text: "Hairline separators align with text" })
        ),
        el("span", { class: "list-end", text: "Default" })
      ),
      el("div", { class: "list-row" },
        el("span", { class: "list-text" },
          el("span", { class: "list-title list-danger", text: "Destructive row" }),
          el("span", { class: "list-sub", text: "Danger color comes from the active theme" })
        )
      )
    ),
    hintRow("Hints, notes and inline status messages use the accent tint and never rely on color alone.", { iconName: "info" })
  );

  content.append(
    section("Buttons, fields & chips", "The building blocks every page and sheet is assembled from.",
      buttonsCard, fieldsCard, chipsCard
    )
  );

  // --- Covers, avatars, character tint ------------------------------------
  const coverMira = createCover(palette);
  coverMira.setCharacter(mira);
  const coverJun = createCover(palette);
  coverJun.setCharacter(jun);
  const coverMiraWrap = el("div", { class: "lab-cover-card" },
    el("div", { class: "lab-cover-frame" }, coverMira.el),
    el("span", { class: "lab-cover-name", text: mira.name }),
    el("span", { class: "lab-cover-sub", text: sampleAvatar ? "Artwork + sampled tint" : "Monogram mesh (no artwork)" })
  );
  applyTint(coverMiraWrap, palette.paletteFor(mira));
  const coverJunWrap = el("div", { class: "lab-cover-card" },
    el("div", { class: "lab-cover-frame" }, coverJun.el),
    el("span", { class: "lab-cover-name", text: jun.name }),
    el("span", { class: "lab-cover-sub", text: "Deterministic name hash" })
  );
  applyTint(coverJunWrap, palette.paletteFor(jun));

  content.append(
    section("Character art & tint",
      "Covers are 3:4 editorial cards. Without an avatar a deterministic monogram mesh uses the hash of the character name; with one, sampled pixels tune the decorative glow.",
      el("div", { class: "lab-cover-grid" }, coverMiraWrap, coverJunWrap),
      demoCard("Avatars", "Monogram fallback and artwork render inside the same tinted disc.",
        el("div", { class: "lab-row" },
          avatarNode(mira, palette, { size: "sm" }),
          avatarNode(mira, palette, { size: "md" }),
          avatarNode(mira, palette, { size: "lg" }),
          avatarNode(jun, palette, { size: "md" }),
          avatarNode(jun, palette, { size: "lg" })
        )
      )
    )
  );

  // --- Messages, thought chips, variants ----------------------------------
  const chatDemo = el("div", { class: "chat lab-chat-demo" },
    messageRow({
      role: "user",
      content: "*I set my bag down by the door.* \"You kept the light on.\"",
      persona,
      tail: true,
      time: now - 90000
    }),
    messageRow({
      role: "assistant",
      content: "*She smiles, stepping aside.* \"I said I would.\" [[Come in]] — `tea` is already steeping.",
      reasoning: "She sounds relieved. Keep the tone warm and a little teasing.",
      character: mira,
      persona,
      avatarMode: "header",
      showName: true,
      time: now - 85000,
      tail: false,
      palette
    }),
    messageRow({
      role: "assistant",
      content: "The kettle clicks off. Somewhere upstairs, the storm taps the glass like it's asking to be let in.",
      character: mira,
      persona,
      avatarMode: "header",
      showName: false,
      grouped: true,
      tail: true,
      palette
    })
  );

  const openThought = createThoughtChip({
    text: "She keeps the warmest lamp on when someone is expected. Play along with the storm, let the invitation feel earned.",
    seconds: 2.4,
    open: true
  });

  const variants = [
    "*She tilts her head.* \"You came back.\"",
    "*She doesn't look up from the kettle.* \"Door's open. It's always open for you.\"",
    "*She laughs, surprised.* \"Took you long enough.\""
  ];
  const variantHost = el("div", { class: "lab-variant-host" });
  const variantWrap = el("div", { class: "lab-variant" }, variantHost);
  const paintVariant = (index) => {
    clear(variantHost);
    variantHost.appendChild(messageRow({
      role: "assistant",
      content: variants[index],
      character: mira,
      persona,
      avatarMode: "off",
      showName: false,
      time: null,
      tail: true,
      palette
    }));
  };
  const pager = variantPager({
    index: 1,
    total: variants.length,
    onChange: (index) => {
      paintVariant(index);
      dialogs.toast(`Variant ${index + 1} of ${variants.length}`);
    }
  });
  variantWrap.appendChild(pager.el);
  paintVariant(1);

  content.append(
    section("Chat & messages",
      "Assistant rows group visually: the avatar and name sit on the first row, only the last bubble gets a tail. Rich text is escaped before markdown rules run.",
      el("div", { class: "card lab-chat-card" }, chatDemo),
      demoCard("Thought chip", "Collapsed to a pill by default; expanded shows the streamed trace in a scrollable capped body.",
        openThought.el
      ),
      demoCard("Variant pager", "One reply, several swipes. The pager floats on the bubble edge and updates the active variant.",
        variantWrap
      )
    )
  );

  // --- Empty states --------------------------------------------------------
  content.append(
    section("Empty states",
      "Bespoke line-art marks built from SVG nodes — no raster assets, no external requests.",
      el("div", { class: "lab-empty-grid" },
        el("div", { class: "card lab-empty-card" },
          emptyState({
            kind: "chat",
            title: "Quiet in here",
            message: "Start a conversation and it will show up on Home.",
            action: { label: "Sample action", icon: "plus", onClick: () => dialogs.toast("Empty-state action") },
            className: "compact"
          })
        ),
        el("div", { class: "card lab-empty-card" },
          emptyState({
            kind: "book",
            title: "No memory books",
            message: "Lore entries and books appear here once created.",
            className: "compact"
          })
        )
      )
    )
  );

  // --- Simulated streaming composer ----------------------------------------
  const simTarget = el("div", { class: "bubble-content" });
  const simRow = el("article", { class: "msg msg-assistant tail" },
    avatarNode(mira, palette, { size: "sm", className: "msg-avatar" }),
    el("div", { class: "msg-main" },
      el("div", { class: "msg-meta" },
        el("span", { class: "msg-name", text: mira.name }),
        el("span", { class: "msg-time", text: "now" })
      ),
      el("div", { class: "bubble" }, simTarget)
    )
  );
  const simScroll = el("div", { class: "lab-sim-scroll" },
    el("div", { class: "chat" }, simRow)
  );
  const simStatus = el("p", { class: "status-line", text: "Tap send to stream a sample reply through the live renderer." });
  const live = createLiveRenderer(simTarget);

  const stopStream = (announce) => {
    if (streamTimer) { clearInterval(streamTimer); streamTimer = 0; }
    simRow.classList.remove("streaming");
    if (composer) composer.setBusy(false);
    if (announce) {
      simStatus.textContent = "Stopped — the partial reply stays visible.";
      dialogs.toast("Sample stream stopped");
    }
  };

  const finishStream = () => {
    if (streamTimer) { clearInterval(streamTimer); streamTimer = 0; }
    live.draw();
    simRow.classList.remove("streaming");
    composer.setBusy(false);
    simStatus.textContent = `Finished streaming ${streamTokens.length} tokens through createLiveRenderer.`;
    dialogs.toast("Sample reply complete", { kind: "success" });
  };

  const startStream = (text) => {
    stopStream(false);
    streamTokens = String(text).match(/\S+\s*/g) || [String(text)];
    streamIndex = 0;
    live.reset();
    live.draw();
    simRow.classList.add("streaming");
    simRow.hidden = false;
    composer.setBusy(true);
    simStatus.textContent = "Streaming sample reply — tap the stop button to cancel.";
    simScroll.scrollTop = simScroll.scrollHeight;
    streamTimer = setInterval(() => {
      if (!alive) { clearInterval(streamTimer); streamTimer = 0; return; }
      const chunk = streamTokens[streamIndex++] || "";
      if (chunk) live.push(chunk);
      live.draw();
      simScroll.scrollTop = simScroll.scrollHeight;
      if (streamIndex >= streamTokens.length) finishStream();
    }, 45);
  };

  const composer = createComposer({
    placeholder: `Message ${mira.name}…`,
    label: "Message Mira",
    persona,
    onSend: (value, { clear: clearInput }) => {
      startStream(SAMPLE_REPLY + (value.trim() ? `\n\n*(${value.trim()})*` : ""));
      clearInput();
    },
    onStop: () => stopStream(true),
    onPersona: () => dialogs.toast("Persona chip opens the persona picker")
  });
  composer.setPlaceholder(`Message ${mira.name}…`);
  live.push("She glances up as you walk in, one brow raised.");
  live.draw();

  content.append(
    section("Composer & live streaming",
      "The real composer with expandable textarea, persona chip and accent send button that turns into a stop square while generating.",
      el("div", { class: "lab-composer-stage" },
        simScroll,
        el("div", { class: "lab-composer-wrap" }, composer.el)
      ),
      simStatus
    )
  );

  // --- Dialogs & toasts ----------------------------------------------------
  const openPrompt = async () => {
    const name = await dialogs.sheetPrompt({
      title: "Rename character",
      label: "Character name",
      value: mira.name,
      hint: "This is a live sheet with inline validation.",
      confirmLabel: "Save",
      validate: (v) => (v.length < 2 ? "Use at least 2 characters." : "")
    });
    if (name != null) dialogs.toast(`Sheet returned “${name}”`);
  };
  const openActions = async () => {
    const choice = await dialogs.actionSheet({
      title: "Message actions",
      message: "iOS-style sheet with grouped rows.",
      actions: [
        { value: "copy", label: "Copy text", icon: "copy" },
        { value: "branch", label: "Branch from here", icon: "branch" },
        { value: "delete", label: "Delete message", icon: "trash", danger: true }
      ]
    });
    if (choice) dialogs.toast(`Action sheet returned “${choice}”`);
  };
  const openConfirm = async () => {
    const ok = await dialogs.sheetConfirm({
      title: "Delete this message?",
      message: "Children are re-parented to the previous message and the active leaf is repaired. This cannot be undone.",
      details: ["1 message", "2 child branches", "Active leaf moves up"],
      confirmLabel: "Delete message",
      danger: true
    });
    dialogs.toast(ok ? "Confirmed" : "Cancelled");
  };
  const openAlert = () => {
    dialogs.alertDialog({
      title: "Vault exported",
      message: "Everything on this device was saved to one JSON file with API keys stripped."
    });
  };
  const openPicker = async () => {
    const picked = await dialogs.sheetPicker({
      title: "Choose a model",
      message: "Searchable picker sheet used for models, prompts, personas and chats.",
      value: "mira-2",
      items: [
        { value: "mira-1", label: "Mira Voss", sub: "Lighthouse keeper" },
        { value: "mira-2", label: "Mira — Storm Watch", sub: "Alternate greeting" },
        { value: "jun", label: "Jun Park", sub: "Night-shift radio host" },
        { value: "nora", label: "Nora Vale", sub: "Cartographer" },
        { value: "ilya", label: "Ilya Moroz", sub: "Watchmaker" },
        { value: "sable", label: "Sable Quinn", sub: "Detective" },
        { value: "theo", label: "Theo Marsh", sub: "Botanist" },
        { value: "wren", label: "Wren Ashby", sub: "Pilot" }
      ]
    });
    if (picked != null) dialogs.toast(`Picker returned “${picked}”`);
  };

  const dialogsCard = demoCard("Sheets, alerts & toasts",
    "Native <dialog> elements styled as glass sheets. Promise-based, Escape and backdrop dismiss, focus restored.",
    el("div", { class: "lab-row wrap" },
      el("button", { class: "btn btn-secondary btn-sm", type: "button", text: "Prompt sheet", onclick: openPrompt }),
      el("button", { class: "btn btn-secondary btn-sm", type: "button", text: "Action sheet", onclick: openActions }),
      el("button", { class: "btn btn-danger btn-sm", type: "button", text: "Confirm alert", onclick: openConfirm }),
      el("button", { class: "btn btn-secondary btn-sm", type: "button", text: "Info alert", onclick: openAlert }),
      el("button", { class: "btn btn-secondary btn-sm", type: "button", text: "Picker sheet", onclick: openPicker })
    ),
    el("div", { class: "lab-row wrap" },
      el("button", { class: "btn btn-ghost btn-sm", type: "button", text: "Info toast", onclick: () => dialogs.toast("Draft saved locally") }),
      el("button", { class: "btn btn-ghost btn-sm", type: "button", text: "Success toast", onclick: () => dialogs.toast("Vault exported", { kind: "success" }) }),
      el("button", { class: "btn btn-ghost btn-sm", type: "button", text: "Error toast", onclick: () => dialogs.toast("Could not reach the provider", { kind: "error" }) })
    )
  );

  content.append(
    section("Dialogs & toasts",
      "No browser prompt, confirm or alert exists anywhere in v2.",
      dialogsCard
    )
  );

  // --- Motion --------------------------------------------------------------
  const motionCard = demoCard("Motion",
    "One spring family (0.32, 0.72, 0, 1) and four durations. Turn on Calm motion above to pause every transition and animation.",
    el("div", { class: "lab-motion-track", "aria-hidden": "true" },
      el("span", { class: "lab-motion-orb" }),
      el("span", { class: "lab-motion-bar" })
    )
  );
  content.append(section("Motion", "Glass chrome and art stay still while you scroll; motion is reserved for state changes.", motionCard));
  content.append(el("p", { class: "section-note lab-foot", text: `${V2_VERSION} · ${V2_LABEL} · Style Lab — every demo above is local to this page.` }));

  // --- subscriptions -------------------------------------------------------
  paintTokens();

  const syncPrefs = () => {
    const prefs = store.get().prefs;
    solidSwitch.setChecked(prefs.solid);
    calmSwitch.setChecked(!prefs.toggles.motion);
    privacySwitch.setChecked(prefs.privacyShield);
    avatarSeg.setValue(prefs.toggles.avatar);
  };
  const unsubPrefs = store.subscribe(syncPrefs, (s) => s.prefs);
  const unsubTheme = store.subscribe(paintTokens, (s) => s.prefs.theme);

  return () => {
    alive = false;
    if (streamTimer) { clearInterval(streamTimer); streamTimer = 0; }
    unsubPrefs();
    unsubTheme();
    try { picker.dispose(); } catch { /* noop */ }
    try { composer.dispose(); } catch { /* noop */ }
    try { searchDemo.dispose(); } catch { /* noop */ }
    try { avatarSeg.dispose(); } catch { /* noop */ }
    try { modeSeg.dispose(); } catch { /* noop */ }
  };
}
