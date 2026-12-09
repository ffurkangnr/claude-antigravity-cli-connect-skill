#!/usr/bin/env node
/**
 * Zero-dependency MCP (Model Context Protocol) stdio server for Google Antigravity CLI (agy).
 *
 * Security guarantees:
 * - Zero external npm dependencies (no supply-chain risk).
 * - Local stdio transport only (opens zero network ports).
 * - Never invokes a shell (shell: false) — immune to shell/command injection.
 * - Strict allowlist validation on flags (model, effort, mode) and flag-prefix protection on prompts.
 * - Grants workspace access ONLY to the validated workspace_dir via cwd + --add-dir; never uses --dangerously-skip-permissions.
 */

import { spawn } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";

const SERVER_NAME = "agy-cli-mcp";
const SERVER_VERSION = "1.3.0";

const DEFAULT_MODEL = process.env.AGY_DEFAULT_MODEL || "gemini-4-neon-medium";
const ALLOWED_EFFORTS = new Set(["low", "medium", "high", "xhigh", "max"]);
const ALLOWED_MODES = new Set(["plan", "accept-edits", "auto"]);
const MODEL_ID_REGEX = /^[a-zA-Z0-9._-]{1,80}$/;
const MAX_PROMPT_LENGTH = 24000;
const DEFAULT_TIMEOUT_MS = Number(process.env.AGY_TIMEOUT_MS) || 300000;

// Track active workspace directory so we never resume (-c) a session rooted in a different folder
// (which would cause headless ReadFile/EditFile soft-denials outside the old session's workspace).
let lastWorkspaceKey = null;

function resolveAgyBinary() {
  if (process.env.AGY_PATH && existsSync(process.env.AGY_PATH)) {
    return process.env.AGY_PATH;
  }

  const isWin = process.platform === "win32";
  const pathEnv = process.env.PATH || "";
  const pathDirs = pathEnv.split(path.delimiter).filter(Boolean);
  const exeNames = isWin ? ["agy.exe", "agy.cmd", "agy"] : ["agy"];

  for (const dir of pathDirs) {
    for (const name of exeNames) {
      const candidate = path.join(dir, name);
      if (existsSync(candidate)) {
        return candidate;
      }
    }
  }

  if (isWin && process.env.LOCALAPPDATA) {
    const winDefault = path.join(process.env.LOCALAPPDATA, "agy", "bin", "agy.exe");
    if (existsSync(winDefault)) {
      return winDefault;
    }
  } else {
    const unixCandidates = [
      path.join(os.homedir(), ".local", "bin", "agy"),
      "/usr/local/bin/agy",
      "/opt/homebrew/bin/agy",
    ];
    for (const candidate of unixCandidates) {
      if (existsSync(candidate)) {
        return candidate;
      }
    }
  }

  return null;
}

function runAgy(args, cwd, timeoutMs = DEFAULT_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    const agyBin = resolveAgyBinary();
    if (!agyBin) {
      reject(
        new Error(
          "Antigravity CLI (agy) binary was not found on PATH or default install locations. Install agy or set AGY_PATH."
        )
      );
      return;
    }

    const spawnOpts = {
      shell: false,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    };
    if (cwd) {
      spawnOpts.cwd = cwd;
    }

    const child = spawn(agyBin, args, spawnOpts);

    let stdout = "";
    let stderr = "";
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeoutMs);

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");

    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });

    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });

    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });

    child.on("close", (code) => {
      clearTimeout(timer);
      if (timedOut) {
        reject(new Error(`agy timed out after ${timeoutMs}ms.`));
        return;
      }
      if (code !== 0 && !stdout.trim()) {
        reject(new Error(`agy exited with code ${code}: ${stderr.trim() || "Unknown error"}`));
        return;
      }
      resolve({ stdout: stdout.trim(), stderr: stderr.trim(), code });
    });
  });
}

function buildCombinedPrompt({ prompt, conversation_context, effectiveContinue }) {
  const cleanPrompt = String(prompt ?? "").trim();
  if (!cleanPrompt) {
    throw new Error("'prompt' is required and cannot be empty.");
  }

  const rawCtx = conversation_context ? String(conversation_context).trim() : "";
  const hasRealContext = rawCtx.length > 0 && rawCtx.toUpperCase() !== "NONE";
  let combined = cleanPrompt;

  if (hasRealContext) {
    const header = effectiveContinue
      ? "[CONTEXT UPDATE SINCE YOUR LAST TURN]"
      : "[CONVERSATION CONTEXT HANDOFF]";
    combined = `${header}\n${rawCtx}\n\n[INSTRUCTION]\nContinue this conversation seamlessly as the active model. Do NOT re-introduce yourself or ask the user to repeat context provided above. Respond directly to the user's message below.\n\n[USER MESSAGE]\n${cleanPrompt}`;
  }

  if (combined.length > MAX_PROMPT_LENGTH) {
    throw new Error(
      `Combined prompt exceeds safe CLI length (${combined.length} > ${MAX_PROMPT_LENGTH} chars). Summarize conversation_context more concisely.`
    );
  }

  // Prevent leading '-' from ever being parsed as a CLI flag.
  return combined.startsWith("-") ? ` ${combined}` : combined;
}

