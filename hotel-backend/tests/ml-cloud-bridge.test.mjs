import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {MlCloudBridge} from '../dist/business/ml-cloud.js';
const oldCwd=process.cwd(),d=mkdtempSync(join(tmpdir(),'cloud-bridge-'));process.chdir(d);
try{
Object.assign(process.env,{ML_SERVICE_URL:'https://worker.example.com',ML_SERVICE_SECRET:'x'.repeat(32),ML_ENABLED:'true',ML_ADMIN_JOBS_ENABLED:'true',ML_MODEL_PATH:'ml-model/model.json'});
const ids=['00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000003'];
const model={source:'database',schemaVersion:1,algorithm:'implicit-svd',version:'hybrid-svd-v1-aaaaaaaaaaaa',dimensions:2,items:{[ids[0]]:[1,0],[ids[1]]:[0,1],[ids[2]]:[.6,.8]}};
const m=JSON.stringify(model);mkdirSync('ml-model');writeFileSync('ml-model/model.json',m);
let row={revision:0,state:{files:{},current:null,history:[]}};
const prisma={$queryRaw:async (_sql,known)=>[{revision:row.revision,state:known===row.revision?null:row.state}]};
const b=new MlCloudBridge(prisma);assert.equal((await b.status()).activeVersion,model.version);
const updated={...model,version:'hybrid-svd-v1-bbbbbbbbbbbb'};row={revision:1,state:{files:{'model.json':JSON.stringify(updated)},current:null,history:[]}};await b.sync(true);assert.equal((await b.status()).activeVersion,updated.version);
assert.equal(JSON.parse(readFileSync('ml-model/model.json','utf8')).version,updated.version);
row={revision:2,state:{files:{'model.json':'{"source":"public"}'},current:null,history:[]}};await assert.rejects(b.sync(true));assert.equal(JSON.parse(readFileSync('ml-model/model.json','utf8')).version,updated.version);
row={revision:3,state:{files:{'model.json':JSON.stringify(updated)},current:null,history:[]}};await b.sync(true);
let sent=false;globalThis.fetch=async (url,options)=>{assert.equal(url,'https://worker.example.com/jobs');assert.equal(options.headers.Authorization,'Bearer '+'x'.repeat(32));assert.equal(JSON.parse(options.body).action,'benchmark');sent=true;return new Response(JSON.stringify({id:'123',status:'running'}),{status:202});};
await b.submit('benchmark',undefined);assert(sent);await assert.rejects(b.submit('rollback','../../secret'));console.log('Cloud bridge sync, invalid artifact fallback, job authentication and validation PASS');
}finally{process.chdir(oldCwd);rmSync(d,{recursive:true,force:true});}
