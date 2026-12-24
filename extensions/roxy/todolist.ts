/** The todo list itself, without anything that needs pi. */
export type Status = "todo" | "doing" | "done";
export interface Todo {
	text: string;
	status: Status;
}
/** One line to show. "more" stands for items that didn't fit. */
export interface TodoLine {
	status: Status | "more";
	text: string;
}

export const TODO_ENTRY = "todos";
const TODO_TOOLS = new Set(["todo", "present_plan"]);
const MAX_ITEMS = 40;

const isTodo = (item: unknown): item is Todo =>
	typeof (item as Todo)?.text === "string" && ["todo", "doing", "done"].includes((item as Todo).status);

export function cleanTodos(items: unknown): Todo[] {
	if (!Array.isArray(items)) return [];
	return items
		.filter(isTodo)
		.map(({ text, status }) => ({ text: text.replace(/\s+/g, " ").trim(), status }))
		.filter((item) => item.text)
		.slice(0, MAX_ITEMS);
}

export const isFinished = (todos: Todo[]) => todos.every((item) => item.status === "done");
export const countDone = (todos: Todo[]) => todos.filter((item) => item.status === "done").length;

/** The list as it was at this point of the session. Going back in the session also brings back the older list. */
export function todosFrom(entries: Iterable<unknown>): Todo[] {
	let todos: Todo[] = [];
	for (const entry of entries as Iterable<Record<string, any>>) {
		if (entry.type === "custom" && entry.customType === TODO_ENTRY) todos = cleanTodos(entry.data?.todos);
		const message = entry.type === "message" ? entry.message : undefined;
		if (message?.role === "toolResult" && TODO_TOOLS.has(message.toolName) && Array.isArray(message.details?.todos)) todos = cleanTodos(message.details.todos);
	}
	return todos;
}

/** At most `rows` lines. What is being worked on stays in view; finished items make room first. */
export function todoLines(todos: Todo[], rows: number): TodoLine[] {
	if (todos.length <= rows) return todos;
	const current = todos.findIndex((item) => item.status !== "done");
	if (rows < 3 || current < 0) return [todos[Math.max(0, current)]].slice(0, rows);
	let from = Math.max(0, Math.min(current, todos.length - rows + 1));
	if (from === 1) from = 0; // "1 earlier" would take as much room as the item.
	const before = from ? 1 : 0;
	let to = Math.min(todos.length, from + rows - before);
	if (to < todos.length) to--;
	return [
		...(before ? [{ status: "more" as const, text: `${from} earlier` }] : []),
		...todos.slice(from, to),
		...(to < todos.length ? [{ status: "more" as const, text: `${todos.length - to} more` }] : []),
	];
}

const MARK = { todo: "[ ]", doing: "[~]", done: "[x]" };
const forModel = (todos: Todo[]) => todos.map((item) => `${MARK[item.status]} ${item.text}`).join("\n");

/** After a summary replaced older messages, put an unfinished list back behind it. Undefined if nothing is missing. */
export function restoreAfterSummary<M extends { role: string }>(messages: M[], todos: Todo[]): M[] | undefined {
	if (isFinished(todos)) return;
	const summary = messages.findLastIndex((m) => m.role === "compactionSummary");
	if (summary < 0 || messages.some((m) => m.role === "toolResult" && TODO_TOOLS.has((m as { toolName?: string }).toolName ?? ""))) return;
	const reminder = { role: "custom", customType: "todo-reminder", display: false, timestamp: 0, content: `Your todo list from before the summary, still current:\n${forModel(todos)}` };
	return [...messages.slice(0, summary + 1), reminder as unknown as M, ...messages.slice(summary + 1)];
}
