/**
 * The place at the bottom right where Roxy stands, with the chat flowing around her.
 *
 * pi has no way to ask for this, so it changes the `render` of a few of pi's own objects while she is there. If pi's
 * screen isn't built as expected, `place` says "none" and nothing is changed.
 */
import { compositeTuiLine, Container, type Component, type TUI } from "@earendil-works/pi-tui";
import { flow, type Flowed, type Part } from "./flow.ts";

/** Marks the row she stands on. Terminals ignore it, and it is taken out before drawing. */
const FEET = "\x1b_roxy:feet\x1b\\";
const MARGIN = 1;

export class Stage {
	private undo: (() => void)[] = [];
	private flowed: Flowed | undefined;
	private readonly tui: any;
	private readonly widget: Component;
	private readonly pictureWidth: number;
	private readonly picture: () => string[] | undefined;

	/**
	 * `widget` is the part of the screen under her feet. `picture` gives her lines, all of one size, or nothing while
	 * there is no room for her.
	 */
	constructor(tui: TUI, widget: Component, pictureWidth: number, picture: () => string[] | undefined) {
		this.tui = tui;
		this.widget = widget;
		this.pictureWidth = pictureWidth;
		this.picture = picture;
	}

	/** Columns left of her. */
	room(width: number): number {
		return width - this.pictureWidth - MARGIN - 1;
	}

	private get here(): boolean {
		return this.tui.roxyStage === this;
	}

	/**
	 * Call while drawing the widget. "soon" means from the next frame on, because this one is already being drawn. That
	 * also happens when pi changes between fullscreen and regular, and in the last frame, which stays in the terminal.
	 */
	place(): "here" | "soon" | "none" {
		if (this.here) return "here";
		this.leave();
		const around = this.tui.children as Container[];
		const at = around?.findIndex((part) => part.children?.includes(this.widget)) ?? -1;
		// Somebody else's own `render` stays as it is.
		const usual = (part: Container) => Array.isArray(part.children) && typeof part.render === "function" && part.render === Object.getPrototypeOf(part).render;
		if (at < 1 || !around.slice(0, at).every(usual)) return "none";
		if (typeof this.tui.compositeOverlays !== "function" || !["fullscreen", "regular"].includes(this.tui.mode)) return "none";
		const [chat, ...between] = around.slice(0, at);
		this.flowAround(chat, [...between, around[at]]);
		for (const part of between) this.replace(part, "render", (draw) => (width: number) => draw(this.here && this.picture() ? this.room(width) : width));
		this.paintOn(this.tui);
		this.tui.roxyStage = this;
		this.undo.push(() => (this.tui.roxyStage = undefined));
		this.tui.requestRender();
		return "soon";
	}

	/** Mark the last line of the widget as the row she stands on. */
	mark(lines: string[]): string[] {
		return lines.map((line, i) => (i === lines.length - 1 ? FEET + line : line));
	}

	/** Put everything back the way pi had it. */
	leave() {
		for (const undo of this.undo.splice(0).reverse()) undo();
		this.flowed = undefined;
	}

	/** pi hands out a stand-in for the screen object, on which properties can be set but not deleted. */
	private replace(target: any, name: string, make: (original: (...args: any[]) => any) => (...args: any[]) => any) {
		const original = Object.getPrototypeOf(target)[name];
		target[name] = function (this: any, ...args: any[]) {
			return make((...given) => original.apply(this, given))(...args);
		};
		this.undo.push(() => (target[name] = Object.getPrototypeOf(target)[name]));
	}

	private flowAround(chat: Container, below: Container[]) {
		this.replace(chat, "render", (draw) => (width: number) => {
			const picture = this.here ? this.picture() : undefined;
			this.flowed = undefined;
			if (!picture) return draw(width);
			const beside = picture.length - below.reduce((sum, part) => sum + part.render(width).length, 0);
			const parts = partsOf(chat, chat);
			let flowed = flow(parts, width, this.room(width), beside);
			if (this.tui.mode === "fullscreen") {
				// A short chat ends further up, and may not reach her at all.
				const empty = this.tui.getPrimaryScrollView().viewportHeight - flowed.lines.length;
				if (empty > 0) flowed = flow(parts, width, this.room(width), Math.max(0, beside - empty));
			} else while (flowed.lines.length < beside) flowed.lines.push("");
			this.flowed = flowed;
			return flowed.lines;
		});
		// Clicks have to find the message that is drawn there.
		this.replace(chat, "handleMouse", (handle) => (event: any) => {
			if (!this.flowed || event.y < this.flowed.from) return handle(event);
			const { from, beside, skipped } = this.flowed;
			const box = new Container();
			box.children = beside as Component[];
			const width = this.room(event.width);
			return box.handleMouse({ ...event, y: event.y - from + skipped, width, height: event.height - from + skipped });
		});
	}

	private paintOn(tui: any) {
		if (tui.mode === "regular") {
			this.replace(tui, "render", (draw) => (width: number) => this.paint(draw(width), width, tui.terminal.rows));
			return;
		}
		this.replace(tui, "compositeOverlays", (draw) => (lines: string[], width: number, height: number) => draw(this.paint(lines, width, height), width, height));
	}

	private paint(screen: string[], width: number, height: number): string[] {
		let feet = screen.length - 1;
		while (feet >= 0 && feet >= screen.length - height && !screen[feet].includes(FEET)) feet--;
		if (!screen[feet]?.includes(FEET)) return screen;
		const lines = [...screen];
		lines[feet] = lines[feet].replace(FEET, "");
		const picture = this.picture();
		// Further up in the chat the text is as wide as it always was, so she steps aside.
		if (!picture || (this.tui.mode === "fullscreen" && !this.tui.isFollowingOutput)) return lines;
		// With one empty column before her, or the colour of a box beside her would reach her staff.
		const column = this.room(width);
		picture.forEach((line, i) => {
			const row = feet - picture.length + 1 + i;
			if (row >= 0) lines[row] = compositeTuiLine(lines[row], ` ${line}`, column, this.pictureWidth + 1, width);
		});
		return lines;
	}
}

/** The messages and other pieces in pi's chat, without the containers that only stack them. */
function partsOf(container: Container, chat: Container): Part[] {
	return container.children.flatMap((part) =>
		part.constructor === chat.constructor && !Object.hasOwn(part, "render") ? partsOf(part as Container, chat) : [part],
	);
}
