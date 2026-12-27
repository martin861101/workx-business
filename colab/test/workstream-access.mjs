import test from 'node:test';
import assert from 'node:assert/strict';
import { canReadSubmission, hasAssignment, canViewAccess, effectiveAccess, filterWorkstreams, validateAccess, validateTeams, mutateWorkstream, visibleTaskRows } from '../server/workstream-access.mjs';

const internal={clientVisible:false,memberIds:[],teamIds:[]};
const team={...internal,teamIds:['design']};
const teams=[{id:'design',name:'Design',memberIds:[2,3]}];
const direct={...internal,memberIds:[4]};
const client={...internal,clientVisible:true};
const users=[2,3,4].map(id=>({id,active:true,collaborator:true}));
const collaborator=id=>({id,role:'client',collaborator:true,companyId:9,displayName:'Collaborator '+id});
const sections=[{id:10,name:'Design',intro:'Secret',access:team,tasks:[{id:11,access:null},{id:12,access:direct},{id:13,access:client}]},{id:20,name:'Internal',access:internal,tasks:[{id:21,access:null}]}];

test('owner retains access, end clients and external teams are independent',()=>{
  assert.equal(canViewAccess({role:'owner'},internal,teams),true);
  assert.equal(canViewAccess({role:'client'},client,teams),true);
  assert.equal(canViewAccess({role:'client'},team,teams),false);
  assert.equal(canViewAccess(collaborator(2),team,teams),true);
  assert.equal(canViewAccess(collaborator(4),team,teams),false);
  assert.equal(canViewAccess(collaborator(2),client,teams),false);
});
test('task override replaces inherited workstream access; private metadata and grant IDs are redacted',()=>{
  const design=filterWorkstreams(sections,collaborator(2),teams);
  assert.deepEqual(design.flatMap(s=>s.tasks.map(t=>t.id)),[11]);
  assert.equal(design[0].canEdit,true);
  assert.equal('access' in design[0],false);
  assert.equal('access' in design[0].tasks[0],false);
  const individual=filterWorkstreams(sections,collaborator(4),teams);
  assert.deepEqual(individual.flatMap(s=>s.tasks.map(t=>t.id)),[12]);
  assert.equal(individual[0].intro,'');
  assert.equal(individual[0].canEdit,false);
  assert.deepEqual(filterWorkstreams(sections,{role:'client'},teams).flatMap(s=>s.tasks.map(t=>t.id)),[13]);
  assert.equal(effectiveAccess(sections[0],sections[0].tasks[0]),team);
});
test('unassigned and revoked team members receive no data',()=>{
  assert.deepEqual(filterWorkstreams(sections,collaborator(99),teams),[]);
  assert.deepEqual(filterWorkstreams(sections,collaborator(2),[{...teams[0],memberIds:[3]}]),[]);
});
test('only active collaborators and project-local team IDs can be assigned',()=>{
  assert.deepEqual(validateAccess({...direct,memberIds:[4,4]},users,teams),direct);
  assert.throws(()=>validateAccess({...direct,memberIds:[99]},users,teams));
  assert.throws(()=>validateAccess({...direct,memberIds:[4]},[{id:4,active:false,collaborator:true}],teams));
  assert.throws(()=>validateAccess({...team,teamIds:['other-project']},users,teams));
  assert.throws(()=>validateTeams([{id:'design',name:'Design',memberIds:[99]}],users));
  assert.throws(()=>validateTeams([teams[0],teams[0]],users));
});
function fakeDb({access=team,active=true,taskExists=true,memberId=2}={}) {
  const queries=[];
  const db={query:async(sql,params)=>{
    queries.push({sql,params});
    if(sql.startsWith('SELECT * FROM projects')) return {rows:[{id:1,company_id:9,collab_teams:teams}]};
    if(sql.startsWith('SELECT 1 FROM users')) return {rowCount:active?1:0};
    if(sql.startsWith('SELECT * FROM project_sections')) return {rows:[{id:7,access}]};
    if(sql.startsWith('INSERT INTO project_tasks')) return {rows:[{id:11}]};
    if(sql.startsWith('SELECT t.*')) return {rows:taskExists?[{id:11,access,section_access:internal}]:[]};
    if(sql.startsWith('SELECT * FROM task_subtasks')) return {rows:[{id:8,task_id:11,title:'One',done:false}]};
    return {rowCount:1,rows:[]};
  }};
  return { db,queries,user:collaborator(memberId) };
}
test('server denies mutation by unrelated user, revoked user, and foreign task ID',async()=>{
  for(const opts of [{memberId:4},{active:false},{taskExists:false}]){
    const {db,queries,user}=fakeDb(opts);
    const result=await mutateWorkstream(db,{id:1},user,'POST','/status',{taskId:11,status:'done'});
    assert.equal(result.code,403);
    assert.equal(queries.some(q=>/^(UPDATE|DELETE|INSERT)/.test(q.sql)),false);
  }
});
test('shared checklist uses the existing task and subtask IDs; authenticated name is used in audit',async()=>{
  const {db,queries,user}=fakeDb();
  assert.equal((await mutateWorkstream(db,{id:1},user,'PATCH','/subtasks/8',{done:true,author:'Spoofed'})).code,200);
  assert.ok(queries.some(q=>q.sql.startsWith('UPDATE task_subtasks')&&q.params.includes(8)));
  assert.ok(queries.some(q=>q.sql.includes('INSERT INTO project_activity')&&q.params.includes(user.displayName)&&!q.params.includes('Spoofed')));
});
test('external users cannot call general project resources or access-management endpoints',async()=>{
  for(const path of ['/files/upload','/collab/messages','/collaboration','/access']){
    const {db,queries,user}=fakeDb();
    assert.equal((await mutateWorkstream(db,{id:1},user,'POST',path,{})).code,403);
    assert.equal(queries.some(q=>/^(UPDATE|DELETE|INSERT)/.test(q.sql)),false);
  }
});

