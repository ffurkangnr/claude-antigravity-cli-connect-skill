---
name: agy-cli
description: Seamlessly switch to or delegate tasks to Google Antigravity CLI (agy) models (Gemini, Claude, etc.) in both Claude Chat (via MCP) and Claude Code (via MCP or CLI) with zero context loss and maximum token efficiency.
---

# Antigravity CLI (`agy`) Seamless Model-Switch & Integration Skill

Use this skill whenever the user wants to switch models (e.g., *"switch to Gemini"*, *"Gemini'ye geç"*, *"use agy"*) or run tasks through the local **Google Antigravity CLI (`agy`)**.

Your primary goal is **zero context loss, zero permission friction, and minimal Claude token usage**.

---

## 1. CRITICAL: Headless File & Command Permissions (`accept-edits` + `--sandbox`)

1. **Prefer MCP `ask_agy` whenever available!** `ask_agy` v1.4.0 ALREADY passes `--sandbox --mode accept-edits --settings '{"toolPermission":"proceed-in-sandbox"}' --add-dir <workspace_dir>`, which enables **both** file reading/writing AND safe OS-sandboxed terminal commands in headless mode without any user `settings.json` changes or `--dangerously-skip-permissions`!
2. **NEVER use `--mode auto`!** On standard Antigravity accounts, `--mode auto` is unsupported and silently drops back to `default` mode (which auto-denies file writes in headless mode). Always use **`accept-edits`** for coding/file edits and **`plan`** for read-only Q&A!
3. **Always pass `workspace_dir`:** Pass the active project's exact absolute directory path in `workspace_dir` (e.g. `"C:/videoeditlerim/kurgu-app"`). Only pass `"NONE"` for pure chat with no local files.
4. **Split Large Multi-File Edits:** If a task modifies multiple large files (e.g. 600–1000 lines each), split it into **one file per `ask_agy` call** (Step 1: backend file with `continue_session: false`; Step 2: frontend file with `continue_session: true`) so each turn finishes quickly without timing out!

---

## 2. Smart Mode Selection & Token Saving

- **Do NOT ask *"Should Gemini edit the files or should I edit them?"*:** Use `mode: "plan"` for pure questions/reviews, and `mode: "accept-edits"` when the user asks to add, fix, or modify code/files.
- **Do NOT waste Claude tokens re-reading edited files:** Once Gemini (`agy`) finishes editing files without reporting an error, **do NOT re-read the modified files** just to verify Gemini's work. Only inspect files yourself if `agy` reports an error OR if the user explicitly asks you to check (*"kontrol et"*).

---

## 3. Mandatory Context Continuity (Never Start Blank!)

1. **First Turn Switching to `agy` in a Project (`continue_session: false`):**
   - Pass a thorough `conversation_context` (language, user goal, decisions so far, relevant file names/functions, and recent turns).
2. **Consecutive Turns in the Same Project (`continue_session: true`):**
   - Set `continue_session: true` and `conversation_context: "NONE"` (or pass delta summary if intermediate turns happened in Claude).
3. **Sticky Native Output:**
   - Keep routing subsequent turns to `agy` until the user says *"Claude'a dön"*.
   - Relay `agy`'s output **directly** (prefixed with `**[Gemini]**`) without third-person summarizing.

---

## 4. Direct Terminal CLI Fallback (Only If `ask_agy` MCP Is Unavailable)

- **Windows (PowerShell — pipe via Node or pass exact JSON to `--settings`):**
  Always include `--sandbox --mode accept-edits` and `--settings` with `{"toolPermission":"proceed-in-sandbox"}` plus `--add-dir "<project-root>"` (never `--mode auto` and never `--dangerously-skip-permissions`).
