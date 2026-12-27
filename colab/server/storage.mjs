import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { S3Client, GetObjectCommand, PutObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { pool, withTransaction } from './db.mjs';

function masterKey() {
  const file = process.env.APP_ENCRYPTION_KEY_FILE;
  const key = (file ? readFileSync(file, 'utf8') : process.env.APP_ENCRYPTION_KEY)?.trim();
  if (!key) throw new Error('Storage key unavailable');
  return createHash('sha256').update('colab-storage-v1:' + key).digest();
}

export function seal(company, credentials) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', masterKey(), iv);
  cipher.setAAD(Buffer.from(String(company)));
  const data = Buffer.concat([cipher.update(JSON.stringify(credentials)), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]);
}

export function open(company, blob) {
  const cipher = createDecipheriv('aes-256-gcm', masterKey(), blob.subarray(0, 12));
  cipher.setAAD(Buffer.from(String(company)));
  cipher.setAuthTag(blob.subarray(12, 28));
  return JSON.parse(Buffer.concat([cipher.update(blob.subarray(28)), cipher.final()]));
}

export async function storageStatus(company) {
  const { rows } = await pool.query(`SELECT account,bucket,updated_at,credentials IS NOT NULL AS configured
    FROM project_storage WHERE company_id=$1`, [company]);
  return rows[0] || {configured:false};
}

export async function saveStorage(company, data, actor) {
  return withTransaction(async db => {
    await db.query('SELECT pg_advisory_xact_lock($1)', [company]);
    const old = (await db.query('SELECT * FROM project_storage WHERE company_id=$1 FOR UPDATE',[company])).rows[0];
    const account = data.account ?? old?.account;
    const bucket = data.bucket ?? old?.bucket;
    if (!/^[a-f0-9]{32}$/.test(account || '') || !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket || '')) {
      throw new Error('Invalid R2 configuration');
    }
    if (old && (old.bucket !== bucket || old.account !== account)) {
      const files = await db.query(`SELECT 1 FROM project_files f JOIN projects p ON p.id=f.project_id
        WHERE p.company_id=$1 AND f.object_key IS NOT NULL LIMIT 1`,[company]);
      if (files.rowCount) throw new Error('Migrate existing objects before changing buckets');
    }
    let credentials = old?.credentials;
    if (data.remove) credentials = null;
    else if (data.accessKeyId || data.secretAccessKey) {
      if (!data.accessKeyId || !data.secretAccessKey) throw new Error('Incomplete key pair');
      credentials = seal(company,{accessKeyId:data.accessKeyId,secretAccessKey:data.secretAccessKey});
    }
    await db.query(`INSERT INTO project_storage(company_id,account,bucket,credentials) VALUES($1,$2,$3,$4)
      ON CONFLICT(company_id) DO UPDATE SET account=$2,bucket=$3,credentials=$4,updated_at=now()`,
      [company,account,bucket,credentials]);
    await db.query('INSERT INTO project_audit(company_id,actor,action) VALUES($1,$2,$3)',
      [company,actor,data.remove?'storage.removed':'storage.updated']);
  });
}

async function storage(company) {
  const row=(await pool.query('SELECT * FROM project_storage WHERE company_id=$1',[company])).rows[0];
  if (!row) return null;
  if (!row.credentials) throw new Error('Project storage needs credentials');
  const client=new S3Client({
    region:'auto', endpoint:`https://${row.account}.r2.cloudflarestorage.com`, forcePathStyle:true,
    credentials:open(company,row.credentials),requestChecksumCalculation:'WHEN_REQUIRED',
  });
  return {client,Bucket:row.bucket};
}

export async function readObject(company, Key) {
  const {client,Bucket}=await storage(company);
  const response=await client.send(new GetObjectCommand({Bucket,Key}));
  return Buffer.from(await response.Body.transformToByteArray());
}

export async function signedDownload(company, row, disposition) {
  const {client,Bucket}=await storage(company);
  return getSignedUrl(client,new GetObjectCommand({Bucket,Key:row.object_key,
    ResponseContentDisposition:disposition,ResponseContentType:row.mime_type || 'application/octet-stream'}),
    {expiresIn:60});
}

export async function removeObject(company, Key) {
  const {client,Bucket}=await storage(company);
  await client.send(new DeleteObjectCommand({Bucket,Key}));
}

export async function storeUpload(project, buffer, mime, verify=false) {
  const config=await storage(project.company_id);
  if (!config && !verify) return null; // Disk-only installations before opt-in
  if (!config) throw new Error('Configure storage first');
  const {client,Bucket}=config;
  const Key=`projects/${project.company_id}/${project.id}/${randomUUID()}`;
  await client.send(new PutObjectCommand({Bucket,Key,Body:buffer,ContentType:mime || 'application/octet-stream'}));
  if (verify) {
    try {
      const copy=await readObject(project.company_id,Key);
      if (!copy.equals(buffer)) throw new Error('Object verification failed');
    } catch (err) {
      await removeObject(project.company_id,Key).catch(()=>{});
      throw err;
    }
  }
  return Key;
}

export async function testStorage(company) {
  const key=await storeUpload({id:'probe',company_id:company},randomBytes(64),'application/octet-stream',true);
  await removeObject(company,key);
}
