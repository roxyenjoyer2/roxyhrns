/** Draws pixel frames with half blocks, two pixels per terminal cell, and plays them. */

export interface Sprite {
	palette: Record<string, string>;
	animations: Record<string, { ms: number; rows: string[] }[]>;
}
export type Drawn = Record<string, { ms: number; lines: string[] }[]>;

const color = (hex: string, layer: 38 | 48) =>
	`\x1b[${layer};2;${[1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)).join(";")}m`;

function drawRows(rows: string[], palette: Record<string, string>): string[] {
	const lines: string[] = [];
	for (let y = 0; y < rows.length; y += 2) {
		let line = "";
		let style = "";
		for (let x = 0; x < rows[y].length; x++) {
			const top = palette[rows[y][x]];
			const bottom = palette[rows[y + 1]?.[x] ?? "."];
			const next = top && bottom ? color(top, 38) + color(bottom, 48) : top || bottom ? color(top ?? bottom, 38) : "";
			if (next !== style) line += (style ? "\x1b[0m" : "") + next;
			style = next;
			line += top ? "▀" : bottom ? "▄" : " ";
		}
		lines.push(style ? `${line}\x1b[0m` : line);
	}
	return lines;
}

export function drawSprite({ palette, animations }: Sprite): Drawn {
	return Object.fromEntries(
		Object.entries(animations).map(([name, frames]) => [
			name,
			frames.map(({ ms, rows }) => ({ ms, lines: drawRows(rows, palette) })),
		]),
	);
}

/** Loops one animation, and can play another once in between. */
export class Player {
	private looping: string;
	private playing: string;
	private index = 0;
	private timer: NodeJS.Timeout | undefined;
	private readonly drawn: Drawn;
	private readonly onFrame: () => void;

	constructor(drawn: Drawn, first: string, onFrame: () => void) {
		this.drawn = drawn;
		this.looping = this.playing = first;
		this.onFrame = onFrame;
	}

	get name(): string {
		return this.playing;
	}
	get lines(): string[] {
		return this.drawn[this.playing][this.index].lines;
	}

	/** Switch the loop. A one-time animation that is still running finishes first. */
	loop(name: string) {
		const interrupt = this.playing === this.looping;
		if (interrupt && name === this.looping && this.timer) return;
		this.looping = name;
		if (interrupt || !this.timer) this.start(name);
	}
	once(name: string) {
		this.start(name);
	}
	/** Drop a one-time animation and go straight to the loop. */
	cut(name: string) {
		this.looping = name;
		if (this.playing !== name || !this.timer) this.start(name);
	}
	stop() {
		clearTimeout(this.timer);
		this.timer = undefined;
	}

	private start(name: string) {
		this.playing = name;
		this.index = 0;
		this.show();
	}
	private show() {
		clearTimeout(this.timer);
		this.timer = setTimeout(() => {
			if (++this.index < this.drawn[this.playing].length) this.show();
			else this.start(this.looping);
		}, this.drawn[this.playing][this.index].ms);
		// The animation must never keep the program open.
		this.timer.unref();
		this.onFrame();
	}
}
