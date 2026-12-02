import test from 'node:test';import assert from 'node:assert/strict';import{readFile}from'node:fs/promises';import{createHash}from'node:crypto';
import{validateStagingMigration,applyReviewedStagingMigration}from'../ops/apply-channel-setup-staging.mjs';
const sql=await readFile(new URL('./sql/channel-setup.sql',import.meta.url),'utf8');
const hash=createHash('sha256').update(sql.replaceAll('\r\n','\n')).digest('hex');
const env={RENDER_SERVICE_ID:'srv-dbvk7tv40ujc73e0d8gg',PBK_CHANNEL_SETUP_STAGING_MIGRATION_APPROVED:hash,PBK_DATABASE_URL:'postgresql://pbk_composio_staging_user@dpg-dc010uei0phs73bd3ohg-a/pbk_composio_staging'};
test('only explicit staging service, reviewed SQL hash and exact staging DB can connect',async()=>{
 let connections=0;class Client{constructor(){connections++}}
 for(const changed of [{RENDER_SERVICE_ID:'production'},{PBK_CHANNEL_SETUP_STAGING_MIGRATION_APPROVED:'wrong'},{PBK_DATABASE_URL:'postgresql://other@production/production'}])await assert.rejects(()=>applyReviewedStagingMigration({env:{...env,...changed},Client,sql}));
 assert.equal(connections,0);assert.equal(validateStagingMigration(env,sql).sha,hash);
});
test('schema is applied once, verified, and existing business records are not written',async()=>{
 const statements=[];class Client{async connect(){}async end(){}async query(q){statements.push(q);if(q.includes('current_database'))return{rows:[{database:'pbk_composio_staging',role:'pbk_composio_staging_user'}]};if(q.includes('to_regclass'))return{rows:[{present:false}]};if(q.includes('relrowsecurity'))return{rows:[{rls:true,resource_index:true,owner:'pbk_composio_staging_user',columns:7,rows:0}]};return{rows:[]}}}
 const r=await applyReviewedStagingMigration({env,Client,sql});assert.equal(r.applied,true);assert(statements.includes(sql));assert(!statements.some(x=>/^\s*(INSERT|UPDATE|DELETE)/i.test(x)));
});
