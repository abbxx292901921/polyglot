// JSDoc-only shapes for Polyglot v2. This module has no runtime exports:
// it exists so editors and future patches share one vocabulary.

/**
 * @typedef {"home"|"chars"|"chat"|"library"|"lab"} TabId
 * @typedef {"presets"|"books"|"regex"} LibraryTab
 * @typedef {"off"|"header"|"background"|"both"} AvatarMode
 * @typedef {"idle"|"pending"|"streaming"|"done"|"error"|"aborted"} GenStatus
 */

/**
 * @typedef {Object} Selection
 * @property {number|null} characterId
 * @property {number|null} chatId
 * @property {number|null} personaId
 * @property {number|null} presetId
 * @property {number|null} providerId
 */

/**
 * @typedef {Object} Toggles
 * @property {boolean} stream
 * @property {boolean} thought
 * @property {boolean} haptic
 * @property {boolean} motion  // true = animations on; false = Calm
 * @property {AvatarMode} avatar
 */

/**
 * @typedef {Object} ThemeVars
 * @property {string} bg
 * @property {string} bg2
 * @property {string} panel
 * @property {string} ink
 * @property {string} muted
 * @property {string} line
 * @property {string} accent
 * @property {string} action
 * @property {string} dialogue
 */

/**
 * @typedef {Object} NavState
 * @property {TabId} tab
 * @property {{characters: Array<{view:"detail", id:number}>}} stacks
 * @property {boolean} settingsOpen
 * @property {string[]} settingsStack
 * @property {LibraryTab} libraryTab
 */

/**
 * @typedef {Object} GenerationState
 * @property {GenStatus} status
 * @property {number|null} chatId
 * @property {string|null} kind
 * @property {number} startedAt
 * @property {number} headersAt
 * @property {number} firstTokenAt
 */

/**
 * @typedef {Object} AppState
 * @property {{ready: boolean, error: string|null}} boot
 * @property {NavState} nav
 * @property {Selection} selection
 * @property {{toggles: Toggles, theme: {name: string, vars: ThemeVars|null}, solid: boolean, privacyShield: boolean, pins: number[]}} prefs
 * @property {GenerationState} generation
 * @property {{composer: Record<string,string>, preset: Record<string,object>, provider: Record<string,object>}} drafts
 */

/**
 * @typedef {Object} ViewContext
 * @property {object} store
 * @property {object} repo
 * @property {object} router
 * @property {object} dialogs
 * @property {object} theme
 * @property {object} palette
 * @property {object} keyboard
 */

/**
 * @typedef {Object} ViewHandle
 * @property {HTMLElement} root
 * @property {object} ctx
 */

export const __typesOnly = true;
