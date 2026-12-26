import { demoCatalog, runSyntheticV3 } from './ml-demo-v3.js';
import { Controller, Get, Post, Body, Header, UseGuards, ServiceUnavailableException, Logger, ForbiddenException, BadRequestException } from '@nestjs/common';
import { readFileSync, statSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { UserRole } from '../generated/prisma/client.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { queryMlQuality } from './ml-quality-query.js';
import { loadRankingModel } from './ml-ranking.js';
import { managementStatus, startMlJob, finalReport, matchReport } from './ml-management.js';
import { MlCloudBridge, cloudMode } from './ml-cloud.js';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../auth/interfaces/auth-user.interface.js';
import { RecommendationsService } from './recommendations.service.js';

type Json = Record<string, unknown>;
function object(value: unknown): Json | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Json : null;
}
function readReport(path: string): Json | null {
  try {
    if (statSync(path).size > 1024 * 1024) return null;
    return object(JSON.parse(readFileSync(path, 'utf8')));
  } catch { return null; }
}
function count(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}
function text(value: unknown): string | null {
  return typeof value === 'string' ? value.slice(0, 1500) : null;
}
function sanitize(raw: Json | null, source: 'database' | 'synthetic') {
  if (!raw || raw.source !== source || !['ok', 'insufficient'].includes(String(raw.status))) return null;
  const metrics: Record<string, Record<string, number>> = {};
  const all = object(raw.metrics);
  if (raw.status === 'ok' && all) {
    for (const algorithm of ['popularity', 'content', 'svd', 'hybrid']) {
      const row = object(all[algorithm]);
      if (!row) continue;
      const clean: Record<string, number> = {};
      for (const key of ['precision', 'recall', 'ndcg', 'hitRate', 'coverage']) {
        const value = row[key];
        if (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1) clean[key] = value;
      }
      if (['precision','recall','ndcg','hitRate'].every(key => key in clean)) metrics[algorithm] = clean;
    }
  }
  return { source, schemaVersion: count(raw.schemaVersion), validationEvents: count(raw.validationEvents),
    validationUsers: count(raw.validationUsers), catalogHotels: count(raw.catalogHotels), minimumEvaluatedUsers: count(raw.minimumEvaluatedUsers),
    modelHotels: count(raw.modelHotels), seenTargetPairsExcluded: count(raw.seenTargetPairsExcluded),
    targetPairs: count(raw.targetPairs), exportedAt: text(raw.exportedAt), truncated: raw.truncated === true,
    alpha: typeof raw.alpha === 'number' && Number.isFinite(raw.alpha) && raw.alpha >= 0 && raw.alpha <= 1 ? raw.alpha : null,
    validationNdcg: typeof raw.validationNdcg === 'number' && Number.isFinite(raw.validationNdcg) && raw.validationNdcg >= 0 && raw.validationNdcg <= 1 ? raw.validationNdcg : null,
    status: raw.status as string, trainingStatus: text(raw.trainingStatus),
    modelVersion: text(raw.modelVersion), totalEvents: count(raw.totalEvents), users: count(raw.users), hotels: count(raw.hotels),
    positivePairs: count(raw.positivePairs), dimensions: count(raw.dimensions), trainEvents: count(raw.trainEvents),
    testEvents: count(raw.testEvents), evaluatedUsers: count(raw.evaluatedUsers), k: count(raw.k),
    coldUsersExcluded: count(raw.coldUsersExcluded), coldItemPairsExcluded: count(raw.coldItemPairsExcluded),
    reason: text(raw.reason), protocol: text(raw.protocol), cutoff: text(raw.cutoff), metrics };
}

@Controller('management/ml')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
export class MachineLearningDashboardController {
  private readonly logger = new Logger(MachineLearningDashboardController.name);
  private cached?: { expires: number; value: Awaited<ReturnType<typeof queryMlQuality>> };
  private pending?: ReturnType<typeof queryMlQuality>;
  private readonly cloud: MlCloudBridge;
  constructor(private readonly prisma: PrismaService, private readonly recommendations: RecommendationsService) { this.cloud=new MlCloudBridge(prisma); }
  onModuleInit() { this.cloud.start(); }
  onModuleDestroy() { this.cloud.stop(); }

