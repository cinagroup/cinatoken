// Start a disposable loopback-only cluster. Never accept an existing database as the test target.
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, unlink, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { isAbsolute, join } from "node:path";
import { once } from "node:events";
import { migratePostgres } from "../../packages/core/src/migrate/postgres.ts";
import { createPostgresStorageContext } from "../../packages/core/src/storage/context.ts";
import { sqlitePlaceholdersToPg } from "../../packages/core/src/db/shared/sql-placeholders.ts";

async function availablePort() {
	const server = createServer();
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	const { port } = server.address();
	await new Promise((resolve, reject) =>
		server.close((error) => (error ? reject(error) : resolve())),
	);
	return port;
}

/** Install the test database for this isolated node:test child, then dispose it after its one test. */
export async function localPostgres(t, bin) {
	if (!isAbsolute(bin))
		throw new Error(
			"CINASEEK_SMOKE_PG_BIN must be an absolute PostgreSQL bin directory",
		);
	const home = await mkdtemp("/tmp/cinaseek-pg-");
	const data = join(home, "db");
	const passwordFile = join(home, "db-password");
	const runBinary = (name, args) =>
		execFileSync(join(bin, name), args, {
			env: { HOME: home, PATH: process.env.PATH, LC_ALL: "C", TZ: "UTC" },
			encoding: "utf8",
			timeout: 45_000,
		});
	let started = false;
	let storage;
	t.after(async () => {
		try {
			await storage?.client.raw.end({ timeout: 2 });
		} finally {
			if (started)
				runBinary("pg_ctl", ["-D", data, "-m", "fast", "-w", "stop"]);
			await rm(home, { recursive: true });
		}
	});
	const password = crypto.randomUUID();
	await writeFile(passwordFile, password, { mode: 0o600 });
	runBinary("initdb", [
		"-D",
		data,
		"--no-sync",
		"--encoding=UTF8",
		"-U",
		"postgres",
		"--pwfile=" + passwordFile,
		"--auth-host=scram-sha-256",
		"--auth-local=scram-sha-256",
	]);
	await unlink(passwordFile);
	const port = await availablePort();
	runBinary("pg_ctl", [
		"-D",
		data,
		"-o",
		"-h 127.0.0.1 -p " + port + " -k " + home,
		"-l",
		join(home, "postgres.log"),
		"-w",
		"start",
	]);
	started = true;
	process.env.DATABASE_DRIVER = "postgres";
	process.env.DATABASE_URL =
		"postgres://postgres:" + password + "@127.0.0.1:" + port + "/postgres";
	await migratePostgres();
	storage = await createPostgresStorageContext(process.env.DATABASE_URL);
	return {
		storage,
		run: (sql, ...values) =>
			storage.client.raw.unsafe(sqlitePlaceholdersToPg(sql), values),
	};
}
