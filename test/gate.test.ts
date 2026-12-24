import assert from "node:assert/strict";
import { existsSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fakePi, piFolder } from "./with-pi.ts";

const options = { skip: piFolder ? false : "pi is not installed" };

async function start() {
	const { installGate } = await import("../extensions/roxy/gate.ts");
	const { installTodo } = await import("../extensions/roxy/todo.ts");
	const { installPlan } = await import("../extensions/roxy/plan.ts");
	const fake = fakePi();
	const gate = installGate(fake.pi, "/nonexistent/harness");
	installPlan(fake.pi, gate, installTodo(fake.pi));
	writeFileSync(join(fake.ctx.cwd, "note.txt"), "hello\n");
	await fake.emit("session_start");
	return { ...fake, gate, plan: (args = "") => fake.commands.plan.handler(args, fake.ctx), end: () => fake.emit("session_shutdown") };
}
const PLAN = { title: "Greet", approach: "Edit note.txt", steps: ["Look", "Edit", "Check"] };

test("without plan mode, the gate asks about changes and obeys the answer", options, async () => {
	const t = await start();
	assert.deepEqual(await t.call("read", { path: "note.txt" }), {});
	assert.equal((await t.call("bash", { command: "cat note.txt" })).text?.trim(), "hello");
	assert.equal(t.asked.length, 0);
	t.answers.push("No");
	assert.match((await t.call("bash", { command: "rm note.txt" })).blocked!, /said no/);
	assert.match(t.asked[0].title, /Careful/);
	assert.equal(t.asked[0].choices[0], "No");
	t.answers.push("Yes, in the sandbox");
	assert.equal((await t.call("bash", { command: "rm note.txt" })).blocked, undefined);
	assert.equal(existsSync(join(t.ctx.cwd, "note.txt")), false);
	t.answers.push(undefined);
	assert.match((await t.call("mystery", {})).blocked!, /said no/, "unknown tools ask, and closing the dialog means no");
	await t.end();
});

test("plan mode refuses every change without asking, whatever was allowed before", options, async () => {
	const t = await start();
	t.answers.push("Yes, and allow this for the rest of the session", "Yes, and allow this for the rest of the session");
	await t.call("bash", { command: "touch a.txt" });
	await t.call("mystery", {});
	t.gate.allowEdits(t.ctx.cwd);
	assert.equal((await t.call("write", { path: "b.txt", content: "x" })).blocked, undefined);
	const before = t.asked.length;

	await t.plan();
	for (const command of ["touch a.txt", "rm note.txt", "echo x > note.txt", "cat note.txt | tee c.txt", "git commit -m x", "python3 -c 'print(1)'", "curl example.com", "find . -delete"])
		assert.match((await t.call("bash", { command })).blocked!, /Plan mode is on/, command);
	assert.match((await t.call("write", { path: "b.txt", content: "x" })).blocked!, /Plan mode is on/);
	assert.match((await t.call("edit", { path: "note.txt", edits: [] })).blocked!, /Plan mode is on/);
	assert.match((await t.call("mystery", {})).blocked!, /Plan mode is on/);
	assert.equal((await t.call("bash", { command: "cat note.txt" })).text?.trim(), "hello");
	assert.equal((await t.call("read", { path: "note.txt" })).blocked, undefined);
	assert.equal((await t.call("todo", { todos: [] })).blocked, undefined);
	assert.equal(t.asked.length, before, "nothing was asked");

	await t.plan();
	assert.equal((await t.call("bash", { command: "touch a.txt" })).blocked, undefined, "works again afterwards");
	await t.end();
});

test("only an approved plan ends plan mode, and its steps become the todo list", options, async () => {
	const t = await start();
	await t.plan("greet people");
	assert.deepEqual(t.sent, ["greet people"]);
	assert.match((await t.say("greet people"))!, /Plan mode is on/);
	assert.ok(t.status.plan);

	t.answers.push("No");
	assert.match((await t.call("present_plan", { ...PLAN })).blocked!, /said no/);
	t.answers.push("No, and tell her what to do instead", "Be friendlier");
	assert.match((await t.call("present_plan", { ...PLAN })).blocked!, /Be friendlier/);
	assert.match((await t.call("write", { path: "b.txt", content: "x" })).blocked!, /Plan mode is on/);

	t.answers.push("Yes");
	const { details } = await t.call("present_plan", { ...PLAN });
	assert.deepEqual(details.todos.map((i: any) => i.status), ["doing", "todo", "todo"]);
	assert.equal(t.status.plan, undefined);
	assert.equal(await t.say("go on"), undefined, "the approval already told her");
	t.answers.push("No");
	await t.call("write", { path: "b.txt", content: "x" });
	assert.match(t.asked.at(-1)!.title, /May I write/, "approving a plan does not approve its edits");
	await t.end();
});

test("a plan can be approved together with its edits, but not with commands", options, async () => {
	const t = await start();
	await t.plan();
	t.answers.push(`Yes, and allow all edits in ${realpathSync(t.ctx.cwd)} this session`);
	await t.call("present_plan", { ...PLAN });
	const before = t.asked.length;
	assert.equal((await t.call("write", { path: "b.txt", content: "x" })).blocked, undefined);
	assert.equal(t.asked.length, before);
	t.answers.push("No");
	assert.match((await t.call("bash", { command: "touch c.txt" })).blocked!, /said no/);
	await t.end();
});

test("plan mode and the list come back with the session", options, async () => {
	const t = await start();
	await t.plan();
	await t.say("think");
	await t.emit("session_start");
	assert.match((await t.call("write", { path: "b.txt", content: "x" })).blocked!, /Plan mode is on/);
	await t.plan();
	await t.emit("session_start");
	assert.match((await t.say("now do it"))!, /Plan mode is off/);
	assert.equal(await t.say("and more"), undefined);
	await t.plan();
	t.answers.push("Yes");
	await t.call("present_plan", { ...PLAN });
	await t.emit("session_start");
	assert.equal(t.status.plan, undefined);
	t.answers.push("Keep it");
	await t.commands.todos.handler("", t.ctx);
	assert.match(t.asked.at(-1)!.title, /0 of 3 done/);
	await t.end();
});

test("a change is followed by a reminder of the current item", options, async () => {
	const t = await start();
	const after = async (toolName: string, isError = false) => (await t.emit("tool_result", { toolName, isError, input: {}, content: [{ type: "text", text: "ok" }] }))?.content.at(-1).text;
	assert.equal(await after("edit"), undefined, "no list");
	await t.call("todo", { todos: [{ text: "A", status: "done" }, { text: "B", status: "doing" }] });
	assert.match(await after("edit"), /you are on "B"/);
	assert.match(await after("write"), /you are on "B"/);
	assert.equal(await after("edit", true), undefined);
	assert.equal(await after("read"), undefined);
	await t.call("todo", { todos: [{ text: "A", status: "done" }, { text: "B", status: "done" }] });
	assert.equal(await after("edit"), undefined, "all done");
	await t.end();
});

test("present_plan does nothing outside plan mode, and plan mode needs someone to approve", options, async () => {
	const t = await start();
	assert.match((await t.call("present_plan", { ...PLAN })).text!, /nothing to approve/);
	assert.equal(t.asked.length, 0);
	await t.plan();
	t.ctx.hasUI = false;
	assert.match((await t.call("present_plan", { ...PLAN })).blocked!, /nobody can answer/);
	await t.end();
});
