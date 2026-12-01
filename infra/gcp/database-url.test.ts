import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { appDatabaseUrl, assertIdentifier, parseAdminUrl, provisioningSql, quoteLiteral } from "./database-url.ts";

const target = {
	host: "db.internal",
	port: 5432,
	database: "aeo",
	role: "aeo",
	password: "s3cret",
	connectionLimit: 40,
};

describe("parseAdminUrl", () => {
	it("reads the connection details and decodes the credentials", () => {
		assert.deepEqual(parseAdminUrl("postgresql://postgres:p%40ss@10.0.0.5:6543/app?connection_limit=5"), {
			host: "10.0.0.5",
			port: 6543,
			user: "postgres",
			password: "p@ss",
			database: "app",
		});
	});

	it("defaults the port and database", () => {
		const parsed = parseAdminUrl("postgres://admin:pw@db.internal");
		assert.equal(parsed.port, 5432);
		assert.equal(parsed.database, "postgres");
	});

	it("rejects other schemes and incomplete URLs", () => {
		assert.throws(() => parseAdminUrl("mysql://a:b@h/db"), /postgres/);
		assert.throws(() => parseAdminUrl("postgres://db.internal/x"), /host and a user/);
		assert.throws(() => parseAdminUrl("not a url"));
	});
});

describe("appDatabaseUrl", () => {
	it("builds a TLS URL for the app role", () => {
		assert.equal(appDatabaseUrl(target), "postgres://aeo:s3cret@db.internal:5432/aeo?sslmode=no-verify");
	});

	it("escapes characters that would break the URL", () => {
		const url = new URL(appDatabaseUrl({ ...target, password: "a/b@c:d?e#f" }));
		assert.equal(decodeURIComponent(url.password), "a/b@c:d?e#f");
		assert.equal(url.hostname, "db.internal");
		assert.equal(url.pathname, "/aeo");
	});

	it("refuses unsafe role and database names", () => {
		assert.throws(() => appDatabaseUrl({ ...target, role: "aeo; drop" }), /Role/);
		assert.throws(() => appDatabaseUrl({ ...target, database: "Aeo" }), /Database/);
	});
});

describe("provisioningSql", () => {
	const sql = provisioningSql(target, "postgres");

	it("creates or updates the role, and creates the database only when missing", () => {
		assert.match(sql, /CREATE ROLE aeo LOGIN PASSWORD 's3cret' CONNECTION LIMIT 40/);
		assert.match(sql, /ALTER ROLE aeo LOGIN PASSWORD 's3cret' CONNECTION LIMIT 40/);
		assert.match(sql, /CREATE DATABASE aeo OWNER aeo' WHERE NOT EXISTS .*datname = 'aeo'\)\\gexec/);
	});

	it("lets the admin create a database owned by the role and keeps other roles out", () => {
		assert.match(sql, /GRANT aeo TO postgres;/);
		assert.match(sql, /REVOKE ALL ON DATABASE aeo FROM PUBLIC;/);
	});

	it("quotes a password containing a single quote", () => {
		assert.match(provisioningSql({ ...target, password: "it's" }, "postgres"), /PASSWORD 'it''s'/);
	});

	it("rejects an invalid connection limit or admin name", () => {
		assert.throws(() => provisioningSql({ ...target, connectionLimit: 0 }, "postgres"), /connectionLimit/);
		assert.throws(() => provisioningSql(target, "post gres"), /Admin user/);
	});
});

describe("helpers", () => {
	it("validates identifiers", () => {
		assert.equal(assertIdentifier("aeo_2", "x"), "aeo_2");
		assert.throws(() => assertIdentifier("2aeo", "x"));
		assert.throws(() => assertIdentifier("a-b", "x"));
	});

	it("doubles single quotes in literals", () => {
		assert.equal(quoteLiteral("o'k"), "'o''k'");
	});
});
