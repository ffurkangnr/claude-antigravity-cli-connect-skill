---
name: agy-cli
description: Seamlessly switch to or delegate tasks to Google Antigravity CLI (agy) models (Gemini, Claude, etc.) in both Claude Chat (via MCP) and Claude Code (via CLI) with zero conversation context loss.
---

# Antigravity CLI (`agy`) Seamless Model-Switch & Integration Skill

Use this skill whenever the user wants to switch models (e.g., *"switch to Gemini"*, *"Gemini'ye geç"*, *"use agy"*) or run tasks through the local **Google Antigravity CLI (`agy`)**.

Your primary goal is **zero context loss and zero friction**: switching to Gemini (or another `agy` model) mid-conversation MUST feel just like selecting a different model inside the same chat window.

---

## 1. Smart Mode Selection (No Unnecessary Permission Questions!)

Choose `--mode` (or MCP `mode`) **automatically** from the user's intent — do NOT stop to ask *"Should Gemini edit the files or should I edit them?"*:

- **Questions / Explanations / Architecture Review / Chatting:**
  - Use **`--mode plan`** (read-only). `agy` answers without modifying files.
- **Coding / Adding Features / Fixing Bugs / Refactoring (e.g., *"ekle"*, *"düzelt"*, *"geri getir"*, *"implement"*, *"fix"*):**
  - Automatically use **`--mode accept-edits`** (and pass **`--add-dir "<current-project-path>"`** so `agy` operates in the active workspace) and let **Gemini (`agy`) edit the files directly**!
  - Having `agy` apply edits directly avoids wasting Claude tokens re-reading and re-applying changes.

---

## 2. Choose Execution Path (`Code` Terminal vs. `Chat` MCP)

1. **In Claude `Code` (when working inside a local project directory with terminal access):**
   - Prefer running `agy` directly via terminal (or pass `workspace_dir` + `mode` to `ask_agy` MCP) so `--add-dir` points to the current workspace directory and `--mode accept-edits` can edit project files directly when requested.
   - Locate `agy` on `PATH`, or fallback on Windows to `"$env:LOCALAPPDATA\agy\bin\agy.exe"`.
2. **In Claude Desktop `Chat` (via MCP tools `ask_agy` and `list_agy_models`):**
   - Call `ask_agy` directly (`list_agy_models` if you need exact model IDs).

---

## 3. Mandatory Context Continuity (Never Start Blank!)

**CRITICAL RULE:** Never pass only the user's latest message to `agy` when prior conversation exists in Claude. `agy` runs in a separate process and only knows what you hand off or what exists in its resumed (`-c` / `continue_session: true`) session.

### Case A — First Turn Switching to `agy` in This Chat
Pack the full conversation context:
- **Language & Tone:** (e.g., Turkish, concise)
- **Overall Goal:** What the user is building, debugging, or asking
- **Key Decisions & Facts So Far:** Bullet summary of everything agreed or discovered
- **Relevant Files / Code / Errors Discussed:** Paths, snippets, or outputs mentioned in chat
- **Recent Turns Summary:** Brief User / Assistant summary of the last few turns

*(With `ask_agy` MCP: pass this in `conversation_context` and set `continue_session: false`. With terminal CLI: prepend a `[CONVERSATION CONTEXT HANDOFF]` block before `[USER MESSAGE]`.)*

### Case B — Consecutive Turns While Switched to `agy`
- **With `ask_agy` MCP:** Set `continue_session: true`, `conversation_context: "NONE"`, and pass `prompt` (keep the same `model`).
- **With terminal CLI:** Pass `-c` (`--continue`) with the same `--model`.

### Case C — Returning to `agy` After Intermediate Turns With Claude
If the user switched back to Claude for some turns and then returns to `agy`:
- **With `ask_agy` MCP:** Set `continue_session: true` AND pass a summary of the intermediate Claude turns in `conversation_context`.
- **With terminal CLI:** Pass `-c` AND prepend `[CONTEXT UPDATE SINCE YOUR LAST TURN]` before `[USER MESSAGE]`.

---

## 4. Seamless "Model Switch" UX Rules

1. **Sticky Mode Switch:** When the user says *"Gemini'ye geç"*, *"Gemini ile devam et"*, *"Switch to Gemini"*, etc., route the current turn **and every following turn** to `agy` until the user explicitly asks to return to Claude (e.g., *"Claude'a dön"*).
2. **Direct Verbatim Output:** Do NOT summarize, paraphrase, or talk about `agy` in the third person (avoid *"I ran agy and Gemini said..."*). Output `agy`'s full response **directly**, prefixed only by a clean indicator such as `**[Gemini]**` so it feels native.

---

## 5. Safe Multiline Terminal Execution (Claude `Code`)

Always pass multiline handoff prompts via a quoted variable/heredoc so quotes, code blocks, `$` characters, and Turkish characters never break shell parsing:

- **Windows (PowerShell):**
  ```powershell
  $agy = if (Get-Command agy -ErrorAction SilentlyContinue) { "agy" } else { "$env:LOCALAPPDATA\agy\bin\agy.exe" }
  $prompt = @'
  <put full handoff + user message here>
  '@
  & $agy -p $prompt --model gemini-4-neon-medium --mode accept-edits --add-dir "."
  ```
  *(Use `--mode plan` instead of `--mode accept-edits` when the user is only asking a question.)*

- **macOS / Linux (Bash):**
  ```bash
  PROMPT=$(cat <<'EOF'
  <put full handoff + user message here>
  EOF
  )
  agy -p "$PROMPT" --model gemini-4-neon-medium --mode accept-edits --add-dir "."
  ```

---

## 6. Safety Rules

- Use `--mode plan` for pure questions/analysis, and `--mode accept-edits` only when the user asks for code/file changes.
- Never pass `--dangerously-skip-permissions` unless explicitly requested by the user.
- Never read, print, or commit credential files from `~/.gemini` or `~/.claude`.
