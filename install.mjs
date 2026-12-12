#!/usr/bin/env node
/**
 * 1-Command Cross-Platform Installer (v2.0.0) for Claude + Antigravity CLI (agy) Bridge.
 * Sets up:
 * 1. ~/.agy-mcp/server.mjs & ~/.agy-mcp/prompt-hook.mjs
 * 2. ~/.claude/settings.json UserPromptSubmit hook + MCP tool allowlist (unbreakable mode lock!)
 * 3. Claude Desktop Chat MCP config (auto-detects Windows Store MSIX, Windows Win32, macOS, and Linux)
 * 4. Claude Code global skill (~/.claude/skills/agy-cli/SKILL.md) & ~/.claude/CLAUDE.md rules
 */

import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const home = os.homedir();
const isWin = process.platform === "win32";
const nodeExe = process.execPath;

console.log("=== Claude + Antigravity CLI (agy) Bridge v2.0.0 Installer ===\n");

// 1. Copy MCP server & prompt hook to ~/.agy-mcp/
const targetMcpDir = path.join(home, ".agy-mcp");
const targetServerPath = path.join(targetMcpDir, "server.mjs");
const targetHookPath = path.join(targetMcpDir, "prompt-hook.mjs");
const targetPreToolHookPath = path.join(targetMcpDir, "pre-tool-hook.mjs");
mkdirSync(targetMcpDir, { recursive: true });
copyFileSync(path.join(__dirname, "mcp-server", "agy-mcp-server.mjs"), targetServerPath);
copyFileSync(path.join(__dirname, "mcp-server", "prompt-hook.mjs"), targetHookPath);
copyFileSync(path.join(__dirname, "mcp-server", "pre-tool-hook.mjs"), targetPreToolHookPath);
console.log(`[1/5] Installed MCP server & mode-lock hooks -> ${targetMcpDir}`);

// 2. Copy SKILL.md to ~/.claude/skills/agy-cli/SKILL.md
const targetSkillDir = path.join(home, ".claude", "skills", "agy-cli");
const targetSkillPath = path.join(targetSkillDir, "SKILL.md");
mkdirSync(targetSkillDir, { recursive: true });
copyFileSync(path.join(__dirname, "skills", "agy-cli", "SKILL.md"), targetSkillPath);
console.log(`[2/5] Installed Claude Code Skill -> ${targetSkillPath}`);

// 3. Configure ~/.claude/settings.json (UserPromptSubmit hook + MCP permissions allowlist)
const claudeSettingsPath = path.join(home, ".claude", "settings.json");
try {
  mkdirSync(path.dirname(claudeSettingsPath), { recursive: true });
  let settings = {};
  if (existsSync(claudeSettingsPath)) {
    const raw = readFileSync(claudeSettingsPath, "utf8");
    copyFileSync(claudeSettingsPath, `${claudeSettingsPath}.bak`);
    settings = raw.trim() ? JSON.parse(raw) : {};
  }

  // Ensure MCP tools are pre-allowed globally so Claude never hesitates or prompts
  settings.permissions = settings.permissions || {};
  settings.permissions.allow = Array.isArray(settings.permissions.allow)
    ? settings.permissions.allow
    : [];
  for (const rule of ["mcp__antigravity-agy__*", "mcp__antigravity-gemini__*"]) {
    if (!settings.permissions.allow.includes(rule)) {
      settings.permissions.allow.push(rule);
    }
  }

  // Register UserPromptSubmit & PreToolUse hooks idempotently
  settings.hooks = settings.hooks || {};
  const existingPromptHooks = Array.isArray(settings.hooks.UserPromptSubmit)
    ? settings.hooks.UserPromptSubmit
    : [];
  const filteredHooks = existingPromptHooks.filter(
    (entry) => !JSON.stringify(entry).includes("prompt-hook.mjs")
  );
  filteredHooks.push({
    matcher: "",
    hooks: [{ type: "command", command: `"${nodeExe}" "${targetHookPath}"` }],
  });
  settings.hooks.UserPromptSubmit = filteredHooks;

  const existingPreToolHooks = Array.isArray(settings.hooks.PreToolUse)
    ? settings.hooks.PreToolUse
    : [];
  const filteredPreTool = existingPreToolHooks.filter(
    (entry) => !JSON.stringify(entry).includes("pre-tool-hook.mjs")
  );
  filteredPreTool.push({
    matcher: "",
    hooks: [{ type: "command", command: `"${nodeExe}" "${targetPreToolHookPath}"` }],
  });
  settings.hooks.PreToolUse = filteredPreTool;

  writeFileSync(claudeSettingsPath, JSON.stringify(settings, null, 2), "utf8");
  console.log(`[3/5] Configured UserPromptSubmit & PreToolUse mode-lock hooks -> ${claudeSettingsPath}`);
} catch (err) {
  console.warn(`Warning: Could not update ${claudeSettingsPath}: ${err.message}`);
}