test('project selector and notification totals use only recipient-visible milestones',()=>{
  const rows=[{id:1,status:'done',access:null,section_access:team},{id:2,status:'open',access:direct,section_access:team},{id:3,status:'done',access:client,section_access:team},{id:4,status:'done',access:null,section_access:internal}];
  assert.deepEqual(visibleTaskRows(rows,collaborator(2),teams).map(t=>t.id),[1]);
  assert.deepEqual(visibleTaskRows(rows,collaborator(4),teams).map(t=>t.id),[2]);
  assert.deepEqual(visibleTaskRows(rows,{role:'client'},teams).map(t=>t.id),[3]);
});
test('collaborator access is based on project membership, not a legacy primary project ID',async()=>{
  const {db,queries,user}=fakeDb();
  const result=await mutateWorkstream(db,{id:1},user,'POST','/status',{taskId:11,status:'done'});
  assert.equal(result.code,200);
  assert.ok(queries.some(q=>q.sql.includes('JOIN project_client_members') && q.params[1]===1));
});

test('client additions respect workstream grants and do not grant editing', async () => {
  const user = {role:'client', id:5, companyId:9, displayName:'Client', collaborator:false};
  for (const access of [client, internal]) {
    const {db, queries} = fakeDb({access});
    const result = await mutateWorkstream(db, {id:1}, user, 'POST', '/subtasks', {taskId:11, title:'Review'});
    assert.equal(result.code, access === client ? 200 : 403);
    assert.equal(queries.some(q => q.sql.startsWith('INSERT INTO task_subtasks')), access === client);
    const milestone = await mutateWorkstream(db, {id:1}, user, 'POST', '/milestones', {sectionId:7, title:'Review'});
    assert.equal(milestone.code, access === client ? 201 : 403);
    assert.equal((await mutateWorkstream(db, {id:1}, user, 'DELETE', '/subtasks/8', {})).code, 403);
  }
  const visible = filterWorkstreams([{id:1, access:client, tasks:[]}], user);
  assert.equal(visible[0].canAddMilestone, true);
  assert.equal(visible[0].canEdit, false);
});

test('collaborators can only read their own submissions and need a current assignment', async () => {
  const user = collaborator(2);
  const file = {contributor_id:2, shared:false};
  assert.equal(canReadSubmission(file, user), true);
  assert.equal(canReadSubmission(file, collaborator(3)), false);
  assert.equal(canReadSubmission(file, {role:'owner'}), true);
  assert.equal(canReadSubmission(file, {role:'client'}), false);
  assert.equal(canReadSubmission({shared:true}, user), false);
  const db = {query: async () => ({rows:[{section_access:internal, access:team}]})};
  assert.equal(await hasAssignment(db, {id:1, collab_teams:teams}, user), true);
  assert.equal(await hasAssignment(db, {id:1, collab_teams:[]}, user), false);
});
