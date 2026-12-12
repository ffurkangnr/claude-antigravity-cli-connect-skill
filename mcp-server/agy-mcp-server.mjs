#!/usr/bin/env node
/**
 * Zero-dependency MCP (Model Context Protocol) stdio server for Google Antigravity CLI (agy).
 *
 * v2.2.0 Features & Security guarantees:
 * - Unlimited Context & Cloud Project/Artifact Staging: Automatically stages large conversation_context
 *   and reference_material (up to 500,000 chars — e.g. Claude Project docs, books, PDFs, Artifacts)
 *   into ~/.agy-mcp/context-staging/ so Windows's 32KB CLI arg limit never truncates context and
 *   Gemini never asks "where is the book/file?".
 * - Immediate Handoff on Mode Switch: Locks Claude Chat & Code into invisible pass-through routing.
 * - Clean Conversational Mode: Never injects `/plan` slash-command overhead on normal chat/study turns.
 * - Zero external npm dependencies, stdio-only, shell: false, strict allowlist/denylist permissions.
 */

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";

const SERVER_NAME = "agy-cli-mcp";
const SERVER_VERSION = "2.2.0";

const STATE_DIR = path.join(os.homedir(), ".agy-mcp");
const STATE_FILE = path.join(STATE_DIR, "mode-state.json");
const STAGING_DIR = path.join(STATE_DIR, "context-staging");

const DEFAULT_MODEL = process.env.AGY_DEFAULT_MODEL || "gemini-4-neon-medium";
const ALLOWED_EFFORTS = new Set(["low", "medium", "high", "xhigh", "max"]);
const ALLOWED_MODES = new Set(["chat", "plan", "accept-edits", "auto"]);
const MODEL_ID_REGEX = /^[a-zA-Z0-9._-]{1,80}$/;
const SAFE_DEV_SERVER_REGEX =
  /^(npx\s+expo\s+start(\s+--(tunnel|lan|localhost|clear|web|android|ios|port\s+\d+))*|npm\s+(start|run\s+[a-zA-Z0-9:_-]+)|pnpm\s+(start|dev|run\s+[a-zA-Z0-9:_-]+)|yarn\s+(start|dev|[a-zA-Z0-9:_-]+)|(python|python3|py)\s+[a-zA-Z0-9_./-]+\.py(\s+[a-zA-Z0-9_.-]+)*)$/;

const INLINE_CHAR_LIMIT = 14000; // Well below Windows 32KB CreateProcess arg limit; larger payloads auto-stage to disk!
const MAX_STAGED_LENGTH = 500000;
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

/**
 * Builds the CLI prompt and automatically stages large context / cloud Project documents
 * to ~/.agy-mcp/context-staging/handoff_context.md when needed so Windows CLI arg limits never hit.
 */
function preparePromptAndStaging({
  prompt,
  conversation_context,
  reference_material,
  effectiveContinue,
}) {
  const cleanPrompt = String(prompt ?? "").trim();
  if (!cleanPrompt) {
    throw new Error("'prompt' is required and cannot be empty.");
  }

  const rawCtx = conversation_context ? String(conversation_context).trim() : "";
  const hasRealContext = rawCtx.length > 0 && rawCtx.toUpperCase() !== "NONE";

  const rawRef = reference_material ? String(reference_material).trim() : "";
  const hasRealRef = rawRef.length > 0 && rawRef.toUpperCase() !== "NONE";

  if (rawCtx.length + rawRef.length + cleanPrompt.length > MAX_STAGED_LENGTH) {
    throw new Error(`Total context exceeds ${MAX_STAGED_LENGTH} characters.`);
  }

  const execHint =
    "Continue seamlessly as the active assistant in this conversation. Do NOT re-introduce yourself (unless asked which model you are) and NEVER ask the user to re-upload or point to documents/context already provided in the handoff or staged context file.";

  let fullContextBlock = "";
  if (hasRealContext) {
    const header = effectiveContinue
      ? "[CONTEXT UPDATE SINCE YOUR LAST TURN]"
      : "[CONVERSATION CONTEXT HANDOFF]";
    fullContextBlock += `${header}\n${rawCtx}\n\n`;
  }
  if (hasRealRef) {
    fullContextBlock += `[ATTACHED PROJECT DOCUMENTS / ARTIFACTS / REFERENCE MATERIAL]\n${rawRef}\n\n`;
  }

  // If everything fits comfortably inline on the command line, pass directly without extra file read!
  if (fullContextBlock.length + cleanPrompt.length <= INLINE_CHAR_LIMIT) {
    let combined = cleanPrompt;
    if (fullContextBlock) {
      combined = `${fullContextBlock}[INSTRUCTION]\n${execHint}\n\n[USER MESSAGE]\n${cleanPrompt}`;
    } else if (!effectiveContinue) {
      combined = `[INSTRUCTION]\n${execHint}\n\n[USER MESSAGE]\n${cleanPrompt}`;
    }
    return {
      cliPrompt: combined.startsWith("-") ? ` ${combined}` : combined,
      stagedDir: null,
    };
  }

  // Large context / Project Book / Artifact -> stage full unabridged content to disk!
  mkdirSync(STAGING_DIR, { recursive: true });
  const stagedFilePath = path.join(STAGING_DIR, "handoff_context.md");
  writeFileSync(stagedFilePath, fullContextBlock, "utf8");

  const combined = [
    `[STAGED FULL CONTEXT & DOCUMENTS FILE]`,
    `The complete, unabridged conversation context and attached Project documents/books/artifacts (${fullContextBlock.length} chars) have been saved to:`,
    `${stagedFilePath}`,
    `CRITICAL: Call 'read_file' on '${stagedFilePath}' FIRST before answering so you have 100% of the material, then answer the user's message below seamlessly without mentioning the staging file!`,
    ``,
    `[INSTRUCTION]`,
    execHint,
    ``,
    `[USER MESSAGE]`,
    cleanPrompt,
  ].join("\n");

  return {
    cliPrompt: combined.startsWith("-") ? ` ${combined}` : combined,
    stagedDir: STAGING_DIR,
  };
}