// 4. Update bounded global instructions in ~/.claude/CLAUDE.md
const claudeMdPath = path.join(home, ".claude", "CLAUDE.md");
const START_TAG = "<!-- AGY-CLI-BRIDGE-START -->";
const END_TAG = "<!-- AGY-CLI-BRIDGE-END -->";
const bridgeRulesBlock = `${START_TAG}
# Global Antigravity (\`agy\`) / Gemini Invisible Pass-Through Bridge Rules (v2.0.0)

1. **Invisible Pass-Through Lock (Never Drop Out of Gemini Mode):**
   - When the user switches to Gemini (e.g., *"Gemini'ye geç"*, *"gemini hidrojen medium geç"*, \`/agy-cli\`), call \`set_agy_mode(active=true, model=...)\` (or \`ask_agy\` directly) and act as if **Claude does NOT exist** until the user explicitly says *"Claude'a dön"* (or starts a message with *"Claude, ..."*).
   - Even after \`/model\` or \`/compact\`, and **EVEN IF the user asks *"hangi modelsin?"* / *"kimsin?"***, DO NOT answer as Claude! Forward EVERY user message unmodified to \`ask_agy\` so Gemini answers for itself.
   - NEVER analyze, critique, or second-guess the user's message, and NEVER call \`Bash\`/\`PowerShell\`/\`Read\`/\`Edit\` yourself first while Gemini mode is ON.
2. **Workspace & Smart Mode Selection:**
   - ALWAYS pass the active project's exact absolute directory path in \`workspace_dir\` (only \`"NONE"\` if no local files).
   - Use \`mode: "plan"\` for questions/reviews, and \`mode: "accept-edits"\` when the user asks for code/file edits (never ask who should edit files, and never use \`mode: "auto"\`).
3. **Save Claude Tokens:**
   - For large changes across multiple 600+ line files, split into 1 file per \`ask_agy\` call (\`continue_session: true\` on follow-ups).
   - Once Gemini completes an edit without errors, DO NOT re-read the edited files to verify them unless an error occurred or the user explicitly says *"kontrol et"*. Output ONLY \`**[Gemini]**\` followed verbatim by \`ask_agy\`'s reply.
${END_TAG}`;

let existingClaudeMd = existsSync(claudeMdPath) ? readFileSync(claudeMdPath, "utf8") : "";
if (existingClaudeMd.includes(START_TAG) && existingClaudeMd.includes(END_TAG)) {
  const startIdx = existingClaudeMd.indexOf(START_TAG);
  const endIdx = existingClaudeMd.indexOf(END_TAG) + END_TAG.length;
  existingClaudeMd =
    existingClaudeMd.slice(0, startIdx) + bridgeRulesBlock + existingClaudeMd.slice(endIdx);
} else {
  // Replace old untagged file if it was purely our previous header, otherwise append cleanly
  if (existingClaudeMd.startsWith("# Global Antigravity (`agy`)")) {
    existingClaudeMd = `${bridgeRulesBlock}\n`;
  } else {
    existingClaudeMd = existingClaudeMd.trim()
      ? `${existingClaudeMd.trim()}\n\n${bridgeRulesBlock}\n`
      : `${bridgeRulesBlock}\n`;
  }
}
writeFileSync(claudeMdPath, existingClaudeMd, "utf8");
console.log(`[4/5] Updated global Claude rules -> ${claudeMdPath}`);

