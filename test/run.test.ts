import assert from "node:assert/strict";
import { test } from "node:test";
import { run } from "../extensions/roxy/run.ts";

test("programs that read their input don't wait forever", { timeout: 5000 }, async () => {
	assert.equal((await run("cat", [], AbortSignal.timeout(2000))).toString(), "");
	assert.equal((await run("sh", ["-c", "cat; echo done"], AbortSignal.timeout(2000))).toString(), "done\n");
});

test("failures are reported", async () => {
	await assert.rejects(run("roxy-no-such-program", []), { code: "ENOENT" });
	await assert.rejects(run("sh", ["-c", "echo selection cancelled >&2; exit 1"]), /selection cancelled/);
});