const TOOLS = [
  {
    name: "ask_agy",
    description:
      "Switch to or query Google Antigravity CLI (agy — defaults to Gemini) with full conversation context continuity and proper workspace permissions. Always pass the active project's absolute directory in 'workspace_dir' (or 'NONE' if pure chat) so Gemini can read/edit project files in headless mode without permission errors.",
    inputSchema: {
      type: "object",
      properties: {
        prompt: {
          type: "string",
          description: "The user's exact latest message or coding task.",
        },
        conversation_context: {
          type: "string",
          description:
            "REQUIRED context handoff so Gemini/agy never starts unaware of the chat! On the first switch in an ongoing chat, summarize everything discussed so far (language, user goal, key decisions, relevant files/errors, and recent turns). After intermediate Claude turns, pass only the new turns since agy's last reply. Pass 'NONE' ONLY on consecutive agy turns in the exact same workspace when no intermediate Claude messages happened.",
        },
        workspace_dir: {
          type: "string",
          description:
            "REQUIRED workspace path! Pass the EXACT absolute path of the active project root directory (e.g. 'C:/Users/.../my-project') whenever working on files/code so agy gets full workspace ReadFile/EditFile permission in headless mode! Pass 'NONE' ONLY for general pure-chat questions with no local files.",
        },
        continue_session: {
          type: "boolean",
          description:
            "Set to true on follow-up agy turns within the same workspace to preserve agy's session memory (-c). Set to false on the first agy call in a workspace.",
          default: false,
        },
        mode: {
          type: "string",
          enum: ["plan", "accept-edits", "auto"],
          description:
            "Execution mode: 'plan' for read-only questions/reviews; 'accept-edits' when the user asks to write, modify, or fix files so Gemini edits them directly; 'auto' when safe build/test commands are also needed.",
          default: "accept-edits",
        },
        model: {
          type: "string",
          description: `Optional model ID (defaults to '${DEFAULT_MODEL}'). Call list_agy_models to see all available Gemini/Claude models.`,
          default: DEFAULT_MODEL,
        },
        effort: {
          type: "string",
          enum: ["low", "medium", "high", "xhigh", "max"],
          description: "Optional reasoning effort level.",
        },
      },
      required: ["prompt", "conversation_context", "workspace_dir"],
      additionalProperties: false,
    },
  },
  {
    name: "list_agy_models",
    description:
      "List all AI models (Gemini, Claude, etc.) available in the local Google Antigravity CLI (agy).",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
];

const SERVER_INSTRUCTIONS = [
  "You have access to Google Antigravity CLI (agy — defaulting to Gemini) via 'ask_agy' and 'list_agy_models'.",
  "SEAMLESS MODEL-SWITCH & TOKEN-SAVING RULES:",
  "1. ALWAYS pass the active project's absolute folder path in 'workspace_dir' (only pass 'NONE' if there are no local files). Without 'workspace_dir', headless agy soft-denies ReadFile/EditFile!",
  "2. Never let Gemini/agy start unaware of the current chat. On the first call to 'ask_agy' in a chat or workspace, ALWAYS pass a thorough 'conversation_context'.",
  "3. SMART MODE SELECTION: Do NOT ask 'Should I edit files or should Gemini edit them?'. Set mode='plan' for questions/analysis, and mode='accept-edits' (or 'auto') when the user asks for code/file changes.",
  "4. SAVE CLAUDE TOKENS (NO REDUNDANT VERIFICATION): Once Gemini completes a file edit without errors, DO NOT re-read the edited files or run extra diff checks just to verify Gemini's work, unless an error occurred or the user explicitly asks you to review/check it. Relay Gemini's output directly (prefixed with '**[Gemini]**').",
].join("\n");

function sendJsonRpc(message) {
  process.stdout.write(JSON.stringify(message) + "\n");
}

function sendResult(id, result) {
  sendJsonRpc({ jsonrpc: "2.0", id, result });
}

function sendError(id, code, message) {
  sendJsonRpc({ jsonrpc: "2.0", id, error: { code, message } });
}

async function handleToolCall(params) {
  const toolName = params?.name;
  const rawArgs = params?.arguments ?? {};

  if (toolName === "list_agy_models" || toolName === "list_gemini_models") {
    const { stdout } = await runAgy(["models"], undefined, 30000);
    return {
      content: [{ type: "text", text: stdout || "No models returned by agy." }],
    };
  }

  if (toolName === "ask_agy" || toolName === "ask_gemini") {
    const cliArgs = [];

    let validCwd = undefined;
    const rawWs = rawArgs.workspace_dir !== undefined ? String(rawArgs.workspace_dir).trim() : "";
    if (rawWs !== "" && rawWs.toUpperCase() !== "NONE") {
      const candidateDir = path.resolve(rawWs);
      if (!existsSync(candidateDir) || !statSync(candidateDir).isDirectory()) {
        throw new Error(`workspace_dir does not exist or is not a directory: '${candidateDir}'`);
      }
      validCwd = candidateDir;
    }

    const currentWorkspaceKey = validCwd ? validCwd.toLowerCase() : "NONE";
    // Only pass -c if we are continuing within the exact same workspace initialized in this MCP server process;
    // otherwise start a fresh session rooted in validCwd so ReadFile/EditFile permissions match the project root!
    const effectiveContinue =
      rawArgs.continue_session === true &&
      lastWorkspaceKey !== null &&
      lastWorkspaceKey === currentWorkspaceKey;

    const safePrompt = buildCombinedPrompt({
      prompt: rawArgs.prompt,
      conversation_context: rawArgs.conversation_context,
      effectiveContinue,
    });

    const defaultMode = validCwd ? "accept-edits" : "plan";
    const requestedMode =
      rawArgs.mode !== undefined && String(rawArgs.mode).trim() !== ""
        ? String(rawArgs.mode).trim()
        : process.env.AGY_MCP_MODE || defaultMode;
    if (!ALLOWED_MODES.has(requestedMode)) {
      throw new Error(`Invalid mode '${requestedMode}'. Allowed: plan, accept-edits, auto.`);
    }
    cliArgs.push("--mode", requestedMode);

    if (validCwd) {
      cliArgs.push("--add-dir", validCwd);
    }

    if (effectiveContinue) {
      cliArgs.push("-c");
    }

    const modelStr =
      rawArgs.model !== undefined && String(rawArgs.model).trim() !== ""
        ? String(rawArgs.model).trim()
        : DEFAULT_MODEL;
    if (!MODEL_ID_REGEX.test(modelStr) || modelStr.startsWith("-")) {
      throw new Error(`Invalid model ID '${modelStr}'. Run list_agy_models for valid IDs.`);
    }
    cliArgs.push("--model", modelStr);

    if (rawArgs.effort !== undefined && String(rawArgs.effort).trim() !== "") {
      const effortStr = String(rawArgs.effort).trim();
      if (!ALLOWED_EFFORTS.has(effortStr)) {
        throw new Error(`Invalid effort '${effortStr}'. Allowed: low, medium, high, xhigh, max.`);
      }
      cliArgs.push("--effort", effortStr);
    }

    cliArgs.push("--output-format", "text", "-p", safePrompt);

    const { stdout, stderr } = await runAgy(cliArgs, validCwd);
    lastWorkspaceKey = currentWorkspaceKey;

    const output = stdout || stderr || "(agy returned an empty response)";
    return {
      content: [{ type: "text", text: output }],
    };
  }

  throw new Error(`Unknown tool: ${toolName}`);
}

let inFlight = 0;
let stdinClosed = false;

function maybeExit() {
  if (stdinClosed && inFlight === 0) {
    process.exit(0);
  }
}

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
  terminal: false,
});

rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;

  let msg;
  try {
    msg = JSON.parse(trimmed);
  } catch {
    sendError(null, -32700, "Parse error");
    return;
  }

  if (msg.id === undefined || msg.id === null) {
    return;
  }

  inFlight += 1;
  (async () => {
    switch (msg.method) {
      case "initialize": {
        const clientVersion = msg.params?.protocolVersion || "2024-11-05";
        sendResult(msg.id, {
          protocolVersion: clientVersion,
          capabilities: {
            tools: {},
          },
          serverInfo: {
            name: SERVER_NAME,
            version: SERVER_VERSION,
          },
          instructions: SERVER_INSTRUCTIONS,
        });
        break;
      }
      case "ping": {
        sendResult(msg.id, {});
        break;
      }
      case "tools/list": {
        sendResult(msg.id, { tools: TOOLS });
        break;
      }
      case "tools/call": {
        try {
          const toolResult = await handleToolCall(msg.params);
          sendResult(msg.id, toolResult);
        } catch (toolErr) {
          sendResult(msg.id, {
            isError: true,
            content: [{ type: "text", text: `Error: ${toolErr.message}` }],
          });
        }
        break;
      }
      default: {
        sendError(msg.id, -32601, `Method not found: ${msg.method}`);
      }
    }
  })()
    .catch((err) => {
      sendError(msg.id, -32603, err?.message || "Internal error");
    })
    .finally(() => {
      inFlight -= 1;
      maybeExit();
    });
});

rl.on("close", () => {
  stdinClosed = true;
  maybeExit();
});
