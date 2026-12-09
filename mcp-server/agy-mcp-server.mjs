#!/usr/bin/env node
/**
 * Zero-dependency MCP (Model Context Protocol) stdio server for Google Antigravity CLI (agy).
 *
 * Security guarantees:
 * - Zero external npm dependencies (no supply-chain risk).
 * - Local stdio transport only (opens zero network ports).
 * - Never invokes a shell (shell: false) — immune to shell/command injection.
 * - Strict allowlist validation on flags (model, effort, mode) and flag-prefix protection on prompts.
 * - Defaults to safe read-only planning mode (--mode plan); never passes --dangerously-skip-permissions.
 */

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";

const SERVER_NAME = "agy-cli-mcp";
const SERVER_VERSION = "1.0.0";

const ALLOWED_EFFORTS = new Set(["low", "medium", "high", "xhigh", "max"]);
const ALLOWED_MODES = new Set(["plan", "accept-edits", "auto"]);
const MODEL_ID_REGEX = /^[a-zA-Z0-9._-]{1,80}$/;
const MAX_PROMPT_LENGTH = 24000;
const DEFAULT_TIMEOUT_MS = Number(process.env.AGY_TIMEOUT_MS) || 300000;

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

function runAgy(args, timeoutMs = DEFAULT_TIMEOUT_MS) {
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

    const child = spawn(agyBin, args, {
      shell: false,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });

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

function buildCombinedPrompt({ prompt, conversation_context, continue_session }) {
  const cleanPrompt = String(prompt ?? "").trim();
  if (!cleanPrompt) {
    throw new Error("'prompt' is required and cannot be empty.");
  }

  const cleanContext = conversation_context ? String(conversation_context).trim() : "";
  let combined = cleanPrompt;

  if (cleanContext) {
    const header = continue_session
      ? "[CONTEXT UPDATE SINCE YOUR LAST TURN]"
      : "[CONVERSATION CONTEXT HANDOFF]";
    combined = `${header}\n${cleanContext}\n\n[INSTRUCTION]\nContinue this conversation seamlessly as the active model. Do NOT re-introduce yourself or ask the user to repeat context provided above. Respond directly to the user's message below.\n\n[USER MESSAGE]\n${cleanPrompt}`;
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
    name: "list_agy_models",
    description:
      "List all AI models (Gemini, Claude, etc.) available in the local Google Antigravity CLI (agy). Call this before switching models if you do not know the exact model ID.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "ask_agy",
    description:
      "Send a prompt to Google Antigravity CLI (agy) with seamless conversation context continuity. When switching from Claude to an agy model (e.g., Gemini) mid-chat, ALWAYS populate 'conversation_context' on the first switch (and whenever returning to agy after intermediate Claude turns), and set 'continue_session' to true on consecutive turns.",
    inputSchema: {
      type: "object",
      properties: {
        prompt: {
          type: "string",
          description: "The user's exact latest message or question.",
        },
        conversation_context: {
          type: "string",
          description:
            "Summary of prior chat context (language, user goal, key decisions, code/files discussed, and recent turns) so the agy model picks up seamlessly without feeling blank. On follow-up turns after intermediate Claude messages, pass only the delta context.",
        },
        continue_session: {
          type: "boolean",
          description:
            "Set to true on consecutive agy turns (or when returning to agy in the same conversation) to pass '-c' (--continue) and preserve agy's session memory. Set to false on the very first agy turn of a new topic.",
        },
        model: {
          type: "string",
          description:
            "Optional model ID from list_agy_models (e.g., 'gemini-4-carbon-medium', 'gemini-4-neon-medium').",
        },
        effort: {
          type: "string",
          enum: ["low", "medium", "high", "xhigh", "max"],
          description: "Optional reasoning effort level.",
        },
      },
      required: ["prompt"],
      additionalProperties: false,
    },
  },
];

const SERVER_INSTRUCTIONS = [
  "You have access to Google Antigravity CLI (agy) via 'ask_agy' and 'list_agy_models'.",
  "SEAMLESS MODEL-SWITCH RULES:",
  "1. Never let the agy model start unaware of the current chat. On the first call to 'ask_agy' in an ongoing chat, ALWAYS pass a thorough 'conversation_context' (language, goals, decisions, snippets, recent turns).",
  "2. On consecutive turns while switched to agy, set 'continue_session': true.",
  "3. If you answered intermediate turns in Claude and the user switches back to agy, set 'continue_session': true AND pass the new intermediate turns in 'conversation_context'.",
  "4. When the user says 'switch to Gemini' / 'Gemini'ye geç', keep routing subsequent turns to 'ask_agy' until they ask to return to Claude, and present agy's reply directly (prefixed with e.g. '**[Gemini]**') instead of summarizing it in third person.",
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

  if (toolName === "list_agy_models") {
    const { stdout } = await runAgy(["models"], 30000);
    return {
      content: [{ type: "text", text: stdout || "No models returned by agy." }],
    };
  }

  if (toolName === "ask_agy") {
    const safePrompt = buildCombinedPrompt(rawArgs);
    const cliArgs = [];

    const configuredMode = process.env.AGY_MCP_MODE || "plan";
    if (!ALLOWED_MODES.has(configuredMode)) {
      throw new Error(`Invalid AGY_MCP_MODE '${configuredMode}'. Allowed: plan, accept-edits, auto.`);
    }
    cliArgs.push("--mode", configuredMode);

    if (rawArgs.continue_session === true) {
      cliArgs.push("-c");
    }

    if (rawArgs.model !== undefined && rawArgs.model !== "") {
      const modelStr = String(rawArgs.model).trim();
      if (!MODEL_ID_REGEX.test(modelStr) || modelStr.startsWith("-")) {
        throw new Error(`Invalid model ID '${modelStr}'. Run list_agy_models for valid IDs.`);
      }
      cliArgs.push("--model", modelStr);
    }

    if (rawArgs.effort !== undefined && rawArgs.effort !== "") {
      const effortStr = String(rawArgs.effort).trim();
      if (!ALLOWED_EFFORTS.has(effortStr)) {
        throw new Error(`Invalid effort '${effortStr}'. Allowed: low, medium, high, xhigh, max.`);
      }
      cliArgs.push("--effort", effortStr);
    }

    cliArgs.push("-p", safePrompt);

    const { stdout, stderr } = await runAgy(cliArgs);
    const output = stdout || stderr || "(agy returned an empty response)";
    return {
      content: [{ type: "text", text: output }],
    };
  }

  throw new Error(`Unknown tool: ${toolName}`);
}

const rl = readline.createInterface({
  input: process.stdin,
  terminal: false,
});

rl.on("line", async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;

  let msg;
  try {
    msg = JSON.parse(trimmed);
  } catch {
    sendError(null, -32700, "Parse error");
    return;
  }

  // Notifications have no 'id' and must not receive a response.
  if (msg.id === undefined || msg.id === null) {
    return;
  }

  try {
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
  } catch (err) {
    sendError(msg.id, -32603, err.message || "Internal error");
  }
});
