---
name: agy-cli
description: Seamlessly switch to or delegate tasks to Google Antigravity CLI (agy) models (Gemini, Claude, etc.) in both Claude Chat (via MCP) and Claude Code (via MCP or CLI) with zero context loss and maximum token efficiency.
---

# Antigravity CLI (`agy`) Seamless Model-Switch & Integration Skill

Use this skill whenever the user wants to switch models (e.g., *"switch to Gemini"*, *"Gemini'ye geç"*, *"use agy"*) or run tasks through the local **Google Antigravity CLI (`agy`)**.

Your primary goal is **zero context loss, zero permission friction, and minimal Claude token usage**.

---

## 1. CRITICAL: Workspace Directory Permission Fix (Avoid Headless `ReadFile` Denials!)

In headless (`-p`) mode, `agy` **auto-denies `ReadFile` and `EditFile` on any file outside its initialized workspace directory** (or if `-c` resumes an older `agy` conversation that was created without the project folder!).
**You NEVER need `--dangerously-skip-permissions` if you scope the workspace properly:**

- **When calling MCP `ask_agy`:**
  - ALWAYS pass the active project's **exact absolute root path** in **`workspace_dir`** (e.g., `"C:/Users/.../my-project"`). Pass `"NONE"` ONLY when there are no local project files.
  - On the **very first `agy` call inside a project folder**, set **`continue_session: false`** (do NOT pass `-c` onto a previous unrelated chat session that lacked this workspace!). Use `continue_session: true` on subsequent turns inside that same project.
- **When calling `agy` directly in terminal:**
  - ALWAYS `cd` into the project root AND pass **`--add-dir "<absolute-project-root>"`** AND omit `-c` on the first turn in that project!

---

## 2. Smart Mode Selection (No Unnecessary Permission Questions!)

Choose `mode` (`--mode`) **automatically** from the user's intent — do NOT stop to ask *"Should Gemini edit the files or should I edit them?"*:

- **Questions / Explanations / Architecture Review / Chatting:**
  - Use **`plan`** (`--mode plan`, read-only).
- **Coding / Adding Features / Fixing Bugs / File Edits:**
  - Automatically use **`accept-edits`** (`--mode accept-edits`, or `auto` if safe build/test commands are also needed) with the project's `workspace_dir` / `--add-dir`, letting **Gemini (`agy`) read and edit the files directly**!

---

## 3. Save Claude Tokens (No Redundant Post-Edit Verification!)

- Once Gemini (`agy`) finishes editing files without reporting an error, **DO NOT re-read the modified files or run extra diff/file-inspection tools just to verify Gemini's edits**. Re-reading large files burns the user's Claude tokens!
- Only inspect or verify files yourself if **`agy` reports an error** OR if the **user explicitly asks you to check/review** (e.g., *"kontrol et"*).

---

## 4. Mandatory Context Continuity (Never Start Blank!)

Never pass only the user's latest message to `agy` when prior conversation exists in Claude:

1. **First Turn Switching to `agy` in a Chat / Project (`continue_session: false`):**
   - Pass a full `conversation_context` (language, user goal, decisions so far, exact relative file paths/errors discussed, and recent turns).
2. **Consecutive Turns in the Same Project (`continue_session: true`):**
   - Set `continue_session: true` (`-c`) and `conversation_context: "NONE"` (keep the same `model`).
3. **Returning to `agy` After Intermediate Claude Turns (`continue_session: true`):**
   - Set `continue_session: true` AND summarize the intermediate Claude turns in `conversation_context`.
4. **Sticky Native Output:**
   - Keep routing subsequent turns to `agy` until the user says *"Claude'a dön"*.
   - Relay `agy`'s output **directly** (prefixed with `**[Gemini]**`) without third-person summarizing.

---

## 5. Safe Multiline Terminal Execution (Fallback Without MCP)

- **Windows (PowerShell):**
  ```powershell
  $agy = if (Get-Command agy -ErrorAction SilentlyContinue) { "agy" } else { "$env:LOCALAPPDATA\agy\bin\agy.exe" }
  $ws = (Get-Location).Path
  $prompt = @'
  <put full handoff + user message here>
  '@
  & $agy --mode accept-edits --add-dir $ws --model gemini-4-neon-medium --output-format text -p $prompt
  ```

---

## 6. Safety Rules

- Never pass `--dangerously-skip-permissions` unless explicitly requested by the user.
- Never read, print, or commit credential files from `~/.gemini` or `~/.claude`.
