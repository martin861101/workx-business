import nodemailer from 'nodemailer';
import { pool,withTransaction } from './db.mjs';
import { seal,open } from './storage.mjs';

export async function integration(company) {
  if (!company) return {};
  const row=(await pool.query('SELECT * FROM company_integrations WHERE company_id=$1',[company])).rows[0];
  return row ? {...open('integration:'+company,row.credentials),updated_at:row.updated_at} : {};
}

export function mailTransport(cfg) {
  return nodemailer.createTransport({
    host:cfg.host,port:cfg.port,secure:cfg.port===465,requireTLS:cfg.port!==465,
    auth:{user:cfg.username,pass:cfg.password},connectionTimeout:10000,
  });
}

export async function configure(company,actor,data) {
  const old=await integration(company);
  const cfg={host:String(data.host??old.host??'').trim(),port:Number(data.port||old.port||587),
    username:String(data.username??old.username??''),from:String(data.from??old.from??''),
    password:data.removePassword?null:data.password||old.password,
    gemini:data.removeGemini?null:data.gemini||old.gemini};
  if (old.password && cfg.password && cfg.host!==old.host && !data.password) throw new Error('Re-enter SMTP key for new host');
  await withTransaction(async db=>{
    await db.query(`INSERT INTO company_integrations(company_id,credentials) VALUES($1,$2)
      ON CONFLICT(company_id) DO UPDATE SET credentials=$2,updated_at=now()`,[company,seal('integration:'+company,cfg)]);
    await db.query("INSERT INTO project_audit(company_id,actor,action) VALUES($1,$2,'integrations.updated')",[company,actor]);
  });
}

export async function testConnection(company,service) {
  const cfg=await integration(company);
  if (service==='smtp' && cfg.host && cfg.password) return mailTransport(cfg).verify();
  if (service==='gemini' && cfg.gemini) {
    const r=await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1',{
      headers:{'x-goog-api-key':cfg.gemini},redirect:'error',signal:AbortSignal.timeout(10000)});
    if (r.ok) return;
  }
  throw new Error('Connection unavailable');
}
