/** Runs Roxy's place at the bottom right on pi's real screens, with a terminal that only exists here. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { piFolder } from "./with-pi.ts";

const skip = !piFolder && "pi is not installed";
const COLUMNS = 80;
const picture = Array(10).fill("#".repeat(24));
const plain = (lines: string[]) => lines.map((line) => line.replace(/\x1b(?:\[[\d;?]*[a-zA-Z]|[\]_][^\x07\x1b]*(?:\x07|\x1b\\))/g, "").trimEnd());

async function setUp(mode: "fullscreen" | "regular", messages: number) {
	const tuiParts: any = await import("@earendil-works/pi-tui");
	const { Stage } = await import("../extensions/roxy/stage.ts");
	const { Container, Text, ScrollView, VStack } = tuiParts;
	const written: string[] = [];
	const terminal: any = new Proxy({ columns: COLUMNS, rows: 40, write: (text: string) => written.push(text) }, { get: (target: any, name) => target[name] ?? (() => {}) });
	const clicked: string[] = [];
	const chat = new Container();
	const say = (name: string) => {
		const text = new Text(`${name}: ${"some words to wrap around her ".repeat(6)}`, 1, 0);
		chat.addChild({ render: (width: number) => text.render(width), invalidate() {}, handleMouse: (event: any) => (clicked.push(plain(text.render(event.width))[event.y]), { handled: true }) });
	};
	for (let i = 0; i < messages; i++) say(`message ${i}`);
	const [chatBox, pending, status, above, editor, footer] = Array.from({ length: 6 }, () => new Container());
	chatBox.addChild(chat);
	const state = { picture: picture as string[] | undefined };
	const open = (kind: string) => {
		const Screen = kind === "fullscreen" ? tuiParts.TuiAltScreen : tuiParts.TuiMainScreen;
		const tui = new Screen(terminal, false);
		for (const part of [chatBox, pending, status, above, editor, footer]) tui.addChild(part);
		if (kind === "fullscreen") {
			const dock = [pending, status, above, editor, footer].map((component) => ({ component, shrink: 1, minSize: 0 }));
			const transcript = new ScrollView(chatBox, { follow: "end", primary: true });
			tui.setLayoutRoot(new VStack([{ component: transcript, basis: 0, grow: 1, shrink: 1, minSize: 1 }, { component: new VStack(dock), basis: "auto" }]));
		}
		tui.start();
		return (current = tui);
	};
	let current: any;
	open(mode);
	// Like pi, which hands out a stand-in so that it can replace the screen.
	const tui: any = new Proxy({}, {
		get: (_, name) => (typeof current[name] === "function" ? (...args: any[]) => current[name](...args) : current[name]),
		set: (_, name, value) => Reflect.set(current, name, value),
		getPrototypeOf: () => Object.getPrototypeOf(current),
	});
	const widget = { render: (width: number) => (stage.place() === "here" ? stage.mark(["Ready.".padStart(stage.room(width))]) : ["Ready."]), invalidate() {} };
	const stage = new Stage(tui, widget, 24, () => state.picture);
	above.addChild(widget);
	editor.addChild(new Text("> prompt", 0, 0));
	const draw = () => {
		current.renderNow();
		current.renderNow();
		return plain(current.previousScreen ?? current.previousLines).slice(-40);
	};
	return { stage, state, written, open, chatBox, pending, clicked, say, draw, screen: () => current, click: (y: number) => chatBox.handleMouse({ y, x: 3, screenY: y, screenX: 3, width: COLUMNS, height: chatBox.render(COLUMNS).length, type: "click" }), switchTo: (kind: string) => (open(kind), draw()), close: () => (stage.leave(), current.stop()) };
}

for (const mode of ["fullscreen", "regular"] as const) {
	test(`${mode}: she stands at the right, and the text beside her is narrow`, { skip }, async () => {
		const { draw, say, close } = await setUp(mode, 30);
		for (let i = 0; i < 5; i++) {
			const lines = draw();
			const feet = lines.findIndex((line) => line.includes("Ready."));
			assert.equal(lines[feet + 1], "> prompt");
			assert.ok(lines[feet].startsWith(" ".repeat(48) + "Ready. ####"), lines[feet]);
			for (const line of lines.slice(feet - 9, feet + 1)) assert.equal(line.slice(54), ` ${picture[0]}`);
			assert.ok(!lines.slice(0, feet - 9).join("").includes("#"));
			assert.ok(lines.slice(0, 15).some((line) => line.length > 60));
			say(`more ${i}`);
		}
		close();
	});
}

test("fullscreen: a chat that ends above her keeps its full width", { skip }, async () => {
	const { draw, close } = await setUp("fullscreen", 2);
	const lines = draw();
	assert.ok(lines[0].length > 60 && !lines[0].includes("#"));
	assert.equal(lines.filter((line) => line.includes("#")).length, 10);
	close();
});

test("fullscreen: further up in the chat she steps aside, and comes back at the end", { skip }, async () => {
	const { draw, screen, close } = await setUp("fullscreen", 30);
	draw();
	screen().scrollBy(-20);
	assert.ok(!draw().join("").includes("#"));
	assert.ok(draw().some((line) => line.endsWith("Ready.")));
	screen().scrollToBottom();
	assert.ok(draw().join("").includes("#"));
	close();
});

test("waiting messages don't run under her", { skip }, async () => {
	const { draw, pending, close } = await setUp("fullscreen", 30);
	pending.addChild({ render: (width: number) => ["w".repeat(width)], invalidate() {} });
	assert.ok(draw().includes(`${"w".repeat(54)} ${picture[0]}`));
	close();
});

test("a click reaches the line that is drawn there", { skip }, async () => {
	const { draw, chatBox, clicked, click, close } = await setUp("fullscreen", 30);
	draw();
	plain(chatBox.render(COLUMNS)).forEach((line, y) => {
		click(y);
		assert.equal(clicked.at(-1), line);
	});
	assert.ok(clicked.length > 90 && clicked.every((line) => line));
	close();
});

test("switching between fullscreen and regular takes her along", { skip }, async () => {
	const { switchTo, close } = await setUp("fullscreen", 30);
	for (const kind of ["regular", "fullscreen", "regular"]) assert.equal(switchTo(kind).filter((line) => line.includes("####")).length, 10, kind);
	close();
});

test("the last frame, on a new regular screen, is as pi draws it", { skip }, async () => {
	const { draw, written, open, close } = await setUp("fullscreen", 30);
	draw();
	written.length = 0;
	open("regular").renderNow();
	assert.ok(!/#|roxy/.test(written.join("")));
	assert.ok(plain(written.join("").split("\n")).slice(-8).some((line) => line.length > 60));
	close();
});

test("without room for her, and after she leaves, everything is as pi draws it", { skip }, async () => {
	const { draw, state, stage, chatBox, pending, screen, close } = await setUp("fullscreen", 30);
	draw();
	const original = Object.getPrototypeOf(chatBox).render.call(chatBox, COLUMNS);
	assert.notDeepEqual(chatBox.render(COLUMNS), original);
	state.picture = undefined;
	assert.deepEqual(chatBox.render(COLUMNS), original);
	assert.ok(!draw().join("").includes("#"));
	state.picture = picture;
	stage.leave();
	for (const part of [chatBox, pending]) assert.equal(part.render, Object.getPrototypeOf(part).render);
	assert.equal(chatBox.handleMouse, Object.getPrototypeOf(chatBox).handleMouse);
	for (const name of ["render", "compositeOverlays"]) assert.equal(screen()[name], Object.getPrototypeOf(screen())[name]);
	assert.equal(screen().roxyStage, undefined);
	close();
});

test("a screen built in another way is left alone", { skip }, async () => {
	const { Container } = await import("@earendil-works/pi-tui");
	const { Stage } = await import("../extensions/roxy/stage.ts");
	const widget = { render: () => [], invalidate() {} };
	for (const children of [undefined, [], [new Container()], [{ children: [widget] }], [{ render: () => [] }, { children: [widget] }]]) {
		const tui: any = { children, mode: "fullscreen", compositeOverlays() {}, requestRender: () => assert.fail("changed something") };
		assert.equal(new Stage(tui, widget, 24, () => picture).place(), "none");
	}
});
