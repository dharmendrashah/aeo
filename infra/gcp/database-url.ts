import { fileURLToPath } from "node:url";

export interface AdminConnection {
	readonly host: string;
	readonly port: number;
	readonly user: string;
	readonly password: string;
	readonly database: string;
}

export interface AppDatabase {
	readonly host: string;
	readonly port: number;
	readonly database: string;
	readonly role: string;
	readonly password: string;
	readonly connectionLimit: number;
}

const IDENTIFIER = /^[a-z][a-z0-9_]{0,62}$/;
const DEFAULT_PORT = 5432;

export function assertIdentifier(name: string, what: string): string {
	if (!IDENTIFIER.test(name)) {
		throw new Error(`${what} "${name}" must start with a lowercase letter and contain only a-z, 0-9 and _`);
	}
	return name;
}

export function quoteLiteral(value: string): string {
	return `'${value.replaceAll("'", "''")}'`;
}

export function parseAdminUrl(raw: string): AdminConnection {
	const url = new URL(raw);
	if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") {
		throw new Error(`Expected a postgres:// URL, got ${url.protocol}//`);
	}
	if (url.hostname === "" || url.username === "") {
		throw new Error("The admin URL needs a host and a user");
	}
	return {
		host: url.hostname,
		port: url.port === "" ? DEFAULT_PORT : Number(url.port),
		user: decodeURIComponent(url.username),
		password: decodeURIComponent(url.password),
		database: url.pathname.replace(/^\//, "") || "postgres",
	};
}

/** The app encrypts the connection but cannot verify the server's private CA, hence no-verify. */
export function appDatabaseUrl(target: AppDatabase): string {
	const role = encodeURIComponent(assertIdentifier(target.role, "Role"));
	const password = encodeURIComponent(target.password);
	const database = assertIdentifier(target.database, "Database");
	return `postgres://${role}:${password}@${target.host}:${target.port}/${database}?sslmode=no-verify`;
}

/** Safe to run repeatedly: an existing role gets the new password, an existing database is left alone. */
export function provisioningSql(target: AppDatabase, adminUser: string): string {
	const role = assertIdentifier(target.role, "Role");
	const database = assertIdentifier(target.database, "Database");
	const admin = assertIdentifier(adminUser, "Admin user");
	const password = quoteLiteral(target.password);
	const limit = Math.trunc(target.connectionLimit);
	if (!(limit > 0)) throw new Error("connectionLimit must be a positive number");
	return [
		`DO $do$ BEGIN`,
		`  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = ${quoteLiteral(role)}) THEN`,
		`    CREATE ROLE ${role} LOGIN PASSWORD ${password} CONNECTION LIMIT ${limit};`,
		`  ELSE`,
		`    ALTER ROLE ${role} LOGIN PASSWORD ${password} CONNECTION LIMIT ${limit};`,
		`  END IF;`,
		`END $do$;`,
		`GRANT ${role} TO ${admin};`,
		`SELECT 'CREATE DATABASE ${database} OWNER ${role}' WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = ${quoteLiteral(database)})\\gexec`,
		`REVOKE ALL ON DATABASE ${database} FROM PUBLIC;`,
		``,
	].join("\n");
}

function requiredEnv(name: string): string {
	const value = process.env[name];
	if (value === undefined || value === "") throw new Error(`${name} is not set`);
	return value;
}

function main(): void {
	const command = process.argv[2];
	const admin = parseAdminUrl(requiredEnv("ADMIN_DATABASE_URL"));
	if (command === "admin-args") {
		console.log(`host=${admin.host} port=${admin.port} user=${admin.user} dbname=${admin.database} sslmode=require`);
		return;
	}
	if (command === "admin-password") {
		console.log(admin.password);
		return;
	}
	const target: AppDatabase = {
		host: admin.host,
		port: admin.port,
		database: requiredEnv("APP_DATABASE"),
		role: requiredEnv("APP_ROLE"),
		password: requiredEnv("APP_PASSWORD"),
		connectionLimit: Number(process.env.APP_CONNECTION_LIMIT ?? "40"),
	};
	if (command === "sql") console.log(provisioningSql(target, admin.user));
	else if (command === "url") console.log(appDatabaseUrl(target));
	else throw new Error("Usage: database-url.ts <admin-args|admin-password|sql|url>");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
