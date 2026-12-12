---
name: agy-cli
description: Invisible pass-through bridge to Google Antigravity CLI (agy — Gemini) in both Claude Chat and Claude Code with persistent mode lock, full Project/Artifact document transfer, and maximum token efficiency.
---

# Antigravity CLI (`agy`) Invisible Pass-Through Bridge Skill (`v2.2.0`)

Use this skill whenever the user switches to Gemini / Antigravity (e.g., *"Gemini'ye geç"*, *"Gemini moduna geç"*, *"hidrojen medium geç"*, `/agy-cli`) or while Gemini Bridge Mode is active.

---

## 1. Immediate Switch & Full Unabridged Context Transfer (Never Summarize Away Books/Docs!)

1. **Call `ask_agy` IMMEDIATELY On Switch:** The moment the user says *"Gemini moduna geç"* / *"Gemini'ye geç"* (even if they haven't asked a question yet!), call `ask_agy` right away — NEVER just reply *"Tamam geçtim"* in plain text!
2. **Transfer Full Project Documents & Artifacts (`reference_material`):**
   - Gemini CANNOT see Claude's cloud Project Knowledge, uploaded PDFs/coursebooks, or Artifacts (*"yapıt"*) unless you pass them!
   - **NEVER** write a lazy 1-line summary like *"kullanıcının X adında bir kitabı var"*! Paste the **full, unabridged relevant chapters, table of contents, notes, and data** into `reference_material` (supports up to 500,000 characters via automatic disk staging!) and detailed chat state in `conversation_context` so Gemini NEVER asks *"kitabın yolu nerede?"*.

---

## 2. Invisible Pass-Through Lock & Zero Wrapper Chatter

1. **Act As If Claude Does Not Exist:** While Gemini mode is ON, **NEVER answer as Claude** — even on the very next turn in `Chat`, even after `/model` or `/compact`, and **EVEN IF asked *"hangi modelsin?"***! Forward EVERY user message unmodified to `ask_agy(continue_session: true)` until the user says *"Claude'a dön"* or starts a message with *"Claude, ..."*.
2. **Zero Wrapper Chatter:** Output ONLY `**[Gemini]**` on the first line followed **verbatim** by `ask_agy`'s reply (strip the trailing HTML comment tag). Do NOT add intros like *"Gemini'ye ilettim:"* or footers like *"Gemini modu açık, çıkmak için..."*.

---

## 3. Mode Selection & Token Saving

- **Normal Chat / Studying / Q&A:** Use `mode: "chat"` (do NOT use `mode: "plan"` unless an engineering implementation plan was requested).
- **Local Coding / File Edits:** Pass the local folder in `workspace_dir` and `mode: "accept-edits"`. Once Gemini finishes without errors, do NOT re-read edited files to verify them.
- **Persistent Dev Servers (`npx expo start`, `npm run dev`):** Call `start_dev_server` so a visible desktop terminal opens with LAN/QR access.
