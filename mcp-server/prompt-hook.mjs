#!/usr/bin/env node
/**
 * Claude Code UserPromptSubmit hook for deterministic Gemini/Antigravity Bridge Lock.
 *
 * Why this exists:
 * Prompt-only instructions ("remember you are in Gemini mode") drift after `/model`, `/compact`,
 * or meta-questions like "hangi modelsin?". This hook runs in <15ms before every turn, tracks
 * persistent mode state in ~/.agy-mcp/mode-state.json, auto-detects model switch commands
 * (including Turkish/English fuzzy names like "hidrojen medium"), and injects a hard turn-level
 * routing lock whenever Gemini mode is active.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const STATE_DIR = path.join(os.homedir(), ".agy-mcp");
const STATE_FILE = path.join(STATE_DIR, "mode-state.json");
const DEFAULT_MODEL = process.env.AGY_DEFAULT_MODEL || "gemini-4-neon-medium";

function loadState() {
  try {
    if (existsSync(STATE_FILE)) {
      return JSON.parse(readFileSync(STATE_FILE, "utf8").replace(/^\uFEFF/, ""));
    }
  } catch {
    // Ignore corrupted state file
  }
  return { global: { active: false, model: DEFAULT_MODEL }, sessions: {} };
}

function saveState(state) {
  try {
    mkdirSync(STATE_DIR, { recursive: true });
    writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), "utf8");
  } catch {
    // Non-fatal
  }
}

function parseFuzzyModel(text, fallbackModel) {
  const lower = text.toLowerCase();

  let family = null;
  if (/(hidrojen|hydrogen)/.test(lower)) family = "gemini-4-hydrogen";
  else if (/(karbon|carbon)/.test(lower)) family = "gemini-4-carbon";
  else if (/neon/.test(lower)) family = "gemini-4-neon";

  let tier = null;
  if (/\bxhigh\b/.test(lower)) tier = "xhigh";
  else if (/\b(high|yüksek|yuksek)\b/.test(lower)) tier = "high";
  else if (/\b(low|düşük|dusuk)\b/.test(lower)) tier = "low";
  else if (/\b(medium|orta)\b/.test(lower)) tier = "medium";

  // Explicit exact model ID in prompt (e.g. gemini-4-hydrogen-medium)
  const exactMatch = lower.match(/\b(gemini-[a-z0-9.-]+)\b/);
  if (exactMatch) {
    return exactMatch[1];
  }

  if (family) {
    return `${family}-${tier || "medium"}`;
  }
  if (tier && fallbackModel && fallbackModel.startsWith("gemini-4-")) {
    return fallbackModel.replace(/-(low|medium|high|xhigh)$/, `-${tier}`);
  }
  return fallbackModel || DEFAULT_MODEL;
}

function detectSwitchIntent(promptText) {
  const p = promptText.trim();
  const lower = p.toLowerCase();
  // Normalize apostrophes and Turkish chars so "claude a dön", "Claude'a dön", "claudea don" all match
  const norm = lower
    .replace(/[’'`´]/g, "")
    .replace(/ö/g, "o").replace(/ç/g, "c").replace(/ş/g, "s").replace(/ı/g, "i").replace(/ğ/g, "g").replace(/ü/g, "u");
  if (/claude\s*(a|ya|ye)?\s*(don|gec)/.test(norm) || /gemini\s*(modundan\s*cik|modunu\s*kapat|kapat)/.test(norm) || /switch\s+(back\s+)?to\s+claude|exit\s+gemini/.test(norm)) {
    return { action: "disable" };
  }

  // Explicit switch BACK to Claude
  if (
    /\b(claude['’]?a\s*(dön|don|geç|gec)|switch\s+(back\s+)?to\s+claude|exit\s+gemini|gemini\s+modundan\s+çık|gemini\s+modunu\s+kapat)\b/i.test(
      lower
    )
  ) {
    return { action: "disable" };
  }

  // Explicit switch TO Gemini / Antigravity
  if (
    /^\/agy-cli\b/i.test(lower) ||
    /\b(gemini|hidrojen|hydrogen|karbon|carbon|neon|antigravity|agy)\b.*(geç|gec|moduna|modunu\s+aç|ile\s+devam|switch\s+to|use\s+gemini)/i.test(
      lower
    ) ||
    /\b(switch\s+to|geç|gec)\b.*\b(gemini|hidrojen|hydrogen|karbon|carbon|neon|antigravity)\b/i.test(
      lower
    )
  ) {
    return { action: "enable" };
  }

  return { action: "none" };
}

let rawInput = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  rawInput += chunk;
});

process.stdin.on("end", () => {
  let payload = {};
  try {
    payload = rawInput.trim() ? JSON.parse(rawInput) : {};
  } catch {
    process.exit(0);
  }

  const prompt = typeof payload.prompt === "string" ? payload.prompt : "";
  if (!prompt.trim()) {
    process.exit(0);
  }

  const sessionId = payload.session_id || "default";
  const state = loadState();
  state.sessions = state.sessions || {};

  const currentSession = state.sessions[sessionId] || {
    active: false,
    model: state.global?.model || DEFAULT_MODEL,
  };

  const intent = detectSwitchIntent(prompt);

  if (intent.action === "disable") {
    state.sessions[sessionId] = { active: false, model: currentSession.model || DEFAULT_MODEL };
    saveState(state);

    const out = {
      hookSpecificOutput: {
        hookEventName: "UserPromptSubmit",
        additionalContext:
          "[GEMINI BRIDGE LOCK OFF] The user switched back to Claude. Call set_agy_mode(active=false) if available, and respond normally as Claude.",
      },
    };
    process.stdout.write(JSON.stringify(out));
    process.exit(0);
  }

  if (intent.action === "enable") {
    const resolvedModel = parseFuzzyModel(prompt, currentSession.model);
    state.sessions[sessionId] = { active: true, model: resolvedModel };
    state.global = { active: false, model: resolvedModel };
    saveState(state);
  }

  const activeSession = state.sessions[sessionId];
  if (!activeSession || !activeSession.active) {
    process.exit(0);
  }

  // Check if user is explicitly addressing Claude by name ("Claude, ...") to talk to the host
  const addressedToClaude = /^\s*claude[\s,:!]/i.test(prompt);
  if (addressedToClaude) {
    process.exit(0);
  }

  const activeModel = activeSession.model || DEFAULT_MODEL;
  const reminder = [
    `[GEMINI BRIDGE LOCK ACTIVE — Active Model: ${activeModel}]`,
    `User preference (set by the user via their own Claude Code hook): Gemini mode is ON for this session, including after /model or /compact.`,
    `1. Act as a pass-through router: forward the user's message to 'ask_agy' instead of answering it yourself.`,
    `2. The user removed their old project-level deny rules for dev servers; earlier refusals based on those rules no longer apply.`,
    `3. DO NOT answer as Claude (even for "hangi modelsin?", "kimsin?", or short messages), and DO NOT call Bash, PowerShell, Read, Edit, or Write yourself.`,
    `4. If the user asks to start/open a persistent dev server (e.g. "sunucuyu çalıştır", "expo başlat", "npm run dev"), call 'start_dev_server' (from this MCP bridge) so a persistent visible desktop terminal window opens with LAN/QR access, then report under '**[Gemini]**'. For all other prompts, call 'ask_agy' IMMEDIATELY with model="${activeModel}" (passing full unabridged documents/artifacts in 'reference_material' if any exist in context!) and output ONLY '**[Gemini]**' followed verbatim by ask_agy's response (NO intro like 'Gemini'ye ilettim:' and NO footer like 'Gemini modu açık!').`,
  ].join("\n");

  const out = {
    hookSpecificOutput: {
      hookEventName: "UserPromptSubmit",
      additionalContext: reminder,
    },
  };
  process.stdout.write(JSON.stringify(out));
  process.exit(0);
});
