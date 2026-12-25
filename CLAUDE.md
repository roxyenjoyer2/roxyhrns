This project is called roxyhrns (roxy harness)
It's supposed to be a harness that is Roxy themed, with a few features I want.
This file will explain them. Feel free to edit it afterwards as you see fit but keep the original content.

This machine provides llama-swap with gemma 4 26b. You can add configs to, increasing the cpu offload for increasing ctx size,
or the other way around, however you see fit, or just use the present configs. You can also research other suited models and
download them, for example if the internet search requires other models. 

You could extend the pi harness, which is installed, or make our own one.

For the Roxy theme, you could read the Roxy terminal companion which is installed on this machine. You can also look at the repo:
https://github.com/roxyenjoyer2/roxytty
It'd be nice if you could incorporate a tiny Roxy avatar into the harness. I have bought aseprite to make the anims. I know aseprite
has cli available - maybe you could try making small anims yourself for the harness. Also colours which Roxy uses, etc.
I'd also very much like the llm to talk like Roxy. Perhaps you could make a sort of character card. You are sure to find plenty of
examples online, e.g. if you look for SillyTavern ones.

The idea is to provide an AI assistent via a harness. It should include all of the above and in particular the following feat list:
    - be Roxy themed
    - use a local LLM via llama-swap
    - be able to see files, search for them, read and write if requested (implement safety guards like for rm etc.)
    - be able to see desktop if requested
    - be able to search the internet
    - do commands (dangerous ones need review and permission)
    - all sensible features of claude code and pi (if you don't extend pi)


---

# Notes on the implementation (added by Claude)

Everything above is the original brief. See README.md for use and layout.

Decisions:
- It extends pi, as a pi package plus the `bin/roxy` launcher with its own agent folder. Never write to `~/.pi`.
- The character card is Markdown (`persona/roxy.md`), based on the user's SillyTavern card, as a close friend and tutor, not romantic.
- What changes during a session (plan mode, todo list) goes into messages, not the system prompt or the tool list. Changing those makes llama.cpp read the whole conversation again.
- Lorebooks stay in SillyTavern's JSON format and are swappable. They are looked up with a tool, not injected by keyword.
- The chat flows around the avatar (`flow.ts`, `stage.ts`). pi has no setting for that, so `stage.ts` replaces `render` on a few of pi's own objects while she is there and undoes it afterwards. If pi's screen looks different after an update, she gets her own rows instead; `test/stage.test.ts` runs on pi's real screens and shows what changed.
- Other projects that are used directly go in `extern/` as git submodules.

Safety rules to keep when changing `extensions/roxy`:
- The gate fails closed. `config/settings.json` starts with read-only tools only, and the gate switches on bash, edit and write.
- Only commands that `commands.ts` fully understands may run without asking. When unsure, it asks.
- A new tool asks for permission unless it is added to `HARMLESS_TOOLS` in `gate.ts`. Tools with their own questions use `gate.addRule`.
- `web_fetch` only opens addresses from the user or a search without asking, because a made-up address can carry private data out. It never opens local addresses.
- Every screenshot asks. Never add an "always" choice. Test with a fake `grim`, not the real desktop.
- Judge what a call reaches, not just the path it names: searches and wildcards can touch private files too.
- Plan mode is enforced in the gate (`gate.lockChanges`). The messages to the model only explain it. A new tool that can change something must be refused while locked.
- Live tests with another model than the one the user is using push it out of the GPU. Check for an open `roxy` first.
- Run `npm test` after every change there. `test/gate.test.ts` runs the real gate against a stand-in for pi (`test/with-pi.ts`).

Status:
- [x] Launcher, theme, persona, lorebooks, permission gate, sandbox
- [x] Avatar: 24x20 pixels, drawn after the official character sheet, without her robe (black hat, white jacket). `extern/roxytty/roxyanim.aseprite` is too detailed to shrink
- [x] Internet search (SearXNG in Docker, `services/searxng`), page fetching and screenshots (`grim`)
- [x] Warning while the laptop is not plugged in
- [x] Plan mode and todo list
- [ ] Subagents (they would share the one GPU)
