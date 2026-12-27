// Exercise the built desktop shell without touching a user's profile or opening their default browser.
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import assert from "node:assert/strict";
import {
	copyFile,
	mkdir,
	mkdtemp,
	readFile,
	rm,
	writeFile,
} from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";

// Install the HTTPS handler exclusively inside this test's temporary XDG environment.
// The launch command is limited to the one credential-free portal link.
async function isolatedBrowser(chromium, profile, env, networkArgs) {
	const binary = process.env.CINASEEK_SMOKE_CHROMIUM;
	assert.ok(process.platform === "linux" && binary && isAbsolute(binary));
	assert.ok(env.DISPLAY && !/\s/.test(profile));
	const applications = join(profile, "share/applications");
	const launcher = join(profile, "open-browser");
	const name = "seek-test-browser.desktop";
	Object.assign(env, {
		XDG_CONFIG_HOME: join(profile, "config"),
		XDG_DATA_HOME: join(profile, "share"),
		XDG_CACHE_HOME: join(profile, "cache"),
		XDG_RUNTIME_DIR: join(profile, "run"),
		XDG_CONFIG_DIRS: join(profile, "config"),
		XDG_DATA_DIRS: join(profile, "share"),
		XDG_CURRENT_DESKTOP: "X-Generic",
		DBUS_SESSION_BUS_ADDRESS: "unix:path=" + join(profile, "unused-bus"),
		BROWSER: "/bin/false",
		CINASEEK_TEST_BROWSER: binary,
	});
	await mkdir(applications, { recursive: true });
	await mkdir(env.XDG_CONFIG_HOME);
	await mkdir(env.XDG_RUNTIME_DIR, { mode: 0o700 });
	await writeFile(
		join(applications, name),
		"[Desktop Entry]\nType=Application\nName=Isolated Chrome\nExec=" +
			launcher +
			" %u\nMimeType=x-scheme-handler/https;\n",
	);
	await writeFile(
		join(env.XDG_CONFIG_HOME, "mimeapps.list"),
		"[Default Applications]\nx-scheme-handler/https=" + name + ";\n",
	);
	await writeFile(
		launcher,
		`#!/bin/sh
set -eu
[ "$#" -eq 1 ] && [ "$1" = "https://token.seek.example/api/integrations/cinaseek/v1" ] || exit 1
printf 'opened\\n' >> "$HOME/xdg-handoff"
exec "$CINASEEK_TEST_BROWSER" "--user-data-dir=$HOME/browser" --no-first-run --no-default-browser-check ${networkArgs.map((arg) => "'" + arg + "'").join(" ")} --new-tab "$1"
`,
		{ mode: 0o700 },
	);
	assert.equal(
		execFileSync("xdg-mime", ["query", "default", "x-scheme-handler/https"], {
			env,
			encoding: "utf8",
			timeout: 5000,
		}).trim(),
		name,
	);
	// Use the browser's normal profile singleton to receive the tab from xdg-open.
	return chromium.launchPersistentContext(join(profile, "browser"), {
		env,
		executablePath: binary,
		headless: false,
		chromiumSandbox: true,
		args: networkArgs,
		serviceWorkers: "block",
		locale: "zh-CN",
		viewport: { width: 1280, height: 800 },
	});
}

