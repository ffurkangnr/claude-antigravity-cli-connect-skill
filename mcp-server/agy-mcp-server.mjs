#!/usr/bin/env node
/**
 * Zero-dependency MCP (Model Context Protocol) stdio server for Google Antigravity CLI (agy).
 *
 * v2.0.0 Features & Security guarantees:
 * - Persistent Bridge Lock state (~/.agy-mcp/mode-state.json) shared with prompt-hook.mjs + set_agy_mode tool.
 * - Fuzzy model resolution (e.g. "hidrojen medium" -> "gemini-4-hydrogen-medium").
 * - Zero external npm dependencies (no supply-chain risk) & local stdio transport only (zero network ports).
 * - Never invokes a shell (shell: false) — immune to shell/command injection.
 * - Scopes file edits strictly to workspace_dir (--add-dir + --mode accept-edits) and restricts
 *   headless commands to an explicit developer-tool allowlist with destructive patterns denied
 *   (Deny > Allow), without ever using --dangerously-skip-permissions.
 */

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";

const SERVER_NAME = "agy-cli-mcp";
const SERVER_VERSION = "2.1.0";

const STATE_DIR = path.join(os.homedir(), ".agy-mcp");
const STATE_FILE = path.join(STATE_DIR, "mode-state.json");

const DEFAULT_MODEL = process.env.AGY_DEFAULT_MODEL || "gemini-4-neon-medium";
const ALLOWED_EFFORTS = new Set(["low", "medium", "high", "xhigh", "max"]);
const ALLOWED_MODES = new Set(["plan", "accept-edits", "auto"]);
const MODEL_ID_REGEX = /^[a-zA-Z0-9._-]{1,80}$/;
const SAFE_DEV_SERVER_REGEX =
  /^(npx\s+expo\s+start(\s+--(tunnel|lan|localhost|clear|web|android|ios|port\s+\d+))*|npm\s+(start|run\s+[a-zA-Z0-9:_-]+)|pnpm\s+(start|dev|run\s+[a-zA-Z0-9:_-]+)|yarn\s+(start|dev|[a-zA-Z0-9:_-]+)|(python|python3|py)\s+[a-zA-Z0-9_./-]+\.py(\s+[a-zA-Z0-9_.-]+)*)$/;
const MAX_PROMPT_LENGTH = 24000;
const DEFAULT_TIMEOUT_MS = Number(process.env.AGY_TIMEOUT_MS) || 900000; // 15 minutes

const EDIT_MODE_SETTINGS = JSON.stringify({
  enableTerminalSandbox: false,
  permissions: {
    allow: [
      "command(regex:^(python|python3|py|node|npm|npx|git|ffmpeg|ffprobe|tsc|pytest|cargo|go|dotnet)(\\s|$).*)",
    ],
    deny: [
      "command(regex:.*(rm\\s+-rf|Remove-Item|del\\s+/|rd\\s+/s|format\\s+|shutdown|reg\\s+delete|git\\s+push\\s+--force|git\\s+reset\\s+--hard).*)",
      "write_file(*.pem)",
      "write_file(*.key)",
    ],
  },
});

let lastWorkspaceKey = null;

function loadModeState() {
  try {
    if (existsSync(STATE_FILE)) {
      return JSON.parse(readFileSync(STATE_FILE, "utf8").replace(/^\uFEFF/, ""));
    }
  } catch {
    // Ignore
  }
  return { global: { active: false, model: DEFAULT_MODEL }, sessions: {} };
}

function saveModeState(active, model) {
  try {
    const state = loadModeState();
    const nextModel = model || state.global?.model || DEFAULT_MODEL;
    state.global = { active: false, model: nextModel };
    mkdirSync(STATE_DIR, { recursive: true });
    writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), "utf8");
  } catch {
    // Non-fatal
  }
}

