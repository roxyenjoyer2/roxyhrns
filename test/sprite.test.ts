import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mock, test } from "node:test";
import { drawSprite, Player } from "../extensions/roxy/sprite.ts";

const sprite = JSON.parse(readFileSync(new URL("../avatar/frames.json", import.meta.url), "utf8"));
const drawn = drawSprite(sprite);

test("the shipped sprite has every animation at one size", () => {
	for (const name of ["idle", "cast", "ask", "success", "fail", "sleep"]) assert.ok(drawn[name]?.length, name);
	for (const { lines } of Object.values(drawn).flat()) {
		assert.equal(lines.length, 10);
		for (const line of lines) {
			assert.equal(line.replace(/\x1b\[[\d;]*m/g, "").length, 24);
			assert.ok(!line.includes("\x1b") || line.trimEnd().endsWith("\x1b[0m") || /\x1b\[0m *$/.test(line));
		}
	}
});

test("half blocks: both, top only, bottom only, neither", () => {
	const { a } = drawSprite({ palette: { r: "#ff0000", b: "#0000ff" }, animations: { a: [{ ms: 1, rows: ["rr..", "b.b."] }] } });
	assert.equal(a[0].lines[0], "\x1b[38;2;255;0;0m\x1b[48;2;0;0;255m▀\x1b[0m\x1b[38;2;255;0;0m▀\x1b[0m\x1b[38;2;0;0;255m▄\x1b[0m ");
});

test("the player loops, plays once, then returns to the latest loop", () => {
	mock.timers.enable({ apis: ["setTimeout"] });
	const frame = (ms: number) => ({ ms, lines: [""] });
	const player = new Player({ idle: [frame(10), frame(10)], cast: [frame(10)], fail: [frame(10), frame(10)] }, "idle", () => {});
	player.loop("idle");
	const wait = (steps: number) => {
		for (let i = 0; i < steps; i++) mock.timers.tick(10);
	};
	wait(3);
	assert.equal(player.name, "idle");
	player.once("fail");
	player.loop("cast");
	assert.equal(player.name, "fail");
	wait(1);
	assert.equal(player.name, "fail");
	wait(1);
	assert.equal(player.name, "cast");
	player.once("fail");
	wait(1);
	player.cut("cast"); // One frame long, so a leftover frame number would crash
	assert.equal(player.name, "cast");
	assert.deepEqual(player.lines, [""]);
	player.stop();
	mock.timers.reset();
});