  @Get('demo-v3/catalog')
  @Header('Cache-Control','no-store')
  async previewDemoCatalog() {
    const {count,version,extra,audit}=await demoCatalog(this.prisma);
    return {count,version,extra,audit};
  }

  @Post('demo-v3')
  @Header('Cache-Control', 'no-store')
  simulateV3(@Body() body: unknown) { return runSyntheticV3(this.prisma,body); }

  @Get('management')
  @Header('Cache-Control','no-store')
  management() { return cloudMode()?this.cloud.status():managementStatus(); }

  @Post('jobs')
  @Header('Cache-Control','no-store')
  job(@CurrentUser() actor: AuthenticatedUser, @Body() body: {action?: unknown; target?: unknown}) {
    return cloudMode()?this.cloud.submit(body?.action,body?.target):startMlJob(body?.action, body?.target, actor.id);
  }

  @Get('final-benchmark')
  @Header('Cache-Control','no-store')
  async finalBenchmark() { if(cloudMode())await this.cloud.sync(); return {report:finalReport()}; }

  @Get('catalog-match')
  @Header('Cache-Control','no-store')
  async catalogMatch() { if(cloudMode())await this.cloud.sync(); return {report:matchReport()}; }

  @Post('preview')
  @Header('Cache-Control','no-store')
  async preview(@Body() body: {customerId?: unknown}) {
    if(cloudMode())await this.cloud.sync();
    // Only explicitly consented test accounts, configured by the operator. No arbitrary customer lookup.
    const id=body?.customerId;
    if (id===null) return this.recommendations.list(null,{limit:10},true);
    if(typeof id!=='string'||!/^[0-9a-f-]{36}$/i.test(id)) throw new BadRequestException('ID tài khoản kiểm thử không hợp lệ');
    const allowed=(process.env.ML_PREVIEW_CUSTOMER_IDS||'').split(',').map(v=>v.trim());
    if(!allowed.includes(id)) throw new ForbiddenException('Tài khoản chưa được cấu hình cho kiểm thử có đồng ý');
    const customer=await this.prisma.user.findUnique({where:{id},select:{id:true,role:true,status:true,recommendationsEnabled:true}});
    if(!customer||customer.role!==UserRole.CUSTOMER||customer.status!=='ACTIVE') throw new ForbiddenException('Tài khoản kiểm thử không hoạt động');
    // Do not reveal personal history or PII; use actual ranking service without persistence.
    return this.recommendations.list({id,role:UserRole.CUSTOMER,email:'',fullName:''},{limit:10},true);
  }

  @Get('data-quality')
  @Header('Cache-Control', 'no-store')
  async dataQuality() {
    if (this.cached && this.cached.expires > Date.now()) return this.cached.value;
    if (!this.pending) {
      this.pending = queryMlQuality(this.prisma).then(value => {
        this.cached = { expires: Date.now() + 30000, value };
        return value;
      }).finally(() => { this.pending = undefined; });
    }
    try { return await this.pending; }
    catch {
      this.logger.warn('ML data quality read failed');
      throw new ServiceUnavailableException('Không đọc được dữ liệu Machine Learning. Vui lòng thử lại.');
    }
  }

  @Get('history')
  @Header('Cache-Control', 'no-store')
  async history() {
    if(cloudMode())await this.cloud.sync();
    const folder = resolve(dirname(resolve(process.env.ML_MODEL_PATH || 'ml-model/model.json')), 'history-v3');
    let files: string[];
    try { files = readdirSync(folder).filter(name => /^evaluation-v3-\d{8}T\d{12}Z\.json$/.test(name)).sort().reverse().slice(0, 30); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { reports: [], limit: 30 };
      throw new ServiceUnavailableException('Không đọc được lịch sử đánh giá.');
    }
    const reports = files.flatMap(file => {
      const report = sanitize(readReport(resolve(folder,file)), 'database');
      return report?.schemaVersion === 3 ? [{ id: file, ...report }] : [];
    });
    return { reports, limit: 30 };
  }