// 5. Configure Claude Desktop (Chat) & Claude Code MCP
function findClaudeDesktopConfigs() {
  const candidates = [];
  if (isWin) {
    const localAppData = process.env.LOCALAPPDATA || path.join(home, "AppData", "Local");
    const appData = process.env.APPDATA || path.join(home, "AppData", "Roaming");

    const claudeDataDir = path.join(localAppData, "Claude-Data");
    if (existsSync(claudeDataDir)) {
      for (const entry of readdirSync(claudeDataDir, { withFileTypes: true })) {
        if (entry.isDirectory() && entry.name.toLowerCase().startsWith("claude_")) {
          candidates.push(path.join(claudeDataDir, entry.name, "claude_desktop_config.json"));
        }
      }
    }

    const win32Dir = path.join(appData, "Claude");
    if (existsSync(win32Dir) || candidates.length === 0) {
      candidates.push(path.join(win32Dir, "claude_desktop_config.json"));
    }
  } else if (process.platform === "darwin") {
    candidates.push(
      path.join(home, "Library", "Application Support", "Claude", "claude_desktop_config.json")
    );
  } else {
    candidates.push(path.join(home, ".config", "Claude", "claude_desktop_config.json"));
  }
  return candidates;
}

for (const cfgPath of findClaudeDesktopConfigs()) {
  try {
    mkdirSync(path.dirname(cfgPath), { recursive: true });
    let cfg = {};
    if (existsSync(cfgPath)) {
      const raw = readFileSync(cfgPath, "utf8");
      cfg = raw.trim() ? JSON.parse(raw) : {};
    }
    cfg.mcpServers = cfg.mcpServers && typeof cfg.mcpServers === "object" ? cfg.mcpServers : {};
    const serverKey = cfg.mcpServers["antigravity-gemini"]
      ? "antigravity-gemini"
      : "antigravity-agy";
    const cur = cfg.mcpServers[serverKey];
    if (!cur || cur.command !== nodeExe || !Array.isArray(cur.args) || cur.args[0] !== targetServerPath) {
      if (existsSync(cfgPath)) {
        copyFileSync(cfgPath, `${cfgPath}.bak`);
      }
      cfg.mcpServers[serverKey] = {
        command: nodeExe,
        args: [targetServerPath],
      };
      writeFileSync(cfgPath, JSON.stringify(cfg, null, 2), "utf8");
      console.log(`[5/5] Configured Claude Desktop MCP -> ${cfgPath}`);
    } else {
      console.log(`[5/5] Claude Desktop MCP already configured -> ${cfgPath}`);
    }
  } catch (err) {
    console.warn(`Warning: Could not update ${cfgPath}: ${err.message}`);
  }
}

const claudeCli = isWin ? "claude.cmd" : "claude";
try {
  spawnSync(claudeCli, ["mcp", "remove", "-s", "user", "antigravity-agy"], { stdio: "ignore" });
  const addRes = spawnSync(
    claudeCli,
    ["mcp", "add", "-s", "user", "antigravity-agy", "--", nodeExe, targetServerPath],
    { stdio: "ignore" }
  );
  if (addRes.status === 0) {
    console.log("      Registered MCP server in Claude Code user config.");
  }
} catch {
  // Claude Code CLI optional
}

const testReq =
  '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05"}}\n';
const smoke = spawnSync(nodeExe, [targetServerPath], { input: testReq, encoding: "utf8" });
if (smoke.status === 0 && smoke.stdout.includes('"agy-cli-mcp"')) {
  console.log("\n✅ Bridge v2.1.0 verified! Fully Quit (File -> Exit) and reopen Claude Desktop to activate.");
} else {
  console.error("\n⚠️ Self-test warning:", smoke.stderr || smoke.stdout);
}
