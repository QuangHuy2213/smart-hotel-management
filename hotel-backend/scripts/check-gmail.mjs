import 'dotenv/config';
import nodemailer from 'nodemailer';
const env = process.env;
const user = env.SMTP_USER?.trim();
const pass = env.SMTP_PASSWORD?.trim();
const port = Number(env.SMTP_PORT || 587);
if (env.SMTP_HOST !== 'smtp.gmail.com' || !user || !pass || !env.SMTP_FROM || ![465,587].includes(port)) {
  console.error('Cần cấu hình SMTP_HOST=smtp.gmail.com, SMTP_PORT=587 hoặc 465, SMTP_USER, SMTP_PASSWORD và SMTP_FROM trong hotel-backend/.env.');
  process.exit(1);
}
const transport = nodemailer.createTransport({host:env.SMTP_HOST,port,secure:port===465,requireTLS:port!==465,auth:{user,pass},connectionTimeout:10000,greetingTimeout:10000,socketTimeout:20000,disableFileAccess:true,disableUrlAccess:true});
try {
  await transport.verify();
  console.log('SMTP: kết nối và xác thực thành công.');
  if (process.argv.includes('--send-self')) {
    const result = await transport.sendMail({from:env.SMTP_FROM,to:user,subject:'Voynesta - kiểm thử Gmail SMTP',text:'Gmail SMTP của Voynesta đã hoạt động.'});
    if (!result.accepted?.length) throw new Error('NOT_ACCEPTED');
    console.log('Gmail đã tiếp nhận email thử. Kiểm tra hộp thư của tài khoản SMTP_USER.');
  }
} catch(e) {
  console.error('SMTP thất bại:', e?.code || 'ERROR', e?.responseCode || '', '- kiểm tra cấu hình, App Password và kết nối.');
  process.exitCode = 1;
} finally { transport.close(); }
