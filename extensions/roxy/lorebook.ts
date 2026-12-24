/**
 * Reads and searches lorebooks in SillyTavern's format: exported World Info, or a character card
 * with a book inside.
 */

export interface Entry {
	keys: string[];
	content: string;
}
export interface Lorebook {
	id: string;
	name: string;
	description: string;
	entries: Entry[];
}

const MAX_ENTRIES = 6;
const MAX_CHARACTERS = 6000;

export function parseLorebook(id: string, json: string): Lorebook {
	const file = JSON.parse(json);
	const card = file.data ?? file;
	const book = card.character_book ?? file;
	if (!book.entries || typeof book.entries !== "object") throw new Error("it contains no lorebook entries");
	const entries = Object.values(book.entries as Record<string, any>)
		.filter((e) => e && !e.disable && e.enabled !== false && typeof e.content === "string" && e.content.trim())
		.map((e) => {
			const keys = [e.keys ?? e.key ?? []].flat().map(String).filter(Boolean);
			return { keys: keys.length ? keys : [String(e.comment || e.name || "untitled")], content: e.content.trim() };
		});
	return {
		id,
		name: String(book.name || (card.character_book && card.name) || id),
		description: String(book.description || ""),
		entries,
	};
}

const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/** Best matching entries: an exact key beats a partial key, which beats a mention in the text. */
export function search(books: Lorebook[], topic: string): Entry[] {
	const wanted = words(topic);
	const phrase = wanted.join(" ");
	if (!phrase) return [];
	const scored = books.flatMap((book) =>
		book.entries.map((entry) => {
			const keys = entry.keys.map((k) => words(k).join(" "));
			let score = 0;
			if (keys.includes(phrase)) score += 100;
			else if (keys.some((k) => k && ` ${phrase} `.includes(` ${k} `))) score += 40;
			else if (keys.some((k) => ` ${k} `.includes(` ${phrase} `))) score += 30;
			// The first key is the entry's own subject; the others are looser associations.
			if (keys[0] && ` ${phrase} `.includes(` ${keys[0]} `)) score += 15;
			const content = new Set(words(entry.content));
			score += (10 * wanted.filter((w) => content.has(w)).length) / wanted.length;
			return { entry, score };
		}),
	);
	const best = Math.max(0, ...scored.map((s) => s.score));
	let room = MAX_CHARACTERS;
	return scored
		.filter((s) => s.score >= 5 && s.score >= best / 4)
		.sort((a, b) => b.score - a.score)
		.slice(0, MAX_ENTRIES)
		.filter(({ entry }, i) => i === 0 || (room -= entry.content.length) > 0)
		.map((s) => s.entry);
}
