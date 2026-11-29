import { PgBoss } from "pg-boss";

let boss: PgBoss | undefined;

// Built on first use rather than at import so startup env validation runs first.
export function getBoss(): PgBoss {
	boss ??= new PgBoss({
		connectionString: process.env.DATABASE_URL,
		schema: "pgboss",
		maintenanceIntervalSeconds: 30,
		// A drain run queues its recurring jobs itself; a cron that fires only while one runs would be erratic.
		schedule: process.env.WORKER_MODE !== "drain",
	});
	return boss;
}
