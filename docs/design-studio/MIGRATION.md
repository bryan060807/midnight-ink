# Design Studio storage release

`migrations/006_design_studio.sql` is an additive, explicitly applied migration. Application requests check readiness and never execute DDL. Historical Body Studio data and AI spending records remain intact. The application role receives only SELECT, INSERT, UPDATE and DELETE on the five new tables, and retains no schema CREATE privilege.

Before application cutover, verify the actual Fedora PostgreSQL database identity and existing Profile and Body Studio tables using the established TLS connection and migrator role. Inspect `to_regclass` for all five new tables. If any already exists, stop and reconcile its catalog against the migration; do not reapply blindly.

Create a protected, timestamped `pg_dump --format=custom` backup of the selected `midnight_ink` database on Fedora using the established credential mechanism, with owner-only directory permissions. Record only the artifact path, checksum and `pg_restore --list` readability result. Do not print connection strings or passwords. Readable backup is not a verified restore drill.

Apply the reviewed SQL once through the existing migrator connection with `psql --set=ON_ERROR_STOP=1 --file=006_design_studio.sql`. The file encloses changes in one transaction. Verify all five tables, owner foreign keys, composite owner constraints, indexes and role grants. Confirm `midnight_ink_app` still lacks schema CREATE. Run authenticated owner-isolation and persistence checks before claiming database acceptance.

An application rollback should restore the verified previous application build and server entry using the existing native owner-bound v9 procedure. Retain the additive tables and any new artwork after rollback. Do not drop tables or restore the database over existing production data as an automatic rollback action. A database restoration requires a separately inspected target and explicit recovery decision.

No migration or backup has been applied by merely adding these source files. Deployment requires the real backup and catalog evidence above.
