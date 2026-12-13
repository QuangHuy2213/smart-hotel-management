import { BadRequestException, ConflictException, Logger, ServiceUnavailableException } from '@nestjs/common';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { PrismaService } from '../prisma/prisma.service.js';
import { ML_EVENT_LIMIT, readMlCatalog, readMlEvents } from './ml-data-source.js';
import { loadRankingModel, resetRankingModelCache, parseRankingModel } from './ml-ranking.js';

type Action = 'train'|'benchmark'|'match'|'activate'|'rollback';
type Job = { id:string; action:Action; status:string; stage:string; startedAt:string; leaseUntil?:string; finishedAt?:string; message?:string; target?:string };
type State = { files:Record<string,string>; current:Job|null; history:Job[] };
type Row = { revision:number; state:State };
type DbRow = { revision:number; state:State|null };
const ROOT=['model.json','evaluation.json','evaluation-v3.json','evaluation-active-v3.json','public-vihorec.json','public-final.json','catalog-match.json'];
const ID=/^hybrid-svd-v[13]-[a-f0-9]{12}-\d{20}$/;
const HISTORY=/^history-v3\/evaluation-v3-\d{8}T\d{12}Z\.json$/;
const META=/^registry\/hybrid-svd-v[13]-[a-f0-9]{12}-\d{20}\/meta\.json$/;
const ACTIONS:Action[]=['train','benchmark','match','activate','rollback'];
const folder=()=>resolve('ml-model');
export const cloudMode=()=>Boolean(process.env.ML_SERVICE_URL?.trim());
const config=()=>{
  try {
    const url=new URL(process.env.ML_SERVICE_URL||'');
    if (url.username||url.password||url.search||url.hash||!['https:','http:'].includes(url.protocol)|| (url.protocol!=='https:'&&!(process.env.NODE_ENV!=='production'&&['localhost','127.0.0.1'].includes(url.hostname)))) return null;
    if (url.pathname!=='/' || (process.env.ML_SERVICE_SECRET||'').length<32 || resolve(process.env.ML_MODEL_PATH||'ml-model/model.json')!==resolve(folder(),'model.json')) return null;
    return {url:url.origin,secret:process.env.ML_SERVICE_SECRET!};
  }catch{return null;}
};
function parse(value:string|undefined):Record<string,unknown>|null {
  try {const v=JSON.parse(value??'null');return v&&typeof v==='object'&&!Array.isArray(v)?v:null;}catch{return null;}
}
function expired(j:Job|null){return j?.status==='running'&&Number.isFinite(Date.parse(j.leaseUntil??''))&&Date.parse(j.leaseUntil!)<=Date.now();}
function viewJob(j:Job|null){return expired(j)?{...j!,status:'failed',stage:'Kết thúc',message:'Worker bị gián đoạn hoặc hết hạn; có thể chạy lại.'}:j;}
function readSeed(){
  const out:Record<string,string>={};
  for(const name of ROOT){const p=resolve(folder(),name);if(existsSync(p)&&statSync(p).size<=4*1024*1024){const value=readFileSync(p,'utf8');if(parse(value))out[name]=value;}}
  if(!out['model.json'])throw new ServiceUnavailableException('Thiếu model.json để khởi tạo Cloud');
  try{parseRankingModel(JSON.parse(out['model.json']));}catch{throw new ServiceUnavailableException('Mô hình ban đầu không hợp lệ');}
  return out;
}

