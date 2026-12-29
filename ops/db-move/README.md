# Moving the production database into the web service's Railway project

**Why:** the web service is in `pleasing-smile`, the database in `graceful-perception`, so every query goes through Railway's
public proxy. In one project they use the private network. The site address, LIFF, iPad, kitchen phone and Print Bridge
do not change. **Status: DONE on production 2026-12-30, 02:58-03:01 Bangkok** (freeze to new version live: about 2 minutes 20 seconds).
Rehearsed first on PostgreSQL 16 (test orders) and 18 (a copy of production). The old database is still there, read-only.

`move.mjs` does the database part (`check`, `dump`, `freeze`, `copy`, `verify`, `unfreeze`). It never prints a password,
refuses to write into a database that is not empty, refuses to copy a source that still accepts writes, and compares every
row, column, constraint, index and enum afterwards. Connection URLs go in `SOURCE_URL` / `TARGET_URL` for that shell only.

## Before the day

1. Pull `postgres:18` (production is PostgreSQL 18; older client tools cannot dump it).
2. `dump` production to a folder outside the repo, and restore that dump into a local PostgreSQL 18 as the last rehearsal.
3. Create an empty PostgreSQL 18 in `pleasing-smile`, region Singapore (`asia-southeast1`), with a public TCP proxy for the move.
4. Note the current response times, to compare afterwards.

## On the day (shop closed, about 30-60 minutes incl. checks)

1. No open or unpaid orders on the POS; tell the staff.
2. `check`: source is PostgreSQL 18 with 15 tables, target is empty.
3. `freeze --yes`: production becomes read-only. Screens still open, but sending an order shows an error.
4. `copy --yes`: must end with `RESULT: identical`. Anything else: stop and roll back.
5. Web service variable `DATABASE_URL` = `${{Postgres.DATABASE_URL}}` (the new service, private address). Railway redeploys;
   the pre-deploy migration must say "No pending migrations".
6. Check: `/api/health`, sign in, today's orders and dashboard totals equal to before, one small test order that prints, then void it.
7. Remove the public TCP proxy of the new database.

## Rollback

Set `DATABASE_URL` back to the old value, then `unfreeze --yes`. Nothing is lost **as long as no real order was made on the
new database**. After the shop has opened on the new one, going back would lose those orders: fix forward instead.
Keep the old database (read-only) for 7 days, then delete it, which also ends the old password that was once pasted in chat.

## Backups

Railway volume backups need the Pro plan (the API refused on Hobby, 2026-12-30). **User decision
2026-12-30: build an automatic daily backup on Railway, right AFTER the move (not before).** Until then the only copies are the
dump files this tool writes (`copy` always writes one before restoring). Dumps hold staff names and password hashes: keep them out of the repo.
