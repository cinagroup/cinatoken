// Optional real frontend builds. Identity providers, unrelated RPCs and model upstream stay local.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, X509Certificate } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:https";
import { createServer as httpServer } from "node:http";
import { connect } from "node:net";
import { createRequire } from "node:module";
import { join, resolve, sep } from "node:path";
import { buffer } from "node:stream/consumers";

const require = createRequire(import.meta.url);

async function forward(route, handler) {
	const request = route.request();
	const response = await handler(
		new Request(request.url(), {
			method: request.method(),
			headers: await request.allHeaders(),
			body: request.postDataBuffer(),
		}),
	);
	await route.fulfill({
		status: response.status,
		headers: {
			"content-type":
				response.headers.get("content-type") ?? "application/json",
			"cache-control": "no-store",
		},
		body: Buffer.from(await response.arrayBuffer()),
	});
}

async function asset(route, root, file) {
	const path = resolve(root, "." + file);
	assert.ok(path.startsWith(root + sep));
	await route.fulfill({ path });
}

/** Host a test-only loopback RPC session. Playwright intercepts HTTP before either web app can leave the machine. */
export async function browserFixture(t, checkout) {
	const { chromium, webkit } = require("playwright");
	const engine = process.env.CINASEEK_SMOKE_BROWSER_ENGINE ?? "chromium";
	assert.ok(
		["chromium", "webkit"].includes(engine),
		"CINASEEK_SMOKE_BROWSER_ENGINE must be chromium or webkit",
	);
	if (engine === "webkit") {
		assert.ok(
			!process.env.CINASEEK_SMOKE_CHROMIUM &&
				!process.env.CINASEEK_SMOKE_ELECTRON &&
				process.env.CINASEEK_SMOKE_XDG !== "true",
			"WebKit requires a separate run without Chromium, Electron or XDG",
		);
	}
	if (process.env.CINASEEK_SMOKE_XDG === "true") {
		assert.ok(
			process.env.CINASEEK_SMOKE_ELECTRON,
			"XDG test requires CINASEEK_SMOKE_ELECTRON",
		);
	}
	const { WebSocketServer } = createRequire(resolve("package.json"))("ws");
	const { RpcTarget, newWebSocketRpcSession } = createRequire(
		join(checkout, "packages/workshop-frontend/package.json"),
	)("capnweb");
	const seekRoot = resolve(
		process.env.CINASEEK_SMOKE_WEB ||
			join(checkout, "packages/workshop-frontend/dist"),
	);
	const tokenRoot = resolve(process.env.CINATOKEN_SMOKE_WEB || "../web/dist");
	const temp = await mkdtemp("/tmp/seek-browser-");
	const key = join(temp, "key.pem");
	const cert = join(temp, "cert.pem");
	let server, handleIdentity, fingerprint;
	const portal = await readFile(join(tokenRoot, "index.html"));
	try {
		execFileSync(
			"openssl",
			[
				"req",
				"-nodes",
				"-new",
				"-x509",
				"-newkey",
				"rsa:2048",
				"-days",
				"1",
				"-subj",
				"/CN=127.0.0.1",
				"-keyout",
				key,
				"-out",
				cert,
			],
			{ stdio: "ignore" },
		);
		// Serve the top-level document over the real loopback socket so Chromium
		// assigns the same local network address space as the test WebSocket.
		const shell = await readFile(join(seekRoot, "index.html"));
		const shellHeaders = {
			"Content-Type": "text/html",
			"Cache-Control": "no-store",
			"Content-Security-Policy":
				"script-src 'self'; object-src 'none'; base-uri 'self'",
		};
		const publicKey = new X509Certificate(await readFile(cert)).publicKey;
		fingerprint = createHash("sha256")
			.update(publicKey.export({ type: "spki", format: "der" }))
			.digest("base64");
		server = createServer(
			{ key: await readFile(key), cert: await readFile(cert) },
			async (req, res) => {
				// Keep the initial Electron landing document inert until its UI routes are installed.
				if (
					req.url === "/" &&
					req.headers.host === "seek.example" &&
					req.headers["user-agent"]?.includes("CinaSeekDesktop/")
				) {
					res.writeHead(200, shellHeaders).end("<!DOCTYPE html>");
					return;
				}
				if (
					req.headers.host === "token.seek.example" ||
					req.headers.host === "identity.example.invalid"
				) {
					const address = "https://" + req.headers.host;
					const url = new URL(req.url, address);
					const userPost =
						req.method === "POST" &&
						address === "https://token.seek.example" &&
						url.pathname === "/api/user/cinaseek";
					if (url.origin !== address || (req.method !== "GET" && !userPost)) {
						res.writeHead(404).end();
						return;
					}
					if (
						url.origin === "https://token.seek.example" &&
						url.pathname === "/account"
					) {
						res
							.writeHead(200, {
								"content-type": "text/html",
								"cache-control": "no-store",
							})
							.end(portal);
						return;
					}
					try {
						const reply = await handleIdentity(
							new Request(url, {
								method: req.method,
								headers: req.headers,
								body: userPost ? await buffer(req) : undefined,
							}),
						);
						const headers = Object.fromEntries(reply.headers);
						const cookies = reply.headers.getSetCookie();
						if (cookies.length) headers["set-cookie"] = cookies;
						res
							.writeHead(reply.status, headers)
							.end(Buffer.from(await reply.arrayBuffer()));
					} catch (error) {
						res.writeHead(500).end();
						throw error;
					}
					return;
				}
				res.writeHead(200, shellHeaders).end(shell);
			},
		);
	} finally {
		await rm(temp, { recursive: true });
	}
	const sockets = new WebSocketServer({ server });
	t.after(() => {
		for (const conn of sockets.clients) conn.terminate();
		sockets.close();
		server.close();
	});
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	const origin = "https://seek.example";
	// Chromium follows OIDC redirects outside Playwright route interception. Tunnel
	// these fixture hostnames to the same loopback TLS listener without any external DNS.
	const tunnel = httpServer((_, response) => response.writeHead(403).end());
	tunnel.on("connect", (request, socket, head) => {
		if (
			![
				"seek.example:443",
				"identity.example.invalid:443",
				"token.seek.example:443",
			].includes(request.url)
		)
			return socket.destroy();
		const dest = connect(server.address().port, "127.0.0.1", () => {
			socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
			if (head.length) dest.write(head);
			socket.pipe(dest).pipe(socket);
		});
		socket.on("error", () => dest.destroy());
		dest.on("error", () => socket.destroy());
		socket.on("close", () => dest.destroy());
		dest.on("close", () => socket.destroy());
	});
	tunnel.listen(0, "127.0.0.1");
	await once(tunnel, "listening");
	t.after(() => tunnel.close());
	return {
		origin,
		async verify({
			keyId,
			newSeekSession,
			identity,
			linked,
			models,
			otherModels,
			handoff,
			catalogRequest,
		}) {
			let modelRequests = 0;
			class User extends RpcTarget {
				whoami() {
					return { id: "qa", name: "QA", type: "user" };
				}
				amIAdmin() {
					return false;
				}
				getUiFeatureFlags() {
					return {};
				}
				isOnboardingCompleted() {
					return true;
				}
				listGadgets() {
					return [];
				}
				listBlueprints() {
					return [];
				}
				listGatekeeperVendors() {
					return [];
				}
				async listModels(includeToken) {
					modelRequests++;
					if (!includeToken) return [];
					// The ordinary option lets the browser wait for the entire model list to render.
					return [
						...(await models()),
						{ type: "agent", id: "qa-local", name: "QA local model" },
					];
				}
				getAvatar() {
					return null;
				}
				getCloudflareUsage() {
					return null;
				}
				getServerConfig() {
					return {};
				}
				listOutputs() {
					return { outputs: [] };
				}
			}
			class Backend extends RpcTarget {
				authenticateFromCfAccess() {
					return new User();
				}
				getServerConfig() {
					return { signupsEnabled: false };
				}
				ping() {}
			}
			sockets.on("connection", (socket) =>
				newWebSocketRpcSession(socket, new Backend()),
			);
			const handoffUrl =
				"https://token.seek.example/api/integrations/cinaseek/v1";
			const redirects = [];
			handleIdentity = async (req) => {
				if (req.url !== handoffUrl) return identity.request(req);
				const response = await handoff(req);
				redirects.push({
					status: response.status,
					target:
						response.headers.get("location") === origin + "/token/account",
					anonymous: ![
						"authorization",
						"cookie",
						"referer",
						"cf-access-jwt-assertion",
					].some((key) => req.headers.has(key)),
				});
				return response;
			};
			const launchOptions = {
				proxy: {
					server: "http://127.0.0.1:" + tunnel.address().port,
					bypass: "127.0.0.1",
				},
				headless: true,
			};
			const browser =
				engine === "webkit"
					? await webkit.launch(launchOptions)
					: await chromium.launch({
							...launchOptions,
							executablePath: process.env.CINASEEK_SMOKE_CHROMIUM || undefined,
							args: [
								"--disable-quic",
								"--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
							],
						});
			t.diagnostic("Playwright " + engine + " " + browser.version());
			try {
				for (const [lang, width, height, shell] of [
					["zh-CN", 1280, 800, "CinaSeekDesktop"],
					["en", 320, 700],
					["zh-CN", 1440, 960],
					["zh-TW", 375, 812],
					["en", 390, 844, "CinaSeekMobile"],
				]) {
					const errors = [];
					const mobile = width < 600;
					const activate = (button) => (mobile ? button.tap() : button.click());
					const desktop =
						shell === "CinaSeekDesktop" && process.env.CINASEEK_SMOKE_ELECTRON
							? await (
									await import("./cinaseek-electron-fixture.mjs")
								).desktopFixture(
									t,
									checkout,
									tunnel.address().port,
									fingerprint,
								)
							: null;
					const watchPage = (page) => {
						page.setDefaultTimeout(10000);
						page.on("pageerror", () => errors.push("pageerror"));
						page.on("console", (m) => {
							// WebKit reports Chromium's virtual keyboard viewport hint as an error.
							if (
								engine === "webkit" &&
								m.location().url.startsWith(origin + "/") &&
								m.text() ===
									'Viewport argument key "interactive-widget" not recognized and ignored.'
							)
								return;
							if (
								m.location().url === "https://token.seek.example/api/user/me" &&
								m.text().includes("401")
							)
								return;
							if (["error", "warning"].includes(m.type()))
								errors.push(m.type());
						});
					};
					let differentAccount = false;
					const openPage = async (agent) => {
						const seekRequest = newSeekSession();
						const otherRequest = agent && newSeekSession(true);
						const page =
							agent && desktop
								? desktop.page
								: desktop?.systemBrowser
									? desktop.systemBrowser.pages()[0]
									: await browser.newPage({
											ignoreHTTPSErrors: true,
											...(agent && {
												userAgent: "Mozilla/5.0 " + agent + "/1.0",
											}),
											serviceWorkers: "block",
											viewport: { width, height },
											isMobile: mobile,
											hasTouch: mobile,
											locale: lang,
											colorScheme: lang === "zh-TW" ? "dark" : "light",
										});
						watchPage(page);
						await page.context().route("**/*", async (route) => {
							const url = new URL(route.request().url());
							if (
								["token.cinaseek.si", "api.token.cinaseek.si"].includes(
									url.hostname,
								)
							) {
								errors.push("production host");
								return route.abort();
							}
							const path = url.pathname;
							if (url.origin === origin) {
								if (path === "/token-catalog/v1/models")
									return forward(route, catalogRequest);
								if (path.startsWith("/api/token/v1/"))
									return forward(
										route,
										differentAccount && otherRequest
											? otherRequest
											: seekRequest,
									);
								if (path === "/api/session" || path === "/api/site-logo")
									return route.fulfill({ status: 204 });
								if (path === "/" || path.startsWith("/token/"))
									return route.continue();
								return asset(route, seekRoot, path);
							}
							if (url.origin === identity.issuer) return route.continue();
							if (url.origin === "https://token.seek.example") {
								if (path === "/account" || url.href === handoffUrl)
									return route.continue();
								if (path.startsWith("/web-assets/"))
									return asset(
										route,
										tokenRoot,
										path.slice("/web-assets".length),
									);
								// WebKit attaches HttpOnly cookies after Playwright interception.
								// Let the loopback TLS server receive the browser's actual headers.
								if (
									path.startsWith("/api/auth/") ||
									path.startsWith("/api/user/")
								)
									return route.continue();
								if (path.endsWith(".png") || path.endsWith(".ico"))
									return route.fulfill({ status: 204 });
							}
							return route.abort();
						});
						return page;
					};
					let page = await openPage();
					const client = shell ? await openPage(shell) : null;
					let picker;
					const layout = async () =>
						assert.equal(
							await page.evaluate(
								() => document.documentElement.scrollWidth > innerWidth,
							),
							false,
						);
					const verifySelection = async (canChat) => {
						const before = modelRequests;
						const openSelector = async () => {
							await page.goto(origin + "/?lang=" + lang);
							const selector = page.getByRole("button", {
								name: "Select model",
							});
							await selector.waitFor();
							await selector.click();
							await page
								.getByRole("menuitem", { name: "QA local model" })
								.waitFor();
							assert.doesNotMatch(await selector.innerText(), /CinaToken/);
							return selector;
						};
						const selector = await openSelector();
						const paid = page.getByRole("menuitem", {
							name: /CinaToken · text/,
						});
						if (canChat) {
							await paid.waitFor();
							assert.match(await paid.innerText(), /付费|付費|Paid/);
							await paid.click();
							await selector
								.getByText("CinaToken · text", { exact: true })
								.waitFor();
							assert.equal(
								await page.evaluate(() =>
									localStorage.getItem("lastSelectedModel"),
								),
								"__gadgets_no_agent__",
							);
							await openSelector();
							await paid.waitFor();
						} else {
							assert.equal(await paid.count(), 0);
						}
						await page.keyboard.press("Escape");
						// Each full home-page load must fetch the model list only once.
						assert.equal(modelRequests - before, canChat ? 2 : 1);
					};
					try {
						const start = origin + "/token/account?lang=" + lang;
						if (!shell && lang === "en") {
							await page.goto(origin + "/token/models?lang=en");
							await page.locator('a[href^="/token/models/"]').first().waitFor();
							await page
								.locator('a[href="https://token.seek.example"]')
								.first()
								.waitFor();
							assert.equal(
								await page.locator('a[href*="token.cinaseek.si"]').count(),
								0,
							);
							t.diagnostic(
								"Staged browser catalog and portal link are isolated",
							);
						}
						if (client) {
							await client.goto(start);
							const anchor = client.locator('a[href="' + handoffUrl + '"]');
							await anchor.waitFor();
							assert.equal(await anchor.getAttribute("target"), "_blank");
							assert.match(await anchor.getAttribute("rel"), /noreferrer/);
							assert.equal((await linked()).status, "unlinked");
							// A system browser uses its own cookies and its own Access assertion.
							if (desktop?.systemBrowser) {
								const beforeHandoff = redirects.length;
								page = await desktop.handoff(anchor);
								watchPage(page);
								await page.waitForURL(origin + "/token/account");
								assert.deepEqual(redirects.slice(beforeHandoff), [
									{ status: 303, target: true, anonymous: true },
								]);
								t.diagnostic(
									"Electron opened the fixed portal URL in the isolated XDG default browser",
								);
							} else {
								const redirect = page.waitForResponse(
									(res) => res.url() === handoffUrl,
								);
								await page.goto(
									desktop
										? await desktop.handoff(anchor)
										: await anchor.getAttribute("href"),
								);
								assert.equal((await redirect).status(), 303);
							}
							assert.equal(page.url(), origin + "/token/account");
						} else await page.goto(start);
						const link = page.getByRole("button", {
							name: /关联 CinaToken|連結 CinaToken|Link CinaToken/,
						});
						const disconnect = page
							.getByRole("button", { name: /解除关联|解除連結|Disconnect/ })
							.last();
						const before = identity.completed();
						if (lang === "en")
							await page.addInitScript(() => {
								window.open = () => null;
							});
						await activate(link);
						const signIn = page
							.getByRole("button", {
								name: /Sign in with CinaAuth|使用 CinaAuth 登录|CinaAuth でログイン|CinaAuth로 로그인/,
							})
							.last();
						await signIn.waitFor();
						const pendingUrl = new URL(page.url());
						assert.ok(pendingUrl.searchParams.get("seek"));
						await activate(signIn);
						const approve = page.getByRole("button", {
							name: /Approve and return|授权并返回|承認して|승인하고/,
						});
						await approve.waitFor();
						assert.equal(identity.completed(), before + 1);
						const session = (
							await page.context().cookies("https://token.seek.example")
						).find((c) => c.name === "cinatoken_session");
						assert.ok(
							session?.secure && session.httpOnly && session.sameSite === "Lax",
						);
						assert.equal(
							new URL(page.url()).searchParams.get("seek"),
							pendingUrl.searchParams.get("seek"),
						);
						const chat = page.getByRole("checkbox").first();
						assert.equal(await chat.isChecked(), false);
						if (lang !== "en") {
							await chat.check();
							assert.ok(await approve.isDisabled());
							await page
								.locator("select")
								.filter({ hasText: "QA Key" })
								.selectOption(keyId);
						}
						await layout();
						await activate(approve);
						await page.getByText("USD 9.999986").waitFor();
						assert.equal(new URL(page.url()).hash, "");
						const state = await linked();
						assert.equal(state.status, "active");
						assert.equal(state.chat, lang !== "en");
						assert.equal((await models()).length, lang !== "en" ? 1 : 0);
						await layout();
						if (client) {
							assert.equal(
								(await client.context().cookies("https://token.seek.example"))
									.length,
								0,
							);
							const foreground = async () => {
								if (desktop) return desktop.show();
								await client.bringToFront();
								await client.evaluate((isDesktop) => {
									if (isDesktop) window.dispatchEvent(new Event("focus"));
									else document.dispatchEvent(new Event("visibilitychange"));
								}, shell === "CinaSeekDesktop");
							};
							await foreground();
							await client.getByText("USD 9.999986").waitFor();
							// Change only the assertion delivered to the client. The portal and
							// external browser keep their original sessions and active grant.
							if (desktop) await desktop.hide();
							differentAccount = true;
							await foreground();
							await client.locator('a[href="' + handoffUrl + '"]').waitFor();
							assert.equal(await client.getByText("USD 9.999986").count(), 0);
							assert.deepEqual(await otherModels(), []);
							assert.equal((await linked()).status, "active");
							if (desktop) await desktop.hide();
							differentAccount = false;
							await foreground();
							await client.getByText("USD 9.999986").waitFor();
							t.diagnostic(
								shell +
									" cleared the prior balance on identity change and restored the correct account",
							);
							if (desktop) await desktop.hide();
							await page.bringToFront();
						}
						if (!client) {
							await verifySelection(state.chat);
							await page.goto(start);
							await page.getByText("USD 9.999986").waitFor();
						}
						// Keep the home page and its original RPC session open while
						// switching only the identity used for same-origin HTTP requests.
						if (desktop || (!shell && lang === "zh-TW")) {
							picker = desktop ? client : await openPage("CinaSeekMobile");
							if (desktop) await desktop.show();
							await picker.goto(origin + "/?lang=" + lang);
							const selector = picker.getByRole("button", {
								name: "Select model",
							});
							const paid = picker.getByRole("menuitem", {
								name: /CinaToken · text/,
							});
							const ordinary = picker.getByRole("menuitem", {
								name: "QA local model",
							});
							const resume = async (other) => {
								if (desktop) await desktop.hide();
								differentAccount = other;
								const status = picker.waitForResponse(
									origin + "/api/token/v1/status",
								);
								if (desktop) await desktop.show();
								else
									await picker.evaluate(() =>
										window.dispatchEvent(new Event("focus")),
									);
								assert.equal((await status).status(), 200);
							};
							await activate(selector);
							await activate(paid);
							await selector
								.getByText("CinaToken · text", { exact: true })
								.waitFor();
							await resume(true);
							await selector.getByText("No agent").waitFor();
							await activate(selector);
							await ordinary.waitFor();
							assert.equal(await paid.count(), 0);
							assert.equal((await models()).length, 1);
							await picker.keyboard.press("Escape");
							await resume(false);
							await activate(selector);
							await paid.waitFor();
							assert.doesNotMatch(await selector.innerText(), /CinaToken/);
							await activate(ordinary);
							await resume(false);
							await activate(selector);
							await paid.waitFor();
							assert.match(await selector.innerText(), /QA local model/);
							await activate(paid);
							await selector
								.getByText("CinaToken · text", { exact: true })
								.waitFor();
							if (desktop) {
								t.diagnostic(
									"Electron model picker cleared the previous grant on window return and preserved ordinary choices",
								);
								await picker.goto(start);
								await picker.getByText("USD 9.999986").waitFor();
								await desktop.hide();
								picker = undefined;
							}
							await page.bringToFront();
						}
						await page.locator('main a[href="/token/usage"]').last().click();
						await page.getByText("USD 0.000014").last().waitFor();
						await layout();
						await activate(disconnect);
						await activate(disconnect);
						await link.waitFor();
						assert.equal((await linked()).status, "unlinked");
						if (picker) {
							await picker.bringToFront();
							await picker.evaluate(() =>
								document.dispatchEvent(new Event("visibilitychange")),
							);
							const selector = picker.getByRole("button", {
								name: "Select model",
							});
							await selector.getByText("No agent").waitFor();
							await selector.tap();
							await picker
								.getByRole("menuitem", { name: "QA local model" })
								.waitFor();
							assert.equal(
								await picker
									.getByRole("menuitem", { name: /CinaToken/ })
									.count(),
								0,
							);
							await picker.close();
							picker = undefined;
							t.diagnostic(
								"Open mobile picker dropped stale grants on account change and revocation, retaining ordinary choices",
							);
						}
						if (!client && state.chat) await verifySelection(false);
						if (!client)
							t.diagnostic(
								"Home model picker and payment opt-in passed in " + lang,
							);
						if (client) {
							if (desktop) await desktop.show();
							else {
								await client.bringToFront();
								await client.evaluate(() =>
									window.dispatchEvent(new Event("focus")),
								);
							}
							await client.locator('a[href="' + handoffUrl + '"]').waitFor();
							assert.equal(await client.getByText("USD 9.999986").count(), 0);
						}
						assert.deepEqual(errors, []);
						if (desktop)
							t.diagnostic(
								"Electron external link, return and revocation passed",
							);
						t.diagnostic(
							"OIDC sign-in, pairing, billing and revocation passed in " +
								lang +
								(shell ? " with " + shell + " return" : ""),
						);
					} finally {
						if (!desktop) await picker?.close();
						if (!desktop) await client?.close();
						await page.close();
					}
				}
			} finally {
				await browser.close();
			}
		},
	};
}
