import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { gzipSync } from "node:zlib";
import { addressesIn, cleanText, fetchPage, htmlToText, isPublicAddress, pageKey } from "../extensions/roxy/page.ts";

const text = (html: string) => htmlToText(html, "https://example.org/dir/page").text;

test("only addresses on the open internet are public", () => {
	for (const a of ["127.0.0.1", "10.1.2.3", "192.168.178.1", "172.20.0.2", "100.67.1.1", "169.254.169.254", "0.0.0.0", "::1", "::", "fe80::1", "fd7a:115c::1", "::ffff:127.0.0.1", "::ffff:8.8.8.8", "nonsense"])
		assert.equal(isPublicAddress(a), false, a);
	for (const a of ["1.1.1.1", "140.82.121.4", "2606:4700::1111"]) assert.equal(isPublicAddress(a), true, a);
});

test("HTML becomes readable text", () => {
	assert.equal(text("<h2>Title</h2><p>One &amp; two&nbsp;&#8211; <b>three</b></p>"), "## Title\n\nOne & two – three");
	assert.equal(text("<ul><li>a<li>b</ul>"), "- a\n- b");
	assert.equal(text('<p>See <a href="../x?a=1&amp;b=2">this</a>, <a href="#top">top</a> <a href="javascript:alert(1)">js</a></p>'), "See this (https://example.org/x?a=1&b=2), top js");
	assert.equal(text("<pre>if x:\n    y\n</pre>"), "```\nif x:\n    y\n\n```");
	assert.equal(text("<nav>menu <nav>sub</nav> x</nav><script>if (a<b) '</p>'</script><style>p{}</style><!-- <p>no</p> --><p>yes</p><footer>f</footer>"), "yes");
	assert.equal(htmlToText("<title>A &lt; B</title><p>x</p>", "https://e.org").title, "A < B");
	assert.equal(text('<?xml version="1.0"?><!DOCTYPE html><p>x</p>'), "x");
	const long = "word ".repeat(200);
	assert.equal(text(`<div>sidebar</div><article><p>${long}</p></article><div>ads</div>`), long.trim());
});

test("hostile HTML is handled quickly", () => {
	const start = performance.now();
	for (const piece of ['<a "', "<a ", "<script", "<nav>", "<!--", "<a href='", "<!", "<?x ", "&#", "\n ", "`"]) text(piece.repeat(400_000 / piece.length));
	assert.ok(performance.now() - start < 3000, `${performance.now() - start} ms`);
});

test("invisible characters are removed", () => assert.equal(cleanText("a\u200bb\u202ec\x1b[31m\u{e0041}d\ne"), "abc[31md\ne"));

test("addresses the user wrote are recognised", () => {
	const knows = (said: string, url: string) => addressesIn(said).map(pageKey).includes(pageKey(url));
	for (const [said, url] of [
		["open example.com please", "https://example.com/"],
		["open example.com/?note=hello and", "http://example.com/?note=hello"],
		["See https://e.org/a_(b).", "https://e.org/a_(b)"],
		["(https://e.org/x#part)", "https://e.org/x"],
		["is wiki.archlinux.org/title/Bubblewrap, right?", "https://wiki.archlinux.org/title/Bubblewrap"],
	])
		assert.ok(knows(said, url), said);
	for (const [said, url] of [
		["open example.com", "https://example.com/?key=secret"],
		["open example.com", "https://secret.example.com/"],
		["open example.com", "https://example.com:8443/"],
		["mail me@example.com", "https://example.com/"],
		["open notexample.com", "https://example.com/"],
	])
		assert.ok(!knows(said, url), `${said} -> ${url}`);
	const start = performance.now();
	for (const piece of ["a.", "a-", "a", "https://", "a.b/"]) addressesIn(piece.repeat(200_000 / piece.length));
	assert.ok(performance.now() - start < 2000, `${performance.now() - start} ms`);
});

let server: Server;
let base = "";
before(async () => {
	server = createServer((request, response) => {
		if (request.url === "/gzip") {
			response.writeHead(200, { "content-type": "text/html", "content-encoding": "gzip" });
			response.end(gzipSync("<title>T</title><p>packed</p>"));
		} else if (request.url === "/bomb") {
			response.writeHead(200, { "content-type": "text/plain", "content-encoding": "gzip" });
			response.end(gzipSync(Buffer.alloc(50_000_000, "a")));
		} else if (request.url === "/latin1") {
			response.writeHead(200, { "content-type": "text/plain; charset=iso-8859-1" });
			response.end(Buffer.from("gr\u00fcn", "latin1"));
		} else if (request.url === "/image") {
			response.writeHead(200, { "content-type": "image/png" });
			response.end("x");
		} else if (request.url === "/loop") {
			response.writeHead(302, { location: "/loop" });
			response.end();
		} else if (request.url === "/inside") {
			response.writeHead(302, { location: `http://127.0.0.2:${(server.address() as AddressInfo).port}/gzip` });
			response.end();
		} else {
			response.writeHead(404);
			response.end();
		}
	});
	await new Promise<void>((resolve) => server.listen(0, "0.0.0.0", resolve));
	base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => {
	server.close();
	server.closeAllConnections();
});

test("this computer and the local network are off limits", async () => {
	await assert.rejects(fetchPage(`${base}/gzip`), /local network/);
	await assert.rejects(fetchPage(`${base.replace("127.0.0.1", "localhost")}/gzip`), /local network/);
	await assert.rejects(fetchPage(`${base.replace("127.0.0.1", "0x7f.1")}/gzip`), /local network/);
	await assert.rejects(fetchPage("file:///etc/passwd"), /Only http/);
});

test("pages are unpacked, limited, decoded, and redirects are checked again", async () => {
	const here = (address: string) => address === "127.0.0.1";
	const open = (path: string) => fetchPage(base + path, undefined, here);
	assert.deepEqual(await open("/gzip"), { url: `${base}/gzip`, title: "T", text: "packed" });
	assert.equal((await open("/bomb")).text.length, 2_000_000);
	const before = performance.eventLoopUtilization();
	await new Promise((resolve) => setTimeout(resolve, 300));
	assert.ok(performance.eventLoopUtilization(before).utilization < 0.5, "still unpacking after the limit");
	assert.equal((await open("/latin1")).text, "grün");
	await assert.rejects(open("/image"), /image\/png/);
	await assert.rejects(open("/loop"), /too many/);
	await assert.rejects(open("/inside"), /local network/);
	await assert.rejects(open("/missing"), /404/);
});
