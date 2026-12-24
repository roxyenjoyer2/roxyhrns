import { execFile } from "node:child_process";

/** Run a program without a shell and return what it prints. It gets no input. */
export function run(program: string, args: string[], signal?: AbortSignal): Promise<Buffer> {
	return new Promise((resolve, reject) => {
		const child = execFile(program, args, { encoding: "buffer", maxBuffer: 64 * 1024 * 1024, signal }, (error, stdout) => (error ? reject(error) : resolve(stdout)));
		// Some programs, such as slurp, first read their input to the end and would wait forever.
		child.stdin?.end();
	});
}
