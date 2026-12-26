const samples = [
{"name":"Smart Hotel Sài Gòn","id":"1a92fbf4-01d1-45df-8c36-e9928050f63e","photos":[16239259,14022368,14022458,14917463]},
{"name":"Smart Hotel Test B","id":"1673d00c-5e72-4097-aa3f-9668ec51698d","photos":[14012107,14645130,14917460,15456203]},
{"name":"Smart Hotel Premium","id":"c4f6b85a-7ac5-4ee4-937a-64b441c5627f","photos":[14036436,14036249,14036241,16436911]}
]
export function samplePhotos(id:unknown,name:unknown){
  return samples.find(x=>x.id===id && x.name===name)?.photos.map((n,i)=>({
    id:'demo-'+n,url:'/voynesta-demo/pexels-'+n+'.jpg',altText:'Ảnh minh họa · '+String(name),sortOrder:i
  })) ?? [];
}
export function addPublicPhotos(method:string|undefined,path:string,data:unknown){
  if(method!=='get'||!/^\/(hotels(?:\/[^/?]+)?|discovery\/hotels|recommendations)\/?$/.test(path.split('?')[0]))return;
  function visit(value:unknown){
    if(!value||typeof value!=='object')return;
    if(Array.isArray(value)){value.forEach(visit);return}
    const o=value as Record<string,unknown>;
    const pics=samplePhotos(o.id,o.name);
    if(pics.length){
      const images=Array.isArray(o.images)?o.images:[];
      if(!images.length)o.images=pics;
      const cover=images[0]??pics[0];
      o.thumbnail??=cover;
      o.thumbnailUrl??=cover.url;
      if(Array.isArray(o.roomTypes))o.roomTypes.forEach((room,i)=>{
        if(Array.isArray(room?.images)&&!room.images.length)room.images=[pics[2+i%2]];
      });
      return;
    }
    Object.values(o).forEach(visit);
  }
  visit(data);
}