export async function desktopFixture(t, checkout, port, fingerprint) {
	const { chromium } = createRequire(import.meta.url)("playwright");
	const root = join(checkout, "packages/app-electron");
	const source = join(root, "dist");
	const profile = await mkdtemp(join(tmpdir(), "seek-shell-"));
	let app, processHandle, systemBrowser;
	const xdg = process.env.CINASEEK_SMOKE_XDG === "true";
	t.after(async () => {
		try {
			await Promise.all([app?.close(), systemBrowser?.close()]);
		} finally {
			if (
				processHandle?.pid &&
				processHandle.exitCode === null &&
				!processHandle.signalCode
			) {
				const closed = once(processHandle, "exit");
				processHandle.kill();
				await closed;
			}
			await rm(profile, { recursive: true, force: true });
		}
	});
	const dist = join(profile, "dist");
	await mkdir(dist);
	await mkdir(join(profile, "build"));
	await copyFile(
		join(root, "build/logo-rounded-3px.png"),
		join(profile, "build/logo-rounded-3px.png"),
	);
	for (const file of [
		"main.js",
		"desktop-menu-protocol.js",
		"permission-policy.js",
		"preload.cjs",
	])
		await copyFile(join(source, file), join(dist, file));
	const policy = await readFile(join(source, "navigation-policy.js"), "utf8");
	assert.equal(policy.split("https://cinaseek.ai").length, 2);
	await writeFile(
		join(dist, "navigation-policy.js"),
		policy.replace("https://cinaseek.ai", "https://seek.example"),
	);
	await writeFile(
		join(profile, "package.json"),
		JSON.stringify({
			name: "seek-isolated-test",
			version: "1.0.0",
			main: "boot.js",
			type: "module",
		}),
	);
	// In XDG mode use Electron's actual shell.openExternal implementation.
	await writeFile(
		join(profile, "boot.js"),
		`
		import { shell, BrowserWindow } from 'electron';
		import { createInterface } from 'node:readline';
		if (!${xdg}) shell.openExternal = async url => {
			if (url !== "https://token.seek.example/api/integrations/cinaseek/v1")
				throw new Error("Unexpected external target");
			process.stdout.write("handoff\\n");
		};
		createInterface({input:process.stdin}).on("line", command => {
			const win = BrowserWindow.getAllWindows()[0];
			if (command === 'hide') win.hide();
			if (command === 'show') { win.show(); win.focus(); }
		});
		await import('./dist/main.js');
	`,
	);
	assert.ok(Number.isInteger(port) && port > 0 && port < 65536);
	const env = { HOME: profile, LANG: "en_US.UTF-8" };
	for (const name of ["PATH", "DISPLAY", "XAUTHORITY", "CHROME_DEVEL_SANDBOX"])
		if (process.env[name]) env[name] = process.env[name];
	assert.match(fingerprint, /^[A-Za-z0-9+/]{43}=$/);
	const networkArgs = [
		"--proxy-server=http://127.0.0.1:" + port,
		"--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
		"--ignore-certificate-errors-spki-list=" + fingerprint,
		"--disable-background-networking",
		"--disable-quic",
		"--disable-gpu",
		"--ozone-platform=x11",
	];
	if (xdg)
		systemBrowser = await isolatedBrowser(chromium, profile, env, networkArgs);
	processHandle = spawn(
		process.env.CINASEEK_SMOKE_ELECTRON,
		[
			"--remote-debugging-port=0",
			"--remote-debugging-address=127.0.0.1",
			"--user-data-dir=" + join(profile, "session"),
			...networkArgs,
			profile,
		],
		{ env, cwd: profile },
	);
	const ready = Promise.withResolvers();
	processHandle.once("error", ready.reject);
	processHandle.once("exit", () =>
		ready.reject(
			new Error("Isolated desktop exited before opening the window"),
		),
	);
	const diagnostics = createInterface({ input: processHandle.stderr });
	diagnostics.on("line", (line) => {
		const endpoint =
			/^DevTools listening on (ws:\/\/127[.]0[.]0[.]1:\d+\/devtools\/browser\/[a-f0-9-]+)$/.exec(
				line,
			);
		if (endpoint) ready.resolve(endpoint[1]);
		if (line.includes("FATAL")) t.diagnostic(line.slice(0, 154));
	});
	let handedOff = 0;
	createInterface({ input: processHandle.stdout }).on("line", (line) => {
		if (line === "handoff") handedOff++;
	});
	const timeout = setTimeout(
		() => ready.reject(new Error("Timed out starting Electron")),
		15000,
	);
	const url = await ready.promise.finally(() => clearTimeout(timeout));
	// Focus emulation hides OS window transitions from the client.
	app = await chromium.connectOverCDP(url, {
		noDefaults: true,
		timeout: 15000,
	});
	const context = app.contexts()[0];
	const page =
		context.pages()[0] ??
		(await context.waitForEvent("page", { timeout: 15000 }));
	await page.waitForURL("https://seek.example/", { timeout: 12000 });
	assert.match(
		await page.evaluate(() => navigator.userAgent),
		/CinaSeekDesktop\//,
	);
	assert.equal(
		await page.evaluate(() => typeof window.cinaseekDesktop?.openMenu),
		"function",
	);
	async function transition(action, visibility) {
		processHandle.stdin.write(action + "\n");
		await page.waitForFunction(
			(state) => document.visibilityState === state,
			visibility,
			{ polling: 100, timeout: 4500 },
		);
	}
	const hide = () => transition("hide", "hidden");
	return {
		page,
		systemBrowser,
		async handoff(anchor) {
			const [opened] = await Promise.all([
				systemBrowser?.waitForEvent("page", { timeout: 10000 }),
				anchor.click(),
			]);
			await hide();
			assert.equal(context.pages().length, 1);
			if (opened) {
				assert.equal(handedOff, 0);
				assert.equal(
					await readFile(join(profile, "xdg-handoff"), "utf8"),
					"opened\n",
				);
				return opened;
			}
			assert.equal(handedOff, 1);
			return "https://token.seek.example/api/integrations/cinaseek/v1";
		},
		hide,
		show: () => transition("show", "visible"),
	};
}
