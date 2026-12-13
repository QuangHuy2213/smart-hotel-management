import { BadRequestException, ConflictException, ServiceUnavailableException } from '@nestjs/common';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, readdirSync, statSync, unlinkSync, openSync, closeSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { loadRankingModel, resetRankingModelCache } from './ml-ranking.js';

type Action = 'train' | 'benchmark' | 'match' | 'activate' | 'rollback';
type Job = {id:string;action:Action;actor:string;status:'running'|'ok'|'failed'|'insufficient';stage:string;startedAt:string;finishedAt?:string;target?:string;message?:string};
const backend=resolve('.'), ml=resolve(backend,'../hotel-ml'), folder=resolve(backend,'ml-model');
const management=resolve(folder,'management'), jobs=resolve(management,'jobs'), lock=resolve(management,'job.lock');
const ID=/^hybrid-svd-v[13]-[a-f0-9]{12}-\d{20}$/;
const ACTIONS:Action[]=['train','benchmark','match','activate','rollback'];
const python=()=>process.env.ML_PYTHON_PATH || resolve(ml,process.platform==='win32'?'.venv/Scripts/python.exe':'.venv/bin/python');
const tsx=resolve(backend,'node_modules/tsx/dist/cli.mjs');
let current:Job|undefined;
function read(path:string):Record<string,unknown>|null {
  try { if(statSync(path).size>1024*1024)return null; const data:unknown=JSON.parse(readFileSync(path,'utf8'));return data && typeof data==='object'&&!Array.isArray(data)?data as Record<string,unknown>:null; }catch{return null;}
}
function names(path:string,re:RegExp,limit:number){try{return readdirSync(path).filter(x=>re.test(x)).sort().reverse().slice(0,limit);}catch{return [];}}
function write(job:Job){mkdirSync(jobs,{recursive:true}); const p=resolve(jobs,`${job.startedAt.replace(/[^0-9]/g,'')}-${job.id}.json`);writeFileSync(p+'.tmp',JSON.stringify(job));renameSync(p+'.tmp',p);}
function allowed(){return process.env.ML_ADMIN_JOBS_ENABLED==='true' && resolve(process.env.ML_MODEL_PATH||'ml-model/model.json')===resolve(folder,'model.json') && existsSync(python()) && existsSync(tsx) && existsSync(resolve(ml,'model_registry.py'));}
function step(job:Job,stage:string){job.stage=stage;write(job);}
function run(exe:string,args:string[],cwd:string,timeout=15*60*1000):Promise<void>{
  return new Promise((ok,fail)=>{
    // All command arguments are fixed by the application except a validated registry ID.
    const child=spawn(exe,args,{cwd,shell:false,windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...process.env,OPENBLAS_NUM_THREADS:'1',OMP_NUM_THREADS:'1',MKL_NUM_THREADS:'1',PYTHONUNBUFFERED:'1'}});
    // Drain, never expose raw output (can contain database configuration or private paths).
    child.stdout?.resume();child.stderr?.resume();let timedOut=false;
    const timer=setTimeout(()=>{timedOut=true;child.kill();},timeout);
    child.once('error',()=>{clearTimeout(timer);fail(new Error('Không khởi chạy được tiến trình'));});
    child.once('close',code=>{clearTimeout(timer);if(code===0&&!timedOut)ok();else fail(new Error(timedOut?'Tiến trình vượt giới hạn thời gian':'Tiến trình thất bại; kiểm tra cấu hình hoặc chạy CLI để chẩn đoán'));});
  });
}
const py=(file:string,...args:string[])=>run(python(),[resolve(ml,file),...args],ml);
const nodeScript=(file:string)=>run(process.execPath,['--import','tsx',resolve(backend,'scripts',file)],backend);
export function managementStatus(){
  const entries=names(resolve(folder,'registry'),ID,100).flatMap(id=>{const x=read(resolve(folder,'registry',id,'meta.json'));return x&&x.id===id?[x]:[];});
  const latest=read(resolve(folder,'evaluation-v3.json'));
  const candidate=read(resolve(ml,'candidates/model-v3.json'));
  const candidateId=latest?.status==='ok' && latest?.trainingStatus==='ok' && candidate?.version===latest.modelVersion?entries.find(x=>x.kind==='candidate'&&x.version===candidate?.version)?.id:null;
  const history=names(jobs,/^\d+-[a-f0-9-]{36}\.json$/,30).flatMap(n=>{const row=read(resolve(jobs,n));return row?[{...row,actor:undefined}]:[];});
  return {enabled:allowed(),busy:Boolean(current?.status==='running'||existsSync(lock)),staleLock:existsSync(lock)&&current?.status!=='running', current:current?{...current,actor:undefined}:null,versions:entries,candidateId:candidateId??null,activeVersion:loadRankingModel()?.version??null,history};
}
export function finalReport(){const r=read(resolve(folder,'public-final.json'));return r?.source==='public'&&r.dataset==='ViHoRec'&&r.schemaVersion===2?r:null;}
export function matchReport(){const r=read(resolve(folder,'catalog-match.json'));return r?.source==='public-match-audit'?r:null;}
export function startMlJob(action:unknown,target:unknown,actor:string){
  if(!ACTIONS.includes(action as Action))throw new BadRequestException('Thao tác không hợp lệ');
  const kind=action as Action;
  if((kind==='activate'||kind==='rollback')&&(typeof target!=='string'||!ID.test(target)))throw new BadRequestException('Phiên bản không hợp lệ');
  if(!allowed())throw new ServiceUnavailableException('Tác vụ ML chưa được bật hoặc thiếu môi trường Python/tsx. Xem hướng dẫn ML Final.');
  if(current?.status==='running')throw new ConflictException('Đang có tác vụ ML');
  mkdirSync(management,{recursive:true});
  try {const fd=openSync(lock,'wx');try{writeFileSync(fd,JSON.stringify({pid:process.pid,at:new Date().toISOString()}));}finally{closeSync(fd);}}catch{throw new ConflictException('Đã có khóa tác vụ ML; kiểm tra tiến trình trên máy chủ');}
  const job:Job={id:randomUUID(),action:kind,actor,status:'running',stage:'Chuẩn bị',startedAt:new Date().toISOString(),...((kind==='activate'||kind==='rollback')?{target:target as string}:{})};
  current=job;
  try{write(job);}catch{current=undefined;unlinkSync(lock);throw new ServiceUnavailableException('Không ghi được nhật ký tác vụ');}
  void (async()=>{
    try{
      if(kind==='train'){
        // Invalidate candidate before any export. If export fails, stale candidates cannot activate.
        const candidate=resolve(ml,'candidates/model-v3.json');if(existsSync(candidate))unlinkSync(candidate);
        step(job,'Xuất dữ liệu Supabase');await nodeScript('export-ml-real.ts');
        step(job,'Huấn luyện và đánh giá V3');await py('real_experiment.py');
        const report=read(resolve(folder,'evaluation-v3.json'));
        if(report?.status==='insufficient'){job.status='insufficient';job.message='Chưa đủ dữ liệu. Mô hình đang chạy không thay đổi.';}
        else if(report?.status==='ok'){
          step(job,'Kiểm tra và lưu ứng viên');await py('model_registry.py','register');
          if(!existsSync(candidate))throw new Error('Không có ứng viên hợp lệ');job.status='ok';job.message='Đã lưu ứng viên. Chưa kích hoạt.';
        }else throw new Error('Không tìm thấy báo cáo hợp lệ');
      }else if(kind==='benchmark'){
        step(job,'Thực nghiệm ViHoRec (6 phương pháp)');await py('final_benchmark.py');
        const r=finalReport();if(!r)throw new Error('Thiếu báo cáo thực nghiệm');job.status=r.status==='ok'?'ok':'insufficient';job.message='Thực nghiệm độc lập, không thay đổi mô hình đang chạy.';
      }else if(kind==='match'){
        step(job,'Đọc danh mục khách sạn');await nodeScript('export-ml-match.ts');step(job,'Đối chiếu tên và địa điểm');await py('catalog_match.py');if(!matchReport())throw new Error('Thiếu báo cáo đối chiếu');job.status='ok';
      }else{
        step(job,kind==='activate'?'Xác minh ứng viên và sao lưu':'Khôi phục bản sao lưu');
        await py('model_registry.py',kind,job.target!);
        resetRankingModelCache();const loaded=loadRankingModel();
        job.status='ok';job.message=loaded?`Đã nạp ${loaded.version}`:'Đã đổi file mô hình; ML đang tắt hoặc không nạp được. Kiểm tra trạng thái.';
      }
    }catch(e){job.status='failed';job.message=e instanceof Error && ['Không khởi chạy được tiến trình','Tiến trình vượt giới hạn thời gian','Tiến trình thất bại; kiểm tra cấu hình hoặc chạy CLI để chẩn đoán','Không có ứng viên hợp lệ','Không tìm thấy báo cáo hợp lệ','Thiếu báo cáo thực nghiệm','Thiếu báo cáo đối chiếu'].includes(e.message)?e.message:'Tác vụ thất bại; kiểm tra cấu hình và quyền ghi file trên máy chủ.';if(kind==='train'){try{unlinkSync(resolve(ml,'candidates/model-v3.json'));}catch{/* absent */}}}
    finally{job.finishedAt=new Date().toISOString();job.stage='Kết thúc';try{write(job);}catch{/* job state remains visible in process */}try{unlinkSync(lock);}catch{/* fail closed until operator checks */}}
  })();
  return {id:job.id,status:job.status};
}
