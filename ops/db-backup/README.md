# Daily database backup (Railway)

Railway's own volume backups need the Pro plan, so this job does it on Hobby. Two parts in the Railway project
`cowabunga_Service`: the cron service **`db-backup`** (this folder, `Dockerfile` + `backup.sh`) and the private bucket
**`db-backups`** (Singapore).

**Every day at 04:00 Bangkok** (`0 21 * * *` UTC) the job
1. dumps the production database over the private network (its connection is read-only),
2. restores the dump into a throwaway PostgreSQL inside the job and compares tables and row counts,
3. uploads it and reads it back to compare,
4. only then removes old copies: every daily copy is kept 30 days, the first one of each month 12 months, never fewer than 7 in all.

If any step fails the run ends with an error, the log line starts with `[backup] FAILED`, and no old copy is deleted.

## Is it working?

The **dashboard** (Owner / Manager) shows "Last backup ..." under the header, and a red "Database backup is overdue" bar when the
last good one is more than 26 hours old, whatever the reason (failed, never started, storage down). How: after each good run the
job writes `status/backup.json` into the `menu-photos` bucket (variables `STATUS_S3_*`), and `GET /api/dashboard/backup` reads it.
The web service has no key to the backups themselves. A note that cannot be written does not fail the backup.

Details of a run: Railway > `db-backup` > latest run. The log must end with `[backup] DONE: N copies stored`. From a computer:
`railway logs -p <project id> -e production -s db-backup`. Nobody is messaged when a run fails: the dashboard is the alert.

## Get a copy and restore it

Needs Docker and the Railway CLI. The `S3_*` values are the service's variables: put them in the shell's environment only.

```bash
docker build -t cb-db-backup ops/db-backup
S3="-e S3_ENDPOINT -e S3_BUCKET -e S3_REGION -e S3_ACCESS_KEY_ID -e S3_SECRET_ACCESS_KEY"
docker run --rm $S3 cb-db-backup list
docker run --rm $S3 cb-db-backup get cowabunga-<date>.dump > /somewhere/outside/the/repo/cowabunga.dump
```

Restore into a NEW, EMPTY PostgreSQL 18 (never over the live one), check it, then point the web service's `DATABASE_URL` at it:

```bash
pg_restore -l cowabunga.dump | grep -v ' SCHEMA - public ' > list.txt
pg_restore --single-transaction --exit-on-error --no-owner --no-privileges -L list.txt -d "$NEW_DATABASE_URL" cowabunga.dump
```

A restore loses everything entered after that copy was made (up to one day).

## Changing the job

The service is not linked to GitHub, so a push does not update it. After a change:
`railway up ops/db-backup --path-as-root -p <project id> -e production -s db-backup`. Settings (optional variables): `KEEP_DAYS`, `KEEP_MONTHS`.

**A new schedule only counts after a new deployment** (run `railway up` again after changing it; the dashboard already shows the new time
before that, found 2026-12-30 when a test run silently did not start). To run it once now, leave the schedule alone and call the Railway API
mutation `deploymentInstanceExecutionCreate` (input `serviceInstanceId`) with `railway api`. Railway starts the job some minutes late (3-4 in the test).

## Limits

* The copies are in the same Railway account as the database: they do not help if the account itself is lost. Download one now and then.
* The dumps hold staff names and password hashes: keep them out of the repo and out of chat.
