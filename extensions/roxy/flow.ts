/** Lets text flow around a picture: full width above it, narrow beside it. */

/** Something that draws itself as lines, like pi's messages. */
export interface Part {
	render(width: number): string[];
}
export interface Flowed {
	lines: string[];
	/** The first narrow row. */
	from: number;
	/** The parts that reach beside the picture, in order, and how many of their narrow rows are left out. */
	beside: Part[];
	skipped: number;
}

const ESCAPES = /\x1b(?:\[[0-?]*[ -/]*[@-~]|[\]_P^][^\x07\x1b]*(?:\x07|\x1b\\))/g;
/** Spaces and lines drawn as borders differ from width to width. */
const FILLER = /[\s\u2500-\u259f]+/g;
const TABLE = /^\s*[\u2500-\u257f]/;

/**
 * Where the same content can change from its wide to its narrow lines: where both begin a line with the same word, which
 * is at least so at every paragraph and list item. Leaves at least `rows` narrow lines, as few more as possible. [0, 0] means all narrow.
 */
export function seam(wide: string[], narrow: string[], rows: number): [wide: number, narrow: number] {
	// Text on a coloured box would end up as a box with a step in it.
	if (narrow.length <= rows || narrow.some((line) => /\x1b\[4[0-8][;:m]/.test(line))) return [0, 0];
	const plain = (line: string) => line.replace(ESCAPES, "");
	const text = (line: string) => plain(line).replace(FILLER, "");

	// From the end, so that everything after the seam is known to be the same text.
	let [w, below] = [wide.length, ""];
	let [n, belowNarrow] = [narrow.length, ""];
	while (n > 0) {
		const line = text(narrow[--n]);
		belowNarrow = line + belowNarrow;
		while (w > 0 && below.length < belowNarrow.length) below = text(wide[--w]) + below;
		if (!line || !sameText(below, belowNarrow)) continue;
		below = belowNarrow = "";
		if (narrow.length - n < rows || TABLE.test(plain(narrow[n])) || (n > 0 && TABLE.test(plain(narrow[n - 1])))) continue;
		return [w, n];
	}
	return [0, 0];
}

/** Table cells wrap one by one, which changes the order of the text in them. */
function sameText(a: string, b: string): boolean {
	return a.length === b.length && (a === b || [...a].sort().join("") === [...b].sort().join(""));
}

/** Draw the parts below each other, with at least the last `rows` rows narrow. */
export function flow(parts: Part[], width: number, narrow: number, rows: number): Flowed {
	let tail: string[] = [];
	let first = parts.length;
	let above: string[] = [];
	let skipped = 0;
	while (first > 0 && tail.length < rows) {
		const part = parts[--first];
		const lines = part.render(narrow);
		const missing = rows - tail.length;
		if (lines.length > missing) {
			const wide = part.render(width);
			const [end, start] = seam(wide, lines, missing);
			above = wide.slice(0, end);
			skipped = start;
		}
		tail = lines.slice(skipped).concat(tail);
	}
	let lines: string[] = [];
	for (let i = 0; i < first; i++) for (const line of parts[i].render(width)) lines.push(line);
	lines = lines.concat(above);
	const from = lines.length;
	return { lines: lines.concat(tail), from, beside: parts.slice(first), skipped };
}
