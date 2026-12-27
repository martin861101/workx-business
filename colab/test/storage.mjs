import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import pg from 'pg';
import {S3Client} from '@aws-sdk/client-s3';

test('file migration, authenticated signing and project isolation',async t=>{
  const url=process.env.TEST_DATABASE_URL;
  assert.ok(url);
  const admin=new pg.Pool({connectionString:url});
  const schema='storage_'+randomUUID().replaceAll('-','');
  const root=mkdtempSync('/tmp/colab-test-');
  await admin.query('CREATE SCHEMA '+schema);
  Object.assign(process.env,{DATABASE_URL:url,PGOPTIONS:'-c search_path='+schema,SESSION_SECRET:randomUUID(),
    APP_ENCRYPTION_KEY:randomUUID(),COLAB_COMPANY_ID:'1',PORT:'0',HOST:'127.0.0.1',
    FILES_DIR:root,UPLOADS_DIR:root,OWNER_PASSWORD:randomUUID(),EDITOR_PASSWORD:randomUUID(),CLIENT_PASSWORD:randomUUID()});
  const {pool}=await import('../server/db.mjs');
  const {sha256Hex,signSessionToken}=await import('../server/crypto.mjs');
  const objects=new Map();
  let corrupt=false;
  t.mock.method(S3Client.prototype,'send',async command=>{
    const {Key,Body}=command.input;
    switch(command.constructor.name) {
      case 'PutObjectCommand': objects.set(Key,Body); return {};
      case 'GetObjectCommand': return {Body:{transformToByteArray:async()=>corrupt?Buffer.from('bad'):objects.get(Key)}};
      case 'DeleteObjectCommand': objects.delete(Key); return {};
      default: throw new Error('Unexpected operation');
    }
  });
  let server;
  t.after(async()=>{
    server?.close();
    await pool.end();
    await admin.query('DROP SCHEMA '+schema+' CASCADE');
    await admin.end();
    rmSync(root,{recursive:true});
  });
  assert.equal((await pool.query('SELECT current_schema() AS name')).rows[0].name,schema);
  server=(await import('../server/index.mjs')).server;
  if (!server.listening) await once(server,'listening');
  const key=randomUUID();
  await pool.query(`INSERT INTO api_keys(name,key_prefix,key_hash,scopes) VALUES('test','prefix',$1,ARRAY['admin','storage','write','read','integrations'])`,[sha256Hex(key)]);
  await pool.query(`INSERT INTO projects(name,slug,company_id) VALUES('Other','other',2);
    INSERT INTO users(username,password_hash,account_type,company_id,project_id)
      SELECT 'second','unused','client',2,id FROM projects WHERE slug='other';`);
  const origin='http://127.0.0.1:'+server.address().port;
  const path='/projects/connected-reporting';
  const api=async (suffix,method='GET',body,headers={},status=200)=>{
    const r=await fetch(origin+'/api/v1'+suffix,{redirect:'manual',method,
      headers:{Authorization:'Bearer '+key,'Content-Type':'application/json',...headers},body:JSON.stringify(body)});
    assert.equal(r.status,status,method+' '+suffix+' returned '+r.status);
    return r.json();
  };
  const client=async (username,file)=>{
    const id=(await pool.query('SELECT id FROM users WHERE username=$1',[username])).rows[0].id;
    return fetch(origin+'/api'+path+'/files/'+file+'/content',{redirect:'manual',
      headers:{cookie:'hc_session='+signSessionToken(id,username,'client',3600)}});
  };
  await api('/projects/other','GET',undefined,{},404);
  await api(path+'/access','PUT',{members:[9],upload:false,comment:false});
  const staff={'X-Project-Membership':'9'};
  const upload={filename:'test.txt',base64:Buffer.from('test').toString('base64'),mimeType:'text/plain'};
  await api(path+'/files','POST',upload,{'X-Project-Membership':'8'},403);
  const old=(await api(path+'/files','POST',upload,staff,201)).file;
  assert.equal((await client('client',old.id)).status,403);
  await api(path+'/files/'+old.id,'PATCH',{shared:true},staff);
  assert.equal(await (await client('client',old.id)).text(),'test');
  const secret=randomUUID();
  const data=await api('/storage','PUT',{account:'a'.repeat(32),bucket:'private-files',accessKeyId:randomUUID(),secretAccessKey:secret});
  assert.equal(data.configured,true);
  assert.ok(!JSON.stringify(data).includes(secret));
  await api('/storage/test','POST');
  const settings=await api('/integrations','PUT',{password:secret,gemini:secret,host:'test.invalid'});
  assert.ok(!JSON.stringify(settings).includes(secret));
  const edited=await api('/integrations','PUT',{port:465});
  assert.equal(edited.hasPassword,true);
  assert.equal(edited.hasGemini,true);
  assert.equal(edited.port,465);
  const removed=await api('/integrations','PUT',{removeGemini:true});
  assert.equal(removed.hasGemini,false);
  corrupt=true;
  assert.deepEqual((await api('/storage/migrate','POST')).failed,[old.id]);
  assert.equal(await (await client('client',old.id)).text(),'test');
  corrupt=false;
  assert.deepEqual((await api('/storage/migrate','POST')).migrated,[old.id]);
  const fresh=(await api(path+'/files','POST',upload,staff,201)).file;
  await api(path+'/files/'+fresh.id,'PATCH',{shared:true},staff);
  for(const id of [old.id,fresh.id]) {
    const r=await client('client',id);
    assert.equal(r.status,302);
    const url=new URL(r.headers.get('location'));
    assert.equal(url.searchParams.get('X-Amz-Expires'),'60');
    assert.equal((await client('second',id)).status,403);
  }
  assert.equal(objects.size,2);
  await api(path+'/access','PUT',{members:[]});
  await api(path,'GET',undefined,staff,403);
  await pool.query("DELETE FROM users WHERE username='client'");
  const {runMigration}=await import('../server/migrate.mjs');
  await runMigration();
  assert.equal((await pool.query("SELECT id FROM users WHERE username='client'")).rowCount,0);
});
