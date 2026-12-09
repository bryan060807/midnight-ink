/** Browser-test-only real expiry; no HTTP debug route and no session-token access. */
import { connectVerifiedBrowserDatabase, loadBrowserManifest } from './browser-acceptance-runtime';

export async function expireBrowserSession(profileId: string) {
  const manifest = await loadBrowserManifest();
  if (!/^[a-f0-9-]{36}$/.test(profileId)) throw new Error('Browser fixture profile rejected.');
  const { client } = await connectVerifiedBrowserDatabase(manifest.schema);
  try {
    const owned = (await client.query(`SELECT subject FROM "${manifest.schema}"."OidcIdentity"
      WHERE "profileId"=$1 AND issuer=$2`, [profileId, manifest.issuerOrigin])).rows;
    if (owned.length !== 1 || !['mock-alice','mock-bob'].includes(owned[0].subject)) throw new Error('Browser fixture identity rejected.');
    await client.query('BEGIN');
    const count = Number((await client.query(`SELECT COUNT(*) AS n FROM "${manifest.schema}"."AppSession" WHERE "profileId"=$1`, [profileId])).rows[0].n);
    if (count < 1 || count > 100) throw new Error('Browser fixture session count rejected.');
    await client.query(`UPDATE "${manifest.schema}"."AppSession" SET "expiresAt"=$1 WHERE "profileId"=$2`, [Date.now() - 1, profileId]);
    await client.query('COMMIT');
  } catch { await client.query('ROLLBACK').catch(() => {}); throw new Error('Browser fixture session expiry failed.'); }
  finally { await client.end(); }
}
