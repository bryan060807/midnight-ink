# Body Studio implementation and operator handoff

## Phase 0 — repository audit (2026-11-21)

Verified local checkout: clean main at 92908f4e686bddf44eb17c00b00d13aec0dc26d2 before changes; origin matches bryan060807/midnight-ink. Command-scoped safe.directory was required because repository ownership differs from the runner. No global Git configuration changed.

Canonical Garage record projects/active/project-midnight-ink.md records production acceptance of d7c8b8d on November 19. That is a dated deployment observation, distinct from current source HEAD. Runtime release, PM2 and listeners were not probed or changed. Canonical memory was read, not written.

Architecture: Next App Router authenticated section allowlist renders StudioApp; PostgreSQL pg transactions and explicit checksummed migrations; private normalized practice photos in external Windows storage. Existing Design Studio is an 800x800 vector practice document with one raster reference. Rook is educational text coaching; Academy uses lesson progress. Keep these contracts intact. Shared panel/field/button styling and auth session/Origin checks are reusable. Existing photo normalization forces resized JPEG, so Body Studio requires an independent alpha-preserving image validator.

Proposed implementation: separate versioned Body Studio document, normalized independent layer transforms, owner-scoped project/asset/revision API, dedicated UI section, deterministic reviewable prompt organizer, capability-bound provider adapter and honest unavailable state, client exports with explicit stencil-candidate labeling and calibration.

Database: stage additive SQL outside automatic migration discovery. Existing global schema verification requires every bundled migration; adding an unapplied migration there could break current readiness. New module checks its tables separately and fails closed when unavailable. No production migration is authorized. Private normalized raster bytes use bounded PostgreSQL bytea storage in the existing database, with transactional owner/project cascade deletion; this avoids a second filesystem deletion outbox. Operator must assess database backup/storage growth before activation. Maximum upload and per-owner quotas are enforced by the new store.

Original photo policy: retain an immutable full-resolution, orientation-corrected, metadata-stripped master; never overwrite its pixels during editing. This deliberately removes original EXIF and does not retain byte-identical uploaded files. Explain this distinction in UI.

Security: server-derived authenticated owner only, exact existing Host/Origin checks, private no-store image responses, signature/decode/pixel/byte limits, no SVG uploads, no public links, no image/prompt logging. Bind asset references to project and owner, optimistic version checks and recoverable snapshots. No third-party photo processing until explicit consent and supported adapter exist.

Implementation order: (1) domain and foundation plus private persistence, (2) deterministic optimizer and review/approval, (3) provider abstraction with unavailable capability boundary and explicit demo only, (4) separate artwork/preview/stencil export and calibration, (5) focused tests, type/lint/build and handoff. Manual artwork stays functional without an AI key once the staged schema has been approved and installed.

Test plan: deterministic schema, transform, print dimensions, original prompt/constraints/reference preservation, conflicts, approval invalidation, revision classification and provider failures. Mocked auth/store routes for cross-owner and unauthorized image access. Disposable PostgreSQL integration required for actual persistence, restore, quota concurrency and cascading deletion; never fall back to production DATABASE_URL. Existing unit regressions, lint/typecheck, isolated output build, browser desktop/mobile checks.

Known initial blockers: shell process creation intermittently denied (CreateProcessAsUserW failed: 5; child spawn EPERM). No disposable PostgreSQL provisioned or verified. Live AI image integration absent in existing application. Installed provider credentials not inspected. Production schema migration and deployment require separate operator approval.

Phase 0 is ready for operator review. Implementation proceeds locally under the requested authorization; activation and production validation remain separate.
