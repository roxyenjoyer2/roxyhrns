/** Fetches public web pages and turns them into readable text. */
import { type LookupAddress, lookup } from "node:dns";
import * as http from "node:http";
import * as https from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";

const MAX_BYTES = 2_000_000;
const TIMEOUT_MS = 20_000;
const MAX_REDIRECTS = 5;

// Two lists, because Node also matches IPv4 addresses against the rule for ::ffff:0:0/96.
const internal4 = new BlockList();
const internal6 = new BlockList();
for (const [net, bits] of [
	["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
	["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
	["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const)
	internal4.addSubnet(net, bits, "ipv4");
for (const [net, bits] of [
	["::", 96], ["::ffff:0:0", 96], ["64:ff9b::", 96], ["64:ff9b:1::", 48], ["2001:db8::", 32], ["2002::", 16],
	["fc00::", 7], ["fe80::", 10], ["ff00::", 8],
] as const)
	internal6.addSubnet(net, bits, "ipv6");

/** Whether an address is on the open internet, not this computer, the home network or a VPN. */
export function isPublicAddress(address: string): boolean {
	const family = isIP(address);
	return family === 4 ? !internal4.check(address, "ipv4") : family === 6 && !internal6.check(address, "ipv6");
}

type Allowed = (address: string) => boolean;

function get(url: URL, allowed: Allowed, signal?: AbortSignal): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }> {
	const refuse = () => new Error("That address is on this computer or the local network, which web_fetch may not open. Tell the user instead of trying another way.");
	// Checked while connecting, so the name can't point somewhere else a moment later.
	const checkedLookup: LookupFunction = (host, options, done) =>
		lookup(host, { ...options, all: true }, (error, found) => {
			const addresses = found as LookupAddress[];
			if (error) return done(error, "", 0);
			if (!addresses.length || !addresses.every((a) => allowed(a.address))) return done(refuse(), "", 0);
			if (options.all) (done as (e: null, a: LookupAddress[]) => void)(null, addresses);
			else done(null, addresses[0].address, addresses[0].family);
		});
	return new Promise((resolve, reject) => {
		const host = url.hostname.replace(/^\[|\]$/g, "");
		if (isIP(host) && !allowed(host)) return reject(refuse());
		const deadline = AbortSignal.timeout(TIMEOUT_MS);
		const request = (url.protocol === "https:" ? https : http).get(
			url,
			{
				lookup: checkedLookup,
				signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
				headers: {
					"user-agent": "Mozilla/5.0 (compatible; personal-assistant)",
					accept: "text/html,text/plain;q=0.9,application/json;q=0.8,*/*;q=0.5",
					"accept-encoding": "gzip, br, deflate",
				},
			},
			(response) => {
				const encoding = response.headers["content-encoding"];
				const unpack = encoding === "br" ? createBrotliDecompress() : encoding === "gzip" ? createGunzip() : encoding === "deflate" ? createInflate() : undefined;
				const stream = unpack ? response.pipe(unpack) : response;
				const chunks: Buffer[] = [];
				let size = 0;
				const finish = () => resolve({ status: response.statusCode ?? 0, headers: response.headers, body: Buffer.concat(chunks).subarray(0, MAX_BYTES) });
				response.on("error", reject);
				stream.on("error", reject);
				stream.on("end", finish);
				stream.on("data", (chunk: Buffer) => {
					chunks.push(chunk);
					size += chunk.length;
					if (size >= MAX_BYTES) {
						finish();
						// Stop unpacking too: a small file can unpack to gigabytes.
						stream.destroy();
						request.destroy();
					}
				});
			},
		);
		request.on("error", (error) => reject(deadline.aborted ? new Error("The page took too long to answer.") : error));
	});
}

/** What makes two addresses the same page: everything but http or https and the part after #. */
export function pageKey(address: string): string {
	const url = new URL(address);
	return url.host + url.pathname + url.search;
}

/** The addresses in something the user wrote, with or without https:// in front. */
export function addressesIn(text: string): string[] {
	const found = text.match(/https?:\/\/[^\s<>"'`]+|(?<![\w@.\/-])(?:[a-z\d-]{1,63}\.){1,8}[a-z]{2,24}(?![\w@-])(?::\d+)?(?:[\/?][^\s<>"'`]*)?/gi) ?? [];
	// A sentence may go on right after the address, so it counts with and without what looks like punctuation.
	return found
		.flatMap((address) => [address, address.replace(/[.,;:!?]+$/, ""), address.replace(/[).,;:!?\]]+$/, "")])
		.map((address) => (/^https?:/i.test(address) ? address : `https://${address}`))
		.filter((address) => URL.canParse(address));
}

export interface Page {
	url: string;
	title: string;
	text: string;
}

export async function fetchPage(address: string, signal?: AbortSignal, allowed: Allowed = isPublicAddress): Promise<Page> {
	let url = new URL(address);
	for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
		if (!/^https?:$/.test(url.protocol)) throw new Error("Only http and https addresses can be opened.");
		const { status, headers, body } = await get(url, allowed, signal);
		if (status >= 300 && status < 400 && headers.location) {
			url = new URL(headers.location, url);
			continue;
		}
		if (status >= 400) throw new Error(`The site answered with error ${status}.`);
		const type = (headers["content-type"] ?? "text/html").toLowerCase();
		if (!/^(text\/|application\/([\w.+-]*\+)?(json|xml|xhtml))/.test(type)) throw new Error(`This is not a readable page but ${type.split(";")[0]}.`);
		const charset = type.match(/charset="?([\w-]+)/)?.[1] ?? body.subarray(0, 2048).toString("latin1").match(/<meta[^>]+charset=["']?([\w-]+)/i)?.[1];
		let raw: string;
		try {
			raw = new TextDecoder(charset ?? "utf-8").decode(body);
		} catch {
			raw = new TextDecoder().decode(body);
		}
		const page = /html/.test(type) ? htmlToText(raw, url.href) : { title: "", text: raw };
		return { url: url.href, title: page.title, text: cleanText(page.text) };
	}
	throw new Error("The page redirects too many times.");
}

/** Drop invisible characters, which could hide text from the user but not from the model. */
export function cleanText(text: string): string {
	// biome-ignore lint/suspicious/noControlCharactersInRegex: removing them is the point
	return text.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u00ad\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]|[\u{e0000}-\u{e007f}]/gu, "").trim();
}

const ENTITIES: Record<string, string> = {
	amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…", copy: "©", reg: "®",
	lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", laquo: "«", raquo: "»", bull: "•", middot: "·", times: "×", rarr: "→",
	larr: "←", euro: "€", pound: "£", deg: "°", auml: "ä", ouml: "ö", uuml: "ü", Auml: "Ä", Ouml: "Ö", Uuml: "Ü", szlig: "ß", eacute: "é",
};
const decode = (text: string) =>
	text.replace(/&(?:#x([\da-f]{1,6})|#(\d{1,7})|(\w{1,10}));/gi, (all, hex, dec, name) => {
		if (name) return ENTITIES[name] ?? all;
		const code = hex ? Number.parseInt(hex, 16) : Number(dec);
		return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
	});

const RAW = new Set(["script", "style", "textarea", "title"]);
const SKIP = new Set(["nav", "footer", "aside", "svg", "noscript", "template", "iframe", "form", "button", "select"]);
const BLOCK = new Set("address article blockquote dd div dl dt fieldset figcaption figure header hr main ol p section table ul".split(" "));

/** One pass over the HTML, keeping headings, lists, links and code. Prefers <main> or <article>. */
export function htmlToText(html: string, base: string): { title: string; text: string } {
	const parts: { text: string; main: boolean }[] = [];
	const lower = html.toLowerCase();
	const tags = /<(\/?)([a-z][a-z0-9-]*)((?:"[^"]{0,4000}"|'[^']{0,4000}'|[^'"<>]){0,400})>|<!--|<[!?][^<>]{0,1000}>/gi;
	let title = "";
	let position = 0;
	let skipping: { tag: string; depth: number } | undefined;
	let main = 0;
	let pre = 0;
	let link: { href: string; from: number } | undefined;
	const put = (text: string) => text && parts.push({ text, main: main > 0 });
	const putText = (raw: string) => {
		if (skipping) return;
		const text = decode(raw);
		put(pre ? text : text.replace(/\s+/g, " "));
	};

	for (let match = tags.exec(html); match; match = tags.exec(html)) {
		putText(html.slice(position, match.index));
		position = tags.lastIndex;
		if (match[0] === "<!--") {
			const end = html.indexOf("-->", position);
			position = tags.lastIndex = end < 0 ? html.length : end + 3;
			continue;
		}
		if (!match[2]) continue; // <!doctype> and the like
		const closing = match[1] === "/";
		const tag = match[2].toLowerCase();
		if (!closing && RAW.has(tag)) {
			const end = lower.indexOf(`</${tag}`, position);
			if (tag === "title" && !title) title = decode(html.slice(position, end < 0 ? position : end)).replace(/\s+/g, " ").trim();
			position = tags.lastIndex = end < 0 ? html.length : end;
			continue;
		}
		if (skipping) {
			if (tag === skipping.tag) skipping.depth += closing ? -1 : 1;
			if (skipping.depth === 0) skipping = undefined;
			continue;
		}
		if (SKIP.has(tag)) {
			if (!closing && !match[3].endsWith("/")) skipping = { tag, depth: 1 };
			continue;
		}
		if (tag === "main" || tag === "article") main = Math.max(0, main + (closing ? -1 : 1));
		if (/^h[1-6]$/.test(tag)) put(closing ? "\n\n" : `\n\n${"#".repeat(Number(tag[1]))} `);
		else if (tag === "pre") {
			pre = Math.max(0, pre + (closing ? -1 : 1));
			put(closing ? "\n```\n\n" : "\n\n```\n");
		} else if (tag === "code" && !pre) put("`");
		else if (tag === "br") put("\n");
		else if (tag === "li") put(closing ? "" : "\n- ");
		else if (tag === "tr") put("\n");
		else if (tag === "td" || tag === "th") put(closing ? " | " : "");
		else if (tag === "a") {
			if (!closing) {
				const href = match[3].match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i);
				link = href ? { href: decode(href[1] ?? href[2] ?? href[3]), from: parts.length } : undefined;
			} else if (link) {
				const label = parts.slice(link.from).map((p) => p.text).join("").trim();
				if (label && !link.href.startsWith("#") && URL.canParse(link.href, base)) {
					const target = new URL(link.href, base);
					if (/^https?:$/.test(target.protocol) && target.href !== label) put(` (${target.href})`);
				}
				link = undefined;
			}
		} else if (BLOCK.has(tag)) put("\n\n");
	}
	putText(html.slice(position));

	const tidy = (chosen: typeof parts) =>
		chosen.map((p) => p.text).join("").replace(/[ \t]+\n/g, "\n").replace(/\n[ \t]+(?=\S)(?![^`]*```\n)/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
	const body = tidy(parts.filter((p) => p.main));
	return { title, text: body.length > 500 ? body : tidy(parts) };
}
