import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanTodos, restoreAfterSummary, type Status, type Todo, todoLines, todosFrom } from "../extensions/roxy/todolist.ts";

const make = (marks: string): Todo[] => [...marks].map((m, i) => ({ text: `t${i}`, status: ({ x: "done", ">": "doing", ".": "todo" } as Record<string, Status>)[m] }));
const show = (marks: string, rows: number) => todoLines(make(marks), rows).map((l) => (l.status === "more" ? `(${l.text})` : l.text)).join(" ");

test("lists are cleaned", () => {
	assert.deepEqual(cleanTodos([{ text: " a\n b ", status: "todo", extra: 1 }, { text: "x", status: "nope" }, null, "y", { text: " ", status: "done" }]), [{ text: "a b", status: "todo" }]);
	assert.deepEqual(cleanTodos("nothing"), []);
	assert.equal(cleanTodos(make(".".repeat(100))).length, 40);
});

test("long lists keep the current item in view", () => {
	assert.equal(show("x>..", 8), "t0 t1 t2 t3");
	assert.equal(show(">.........", 5), "t0 t1 t2 t3 (6 more)");
	assert.equal(show("xxxxx>....", 5), "(5 earlier) t5 t6 t7 (2 more)");
	assert.equal(show("xxxxxxxxx>", 5), "(6 earlier) t6 t7 t8 t9");
	assert.equal(show("xxxxx>....", 1), "t5");
	assert.equal(show("", 5), "");
	for (let length = 0; length < 14; length++)
		for (let done = 0; done <= length; done++)
			for (let rows = 0; rows < 10; rows++) {
				const todos = make("x".repeat(done) + ".".repeat(length - done));
				const lines = todoLines(todos, rows);
				assert.ok(lines.length <= rows, `${length}/${done} in ${rows}`);
				if (rows && done < length) assert.ok(lines.includes(todos[done]), `current item of ${length}/${done} in ${rows}`);
				const hidden = lines.filter((l) => l.status === "more").reduce((sum, l) => sum + Number.parseInt(l.text), 0);
				if (rows >= 3 && done < length) assert.equal(hidden + lines.filter((l) => l.status !== "more").length, length);
			}
});

test("the list follows the session", () => {
	const result = (toolName: string, details: unknown) => ({ type: "message", message: { role: "toolResult", toolName, details } });
	assert.deepEqual(todosFrom([]), []);
	assert.deepEqual(todosFrom([result("present_plan", { approved: true, todos: make(">.") }), result("bash", { todos: make("x") }), result("todo", undefined)]), make(">."));
	assert.deepEqual(todosFrom([result("todo", { todos: make(">") }), { type: "custom", customType: "todos", data: { todos: [] } }]), []);
});

test("an unfinished list survives a summary", () => {
	const summary = { role: "compactionSummary" };
	const user = { role: "user" };
	const restored = restoreAfterSummary<any>([summary, user], make("x>"));
	assert.deepEqual(restored?.map((m) => m.role), ["compactionSummary", "custom", "user"]);
	assert.match(restored?.[1].content, /\[x\] t0\n\[~\] t1/);
	assert.equal(restoreAfterSummary<any>([user], make(">")), undefined, "no summary");
	assert.equal(restoreAfterSummary<any>([summary, user], make("x")), undefined, "all done");
	assert.equal(restoreAfterSummary<any>([summary, { role: "toolResult", toolName: "todo" }], make(">")), undefined, "still in memory");
});
