// Run after npm run build, with TEST_DATABASE_URL set to a disposable PostgreSQL database.
const {test}=require('node:test')
const assert=require('node:assert/strict')
const crypto=require('node:crypto')
const fs=require('node:fs')
const path=require('node:path')
const {Pool}=require('pg')

test('two companies, membership revocation, banking snapshots and verified receipts',async t=>{
  assert.ok(process.env.TEST_DATABASE_URL)
  const schema='billing_'+crypto.randomBytes(8).toString('hex')
  const admin=new Pool({connectionString:process.env.TEST_DATABASE_URL})
  const root=fs.mkdtempSync('/tmp/ct-test-')
  for (const folder of ['uploads','backups','proofs']) fs.mkdirSync(path.join(root,folder))
  fs.writeFileSync(path.join(root,'backups','example.sql'),'sample')
  await admin.query('CREATE SCHEMA '+schema)
  Object.assign(process.env,{DATABASE_URL:process.env.TEST_DATABASE_URL,PGOPTIONS:'-c search_path='+schema,
    APP_ENCRYPTION_KEY:crypto.randomBytes(32).toString('hex'),JWT_SECRET:crypto.randomUUID(),
    APP_URL:'https://billing.example.test/',PAYSTACK_CALLBACK_URL:'',
    STORAGE_DIR:root,PAYSTACK_CHECKOUT_ENABLED:'true'})
  const {app}=require('../dist/index')
  const {env}=require('../dist/config/env')
  const {pool,queryOne}=require('../dist/db/pool')
  const {initDatabase}=require('../dist/db/init')
  const {signAdminToken,signCustomerToken}=require('../dist/middleware/auth')
  const {buildInvoiceHtml}=require('../dist/pdf/documents')
  const {credential}=require('../dist/services/credentials')
  const server=app.listen(0,'127.0.0.1')
  const realFetch=global.fetch
  t.after(async()=>{
    global.fetch=realFetch
    server.close()
    await pool.end()
    await admin.query('DROP SCHEMA '+schema+' CASCADE')
    await admin.end()
    fs.rmSync(root,{recursive:true})
  })
  assert.equal((await queryOne('SELECT current_schema() AS name')).name,schema)
  await initDatabase()
  await pool.query(`INSERT INTO users(name,role) VALUES('owner','super admin'),('admin','user'),('billing','user'),('project','user');
    INSERT INTO companies(name,slug) VALUES('first','first'),('second','second');
    INSERT INTO user_company(user_id,company_id,role) VALUES(2,1,'company admin'),(3,1,'billing'),(4,1,'project'),(3,2,'project');
    INSERT INTO customers(name,email,company_id,currency_id,enable_portal) VALUES('First','test@example.org',1,2,true),('Second','other@example.org',2,2,true);
    INSERT INTO invoices(company_id,customer_id,invoice_number,status,paid_status,invoice_date,total,due_amount,exchange_rate,currency_id,unique_hash)
    SELECT c,c,'INV-1','DRAFT','UNPAID',current_date,10000,10000,18,2,'test-'||c FROM generate_series(1,2)c;`)
  // Simulate a pre-cutover database, then two API starts with the same environment.
  await pool.query("UPDATE settings SET value='https://old.example.test' WHERE option='app_url'")
  await pool.query("INSERT INTO settings(option,value) VALUES('custom_url','https://old.example.test')")
  const savedHash = await queryOne('SELECT unique_hash FROM invoices WHERE id=1')
  await initDatabase()
  const urlRows = () => pool.query(
    "SELECT option,value,updated_at::text FROM settings WHERE option IN ('app_url','paystack_callback_url','custom_url') ORDER BY option"
  ).then(result => result.rows)
  const firstStart = await urlRows()
  assert.deepEqual(firstStart.map(row => row.value), [
    'https://billing.example.test', 'https://old.example.test', 'https://billing.example.test/payments/success'
  ])
  await initDatabase()
  assert.deepEqual(await urlRows(), firstStart)
  assert.deepEqual(await queryOne('SELECT unique_hash FROM invoices WHERE id=1'), savedHash)

  const origin='http://127.0.0.1:'+server.address().port
  async function call(user,company,path,method='GET',body,code=200) {
    const token=typeof user==='number'?signAdminToken(user):user
    const result=await realFetch(origin+'/api/v1'+path,{method,headers:{
      authorization:'Bearer '+token,...(company?{company}:{}),'content-type':'application/json'
    },body:JSON.stringify(body)})
    const data=await result.text()
    assert.equal(result.status,code,method+' '+path+' '+result.status+' '+data.slice(0,120))
    return result.headers.get('content-type')?.includes('application/json')?JSON.parse(data):data
  }
  await call(1,null,'/invoices','GET',undefined,403)
  await call(2,2,'/users','GET',undefined,403)
  await call(2,1,'/users/3','PUT',{role:'company admin'},403)
  await call(3,1,'/invoices/delete','POST',{ids:[1,2]},404)
  await call(3,1,'/payments/1','DELETE',undefined,403)
  await call(4,1,'/payments','POST',{},403)
  await call(3,2,'/payments','POST',{},403)
  await call(3,1,'/credentials/paystack','PUT',{value:'bad'},403)
  const scoped=(await call(2,1,'/api-keys','POST',{name:'invoices',scopes:['invoices:read']},201)).plain_key
  await call(scoped,2,'/invoices','GET',undefined,403)
  await call(scoped,1,'/invoices')
  await call(scoped,1,'/payments','GET',undefined,403)
  await call(scoped,1,'/invoices','POST',{},403)
  const assistant=(await call(2,1,'/api-keys','POST',{name:'Herman',profile:'assistant',scopes:[
    'assistant:dashboard:read','assistant:customers:read','assistant:invoices:read',
    'assistant:invoices:update','assistant:estimates:create','assistant:payments:read',
    'assistant:business:read'
  ]},201)).plain_key
  const context = await call(assistant,null,'/bootstrap')
  assert.equal(context.profile,'assistant')
  assert.equal(context.company.id,1)
  assert.equal(context.user,undefined)
  assert.equal(context.companies,undefined)
  assert.equal(context.global_settings,undefined)
  assert.equal((await call(assistant,1,'/capabilities')).api_key.name,'Herman')
  await call(assistant,2,'/dashboard','GET',undefined,403)
  await call(assistant,1,'/dashboard')
  await call(assistant,1,'/customers')
  await call(assistant,1,'/invoices')
  await call(assistant,1,'/invoices/2','GET',undefined,404)
  await call(assistant,1,'/invoices/1','PUT',{notes:'Herman draft note'})
  await pool.query("UPDATE invoices SET status='SENT' WHERE id=1")
  await call(assistant,1,'/invoices/1','PUT',{notes:'Cannot edit issued invoice'},403)
  await pool.query("UPDATE invoices SET status='DRAFT' WHERE id=1")
  await call(assistant,1,'/invoices/1/status','POST',{status:'SENT'},403)
  await call(assistant,1,'/invoices/1/send','POST',{},403)
  await call(assistant,1,'/invoices/delete','POST',{ids:[1]},403)
  await call(assistant,1,'/estimates','POST',{status:'SENT'},403)
  await call(assistant,1,'/payments','POST',{},403)
  await call(assistant,1,'/users','GET',undefined,403)
  await call(assistant,1,'/credentials','GET',undefined,403)
  await call(assistant,1,'/api-keys','GET',undefined,403)
  await call(assistant,1,'/colab/settings','GET',undefined,403)
  await call(assistant,1,'/zoom/settings','GET',undefined,403)
  await call(2,1,'/api-keys','POST',{name:'bad',profile:'assistant',scopes:['assistant:credentials:read']},422)
  await call(2,1,'/api-keys','POST',{name:'mixed',profile:'assistant',scopes:['assistant:dashboard:read','invoices:write']},422)
  await call(scoped,1,'/dashboard','GET',undefined,403)
  await call(scoped,1,'/bootstrap','GET',undefined,403)
  for (const user of [1, 2]) {
    const preview = await call(user, 1, '/mail/template-preview', 'POST', {body: 'Unsaved preview text'})
    assert.match(preview.html, /Unsaved preview text/)
    const pdfTheme = await call(user, 1, '/company/pdf-theme')
    assert.ok(pdfTheme.config?.colors?.accent)
    const pdfPreview = await call(user, 1, '/company/pdf-theme/preview', 'POST', {
      doc_type: 'invoice',
      config: {
        colors: { accent: '#D97706' },
        invoice: { title: 'Tax Invoice Preview' },
        custom_fields: [{ id: 'cf1', label: 'VAT Reg', value: 'ZA-998877', section: 'company', docs: ['invoice'] }],
      },
    })
    assert.match(pdfPreview.html, /Tax Invoice Preview/)
    assert.match(pdfPreview.html, /#D97706/)
    assert.match(pdfPreview.html, /ZA-998877/)
  }
  for (const user of [3, 4, scoped]) {
    await call(user, 1, '/mail/template-preview', 'POST', {body: 'Preview'}, 403)
    await call(user, 1, '/company/pdf-theme', 'GET', undefined, 403)
    await call(user, 1, '/company/pdf-theme', 'PUT', { config: {} }, 403)
    await call(user, 1, '/company/pdf-theme/preview', 'POST', { doc_type: 'invoice' }, 403)
  }
  const origPdfTheme = (await call(2, 1, '/company/pdf-theme')).defaults
  await call(2, 1, '/company/pdf-theme', 'PUT', {
    config: {
      colors: { accent: '#059669' },
      invoice: { title: 'Custom Brand Invoice', fields: { show_due_date: false } },
      custom_fields: [{ id: 'cf_save', label: 'Company Reg', value: '2026/001122/07', section: 'details', docs: ['invoice'] }],
    },
  })
  const customInvHtml = await buildInvoiceHtml(1)
  assert.match(customInvHtml, /Custom Brand Invoice/)
  assert.match(customInvHtml, /#059669/)
  assert.match(customInvHtml, /2026\/001122\/07/)
  assert.doesNotMatch(customInvHtml, /Due Date/)
  await call(2, 1, '/company/pdf-theme', 'PUT', { config: origPdfTheme })
  await call(2,1,'/mail/companies/2/smtp','GET',undefined,403)
  await call(2,1,'/download-backup?file_name=example.sql','GET',undefined,403)
  assert.equal(await call(1,1,'/download-backup?file_name=example.sql'),'sample')
  const key=crypto.randomUUID()
  await call(2,1,'/credentials/paystack','PUT',{value:key},204)
  await call(2,1,'/mail/companies/1/smtp','PUT',{mail_host:'smtp.example.org',mail_password:key})
  await call(2,1,'/mail/companies/1/smtp','PUT',{mail_host:'smtp.example.org',mail_port:465})
  for(const path of ['/credentials','/company/settings','/bootstrap','/mail/companies/1/smtp']) {
    assert.ok(!JSON.stringify(await call(2,1,path)).includes(key))
  }
  assert.equal((await require('../dist/services/mail').resolveCompanySmtp(1)).password,key)
  assert.equal(await credential(1,'paystack'),key)
  assert.equal(await credential(2,'paystack'),null)
  assert.ok(!(await queryOne('SELECT ciphertext FROM company_credentials')).ciphertext.includes(key))
  const portal=signCustomerToken(1,1)
  assert.equal((await call(portal,null,'/first/customer/invoices')).data.length,0)
  await call(portal,null,'/second/customer/invoices','GET',undefined,401)
  assert.equal((await realFetch(origin+'/invoices/pdf/test-1')).status,401)
  const transactions=new Map()
  global.fetch=async (url,opts)=>{
    assert.ok(String(url).startsWith('https://api.paystack.co/'))
    assert.equal(opts.headers.Authorization,'Bearer '+key)
    if(opts.body){
      const data=JSON.parse(opts.body)
      transactions.set(data.reference,{...data,status:'success',fees:50})
      return Response.json({status:true,data:{reference:data.reference,authorization_url:'https://checkout.paystack.com/test'}})
    }
    return Response.json({status:true,data:transactions.get(url.split('/').pop())})
  }
  const buttonSetting = value => ({settings:{paystack_invoice_button:value}})
  const draftInfo = (await call(3,1,'/invoices/1')).data
  assert.equal(draftInfo.payment_url,null)
  assert.match(draftInfo.payment_preview_url,/\/pay\/test-1$/)
  assert.ok((await buildInvoiceHtml(1)).includes(draftInfo.payment_preview_url))
  assert.doesNotMatch(await buildInvoiceHtml(2),/Pay now/)
  const draftPage=await realFetch(origin+'/pay/test-1')
  assert.equal(draftPage.status,409)
  assert.doesNotMatch(await draftPage.text(),/INV-1|<form|test@example.org/)
  assert.equal((await realFetch(origin+'/pay/test-1',{method:'POST'})).status,422)
  await call(3,1,'/company/settings','POST',buttonSetting('NO'),403)
  await call(2,1,'/company/settings','POST',buttonSetting('NO'))
  assert.equal((await call(3,1,'/bootstrap')).company_settings.paystack_ready,'NO')
  assert.doesNotMatch(await buildInvoiceHtml(1),/Pay now/)
  await call(2,1,'/company/settings','POST',buttonSetting('YES'))
  assert.equal((await call(3,1,'/bootstrap')).company_settings.paystack_ready,'YES')
  assert.equal((await call(1,2,'/bootstrap')).company_settings.paystack_ready,'NO')
  for(const company of [1,2]){
    const acct='00000'+company
    await call(1,company,'/banking','PUT',{account:acct,bank:'Test'})
    assert.ok((await buildInvoiceHtml(company)).includes(acct))
    await call(1,company,'/invoices/'+company+'/status','POST',{status:'SENT'})
    await call(1,company,'/banking','PUT',{account:'888888'})
    assert.ok((await buildInvoiceHtml(company)).includes(acct))
  }
  assert.equal(transactions.size,0)
  assert.equal((await call(3,1,'/invoices/1')).data.payment_url,draftInfo.payment_preview_url)
  const charges={items:[{name:'Services',quantity:1,price:12000}]}
  const changed=await call(3,1,'/invoices/1','PUT',charges)
  assert.equal(changed.data.due_amount,12000)
  assert.equal(changed.data.status,'SENT')
  assert.equal(changed.data.banking_snapshot.account,'000001')
  await call(3,1,'/invoices/1','PUT',{...charges,currency_id:1},409)
  await call(3,1,'/invoices/1','PUT',{...charges,exchange_rate:35},409)
  await call(3,1,'/invoices/1','PUT',{items:[{name:'Services',quantity:1,price:10000}]})
  await call(3,1,'/payments','POST',{customer_id:1,invoice_id:1,amount:4000},201)
  await pool.query("UPDATE currencies SET exchange_rate=30 WHERE code='ZAR'")
  const docs=(await call(portal,null,'/first/customer/invoices')).data
  assert.equal(docs.length,1)
  assert.equal(docs[0].due_amount,6000)
  assert.equal(docs[0].currency.code,'USD')
  const pay=origin+'/pay/test-1'
  env.checkoutEnabled=false
  const paused=(await call(3,1,'/invoices/1')).data
  assert.equal(paused.payment_paused,true)
  assert.equal(paused.payment_url,null)
  const preview=await buildInvoiceHtml(1)
  assert.match(preview,/Pay now · Paused/)
  assert.ok(!preview.includes('/pay/test-1'))
  assert.doesNotMatch(await (await realFetch(pay)).text(),/<form/)
  assert.equal((await realFetch(pay,{method:'POST'})).status,422)
  assert.equal(transactions.size,0)
  env.checkoutEnabled=true
  assert.match(await buildInvoiceHtml(1),/\/pay\/test-1/)
  await pool.query("UPDATE invoices SET due_date='2026-12-20' WHERE id=1")
  for(const link of [pay,origin+'/payments/pay/test-1',origin+'/invoices/pay/test-1']){
    const page=await realFetch(link)
    assert.equal(page.headers.get('cache-control'),'no-store')
    const html=await page.text()
    assert.match(html,/USD 60\.00/)
    assert.match(html,/Already paid.*USD 40\.00/)
    assert.match(html,/20 Dec 2026/)
    assert.match(html,/href="\/invoices\/pdf\/test-1"/)
    assert.match(html,/name="amount" value="6000"/)
    assert.match(html,/name="currency" value="USD"/)
    assert.doesNotMatch(html,/test@example.org|000001/)
  }
  assert.equal(transactions.size,0)
  const checkout=()=>realFetch(pay,{method:'POST',redirect:'manual',headers:{'Content-Type':'application/json'},body:JSON.stringify({amount:6000,currency:'USD'})})
  assert.equal((await checkout()).status,303)
  assert.equal((await checkout()).status,303)
  const [data,stale]=[...transactions.values()]
  assert.equal(data.amount,6000)
  async function deliver(data) {
    const body=JSON.stringify({event:'charge.success',data})
    const headers={'Content-Type':'application/json','x-paystack-signature':crypto.createHmac('sha512',key).update(body).digest('hex')}
    const response=await realFetch(origin+'/paystack-bridge',{method:'POST',headers,body})
    assert.equal(response.status,200)
  }
  await Promise.all([deliver(data),deliver(data)])
  await deliver(stale)
  assert.equal((await queryOne('SELECT count(*) AS n FROM payments WHERE provider_reference IS NOT NULL')).n,1)
  assert.equal((await queryOne("SELECT count(*) AS n FROM paystack_checkouts WHERE status='review'")).n,1)
  assert.deepEqual((await pool.query('SELECT due_amount FROM invoices ORDER BY id')).rows.map(r=>r.due_amount),[0,10000])
  const other={invoice_id:2,customer_id:2,amount:50000,currency_id:1}
  await call(1,2,'/payments','POST',other,422)
  const result=await call(1,2,'/payments','POST',{...other,conversion_rate:0.05},201)
  assert.equal(result.data.applied_amount,2500)
  await call(1,2,'/payments/'+result.data.id,'DELETE')
  assert.equal((await queryOne('SELECT due_amount FROM invoices WHERE id=2')).due_amount,10000)
  const reviews=await call(3,1,'/payment-reviews')
  assert.ok(reviews.data.some(r=>r.reference===stale.reference))
  const paid=(await call(3,1,'/invoices/1')).data
  assert.doesNotMatch(await buildInvoiceHtml(1),/Pay now/)
  assert.equal(paid.has_payment_history,true)
  assert.equal(paid.payment_url,null)
  assert.equal(paid.payment_paused,false)
  const paidPage=await (await realFetch(pay)).text()
  assert.match(paidPage,/Invoice paid/)
  assert.doesNotMatch(paidPage,/<form/)
  const details=(await call(3,1,'/invoices/1','PUT',{notes:'Revised note'})).data
  assert.equal(details.notes,'Revised note')
  assert.equal(details.total,paid.total)
  assert.equal(details.due_amount,0)
  assert.equal(details.status,paid.status)
  assert.equal(details.exchange_rate,paid.exchange_rate)
  assert.equal((await call(3,1,'/invoices/1')).data.items[0].id,paid.items[0].id)
  await call(3,1,'/invoices/1','PUT',charges,409)
  await call(3,1,'/invoices/1','DELETE',undefined,409)
  await call(2,1,'/invoices/1','DELETE',undefined,409)
  await call(1,2,'/invoices/2','DELETE',undefined,200) // super admin can delete invoice with reversed receipt
  assert.equal((await queryOne('SELECT count(*) AS n FROM invoices WHERE id=2')).n,0)
  const sample=await pool.query(`INSERT INTO invoices(company_id,customer_id,invoice_number,status,paid_status,invoice_date,total,due_amount,exchange_rate,currency_id)
    SELECT 1,1,'TEST-'||n,st,'UNPAID',current_date,10000,10000,18,2
    FROM unnest(ARRAY['DRAFT','SENT','VIEWED','SENT']) WITH ORDINALITY AS cases(st,n) RETURNING id`)
  const [draft,sent,viewed,pending]=sample.rows.map(r=>r.id)
  await pool.query("INSERT INTO paystack_checkouts(reference,company_id,invoice_id,currency,amount) VALUES('pending',1,$1,'USD',10000)",[pending])
  const list=(await call(3,1,'/invoices')).data
  assert.equal(list.find(i=>i.id===pending).has_payment_history,true)
  assert.equal(list.find(i=>i.id===viewed).has_payment_history,false)
  await call(3,1,'/invoices/'+pending,'DELETE',undefined,409)
  await call(2,1,'/invoices/'+pending,'DELETE',undefined,409)
  await call(3,1,'/invoices/delete','POST',{ids:[sent,1]},409)
  await call(3,1,'/invoices/'+sent)
  const edited=await call(3,1,'/invoices/'+viewed,'PUT',{...charges,status:'VIEWED'})
  assert.equal(edited.data.status,'VIEWED')
  await call(3,1,'/invoices/'+viewed,'DELETE')
  await call(3,1,'/invoices/delete','POST',{ids:[draft,sent]})
  await call(1,1,'/invoices/'+pending,'DELETE') // super admin can delete invoice with paystack_checkouts
  assert.equal((await queryOne('SELECT count(*) AS n FROM invoices WHERE id=ANY($1::int[])',[[draft,sent,viewed,pending]])).n,0)
  assert.equal((await queryOne("SELECT count(*) AS n FROM paystack_checkouts WHERE reference='pending'")).n,0)
  assert.equal((await queryOne("SELECT count(*) AS n FROM audit_events WHERE company_id=1 AND action='invoice.deleted'")).n,3)
  await call(3,1,'/payment-reviews/1/refer','POST',{reason:'Check receipt'},204)
  await call(3,1,'/payment-reviews/resolve','POST',{},403)
  await call(2,1,'/payment-reviews/resolve','POST',{reason:'Check receipt',reference:'Receipt 1',note:'Confirmed'},204)
  const invoiceFlag=async()=>(await call(3,1,'/payment-reviews')).data.find(r=>r.reference==='Invoice INV-1')
  await pool.query('UPDATE invoices SET due_amount=1 WHERE id=1')
  const flag=await invoiceFlag()
  assert.ok(flag)
  await call(2,1,'/payment-reviews/resolve','POST',{...flag,note:'Dismiss this discrepancy'},204)
  assert.equal(await invoiceFlag(),undefined)
  await pool.query('UPDATE invoices SET due_amount=2 WHERE id=1')
  assert.ok(await invoiceFlag())
  await pool.query('UPDATE invoices SET due_amount=0 WHERE id=1')
  const newInvoice={...charges,customer_id:1,currency_id:2,exchange_rate:18}
  await call(3,1,'/invoices','POST',{...newInvoice,status:'SENT'},422)
  const saved=(await call(3,1,'/invoices','POST',newInvoice,201)).data
  assert.equal(saved.status,'DRAFT')
  assert.equal(saved.sent,false)
  assert.equal(saved.banking_snapshot,null)
  await call(3,1,'/invoices/'+saved.id,'PUT',{...newInvoice,status:'SENT'},409)
  const editedDraft=(await call(3,1,'/invoices/'+saved.id,'PUT',newInvoice)).data
  assert.equal(editedDraft.status,'DRAFT')
  assert.equal(editedDraft.sent,false)
  assert.equal((await realFetch(origin+'/pay/'+saved.unique_hash)).status,409)
  const issued=(await call(3,1,'/invoices/'+saved.id+'/status','POST',{status:'SENT'})).data
  assert.equal(issued.status,'SENT')
  assert.equal((await queryOne("SELECT count(*) AS n FROM email_logs WHERE mailable_type LIKE '%Invoice' AND mailable_id=$1",[String(saved.id)])).n,0)
  assert.equal(issued.banking_snapshot.account,'888888')
  assert.ok((await buildInvoiceHtml(issued.id)).includes('/pay/'+issued.unique_hash))
  assert.match(await (await realFetch(origin+'/pay/'+issued.unique_hash)).text(),/USD 120.00/)
  await call(2,1,'/company/settings','POST',buttonSetting('NO'))
  assert.doesNotMatch(await buildInvoiceHtml(issued.id),/Pay now/)
  assert.equal((await realFetch(origin+'/pay/'+issued.unique_hash,{method:'POST'})).status,422)
  await call(2,1,'/users/3','DELETE')
  await call(3,1,'/invoices','GET',undefined,403)
})
