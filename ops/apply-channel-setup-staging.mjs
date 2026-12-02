import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import pg from 'pg';
export function validateStagingMigration(env, sql) {
 const sha=createHash('sha256').update(sql.replaceAll('\r\n','\n')).digest('hex');
 if(env.RENDER_SERVICE_ID!=='srv-dbvk7tv40ujc73e0d8gg'||env.PBK_CHANNEL_SETUP_STAGING_MIGRATION_APPROVED!==sha)throw Error('staging_migration_approval_required');
 const url=new URL(env.PBK_DATABASE_URL||env.DATABASE_URL||'');
 if(!['dpg-dc010uei0phs73bd3ohg-a','dpg-dc010uei0phs73bd3ohg-a.ohio-postgres.render.com'].includes(url.hostname)||decodeURIComponent(url.pathname)!=='/pbk_composio_staging'||decodeURIComponent(url.username)!=='pbk_composio_staging_user')throw Error('staging_database_mismatch');
 return {sha,connectionString:url.href};
}
export async function applyReviewedStagingMigration({env=process.env,Client=pg.Client,sql}={}) {
 sql=sql||await readFile(new URL('../scripts/sql/channel-setup.sql',import.meta.url),'utf8');
 const {sha,connectionString}=validateStagingMigration(env,sql);
 const client=new Client({connectionString,connectionTimeoutMillis:15000,statement_timeout:15000});
 try{
  await client.connect();
  const identity=(await client.query('SELECT current_database() AS database, current_user AS role')).rows[0];
  if(identity.database!=='pbk_composio_staging'||identity.role!=='pbk_composio_staging_user')throw Error('staging_database_identity_mismatch');
  const existing=(await client.query("SELECT to_regclass('public.pbk_channel_setup_jobs') IS NOT NULL AS present")).rows[0].present;
  if(!existing)await client.query(sql);
  const proof=(await client.query(`SELECT c.relrowsecurity AS rls, pg_get_userbyid(c.relowner) AS owner,
   EXISTS(SELECT 1 FROM pg_index i JOIN pg_class x ON x.oid=i.indexrelid WHERE i.indrelid=c.oid AND x.relname='pbk_channel_setup_active_resource' AND i.indisunique AND i.indisvalid AND i.indpred IS NOT NULL) AS resource_index,
   (SELECT count(*) FROM public.pbk_channel_setup_jobs)::int AS rows,
   (SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='pbk_channel_setup_jobs')::int AS columns
   FROM pg_class c WHERE c.oid='public.pbk_channel_setup_jobs'::regclass`)).rows[0];
  if(!proof?.rls||!proof.resource_index||proof.owner!=='pbk_composio_staging_user'||proof.columns!==7)throw Error('staging_schema_verification_failed');
  return {ok:true,environment:'staging',migrationSha256:sha,applied:!existing,rls:true,resourceIndex:true,columns:proof.columns,jobRows:proof.rows,providerExecution:false,nativeWritesBlocked:true};
 }finally{await client.end().catch(()=>{})}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 applyReviewedStagingMigration().then(r=>console.log('[channel-setup-staging-migration]',JSON.stringify(r))).catch(()=>{console.error('Staging migration refused or unavailable; bridge not started.');process.exitCode=1});
}
