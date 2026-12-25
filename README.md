# roxyhrns

An AI assistant for the terminal with Roxy Migurdia as your tutor. It extends [pi](https://pi.dev) and runs on local models through llama-swap.

## Start

```bash
git clone --recurse-submodules <this repository>   # or, in an existing clone: git submodule update --init
ln -s "$PWD/bin/roxy" ~/.local/bin/roxy            # once
roxy                                               # in any project folder
```

`roxy` takes the same options as `pi`, for example `roxy --continue`. It keeps its own settings and sessions in `~/.local/share/roxyhrns`, so your normal `pi` is not affected.

Needs: pi, bubblewrap (`bwrap`), and llama-swap on `127.0.0.1:9292`. Models are listed in `config/models.json`.

For web search, also Docker. For screenshots, `grim` and `slurp` (Wayland).

If the laptop runs on battery, a warning stays at the bottom until you plug it in.

## Web search

```bash
services/searxng/searxng.sh start    # once; it then starts with Docker. Also: stop, update, logs
```

This runs [SearXNG](https://docs.searxng.org), a private search engine that only this computer can reach. It passes your search words on to public search engines such as DuckDuckGo. The address is `http://127.0.0.1:8890`. To use another SearXNG, set `ROXY_SEARCH_URL`.

## Commands

| Command | What it does |
|---|---|
| `/plan` | Switch plan mode on or off, also with Ctrl+Alt+P. `/plan <task>` starts planning right away |
| `/todos` | See her whole todo list, or clear it |
| `/lore` | Choose which lorebooks she uses |
| `/permissions` | See what she may do without asking, or take it back |
| `/persona` | Switch her personality off and on |
| `/avatar` | Hide or show the little Roxy |
| `!command` | Run a command yourself, without the gate or the sandbox |

Everything else, such as `/model`, `/resume`, `/tree` and `/compact`, comes from pi.

## Plan mode and todo list

In plan mode she reads, searches and thinks, but can't change anything, not even what you allowed earlier. When her plan is ready she shows it and asks. Say yes and plan mode ends; its steps become her todo list. She still asks before commands and edits, unless you also allow all edits in the project.

For longer work she keeps a todo list, which is shown above the prompt. Both come back when you resume a session.

## Safety

| What she wants to do | What happens |
|---|---|
| Read or search ordinary files | Runs at once. Matches in private files are left out of searches |
| Run a command known to be read-only | Runs at once in a read-only sandbox without network |
| Run anything else, edit or write | You see it first and decide |
| Something dangerous, such as `rm`, `sudo` or `git push` | Same, with a warning, and "No" is preselected |
| Touch private files, such as keys or `.env` | Always asks |
| Search the web | Asks, showing the search words. You can allow it for the session |
| Open a web page | Runs at once if you gave the address or a search found it, otherwise asks |
| Open a page on this computer or your local network | Refused. A command such as `curl` can still do it, but asks first |
| Look at your screen | Always asks. You choose the whole screen or an area |
| Change anything while plan mode is on | Refused, until you approve her plan |
| Delete your home or a system folder, or format a disk | Refused |

Approved commands run in a sandbox too, unless you pick full access. There they can write only to the project folder, temporary space and download caches, and can't see your keys, the desktop, Docker or other programs. They can use the network.

The sandbox is there to contain mistakes. It is not a guarantee against a determined attacker, so do read what you approve.

## Make it yours

- **Personality:** `persona/roxy.md`. Changes apply from the next message.
- **Lorebooks:** put any SillyTavern lorebook, or a character card with one inside, in `~/.local/share/roxyhrns/lorebooks`, then pick it with `/lore`. No conversion needed.
- **Colours:** `themes/roxy.json`.
- **Keys:** `~/.local/share/roxyhrns/agent/keybindings.json`, then `/reload`. Ctrl+Backspace deletes a word; `/hotkeys` lists the rest.
- **Avatar:** edit `avatar/roxy.aseprite`, then run `avatar/build.sh`. The tags are the animations: `idle`, `cast`, `ask`, `success`, `fail` and `sleep`. She stands at the bottom right, and the chat flows around her. When you scroll up in fullscreen she steps aside until you are back at the end. She needs a terminal of at least 30 rows and 70 columns; below that you get one line of text instead.

## Layout

```
bin/roxy              launcher
config/               models, first-start settings and keys
extensions/roxy/      gate, sandbox, plan mode, todo list, persona, lorebooks, web, screen, avatar, look, battery warning
avatar/               the little Roxy: sprite, exporter and exported frames
extern/               other projects, as git submodules
lorebooks/            lorebooks that ship with roxyhrns
persona/, themes/     character card and colours
services/searxng/     the search engine: start script and settings
test/                 npm test
```
