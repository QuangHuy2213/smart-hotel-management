/* Offline UI regression, using mocked API responses (not actual model results). */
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
const snapshot={audit:[],count:107,extra:false,version:'fixture-version'};
let calls=[];
let insufficient=false;
const metrics={precision:.3,recall:.4,ndcg:.5,hitRate:.6,coverage:.7};
function report(users){
 const hotels=Array.from({length:107},(_,i)=>({id:String(i),name:'Hotel '+i,roomOnly:[],stars:3,price:500000,photo:null,province:i%2,amenities:[0]}));
 const profiles=Array.from({length:users},(_,i)=>({distinct:107,place:i%2,budget:500000,amenities:[0],events:{VIEW:10},top:Array.from({length:5},(_,j)=>({index:(i*5+j)%107,score:79,contribution:35,learned:44,content:70,cosine:.76,seen:false}))}));
 return {tuning:[{dimensions:8,alpha:.5,ndcg:.5}],validationNdcg:.5,source:'synthetic',users,catalogHotels:107,totalEvents:users*10,seed:42,trainEvents:users*6,validationEvents:users*2,testEvents:users*2,validationUsers:users,evaluatedUsers:users,dimensions:8,alpha:.5,version:snapshot.version,modelHotels:107,metrics:{popularity:metrics,content:metrics,svd:metrics,hybrid:metrics},eventCounts:{VIEW:users*10},profiles,hotels,places:['Hà Nội','Đà Nẵng'],features:['Wifi']};
}
const http={
 get:async (url)=>{calls.push(['GET',url]);return {data:{...snapshot,count:insufficient?106:107}}},
 post:async (url,body)=>{calls.push(['POST',url,body]);return {data:report(body.users)}}
};
const code=ts.transpileModule(fs.readFileSync('src/admin/components/MlDemoV3.tsx','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;
const mod={exports:{}};
new Function('require','module','exports',code)(name=>name.endsWith('.css')?{}:name==='../../api/http'?{__esModule:true,default:http}:name==='../../api/demoPhotos'?{samplePhotos:()=>[]}:require(name),mod,mod.exports);
const Demo=mod.exports.default;
test('compact flow runs API, shows four algorithms, changes metric and profile, resets',async()=>{
 calls=[];insufficient=false;
 const v=render(React.createElement(Demo));
 const run=v.getByRole('button',{name:'Chạy mô phỏng'});
 await waitFor(()=>assert.equal(run.disabled,false));
 fireEvent.change(v.getByLabelText('Số hồ sơ giả lập'),{target:{value:'30'}});
 fireEvent.click(run);
 await v.findByRole('heading',{name:'Kết quả mô phỏng'});
 assert.deepEqual(calls,[['GET','/management/ml/demo-v3/catalog'],['GET','/management/ml/demo-v3/catalog'],['POST','/management/ml/demo-v3',{version:snapshot.version,users:30}]]);
 assert.equal(v.container.querySelectorAll('.vnBar').length,4);
 assert.equal(v.container.querySelectorAll('.vnHotel').length,10);
 assert.equal(v.container.querySelector('.vnResultCard details').open,false);
 fireEvent.change(v.getByLabelText('Chỉ số'),{target:{value:'recall'}});
 assert.equal(v.container.querySelector('.vnBar b').textContent,'40.00%');
 fireEvent.change(v.getByLabelText('Hồ sơ A'),{target:{value:'1'}});
 assert.match(v.container.querySelector('.vnGuest h4').textContent,/Đà Nẵng/);
 assert.ok(v.container.querySelector('.vnGuest select option[value="4"]').disabled);
 fireEvent.click(v.getByRole('button',{name:'Xóa kết quả'}));
 assert.equal(v.queryByRole('heading',{name:'Kết quả mô phỏng'}),null);
});
test('insufficient catalog blocks simulation',async()=>{
 calls=[];insufficient=true;
 const v=render(React.createElement(Demo));
 await v.findByText('106/107');
 assert.equal(v.getByRole('button',{name:'Chạy mô phỏng'}).disabled,true);
 assert.equal(calls.length,1);
 insufficient=false;
});
