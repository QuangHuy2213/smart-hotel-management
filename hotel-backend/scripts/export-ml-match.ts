import 'dotenv/config';
import { mkdir, writeFile, rename } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';
async function main() {
  if (!process.env.DATABASE_URL) throw new Error('Missing database configuration');
  const prisma = new PrismaClient({adapter:new PrismaPg({connectionString:process.env.DATABASE_URL})});
  try {
    const rows=await prisma.hotel.findMany({take:5001,orderBy:{id:'asc'},select:{id:true,name:true,addressLine:true,province:{select:{name:true}},status:true}});
    const path=resolve('../hotel-ml/data/voynesta-match-catalog.json');
    await mkdir(dirname(path),{recursive:true});
    await writeFile(path+'.tmp',JSON.stringify({source:'database',exportedAt:new Date().toISOString(),truncated:rows.length>5000,hotels:rows.slice(0,5000)}));
    await rename(path+'.tmp',path);
  } finally { await prisma.$disconnect(); }
}
main().catch(()=>{console.error('Catalog export failed');process.exitCode=1;});