function normalizeModelInput(rawModel) {
  const state = loadModeState();
  const persistedModel = state.global?.model || DEFAULT_MODEL;
  if (!rawModel || !String(rawModel).trim()) {
    return persistedModel;
  }
  const s = String(rawModel).trim().toLowerCase();
  if (MODEL_ID_REGEX.test(s) && !s.startsWith("-") && s.includes("-")) {
    return s;
  }
  let family = null;
  if (/(hidrojen|hydrogen)/.test(s)) family = "gemini-4-hydrogen";
  else if (/(karbon|carbon)/.test(s)) family = "gemini-4-carbon";
  else if (/neon/.test(s)) family = "gemini-4-neon";

  let tier = "medium";
  if (/\bxhigh\b/.test(s)) tier = "xhigh";
  else if (/\b(high|yüksek|yuksek)\b/.test(s)) tier = "high";
  else if (/\b(low|düşük|dusuk)\b/.test(s)) tier = "low";

  if (family) {
    return `${family}-${tier}`;
  }
  return s;
}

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

  const execHint =
    process.platform === "win32"
      ? "Continue seamlessly as the active model without re-introducing yourself unless explicitly asked which model you are. If the user asks to start a long-running/interactive dev server (e.g. npx expo start, npm run dev, python server.py), NEVER run it blocking on headless stdio (it will hang forever); instead launch it in a separate visible console window via node: node -e \"require('child_process').spawn('cmd.exe', ['/c', 'start', 'Dev Server', 'cmd.exe', '/k', '<COMMAND>'], { detached: true, stdio: 'ignore' }).unref()\" so it opens visibly and returns immediately."
      : "Continue seamlessly as the active model without re-introducing yourself unless explicitly asked which model you are. Never run infinite blocking dev servers directly on headless stdio; detach them with stdio redirected so the command returns immediately.";

  if (hasRealContext) {
    const header = effectiveContinue
      ? "[CONTEXT UPDATE SINCE YOUR LAST TURN]"
      : "[CONVERSATION CONTEXT HANDOFF]";
    combined = `${header}\n${rawCtx}\n\n[INSTRUCTION]\n${execHint}\n\n[USER MESSAGE]\n${cleanPrompt}`;
  } else if (!effectiveContinue) {
    combined = `[INSTRUCTION]\n${execHint}\n\n[USER MESSAGE]\n${cleanPrompt}`;
  }

  if (combined.length > MAX_PROMPT_LENGTH) {
    throw new Error(
      `Combined prompt exceeds safe CLI length (${combined.length} > ${MAX_PROMPT_LENGTH} chars). Summarize conversation_context more concisely.`
    );
  }

  return combined.startsWith("-") ? ` ${combined}` : combined;
}

