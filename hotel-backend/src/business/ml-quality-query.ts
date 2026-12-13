import type { PrismaClient } from '../generated/prisma/client.js';
import { ML_CATALOG_LIMIT, ML_EVENT_LIMIT, ML_ROOM_WHERE, ML_WINDOW_DAYS, mlCustomerWhere, mlWindowStart, readMlCatalog, readMlEvents } from './ml-data-source.js';
import { analyzeMlData } from './ml-data-quality.js';

// Separate reads (same strategy as V3 export); no writes or transaction timeout.
export async function queryMlQuality(prisma: PrismaClient) {
  const now = new Date();
  const rows = await readMlEvents(prisma, now);
  const hotels = await readMlCatalog(prisma);
  const catalog = new Set(hotels.filter(h=>h.roomTypes.length>0).map(h=>h.id));
  const all = await prisma.hotel.findMany({
    orderBy: [{name:'asc'},{id:'asc'}], take:5001,
    select:{id:true,name:true,status:true,provinceCode:true,partnerId:true,partner:{select:{status:true}},
      _count:{select:{roomTypes:{where:{isActive:true}}}},
      roomTypes:{where:ML_ROOM_WHERE,take:1,select:{id:true}},
    },
  });
  const totalHotels = await prisma.hotel.count();
  const eligibleCustomers = await prisma.user.count({where:mlCustomerWhere});
  const events = rows.slice(0,ML_EVENT_LIMIT).reverse().flatMap(r=>r.userId && r.hotelId ? [{user:r.userId,hotel:r.hotelId,type:r.type,at:r.occurredAt.getTime()}] : []);
  const summary = analyzeMlData(events,catalog);
  const interactionHotels = new Map<string,number>();
  for (const e of events) interactionHotels.set(e.hotel,(interactionHotels.get(e.hotel)??0)+1);
  const hotelRows = all.slice(0,5000).map(h=>{
    const reasons:string[]=[];
    if (h.status !== 'ACTIVE') reasons.push('NOT_ACTIVE');
    if (h.partnerId && h.partner?.status !== 'APPROVED') reasons.push('PARTNER_NOT_APPROVED');
    if (!h._count.roomTypes) reasons.push('NO_ACTIVE_ROOM_TYPE');
    else if (!h.roomTypes.length) reasons.push('NO_ELIGIBLE_ROOM');
    if (!reasons.length && !catalog.has(h.id)) reasons.push('NOT_IN_EXPORT');
    // Current catalog snapshot is authoritative for this run. Separate reads may disagree.
    if (catalog.has(h.id)) return {id:h.id,name:h.name,status:h.status,provinceCode:h.provinceCode,activeRoomTypes:h._count.roomTypes,eligible:true,reasons:[],events:interactionHotels.get(h.id)??0};
    return {id:h.id,name:h.name,status:h.status,provinceCode:h.provinceCode,activeRoomTypes:h._count.roomTypes,eligible:false,reasons,events:interactionHotels.get(h.id)??0};
  });
  const reasonCounts:Record<string,number>={}; const statusCounts:Record<string,number>={};
  for (const h of hotelRows) {
    statusCounts[h.status]=(statusCounts[h.status]??0)+1;
    for (const r of h.reasons) reasonCounts[r]=(reasonCounts[r]??0)+1;
  }
  return { ...summary, checkedAt:now.toISOString(), completedAt:new Date().toISOString(), windowStart:mlWindowStart(now).toISOString(), windowDays:ML_WINDOW_DAYS,
    eventLimit:ML_EVENT_LIMIT, catalogLimit:ML_CATALOG_LIMIT, eventsTruncated:rows.length>ML_EVENT_LIMIT,
    hotelListTruncated:all.length>5000 || totalHotels>hotelRows.length, totalHotels, catalogHotels:catalog.size,
    eligibleCustomers, hotels:hotelRows, reasonCounts, statusCounts, catalogAtLimit:catalog.size>=ML_CATALOG_LIMIT };
}
