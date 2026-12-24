import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parseLorebook, search } from "../extensions/roxy/lorebook.ts";

const shipped = parseLorebook("six-faced-world", readFileSync(new URL("../lorebooks/six-faced-world.json", import.meta.url), "utf8"));
const first = (topic: string) => search([shipped], topic)[0]?.keys[0];

test("finds entries by key, partial key and content", () => {
	assert.equal(first("Water Ball"), "Water Ball");
	assert.equal(first("incantation of water ball"), "Water Ball");
	assert.equal(first("sharia"), "Sharia");
	assert.equal(first("the Demon Continent"), "Demon Continent");
	assert.deepEqual(search([shipped], "kubernetes"), []);
	assert.deepEqual(search([shipped], "?!"), []);
});

test("results stay small", () => {
	const size = search([shipped], "magic").reduce((n, e) => n + e.content.length, 0);
	assert.ok(size > 0 && size < 8000);
});

test("reads world info, cards with a book, and skips disabled entries", () => {
	const world = parseLorebook("w", JSON.stringify({ entries: { 0: { key: ["A"], content: "a" }, 1: { key: ["B"], content: "b", disable: true } } }));
	assert.deepEqual([world.name, world.entries.length], ["w", 1]);
	const entries = [{ keys: ["C"], content: "c", enabled: true }, { keys: ["D"], content: "d", enabled: false }];
	const card = parseLorebook("c", JSON.stringify({ data: { name: "Someone", character_book: { entries } } }));
	assert.deepEqual([card.name, card.entries.length], ["Someone", 1]);
	assert.throws(() => parseLorebook("x", '{"name":"no book"}'), /no lorebook/);
});
