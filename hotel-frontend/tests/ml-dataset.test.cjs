const {test,afterEach}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const ts=require('typescript');
const {JSDOM}=require('jsdom');
const dom=new JSDOM('<!doctype html><html><body></body></html>',{url:'http://localhost/'});
global.window=dom.window;global.document=dom.window.document;
Object.defineProperty(global,'navigator',{value:dom.window.navigator,configurable:true});
global.IS_REACT_ACT_ENVIRONMENT=true;
const React=require('react');
const {render,fireEvent,cleanup,waitFor}=require('@testing-library/react');
afterEach(cleanup);
let outcome='ok';
let calls=[];
const http={get:async (url)=>{
 calls.push(url);
 if(outcome==='error')throw Error('mock failure');
 return {data:{report:outcome==='empty'?null:{createdAt:'2026-12-13T03:56:10Z',totalEvents:18267,users:6832,hotels:560,trainEvents:12791,validationEvents:2738,testEvents:2738,ratingThreshold:8}}};
}};
function load(file,extra={}){
 const code=ts.transpileModule(fs.readFileSync('src/admin/components/'+file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;
 const mod={exports:{}};
 new Function('require','module','exports',code)(name=>name.endsWith('.css')?{}:name==='../../api/http'?{__esModule:true,default:http}:extra[name]||require(name),mod,mod.exports);
 return mod.exports.default;
}
const Dataset=load('MlDatasetPanel.tsx');
const Stub=({section})=>React.createElement('div',null,'Stub '+(section||'component'));
const Dashboard=load('MlDashboardPanel.tsx',Object.fromEntries(['MlDatasetPanel','MlDemoV3','MlDataQualityPanel','MlPublicBenchmarkPanel','MlFinalPanel'].map(n=>['./'+n,{__esModule:true,default:n==='MlDatasetPanel'?Dataset:Stub}])));
test('Dataset is first tab, reads report, and jumps to evaluation and simulation',async()=>{
 outcome='ok';calls=[];
 const v=render(React.createElement(Dashboard,{reload:0}));
 assert.equal(v.getByRole('button',{name:'Dataset'}).getAttribute('aria-pressed'),'true');
 await v.findByText('18.267');
 assert.ok(v.getByText('6.832'));assert.ok(v.getByText('560'));
 assert.deepEqual(calls,['/management/ml/public-benchmark']);
 fireEvent.click(v.getByRole('button',{name:'Xem đánh giá ViHoRec'}));
 assert.equal(v.getByRole('button',{name:'Đánh giá'}).getAttribute('aria-pressed'),'true');
 fireEvent.click(v.getByRole('button',{name:'Dataset'}));await v.findByText('18.267');
 fireEvent.click(v.getByRole('button',{name:'Chạy mô phỏng'}));
 assert.equal(v.getByRole('button',{name:'Huấn luyện'}).getAttribute('aria-pressed'),'true');
 assert.equal(v.getByLabelText('Nội dung Machine Learning').value,'demo');
});
test('missing and failed report do not invent statistics',async()=>{
 outcome='empty'; const v=render(React.createElement(Dataset,{reload:0,onOpen:()=>{}}));
 await v.findByText(/Chưa có báo cáo ViHoRec/);
 assert.equal(v.queryByText('18.267'),null);
 outcome='error';v.rerender(React.createElement(Dataset,{reload:1,onOpen:()=>{}}));
 await waitFor(()=>assert.match(v.getByRole('alert').textContent,/Không tải được/));
 assert.equal(v.queryByText('18.267'),null);
});