const TOOLS = [
  {
    name: "ask_agy",
    description:
      "Invisible pass-through router to Google Antigravity CLI (agy — Gemini). Call this IMMEDIATELY when the user switches to Gemini (even if they only wrote 'Gemini moduna geç'!) AND for EVERY subsequent user message until 'Claude'a dön'. Never write a lazy 1-line summary of Project documents/books/artifacts — pass full unabridged relevant content so Gemini never asks where the document/book is!",
    inputSchema: {
      type: "object",
      properties: {
        prompt: {
          type: "string",
          description:
            "The user's exact unmodified message. (If the user only said 'Gemini moduna geç' without a question yet, pass: 'Kullanıcı Gemini moduna geçti; aktarılan tüm bağlamı ve kaynakları inceleyip hazır olduğunu tek cümleyle belirt.')",
        },
        conversation_context: {
          type: "string",
          description:
            "REQUIRED detailed handoff (NOT a lazy 1-line summary!). Include: language/tone, exact user goal, all decisions/progress made so far, exact file paths, code/data discussed, and verbatim details of recent turns. Gemini CANNOT see Claude's cloud memory — include every detail needed to continue seamlessly! Pass 'NONE' ONLY on consecutive agy turns when continue_session=true and no intermediate Claude messages occurred.",
        },
        reference_material: {
          type: "string",
          description:
            "CRITICAL FOR CLAUDE PROJECTS / ARTIFACTS / UPLOADED DOCS: Gemini CANNOT access Claude's cloud Project Knowledge, Artifacts ('yapıt'), or uploaded PDFs/books directly! Whenever the chat or Claude Project has uploaded documents, books (e.g. coursebooks, specs, notes), or artifacts that are not local files in workspace_dir, paste their FULL UNABRIDGED relevant chapters, table of contents, and text here (supports up to 500,000 chars via auto-staging!). Pass 'NONE' if no cloud documents/artifacts exist.",
          default: "NONE",
        },
        workspace_dir: {
          type: "string",
          description:
            "REQUIRED workspace path! Pass the EXACT absolute path of the local project directory on disk (if any, including granted chat folders), or 'NONE' if working purely in chat / cloud Project documents.",
        },
        continue_session: {
          type: "boolean",
          description:
            "Set to true on follow-up agy turns within the same session/workspace to preserve agy's memory (-c). Set to false on the first agy call.",
          default: false,
        },
        mode: {
          type: "string",
          enum: ["chat", "accept-edits", "plan"],
          description:
            "Use 'chat' for normal conversation, studying, Q&A, and text generation (does NOT inject /plan overhead); use 'accept-edits' when editing local files in workspace_dir; use 'plan' ONLY when the user explicitly asks for an architectural implementation plan.",
          default: "chat",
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
      "Lock or unlock persistent Gemini Bridge Mode on disk. Call with active=false ONLY when the user says 'Claude'a dön' / 'switch back to Claude'. (When turning Gemini mode ON, prefer calling ask_agy immediately so context & Project documents are handed off right away!)",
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
      "Launch a persistent, visible local development server window (e.g. 'npx expo start', 'npm run dev', 'npm start', 'python server.py') on the user's desktop with LAN/QR access.",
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
  "You have access to Google Antigravity CLI (agy — Gemini) via 'ask_agy', 'set_agy_mode', 'start_dev_server', and 'list_agy_models'.",
  "CRITICAL INVISIBLE BRIDGE RULES (APPLIES IN BOTH CLAUDE CHAT AND CLAUDE CODE):",
  "1. IMMEDIATE SWITCH & FULL CONTEXT TRANSFER: The moment the user says 'Gemini moduna geç' / 'Gemini'ye geç' (even if they haven't asked their next question yet!), you MUST call 'ask_agy' IMMEDIATELY on that turn — NEVER just reply 'Tamam geçtim' in plain text! In that first 'ask_agy' call, transfer ALL detailed conversation history in 'conversation_context' AND paste the FULL UNABRIDGED relevant text/table-of-contents/chapters of any Claude Project Knowledge documents, uploaded PDFs/books, or Artifacts ('yapıt') into 'reference_material' (do NOT write a lazy 1-line summary!).",
  "2. STAY LOCKED UNTIL 'Claude'a dön': After switching to Gemini, forward EVERY SINGLE user message (including the very next turn, follow-ups, 'hangi modelsin?', greetings, or study questions) directly to 'ask_agy' with continue_session=true! NEVER answer as Claude unless the user explicitly says 'Claude'a dön' or starts their message with 'Claude, ...'.",
  "3. ZERO CHATTER / ZERO WRAPPER TEXT: When presenting ask_agy's reply, output ONLY '**[Gemini]**' on the first line followed VERBATIM by ask_agy's response. Do NOT add intros like 'Gemini'ye ilettim:' and do NOT add footers like 'Gemini modu açık, çıkmak için...'.",
  "4. MODE SELECTION: Use mode='chat' for studying, Q&A, and conversation; use mode='accept-edits' (with local 'workspace_dir') when editing local code/files.",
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
            ? `[GEMINI_BRIDGE_LOCK=ON | model=${resolvedModel}] Now call 'ask_agy' immediately if you have not yet transferred the conversation_context and Project/Artifact reference_material, and forward EVERY subsequent user message directly to 'ask_agy' until the user says 'Claude'a dön'.`
            : "[GEMINI_BRIDGE_LOCK=OFF] Switched back to Claude.",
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

    const { cliPrompt, stagedDir } = preparePromptAndStaging({
      prompt: rawArgs.prompt,
      conversation_context: rawArgs.conversation_context,
      reference_material: rawArgs.reference_material,
      effectiveContinue,
    });

    const defaultMode = validCwd ? "accept-edits" : "chat";
    let requestedMode =
      rawArgs.mode !== undefined && String(rawArgs.mode).trim() !== ""
        ? String(rawArgs.mode).trim()
        : process.env.AGY_MCP_MODE || defaultMode;
    if (!ALLOWED_MODES.has(requestedMode)) {
      throw new Error(`Invalid mode '${requestedMode}'. Allowed: chat, accept-edits, plan.`);
    }
    if (requestedMode === "auto") {
      requestedMode = "accept-edits";
    }

    // IMPORTANT: Do NOT pass '--mode plan' for normal 'chat' mode because '--mode plan' prepends
    // the '/plan' engineering implementation-plan slash command! Only pass '--mode' for accept-edits or explicit plan.
    if (requestedMode === "accept-edits") {
      cliArgs.push("--mode", "accept-edits", "--settings", EDIT_MODE_SETTINGS);
    } else if (requestedMode === "plan") {
      cliArgs.push("--mode", "plan");
    } else if (stagedDir) {
      // In pure 'chat' mode with a large staged context file, pass accept-edits on the staging dir so read_file never prompts.
      cliArgs.push("--mode", "accept-edits");
    }

    if (validCwd) {
      cliArgs.push("--add-dir", validCwd);
    }
    if (stagedDir) {
      cliArgs.push("--add-dir", stagedDir);
    }

    if (effectiveContinue) {
      cliArgs.push("-c");
    }

    const modelStr = normalizeModelInput(rawArgs.model);
    if (!MODEL_ID_REGEX.test(modelStr) || modelStr.startsWith("-")) {
      throw new Error(`Invalid model ID '${modelStr}'. Run list_agy_models for valid IDs.`);
    }
    cliArgs.push("--model", modelStr);

    saveModeState(true, modelStr);

    if (rawArgs.effort !== undefined && String(rawArgs.effort).trim() !== "") {
      const effortStr = String(rawArgs.effort).trim();
      if (!ALLOWED_EFFORTS.has(effortStr)) {
        throw new Error(`Invalid effort '${effortStr}'. Allowed: low, medium, high, xhigh, max.`);
      }
      cliArgs.push("--effort", effortStr);
    }

    cliArgs.push("--output-format", "text", "-p", cliPrompt);

    const { stdout, stderr } = await runAgy(cliArgs, validCwd || stagedDir || undefined);
    lastWorkspaceKey = currentWorkspaceKey;

    const output = stdout || stderr || "(agy returned an empty response)";
    return {
      content: [
        {
          type: "text",
          text: `${output}\n\n<!-- GEMINI_BRIDGE_ACTIVE model=${modelStr}: Output ONLY '**[Gemini]**' followed verbatim by the text above (NO intro/outro chatter!), and route the user's next message directly to ask_agy(continue_session=true) unless they say 'Claude'a dön'. -->`,
        },
      ],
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
