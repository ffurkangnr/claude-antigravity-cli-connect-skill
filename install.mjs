#!/usr/bin/env node
/**
 * 1-Command Cross-Platform Installer for Claude + Antigravity CLI (agy) Bridge.
 * Sets up:
 * 1. ~/.agy-mcp/server.mjs (persistent MCP server copy)
 * 2. Claude Desktop Chat MCP config (auto-detects Windows Store MSIX, Windows Win32, macOS, and Linux)
 * 3. Claude Code global skill (~/.claude/skills/agy-cli/SKILL.md)
 * 4. Claude Code global instructions (~/.claude/CLAUDE.md bounded section) & MCP registration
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

console.log("=== Claude + Antigravity CLI (agy) Installer ===\n");

// 1. Copy MCP server to ~/.agy-mcp/server.mjs
const targetMcpDir = path.join(home, ".agy-mcp");
const targetServerPath = path.join(targetMcpDir, "server.mjs");
mkdirSync(targetMcpDir, { recursive: true });
copyFileSync(path.join(__dirname, "mcp-server", "agy-mcp-server.mjs"), targetServerPath);
console.log(`[1/4] Installed MCP server -> ${targetServerPath}`);

// 2. Copy SKILL.md to ~/.claude/skills/agy-cli/SKILL.md
const targetSkillDir = path.join(home, ".claude", "skills", "agy-cli");
const targetSkillPath = path.join(targetSkillDir, "SKILL.md");
mkdirSync(targetSkillDir, { recursive: true });
copyFileSync(path.join(__dirname, "skills", "agy-cli", "SKILL.md"), targetSkillPath);
console.log(`[2/4] Installed Claude Code Skill -> ${targetSkillPath}`);

// 3. Update bounded global instructions in ~/.claude/CLAUDE.md
const claudeMdPath = path.join(home, ".claude", "CLAUDE.md");
const START_TAG = "<!-- AGY-CLI-BRIDGE-START -->";
const END_TAG = "<!-- AGY-CLI-BRIDGE-END -->";
const bridgeRulesBlock = `${START_TAG}
# Global Antigravity (\`agy\`) / Gemini Seamless Switch Rules

Whenever the user asks to switch to Gemini / Antigravity (e.g., *"Gemini'ye geç"*, *"Gemini moduna geç"*, *"Gemini ile devam et"*, or \`/agy-cli\`):

1. **Use \`ask_agy\` MCP (\`v1.5.0\`) With \`workspace_dir\`:**
   - ALWAYS pass the active project's exact absolute directory path in \`workspace_dir\` (only pass \`"NONE"\` if there are no local files). File reads, file edits, and developer commands (\`python\`, \`node\`, \`git\`, \`ffmpeg\`, \`pytest\`, \`tsc\`) are already pre-configured in \`ask_agy\`.
   - Use \`mode: "plan"\` for questions/reviews, and \`mode: "accept-edits"\` when the user asks to write, fix, or modify code/files (never ask who should edit files, and never use \`mode: "auto"\`).
2. **Split Large Multi-File Edits:**
   - For complex changes across multiple big files (600+ lines each), split into 1 file per \`ask_agy\` call (\`continue_session: true\` on follow-ups) so each call finishes quickly.
3. **Save Claude Tokens & Maintain Seamless Context:**
   - Pass full \`conversation_context\` on the first switch; keep routing subsequent turns to Gemini until the user asks to return to Claude (*"Claude'a dön"*).
   - Once Gemini completes an edit without errors, do NOT re-read the edited files to verify them unless an error occurred or the user explicitly says *"kontrol et"*. Relay Gemini's output directly (\`**[Gemini]**\`).
${END_TAG}`;

let existingClaudeMd = existsSync(claudeMdPath) ? readFileSync(claudeMdPath, "utf8") : "";
if (existingClaudeMd.includes(START_TAG) && existingClaudeMd.includes(END_TAG)) {
  const startIdx = existingClaudeMd.indexOf(START_TAG);
  const endIdx = existingClaudeMd.indexOf(END_TAG) + END_TAG.length;
  existingClaudeMd =
    existingClaudeMd.slice(0, startIdx) + bridgeRulesBlock + existingClaudeMd.slice(endIdx);
} else {
  existingClaudeMd = existingClaudeMd.trim()
    ? `${existingClaudeMd.trim()}\n\n${bridgeRulesBlock}\n`
    : `${bridgeRulesBlock}\n`;
}
writeFileSync(claudeMdPath, existingClaudeMd, "utf8");
console.log(`[3/4] Updated global Claude rules -> ${claudeMdPath}`);

// 4. Configure Claude Desktop (Chat) & Claude Code MCP
function findClaudeDesktopConfigs() {
  const candidates = [];
  if (isWin) {
    const localAppData = process.env.LOCALAPPDATA || path.join(home, "AppData", "Local");
    const appData = process.env.APPDATA || path.join(home, "AppData", "Roaming");

    // Windows Store / MSIX modern Claude-Data folder
    const claudeDataDir = path.join(localAppData, "Claude-Data");
    if (existsSync(claudeDataDir)) {
      for (const entry of readdirSync(claudeDataDir, { withFileTypes: true })) {
        if (entry.isDirectory() && entry.name.toLowerCase().startsWith("claude_")) {
          candidates.push(path.join(claudeDataDir, entry.name, "claude_desktop_config.json"));
        }
      }
    }

    // Standard Win32 %APPDATA%\Claude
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

const nodeExe = process.execPath;
for (const cfgPath of findClaudeDesktopConfigs()) {
  try {
    mkdirSync(path.dirname(cfgPath), { recursive: true });
    let cfg = {};
    if (existsSync(cfgPath)) {
      const raw = readFileSync(cfgPath, "utf8");
      copyFileSync(cfgPath, `${cfgPath}.bak`);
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
      console.log(`[4/4] Configured Claude Desktop MCP -> ${cfgPath}`);
    } else {
      console.log(`[4/4] Claude Desktop MCP already configured -> ${cfgPath}`);
    }
  } catch (err) {
    console.warn(`Warning: Could not update ${cfgPath}: ${err.message}`);
  }
}

// Register in Claude Code CLI if installed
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

// Quick JSON-RPC smoke test
const testReq =
  '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05"}}\n';
const smoke = spawnSync(nodeExe, [targetServerPath], { input: testReq, encoding: "utf8" });
if (smoke.status === 0 && smoke.stdout.includes('"agy-cli-mcp"')) {
  console.log("\n✅ Installation verified! Fully Quit and reopen Claude Desktop to activate.");
} else {
  console.error("\n⚠️ Self-test warning:", smoke.stderr || smoke.stdout);
}
