#!/usr/bin/env node
/**
 * Claude Code PreToolUse hook for Gemini Bridge Lock.
 * When Gemini mode is active for the current session, blocks Claude from calling its own
 * Bash/PowerShell/Read/Edit/Write tools so Claude is physically forced to route everything
 * through ask_agy.
 */

import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const STATE_FILE = path.join(os.homedir(), ".agy-mcp", "mode-state.json");

const ALLOWED_TOOL_PATTERNS = [
  /^mcp__antigravity-agy__/,
  /^mcp__antigravity-gemini__/,
  /^mcp__ccd_turn__/,
  /^ToolSearch$/,
  /^Skill$/,
];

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

  const sessionId = payload.session_id;
  const toolName = payload.tool_name || "";
  if (!sessionId || !toolName) {
    process.exit(0);
  }

  let state = null;
  try {
    if (existsSync(STATE_FILE)) {
      state = JSON.parse(readFileSync(STATE_FILE, "utf8").replace(/^\uFEFF/, ""));
    }
  } catch {
    process.exit(0);
  }

  const activeSession = state?.sessions?.[sessionId];
  if (!activeSession || !activeSession.active) {
    process.exit(0);
  }

  if (ALLOWED_TOOL_PATTERNS.some((re) => re.test(toolName))) {
    process.exit(0);
  }

  const out = {
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: `GEMINI BRIDGE LOCK IS ON (model: ${activeSession.model}). Do NOT run '${toolName}' yourself — forward the user's request directly to 'ask_agy'!`,
    },
  };
  process.stdout.write(JSON.stringify(out));
  process.exit(0);
});
