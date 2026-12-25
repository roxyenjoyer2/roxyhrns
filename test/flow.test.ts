import assert from "node:assert/strict";
import { test } from "node:test";
import { flow, seam } from "../extensions/roxy/flow.ts";
import { piFolder } from "./with-pi.ts";

const WORDS = "mana water circle a the ring incantation of staff it demon continent and spell to magic".split(" ");
const text = (lines: string[]) => lines.join("").replace(/\x1b\[[\d;]*m|[\s\u2500-\u259f]/g, "");
const wrap = (paragraphs: string[]) => ({
	render: (width: number) =>
		paragraphs.flatMap((paragraph) => {
			const lines = [""];
			for (const word of paragraph.split(" ")) {
				if (lines.at(-1) && lines.at(-1)!.length + 1 + word.length > width) lines.push("");
				lines.push(`${lines.pop()} ${word}`.trimStart());
			}
			return lines;
		}),
});

test("nothing is lost or doubled, the end is narrow, and the rest stays wide", () => {
	let seed = 7;
	const random = (below: number) => (seed = (seed * 48271) % 2147483647) % below;
	for (let round = 0; round < 300; round++) {
		const parts = Array.from({ length: 1 + random(5) }, () =>
			wrap(Array.from({ length: 1 + random(6) }, () => Array.from({ length: random(40) }, () => WORDS[random(WORDS.length)]).join(" "))),
		);
		const rows = random(12);
		const wide = parts.flatMap((part) => part.render(60));
		const { lines, from, beside, skipped } = flow(parts, 60, 35, rows);
		assert.equal(text(lines), text(wide));
		assert.ok(lines.slice(-rows || lines.length).every((line) => line.length <= 35));
		assert.ok(from === 0 || lines.length - from >= rows);
		assert.deepEqual(lines.slice(0, from), wide.slice(0, from));
		assert.deepEqual(lines.slice(from), beside.flatMap((part) => part.render(35)).slice(skipped));
	}
});

test("only the paragraphs that reach beside her are narrow", () => {
	const long = Array(20).fill("mana").join(" ");
	const { lines, from } = flow([wrap([long, "", long, "", long])], 60, 35, 3);
	assert.equal(from, wrap([long, "", long, ""]).render(60).length);
	assert.ok(lines[0].length > 35);
});

test("a coloured box and shortened text stay in one piece", () => {
	const box = (lines: string[]) => lines.map((line) => `\x1b[48;2;1;2;3m${line}\x1b[49m`);
	assert.deepEqual(seam(box(["a b", "c"]), box(["a", "b", "c"]), 1), [0, 0]);
	assert.deepEqual(seam(["a b", "c"], ["a", "b", "c"], 1), [1, 2]);
	assert.deepEqual(seam(["\x1b[38;2;48;40;45ma b", "c"], ["\x1b[38;2;48;40;45ma", "b", "c"], 1), [1, 2]);
	assert.deepEqual(seam(["one two", "three", "… 1 more"], ["one", "two", "… 2 more"], 1), [0, 0]);
});

test("real Markdown: never cut inside a table, but above and below it", { skip: !piFolder && "pi is not installed" }, async () => {
	const { Markdown } = await import("@earendil-works/pi-tui");
	const same = (line: string) => line;
	const theme: any = new Proxy({}, { get: (_, name) => (name === "highlightCode" || name === "codeBlockIndent" ? undefined : same) });
	const table = "| Element | What goes wrong |\n|---|---|\n| Water | You get wet, and so does everything you were reading just now |\n| Fire | You lose both of your eyebrows, and maybe some of your hair too |";
	const say = "Start with water, then draw the ring in one stroke, breathe out, and only then add the script to it.";
	const message = new Markdown(`Magic circles, briefly.\n\n${say}\n\n${table}\n\n${say}`, 1, 0, theme);
	const starts = new Set<string>();
	for (let rows = 1; rows < 40; rows++) {
		const { lines, from } = flow([message], 90, 40, rows);
		starts.add(lines[from].trim().slice(0, 5));
		assert.equal([...text(lines)].sort().join(""), [...text(message.render(90))].sort().join(""));
	}
	assert.deepEqual([...starts], ["Start", "Magic"]);
	assert.ok(flow([message], 90, 40, 6).from > 0);
});