  @Get('public-benchmark')
  @Header('Cache-Control', 'no-store')
  async publicBenchmark() {
    if(cloudMode())await this.cloud.sync();
    // Independent research report: never read or load an external ranking model.
    const raw = readReport(resolve('ml-model/public-vihorec.json'));
    if (!raw || raw.source !== 'public' || raw.dataset !== 'ViHoRec' || raw.schemaVersion !== 1 || !['ok','insufficient'].includes(String(raw.status))) return { report: null };
    const metrics: Record<string, Record<string, number>> = {};
    const all = object(raw.metrics);
    if (raw.status === 'ok' && all) {
      for (const algorithm of ['popularity','content','svd','hybrid']) {
        const row = object(all[algorithm]);
        if (!row) continue;
        const clean: Record<string, number> = {};
        for (const key of ['precision','recall','ndcg','hitRate','coverage']) {
          const value = row[key];
          if (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1) clean[key] = value;
        }
        if (Object.keys(clean).length === 5) metrics[algorithm] = clean;
      }
    }
    const fold = (value: unknown) => {
      const row = object(value), excluded = object(row?.excluded);
      return { evaluatedUsers: count(row?.evaluatedUsers), usersWithProfile: count(row?.usersWithProfile), candidateHotels: count(row?.candidateHotels), targetPairs: count(row?.targetPairs), excluded: { seenPairs: count(excluded?.seenPairs) ?? 0, coldUserPairs: count(excluded?.coldUserPairs) ?? 0, coldItemPairs: count(excluded?.coldItemPairs) ?? 0 } };
    };
    const params = (value: unknown) => {
      const row = object(value);
      const unit = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1 ? v : null;
      return { dimensions: count(row?.dimensions), alpha: unit(row?.alpha), ndcg: unit(row?.ndcg) };
    };
    return { report: { source: 'public', dataset: 'ViHoRec', status: raw.status, createdAt: text(raw.createdAt), totalEvents: count(raw.totalEvents), users: count(raw.users), hotels: count(raw.hotels), uniquePairs: count(raw.uniquePairs), locations: count(raw.locations), trainEvents: count(raw.trainEvents), validationEvents: count(raw.validationEvents), testEvents: count(raw.testEvents), trainThrough: text(raw.trainThrough), validationThrough: text(raw.validationThrough), k: count(raw.k), ratingThreshold: count(raw.ratingThreshold), validation: fold(raw.validation), test: fold(raw.test), bestSvd: params(raw.bestSvd), bestHybrid: params(raw.bestHybrid), protocol: text(raw.protocol), reason: text(raw.reason), metrics } };
  }

  @Get('status')
  @Header('Cache-Control', 'no-store')
  async status() {
    if(cloudMode())await this.cloud.sync();
    const path = resolve(process.env.ML_MODEL_PATH || 'ml-model/model.json');
    const model = loadRankingModel();
    const raw = readReport(resolve(dirname(path), 'evaluation.json'));
    const report = sanitize(raw, 'database');
    const v3 = sanitize(readReport(resolve(dirname(path), 'evaluation-v3.json')), 'database');
    const activeV3 = sanitize(readReport(resolve(dirname(path), 'evaluation-active-v3.json')), 'database');
    return {
      enabled: process.env.ML_ENABLED === 'true',
      model: model ? { version: model.version, dimensions: model.dimensions, hotels: Object.keys(model.items).length, alpha: model.v3?.alpha ?? null } : null,
      // Cached model can differ from freshly trained file until restart. Never attach unmatched metrics to it.
      report: model?.v3 ? activeV3 : report,
      reportMatchesModel: Boolean(model && (model.v3 ? activeV3 : report)?.trainingStatus === 'ok' && (model.v3 ? activeV3 : report)?.modelVersion === model.version),
      realV3: v3?.schemaVersion === 3 ? v3 : null,
      v3MatchesModel: Boolean(model && v3?.trainingStatus === 'ok' && v3.modelVersion === model.version),
    };
  }
}

// Compatibility with the original V2 BusinessModule import; same controller, not a second route.
export { MachineLearningDashboardController as MlDashboardController };