export class MlCloudBridge {
  private readonly logger=new Logger('MlCloud');
  private snapshot?:Row;
  private lastRead=0;
  private pending?:Promise<void>;
  private timer?:ReturnType<typeof setInterval>;
  private submitting=false;
  private errorLogged=false;
  constructor(private readonly prisma:PrismaService){}
  start(){if(!cloudMode())return; const refresh=()=>{void this.sync().catch(()=>{if(!this.errorLogged){this.logger.warn('Cloud state unavailable; keeping last local ranking model');this.errorLogged=true;}});};refresh();this.timer=setInterval(refresh,15000);this.timer.unref();}
  stop(){if(this.timer)clearInterval(this.timer);}
  async sync(force=false){
    if(!cloudMode())return;
    if(!config())throw new ServiceUnavailableException('Cấu hình ML Cloud hoặc đường dẫn model không hợp lệ');
    if(this.pending)return this.pending;
    if(!force&&this.snapshot&&Date.now()-this.lastRead<2000)return;
    this.pending=(async()=>{
      try {
        // Read only the state maintained by the Python coordinator. No user data in this table.
        const known=this.snapshot?.revision??-1;
        const rows=await this.prisma.$queryRaw<DbRow[]>`SELECT revision, CASE WHEN revision <> ${known} THEN state ELSE NULL END AS state FROM public.ml_cloud_state WHERE id=1`;
        const row=rows[0];
        if(!row||!Number.isInteger(row.revision))throw new Error('missing state');
        if(this.snapshot?.revision!==row.revision){
          if(!row.state||!row.state.files||typeof row.state.files!=='object'||!Array.isArray(row.state.history))throw new Error('invalid state');
          if(Object.keys(row.state.files).length)this.apply(row.state.files);
          this.snapshot={revision:row.revision,state:row.state};
        }
        this.lastRead=Date.now();this.errorLogged=false;
      }catch{throw new ServiceUnavailableException('Không đồng bộ được trạng thái ML Cloud. Kiểm tra migration và kết nối Supabase. Mô hình đang chạy được giữ nguyên.');}
    })().finally(()=>{this.pending=undefined;});
    return this.pending;
  }
  private apply(files:Record<string,string>){
    // Keep original JSON bytes: Python's model digest distinguishes 1 from 1.0.
    const model=files['model.json'];
    if(typeof model!=='string'||model.length>8*1024*1024)throw new Error('missing cloud model');
    parseRankingModel(JSON.parse(model));
    const entries=Object.entries(files).filter(([k])=>ROOT.includes(k)||HISTORY.test(k));
    const staged:{path:string;temp:string}[]=[];
    try {
      // Prepare everything before replacing files. Model is renamed last, synchronously.
      for(const [name,value] of entries.sort(([a],[b])=>Number(a==='model.json')-Number(b==='model.json'))){
        if(typeof value!=='string'||!parse(value))throw new Error('bad artifact');
        const path=resolve(folder(),name);mkdirSync(dirname(path),{recursive:true});const temp=path+'.cloud-'+randomUUID();writeFileSync(temp,value,'utf8');staged.push({path,temp});
      }
      for(const item of staged)renameSync(item.temp,item.path);
      for(const name of ROOT.filter(n=>n!=='model.json'&&!(n in files))){const p=resolve(folder(),name);if(existsSync(p))unlinkSync(p);}
      const hist=resolve(folder(),'history-v3');if(existsSync(hist))for(const n of readdirSync(hist)){if(HISTORY.test('history-v3/'+n)&&!('history-v3/'+n in files))unlinkSync(resolve(hist,n));}
      resetRankingModelCache();loadRankingModel();
    }finally{for(const item of staged){if(existsSync(item.temp))unlinkSync(item.temp);}}
  }
  async status(){
    await this.sync();const state=this.snapshot!.state;const files=state.files;
    const versions=Object.entries(files).filter(([k])=>META.test(k)).flatMap(([k,v])=>{const meta=parse(v);return meta&&meta.id===k.split('/')[1]?[meta]:[];}).sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)));
    const candidate=parse(files['candidate.json']),latest=parse(files['evaluation-v3.json']);
    const candidateId=latest?.status==='ok'&&latest.trainingStatus==='ok'&&candidate?.version===latest.modelVersion?versions.find(v=>v.kind==='candidate'&&v.version===candidate?.version&&typeof v.id==='string'&&files[`registry/${v.id}/model.json`]===files['candidate.json']&&files[`registry/${v.id}/report.json`]===files['evaluation-v3.json'])?.id:null;
    const current=viewJob(state.current);
    return {mode:'cloud',enabled:process.env.ML_ADMIN_JOBS_ENABLED==='true'&&Boolean(config()),busy:this.submitting||current?.status==='running',staleLock:false,current,versions,candidateId:candidateId??null,activeVersion:loadRankingModel()?.version??null,history:state.history.map(j=>viewJob(j)),syncAt:new Date(this.lastRead).toISOString()};
  }
  async submit(action:unknown,target:unknown){
    if(!ACTIONS.includes(action as Action))throw new BadRequestException('Thao tác không hợp lệ');
    const kind=action as Action;
    if((kind==='activate'||kind==='rollback')&&(typeof target!=='string'||!ID.test(target)))throw new BadRequestException('Phiên bản không hợp lệ');
    if(kind!=='activate'&&kind!=='rollback'&&target!=null)throw new BadRequestException('Thao tác không cần phiên bản');
    const cfg=config();if(!cfg||process.env.ML_ADMIN_JOBS_ENABLED!=='true')throw new ServiceUnavailableException('ML Cloud chưa bật hoặc chưa cấu hình đúng');
    if(this.submitting)throw new ConflictException('Đang gửi tác vụ ML');
    this.submitting=true;
    try{
      await this.sync(true);const state=this.snapshot!.state;if(state.current?.status==='running'&&!expired(state.current))throw new ConflictException('Đang có tác vụ ML Cloud');
      let payload:unknown;
      if(kind==='train'){
        const now=new Date();const rows=await readMlEvents(this.prisma,now);const hotels=await readMlCatalog(this.prisma);const ids=new Map<string,number>();
        const events=rows.slice(0,ML_EVENT_LIMIT).reverse().flatMap(row=>{if(!row.userId||!row.hotelId)return [];if(!ids.has(row.userId))ids.set(row.userId,ids.size+1);return [{user:ids.get(row.userId)!,hotel:row.hotelId,type:row.type,at:row.occurredAt.toISOString()}];});
        const catalog=hotels.filter(h=>h.roomTypes.length>0).map(h=>({id:h.id,province:h.provinceCode,price:Number(h.roomTypes[0].basePrice),amenities:[...new Set(h.amenities.map(a=>a.amenityId))].sort()}));
        payload={schemaVersion:3,source:'database',exportedAt:now.toISOString(),catalogReadAt:new Date().toISOString(),snapshotConsistency:'separate-reads',truncated:rows.length>ML_EVENT_LIMIT,events,catalog};
      }else if(kind==='match'){
        const rows=await this.prisma.hotel.findMany({take:5001,orderBy:{id:'asc'},select:{name:true,addressLine:true,province:{select:{name:true}},status:true}});
        payload={source:'database',exportedAt:new Date().toISOString(),truncated:rows.length>5000,hotels:rows.slice(0,5000)};
      }
      const body=JSON.stringify({action:kind,target:target??undefined,payload,seed:Object.keys(state.files).length?undefined:readSeed()});
      if(Buffer.byteLength(body)>20*1024*1024)throw new BadRequestException('Dữ liệu xuất quá lớn cho tác vụ Cloud');
      let response:Response;
      try{response=await fetch(cfg.url+'/jobs',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+cfg.secret},body,signal:AbortSignal.timeout(120000),redirect:'error'});}catch{throw new ServiceUnavailableException('Không nhận được phản hồi Python Cloud. Hãy làm mới trạng thái trước khi gửi lại.');}
      if(response.status===409)throw new ConflictException('Đang có tác vụ ML Cloud');
      if(response.status===400||response.status===413)throw new BadRequestException('Python Cloud từ chối dữ liệu hoặc thao tác');
      if(!response.ok)throw new ServiceUnavailableException('Python Cloud chưa sẵn sàng hoặc sai cấu hình. Kiểm tra Logs Render.');
      const result=await response.json() as {id?:string;status?:string};
      if(typeof result.id!=='string'||result.status!=='running')throw new ServiceUnavailableException('Phản hồi Python Cloud không hợp lệ; làm mới trạng thái');
      await this.sync(true).catch(()=>{});return result;
    }finally{this.submitting=false;}
  }
}
