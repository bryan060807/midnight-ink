"""Version-006 adaptation of the established Fedora rootless Podman backup/apply procedure."""
import base64
import datetime
import hashlib
import json
import os
import pathlib
import subprocess

payload = json.loads(base64.b64decode('__PAYLOAD_BASE64__'))
tables = ['DesignArtwork', 'DesignArtworkRevision', 'DesignFlashSheet', 'DesignBodyLink', 'DesignAiRequest']
names = ','.join("'" + value + "'" for value in tables)
pg = ['podman', 'exec', '-i', 'taskmaster-db', 'psql', '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-U', 'aibry', '-d', 'midnight_ink', '-At']
phase = 'identity'
checkpoint = None
mutation_submitted = False

def execute(sql):
    result = subprocess.run(pg, input=sql, text=True, capture_output=True, timeout=60)
    if result.returncode != 0:
        raise RuntimeError('POSTGRES_OPERATION_FAILED')
    return result.stdout.strip()

def query(sql):
    return json.loads(execute('BEGIN READ ONLY;\n' + sql + '\nCOMMIT;'))

def inspect():
    result = query('''SELECT json_build_object('database',current_database(),'schema',current_schema(),'role',current_user,
      'superuser',(SELECT rolsuper FROM pg_roles WHERE rolname=current_user),
      'appCanCreate',has_schema_privilege('midnight_ink_app','public','CREATE'),
      'migratorCanCreate',has_schema_privilege('midnight_ink_migrator','public','CREATE'),
      'baselineTables',(SELECT count(*) FROM pg_tables WHERE schemaname='public' AND tablename IN ('Profile','BodyStudioProject','BodyStudioAsset','BodyStudioRevision','BodyStudioPrompt','BodyStudioAIBudget','BodyStudioAICost')),
      'newTables',(SELECT count(*) FROM pg_tables WHERE schemaname='public' AND tablename IN (''' + names + ''')));''')
    if result['database'] != 'midnight_ink' or result['schema'] != 'public' or result['role'] != 'aibry' or not result['superuser'] or result['appCanCreate'] or not result['migratorCanCreate'] or result['baselineTables'] != 7:
        raise RuntimeError('FEDORA_DATABASE_IDENTITY_REJECTED')
    return result

def catalog():
    return query('''SELECT json_build_object('database',current_database(),'schema',current_schema(),
      'appCanCreate',has_schema_privilege('midnight_ink_app','public','CREATE'),
      'tables',(SELECT json_agg(json_build_object('name',c.relname,'owner',pg_get_userbyid(c.relowner),
        'select',has_table_privilege('midnight_ink_app',c.oid,'SELECT'),'insert',has_table_privilege('midnight_ink_app',c.oid,'INSERT'),
        'update',has_table_privilege('midnight_ink_app',c.oid,'UPDATE'),'delete',has_table_privilege('midnight_ink_app',c.oid,'DELETE')))
        FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r' AND c.relname IN (''' + names + ''')),
      'columns',(SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name IN (''' + names + ''')),
      'indexes',(SELECT count(*) FROM pg_indexes WHERE schemaname='public' AND tablename IN (''' + names + ''')),
      'constraints',(SELECT json_agg(json_build_object('type',t.contype,'definition',pg_get_constraintdef(t.oid),'deferred',t.condeferrable AND t.condeferred,'referenceSchema',rn.nspname))
        FROM pg_constraint t JOIN pg_class c ON c.oid=t.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace
        LEFT JOIN pg_class rc ON rc.oid=t.confrelid LEFT JOIN pg_namespace rn ON rn.oid=rc.relnamespace
        WHERE n.nspname='public' AND c.relname IN (''' + names + ''') AND t.contype IN ('p','f','u','c')));''')

def verify(value):
    constraints = value.get('constraints') or []
    counts = {kind: sum(item['type'] == kind for item in constraints) for kind in ['p', 'f', 'u', 'c']}
    if value['database'] != 'midnight_ink' or value['schema'] != 'public' or value['appCanCreate'] or value['columns'] != 39 or value['indexes'] != 11 or counts != {'p': 5, 'f': 8, 'u': 3, 'c': 11}:
        raise RuntimeError('INSTALLED_CATALOG_REJECTED')
    if len(value.get('tables') or []) != 5 or not all(t['owner'] == 'midnight_ink_migrator' and all(t[k] for k in ['select', 'insert', 'update', 'delete']) for t in value['tables']):
        raise RuntimeError('INSTALLED_PERMISSIONS_REJECTED')
    if not all(c['referenceSchema'] == 'public' for c in constraints if c['type'] == 'f') or sum(c['deferred'] for c in constraints) != 1:
        raise RuntimeError('INSTALLED_OWNER_GRAPH_REJECTED')

