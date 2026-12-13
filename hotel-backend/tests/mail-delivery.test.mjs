import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import nodemailer from 'nodemailer';
import { MailService } from '../dist/mail/mail.service.js';
import { Prisma } from '../dist/generated/prisma/client.js';
const decimal = n => new Prisma.Decimal(n);
function fixture({kind='booking.confirmed', allowed='demo@example.com', error=null, old=false}={}) {
  const updates=[], sent=[];
  let closes=0;
  const booking = {id:'booking',code:'BK-DEMO',status:'CONFIRMED',user:{email:'demo@example.com',status:'ACTIVE',emailNotifications:true},hotel:{name:'Hotel <Demo>',addressLine:'Test',checkInTime:new Date('1970-01-01T14:00:00Z')},payments:[],productUsages:[],charges:[],cancellationRequests:[],totalAmount:decimal(650000),details:[{id:'detail',isPrimaryContact:true,guestName:'Test <Guest>',guestEmail:'demo@example.com',guestPhone:'',guestProfiles:[],specialRequest:null,checkIn:new Date('2026-12-20T00:00:00Z'),checkOut:new Date('2026-12-21T00:00:00Z'),arrivalAt:new Date(old ? '2000-01-01T00:00:00Z' : '2099-01-01T00:00:00Z'),departureAt:null,pricingUnit:'NIGHT',billedUnits:1,nights:1,adults:1,children:0,subtotal:decimal(650000)}]};
  const prisma={emailDelivery:{findFirst:async()=>({id:'delivery',bookingId:'booking',kind,attempts:1}),updateMany:async ({data})=>{updates.push(data);return {count:1};}},booking:{findUnique:async()=>booking}};
  const vars={MAIL_MODE:'smtp',MAIL_SMTP_ALLOWED_RECIPIENTS:allowed,SMTP_HOST:'smtp.gmail.com',SMTP_PORT:'587',SMTP_USER:'demo@example.com',SMTP_PASSWORD:'fixture-only',SMTP_FROM:'Voynesta <demo@example.com>',PUBLIC_APP_URL:'http://localhost:5173'};
  const config={get:(key,fallback)=>vars[key]??fallback,getOrThrow:key=>vars[key]};
  const fake=()=>({sendMail:async message=>{sent.push(message);if(error)throw error;return {accepted:[message.to],messageId:'fixture-id'};},close:()=>{closes++}});
  return {service:new MailService(prisma,config,{}), updates,sent,fake,get closes(){return closes}};
}
async function execute(options,callback){
 const f=fixture(options), original=nodemailer.createTransport;
 nodemailer.createTransport=f.fake;
 try {await f.service.deliver('delivery','claim');callback(f);} finally {nodemailer.createTransport=original;}
}
test('SMTP accepted records SENT and renders escaped Vietnamese date content',async()=>execute({}, f=>{
 assert.equal(f.sent.length,1);assert.equal(f.closes,1);assert.equal(f.updates.at(-1).status,'SENT');assert.equal(f.updates.at(-1).providerMessageId,'fixture-id');
 assert.match(f.sent[0].html,/20\/12\/2026/);assert.match(f.sent[0].html,/Hotel &lt;Demo&gt;/);assert.match(f.sent[0].html,/Test &lt;Guest&gt;/);
}));
test('unapproved recipient only produces preview and never sends',async()=>execute({allowed:'other@example.com'},f=>{assert.equal(f.sent.length,0);assert.equal(f.updates.at(-1).status,'PREVIEW');}));
test('expired reminder is skipped before SMTP',async()=>execute({kind:'booking.reminder',old:true},f=>{assert.equal(f.sent.length,0);assert.equal(f.updates.at(-1).status,'SKIPPED');}));
test('Gmail authentication failure is recorded as FAILED without reporting success',async()=>execute({error:Object.assign(new Error('fake auth failure'),{code:'EAUTH'})},f=>{assert.equal(f.updates.at(-1).status,'FAILED');assert.equal(f.closes,1);assert.match(f.updates.at(-1).lastError,/xác thực/);}));