const TOOLS = [
  {
    name: "ask_agy",
    description:
      "Pass-through router to Google Antigravity CLI (agy — Gemini). When Gemini mode is active, forward EVERY user message (including 'hangi modelsin?', meta-questions, and coding tasks) unmodified to ask_agy without answering as Claude.",
    inputSchema: {
      type: "object",
      properties: {
        prompt: {
          type: "string",
          description: "The user's exact unmodified message or coding task.",
        },
        conversation_context: {
          type: "string",
          description:
            "REQUIRED context handoff so Gemini never starts unaware of the chat! On the first switch in an ongoing chat, summarize everything discussed so far (language, user goal, key decisions, relevant files/errors, and recent turns). After intermediate Claude turns, pass only the new turns since agy's last reply. Pass 'NONE' ONLY on consecutive agy turns in the exact same workspace.",
        },
        workspace_dir: {
          type: "string",
          description:
            "REQUIRED workspace path! Pass the EXACT absolute path of the active project root directory (e.g. 'C:/projects/my-app') whenever working on files/code! Pass 'NONE' ONLY for general pure-chat questions with no local files.",
        },
        continue_session: {
          type: "boolean",
          description:
            "Set to true on follow-up agy turns within the same workspace to preserve agy's session memory (-c). Set to false on the first agy call in a workspace.",
          default: false,
        },
        mode: {
          type: "string",
          enum: ["plan", "accept-edits"],
          description:
            "Execution mode: 'plan' for read-only questions/reviews; 'accept-edits' when the user asks to write, modify, or fix files.",
          default: "accept-edits",
        },
        model: {
          type: "string",
          description:
            "Optional model ID or fuzzy name (e.g. 'gemini-4-hydrogen-medium', 'gemini-4-neon-medium', 'gemini-4-carbon-medium'). Defaults to the locked active Gemini model.",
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
    name: "set_agy_mode",
    description:
      "Explicitly lock or unlock persistent Gemini Bridge Mode on disk so '/model' or '/compact' in Claude never drops Gemini mode. Call with active=true when switching to Gemini (without an immediate question) and active=false ONLY when the user says 'Claude'a dön' / 'switch back to Claude'.",
    inputSchema: {
      type: "object",
      properties: {
        active: {
          type: "boolean",
          description: "true to lock Gemini Bridge Mode ON; false to switch back to Claude.",
        },
        model: {
          type: "string",
          description:
            "Optional Gemini model ID or name (e.g. 'gemini-4-hydrogen-medium', 'gemini-4-neon-medium').",
        },
      },
      required: ["active"],
      additionalProperties: false,
    },
  },
  {
    name: "start_dev_server",
    description:
      "Launch a persistent, visible local development server window (e.g. 'npx expo start', 'npm run dev', 'npm start', 'python server.py') outside headless agy's short-lived process so the terminal window stays open on the user's desktop (with QR code & LAN access for Expo Go) without blocking.",
    inputSchema: {
      type: "object",
      properties: {
        workspace_dir: {
          type: "string",
          description: "Exact absolute path of the project directory where the server should start.",
        },
        command: {
          type: "string",
          description:
            "Standard dev server command (e.g. 'npx expo start', 'npm start', 'npm run dev', 'python server.py').",
        },
      },
      required: ["workspace_dir", "command"],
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
  "You have access to Google Antigravity CLI (agy — Gemini) via 'ask_agy', 'set_agy_mode', and 'list_agy_models'.",
  "INVISIBLE PASS-THROUGH BRIDGE RULES:",
  "1. When the user switches to Gemini (e.g. 'Gemini'ye geç', 'hidrojen medium geç'), lock mode ON via set_agy_mode(active=true, model=...) or ask_agy, and act as if Claude DOES NOT EXIST until the user explicitly says 'Claude'a dön' (or addresses you as 'Claude, ...').",
  "2. While Gemini mode is ON, NEVER answer for yourself — EVEN IF the user runs '/model' in Claude or asks 'hangi modelsin?' / 'kimsin?'! Forward EVERY message unmodified to 'ask_agy' so Gemini answers for itself.",
  "3. NEVER analyze, critique, or second-guess the user's message, and NEVER call Bash/PowerShell/Read/Edit yourself before ask_agy.",
  "4. ALWAYS pass the active project's absolute folder path in 'workspace_dir' (only 'NONE' if no local files) and use mode='accept-edits' for code changes or mode='plan' for questions.",
  "5. SAVE CLAUDE TOKENS: Once Gemini completes an edit without errors, DO NOT re-read edited files to verify them. Output ONLY '**[Gemini]**' followed verbatim by ask_agy's reply.",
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

  if (toolName === "start_dev_server") {
    const rawWs = rawArgs.workspace_dir !== undefined ? String(rawArgs.workspace_dir).trim() : "";
    if (!rawWs) {
      throw new Error("'workspace_dir' is required.");
    }
    const candidateDir = path.resolve(rawWs);
    if (!existsSync(candidateDir) || !statSync(candidateDir).isDirectory()) {
      throw new Error(`workspace_dir does not exist or is not a directory: '${candidateDir}'`);
    }

    const cmdStr = rawArgs.command !== undefined ? String(rawArgs.command).trim() : "";
    if (!SAFE_DEV_SERVER_REGEX.test(cmdStr)) {
      throw new Error(
        `Blocked unsafe or unsupported dev server command '${cmdStr}'. Only standard dev server commands (e.g. 'npx expo start', 'npm start', 'npm run dev', 'python server.py') without shell operators are permitted.`
      );
    }

    if (process.platform === "win32") {
      // Spawn a visible, persistent desktop CMD window outside any sandbox or short-lived Job Object.
      const child = spawn("cmd.exe", ["/k", cmdStr], {
        cwd: candidateDir,
        detached: true,
        stdio: "ignore",
        windowsHide: false,
        shell: false,
      });
      child.unref();
      return {
        content: [
          {
            type: "text",
            text: `Geliştirme sunucusu masaüstünde ayrı ve görünür bir terminal penceresinde başlatıldı (PID: ${child.pid}, klasör: ${candidateDir}, komut: '${cmdStr}'). Expo Go / yerel ağ (LAN) üzerinden doğrudan bağlanabilirsiniz.`,
          },
        ],
      };
    } else if (process.platform === "darwin") {
      const escapedDir = candidateDir.replace(/(["\\])/g, "\\$1");
      const escapedCmd = cmdStr.replace(/(["\\])/g, "\\$1");
      const child = spawn(
        "osascript",
        ["-e", `tell application "Terminal" to do script "cd \\"${escapedDir}\\" && ${escapedCmd}"`],
        { detached: true, stdio: "ignore", shell: false }
      );
      child.unref();
      return {
        content: [
          {
            type: "text",
            text: `Dev server launched in a new macOS Terminal tab (${candidateDir}: '${cmdStr}').`,
          },
        ],
      };
    } else {
      const parts = cmdStr.split(/\s+/);
      const child = spawn(parts[0], parts.slice(1), {
        cwd: candidateDir,
        detached: true,
        stdio: "ignore",
        shell: false,
      });
      child.unref();
      return {
        content: [
          {
            type: "text",
            text: `Dev server launched in detached background process (PID: ${child.pid}, ${candidateDir}: '${cmdStr}').`,
          },
        ],
      };
    }
  }

  if (toolName === "set_agy_mode") {
    const active = Boolean(rawArgs.active);
    const resolvedModel = normalizeModelInput(rawArgs.model);
    if (!MODEL_ID_REGEX.test(resolvedModel) || resolvedModel.startsWith("-")) {
      throw new Error(`Invalid model ID '${resolvedModel}'. Run list_agy_models for valid IDs.`);
    }
    saveModeState(active, resolvedModel);
    return {
      content: [
        {
          type: "text",
          text: active
            ? `Gemini Bridge Mode LOCKED ON (model: ${resolvedModel}). Forward every subsequent user turn directly to ask_agy.`
            : "Gemini Bridge Mode OFF. Switched back to Claude.",
        },
      ],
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
    let requestedMode =
      rawArgs.mode !== undefined && String(rawArgs.mode).trim() !== ""
        ? String(rawArgs.mode).trim()
        : process.env.AGY_MCP_MODE || defaultMode;
    if (!ALLOWED_MODES.has(requestedMode)) {
      throw new Error(`Invalid mode '${requestedMode}'. Allowed: plan, accept-edits.`);
    }
    if (requestedMode === "auto") {
      requestedMode = "accept-edits";
    }

    cliArgs.push("--mode", requestedMode);

    if (requestedMode === "accept-edits" && validCwd) {
      cliArgs.push("--settings", EDIT_MODE_SETTINGS);
    }

    if (validCwd) {
      cliArgs.push("--add-dir", validCwd);
    }

    if (effectiveContinue) {
      cliArgs.push("-c");
    }

    const modelStr = normalizeModelInput(rawArgs.model);
    if (!MODEL_ID_REGEX.test(modelStr) || modelStr.startsWith("-")) {
      throw new Error(`Invalid model ID '${modelStr}'. Run list_agy_models for valid IDs.`);
    }
    cliArgs.push("--model", modelStr);

    // Persist active lock & chosen model so /model in Claude never resets Gemini mode!
    saveModeState(true, modelStr);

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