try:
    os.umask(0o077)
    sql = base64.b64decode(payload['sqlBase64'])
    if hashlib.sha256(sql).hexdigest() != payload['migrationSha256'] or payload['mode'] not in ['inspect', 'migrate', 'verify']:
        raise RuntimeError('MIGRATION_PAYLOAD_REJECTED')
    identity = inspect()
    if payload['mode'] == 'inspect':
        print(json.dumps({'status': 'MIGRATION_006_INSPECTED', 'identity': identity, 'migrationSha256': payload['migrationSha256']}))
    else:
        if payload['mode'] == 'migrate':
            if identity['newTables'] != 0:
                raise RuntimeError('MIGRATION_ALREADY_PRESENT_RECONCILE')
            phase = 'backup'
            root = pathlib.Path.home()/'.local/share/aibry/postgres-checkpoints'/('midnight-ink-006-'+datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%S%fZ'))
            root.mkdir(parents=True, exist_ok=False)
            dump = root/'midnight_ink.dump'
            with dump.open('xb') as stream:
                subprocess.run(['podman','exec','taskmaster-db','pg_dump','-U','aibry','-d','midnight_ink','-Fc'], stdout=stream, stderr=subprocess.PIPE, check=True, timeout=180)
            with dump.open('rb') as stream:
                listing = subprocess.run(['podman','exec','-i','taskmaster-db','pg_restore','--list'], stdin=stream, capture_output=True, check=True, text=True, timeout=60).stdout
            if not all(('TABLE DATA public '+name+' ') in listing for name in ['Profile','BodyStudioProject','BodyStudioAsset','BodyStudioRevision','BodyStudioPrompt','BodyStudioAIBudget','BodyStudioAICost']):
                raise RuntimeError('BACKUP_TABLE_SET_REJECTED')
            with dump.open('rb') as stream:
                subprocess.run(['podman','exec','-i','taskmaster-db','pg_restore','--file=/dev/null'], stdin=stream, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, check=True, timeout=180)
            checkpoint = {'path':str(dump),'sha256':hashlib.sha256(dump.read_bytes()).hexdigest(),'bytes':dump.stat().st_size,'archiveReadable':True,'restoreExecuted':False}
            if checkpoint['bytes'] <= 0:
                raise RuntimeError('EMPTY_BACKUP_REJECTED')
            (root/'checkpoint.json').write_text(json.dumps(checkpoint,indent=2))
            phase = 'migration'
            (root/'migration-attempt.json').write_text(json.dumps({'migrationSha256':payload['migrationSha256'],'checkpoint':checkpoint,'sourceManifestSha256':payload['sourceManifestSha256']}))
            # Same PostgreSQL session owns the lock, role, identity/absence guard and standalone SQL.
            guard = "SET lock_timeout='5s';SET statement_timeout='30s';SELECT pg_advisory_lock(hashtext('midnight_ink.design_studio_006'));SET ROLE midnight_ink_migrator;SET search_path TO public;DO $$BEGIN IF current_database()<>'midnight_ink' OR current_schema()<>'public' OR current_user<>'midnight_ink_migrator' OR EXISTS(SELECT 1 FROM pg_tables WHERE schemaname='public' AND tablename IN ("+names+")) THEN RAISE EXCEPTION '006 identity or state guard'; END IF; END$$;\n"
            mutation_submitted = True
            execute(guard+sql.decode('utf8'))
        else:
            checkpoint = payload.get('backup')
            if not checkpoint or not checkpoint.get('archiveReadable'):
                raise RuntimeError('BACKUP_RECEIPT_REQUIRED')
            dump = pathlib.Path(checkpoint['path'])
            allowed = pathlib.Path.home()/'.local/share/aibry/postgres-checkpoints'
            if allowed not in dump.resolve().parents or hashlib.sha256(dump.read_bytes()).hexdigest() != checkpoint['sha256']:
                raise RuntimeError('BACKUP_RECEIPT_DRIFT')
        phase = 'catalog'
        installed = catalog()
        verify(installed)
        result = {'status':'MIGRATION_006_VERIFIED','completedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'migrationSha256':payload['migrationSha256'],'sourceManifestSha256':payload['sourceManifestSha256'],'database':'midnight_ink','schema':'public','appCanCreate':False,'backup':checkpoint,'catalog':installed}
        if payload['mode'] == 'migrate':
            (root/'migration-006.json').write_text(json.dumps(result,indent=2))
        print(json.dumps(result))
except Exception as error:
    category = str(error) if isinstance(error, RuntimeError) else 'FEDORA_OPERATION_FAILED'
    print(json.dumps({'status':'MIGRATION_006_STOPPED','phase':phase,'category':category,'mutationSubmitted':mutation_submitted,'backup':checkpoint}))
    raise SystemExit(1)
