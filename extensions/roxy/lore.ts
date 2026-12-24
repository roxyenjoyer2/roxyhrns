/**
 * Swappable lorebooks: the lookup tool and the /lore picker. SillyTavern injects an entry
 * whenever a key appears in the chat. With keys such as "class" or "language" that would misfire
 * constantly here, so Roxy looks things up instead.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { type Lorebook, parseLorebook, search } from "./lorebook.ts";

const TOOL = "lore";

export function installLore(pi: ExtensionAPI, folders: string[], choiceFile: string) {
	let books: Lorebook[] = [];
	let active = new Set<string>();
	const activeBooks = () => books.filter((b) => active.has(b.id));

	function load(ctx: ExtensionContext) {
		const found = new Map<string, Lorebook>();
		for (const folder of folders) {
			if (!existsSync(folder)) continue;
			for (const file of readdirSync(folder).filter((f) => f.endsWith(".json")).sort()) {
				const id = basename(file, ".json");
				try {
					// Later folders win, so a personal book can replace a shipped one of the same name.
					found.set(id, parseLorebook(id, readFileSync(join(folder, file), "utf8")));
				} catch (error) {
					ctx.ui.notify(`I can't read the lorebook ${file}: ${error instanceof Error ? error.message : error}`, "warning");
				}
			}
		}
		books = [...found.values()];
		try {
			active = new Set(JSON.parse(readFileSync(choiceFile, "utf8")));
		} catch {
			active = new Set(["six-faced-world"]);
		}
	}

	function offerTool() {
		const others = pi.getActiveTools().filter((name) => name !== TOOL);
		pi.setActiveTools(activeBooks().length ? [...others, TOOL] : others);
	}

	pi.registerTool({
		name: TOOL,
		label: "Lore",
		description: "Look up a topic in the active lorebooks, which describe a fictional world: places, people, history, magic, spells.",
		promptSnippet: "Look up the fictional world's lore",
		parameters: Type.Object({ topic: Type.String({ description: "A name or a few words, such as a place or a spell" }) }),
		async execute(_id, { topic }) {
			const entries = search(activeBooks(), topic);
			const text = entries.length
				? entries.map((e) => `## ${e.keys[0]}\n${e.content}`).join("\n\n")
				: `Nothing on "${topic}". Topics include: ${activeBooks().flatMap((b) => b.entries.map((e) => e.keys[0])).slice(0, 60).join(", ")}`;
			return { content: [{ type: "text", text }], details: undefined };
		},
	});

	pi.on("session_start", (_event, ctx) => {
		load(ctx);
		offerTool();
	});

	pi.on("before_agent_start", (event) => {
		const { sections } = event.systemPromptOptions;
		if (!activeBooks().length) delete sections.lore;
		else
			sections.lore = [
				"You know these fictional worlds. Look details up with the lore tool before you answer about them, and don't invent what it doesn't say. They have nothing to do with computer questions.",
				...activeBooks().map((b) => `- ${b.name}${b.description ? `: ${b.description}` : ""}`),
			].join("\n");
	});

	pi.registerCommand("lore", {
		description: "Choose which lorebooks Roxy uses",
		handler: async (_args, ctx) => {
			load(ctx);
			const done = "Done";
			for (;;) {
				const lines = books.map((b) => `${active.has(b.id) ? "[x]" : "[ ]"} ${b.name} (${b.entries.length} entries, ${b.id}.json)`);
				const title = `Lorebooks\nTo add one, put a SillyTavern lorebook or character card (JSON) in ${folders.at(-1)}`;
				const choice = await ctx.ui.select(title, [...lines, done]);
				const book = books[lines.indexOf(choice ?? "")];
				if (!book) break;
				if (!active.delete(book.id)) active.add(book.id);
				writeFileSync(choiceFile, JSON.stringify([...active]));
			}
			offerTool();
		},
	});
}
