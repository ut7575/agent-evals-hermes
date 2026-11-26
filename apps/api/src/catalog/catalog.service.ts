import * as path from 'node:path';
import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { asc, eq, sql } from 'drizzle-orm';
import type { AgentConfigDto, AgentConfigSpec, SkillDto, SuiteDetail, SuiteSummary, TaskDto } from '@evals/shared';
import { ENV, Env } from '../config/env';
import { DB, Db } from '../db/db.module';
import { agentConfigs, ResolvedTask, suites, tasks } from '../db/schema';
import { configHash, LoadedSkill, loadConfigs, loadSkills, loadSuites, parseConfig } from './catalog-loader';

export function toTaskDto(suiteId: string, t: ResolvedTask): TaskDto {
  return {
    id: t.id,
    suiteId,
    title: t.title,
    category: t.category,
    tags: t.tags,
    rationale: t.rationale ?? null,
    prompt: t.prompt,
    fixtures: t.fixtures,
    graders: t.graders as unknown as Record<string, unknown>[],
    passThreshold: t.passThreshold,
    timeoutSec: t.timeoutSec,
    maxTurns: t.maxTurns,
  };
}

export function toConfigDto(row: { spec: AgentConfigSpec; specHash: string; source: 'file' | 'api'; updatedAt: Date }): AgentConfigDto {
  return { ...row.spec, specHash: row.specHash, source: row.source, updatedAt: row.updatedAt.toISOString() };
}

@Injectable()
export class CatalogService implements OnModuleInit {
  private readonly logger = new Logger(CatalogService.name);
  private skills: LoadedSkill[] = [];

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async onModuleInit() {
    await this.reload();
  }

  /**
   * Definitions-as-code: suites/configs/skills on disk are the source of truth and are synced
   * into the database on boot (and on POST /api/catalog/reload). Experiments snapshot what they use,
   * so editing a file never rewrites the history of past experiments.
   */
  async reload(): Promise<{ suites: number; configs: number; skills: number }> {
    const dir = this.env.CATALOG_DIR;
    const loadedSuites = loadSuites(dir);
    const loadedConfigs = loadConfigs(dir);
    this.skills = loadSkills(dir);

    const skillNames = new Set(this.skills.map((s) => s.name));
    for (const c of loadedConfigs) this.assertSkillsExist(c, skillNames);

    await this.db.transaction(async (tx) => {
      for (const s of loadedSuites) {
        const values = {
          id: s.spec.id,
          name: s.spec.name,
          description: s.spec.description,
          version: s.spec.version,
          contentHash: s.contentHash,
          rootDir: s.rootDir,
          defaults: s.spec.defaults,
          updatedAt: new Date(),
        };
        const [existing] = await tx.select({ h: suites.contentHash }).from(suites).where(eq(suites.id, s.spec.id));
        if (existing?.h === s.contentHash) continue;
        await tx.insert(suites).values(values).onConflictDoUpdate({ target: suites.id, set: values });
        await tx.delete(tasks).where(eq(tasks.suiteId, s.spec.id));
        await tx.insert(tasks).values(s.tasks.map((t, ord) => ({ suiteId: s.spec.id, id: t.id, ord, spec: t })));
        this.logger.log(`suite ${s.spec.id} synced (${s.tasks.length} tasks, hash ${s.contentHash})`);
      }
      for (const c of loadedConfigs) {
        const specHash = configHash(c);
        const [existing] = await tx.select().from(agentConfigs).where(eq(agentConfigs.id, c.id));
        if (existing?.source === 'api') {
          this.logger.warn(`config ${c.id} exists as an API-managed config; file version ignored`);
          continue;
        }
        if (existing?.specHash === specHash && existing.spec.name === c.name && existing.spec.description === c.description) continue;
        const values = { id: c.id, spec: c, specHash, source: 'file' as const, updatedAt: new Date() };
        await tx.insert(agentConfigs).values(values).onConflictDoUpdate({ target: agentConfigs.id, set: values });
      }
    });
    this.logger.log(`catalog loaded: ${loadedSuites.length} suites, ${loadedConfigs.length} file configs, ${this.skills.length} skills`);
    return { suites: loadedSuites.length, configs: loadedConfigs.length, skills: this.skills.length };
  }

  private assertSkillsExist(c: AgentConfigSpec, names = new Set(this.skills.map((s) => s.name))) {
    const missing = c.skills.filter((s) => !names.has(s));
    if (missing.length) throw new ConflictException(`config ${c.id}: unknown skills: ${missing.join(', ')}`);
  }

  // ---- suites ---------------------------------------------------------------

  async listSuites(): Promise<SuiteSummary[]> {
    const rows = await this.db.select().from(suites).orderBy(asc(suites.name));
    const counts = await this.db
      .select({
        suiteId: tasks.suiteId,
        n: sql<number>`count(*)::int`,
        cats: sql<string[]>`array_agg(distinct ${tasks.spec}->>'category')`,
      })
      .from(tasks)
      .groupBy(tasks.suiteId);
    const bySuite = new Map(counts.map((c) => [c.suiteId, c]));
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      description: r.description,
      version: r.version,
      contentHash: r.contentHash,
      taskCount: bySuite.get(r.id)?.n ?? 0,
      categories: (bySuite.get(r.id)?.cats ?? []).sort(),
      updatedAt: r.updatedAt.toISOString(),
    }));
  }

  async getSuiteRow(id: string) {
    const [row] = await this.db.select().from(suites).where(eq(suites.id, id));
    if (!row) throw new NotFoundException(`suite ${id} not found`);
    return row;
  }

  async getSuiteTasks(id: string): Promise<ResolvedTask[]> {
    const rows = await this.db.select().from(tasks).where(eq(tasks.suiteId, id)).orderBy(asc(tasks.ord));
    return rows.map((r) => r.spec);
  }

  async getSuite(id: string): Promise<SuiteDetail> {
    const row = await this.getSuiteRow(id);
    const taskRows = await this.getSuiteTasks(id);
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      version: row.version,
      contentHash: row.contentHash,
      taskCount: taskRows.length,
      categories: [...new Set(taskRows.map((t) => t.category))].sort(),
      updatedAt: row.updatedAt.toISOString(),
      tasks: taskRows.map((t) => toTaskDto(id, t)),
    };
  }

  // ---- configs --------------------------------------------------------------

  async listConfigs(): Promise<AgentConfigDto[]> {
    const rows = await this.db.select().from(agentConfigs).orderBy(asc(agentConfigs.id));
    return rows.map(toConfigDto);
  }

  async getConfig(id: string): Promise<AgentConfigDto> {
    const [row] = await this.db.select().from(agentConfigs).where(eq(agentConfigs.id, id));
    if (!row) throw new NotFoundException(`config ${id} not found`);
    return toConfigDto(row);
  }

  async createConfig(raw: unknown): Promise<AgentConfigDto> {
    const spec = parseConfig(raw, 'request body');
    this.assertSkillsExist(spec);
    const [existing] = await this.db.select({ id: agentConfigs.id }).from(agentConfigs).where(eq(agentConfigs.id, spec.id));
    if (existing) throw new ConflictException(`config ${spec.id} already exists`);
    const [row] = await this.db
      .insert(agentConfigs)
      .values({ id: spec.id, spec, specHash: configHash(spec), source: 'api' })
      .returning();
    return toConfigDto(row);
  }

  async updateConfig(id: string, raw: unknown): Promise<AgentConfigDto> {
    const current = await this.getConfig(id);
    if (current.source === 'file') {
      throw new ConflictException(`config ${id} is defined in configs/${id}.yaml; edit the file (or clone it) instead`);
    }
    const spec = parseConfig({ ...(raw as object), id }, 'request body');
    this.assertSkillsExist(spec);
    const [row] = await this.db
      .update(agentConfigs)
      .set({ spec, specHash: configHash(spec), updatedAt: new Date() })
      .where(eq(agentConfigs.id, id))
      .returning();
    return toConfigDto(row);
  }

  async deleteConfig(id: string): Promise<void> {
    const current = await this.getConfig(id);
    if (current.source === 'file') throw new ConflictException(`config ${id} is file-managed; delete configs/${id}.yaml`);
    await this.db.delete(agentConfigs).where(eq(agentConfigs.id, id));
  }

  // ---- skills ---------------------------------------------------------------

  listSkills(): SkillDto[] {
    return this.skills.map(({ name, description, body }) => ({ name, description, body }));
  }

  skillDir(name: string): string {
    const s = this.skills.find((k) => k.name === name);
    if (!s) throw new NotFoundException(`skill ${name} not found`);
    return s.dir;
  }

  suiteFixturePath(rootDir: string, rel: string): string {
    return path.join(rootDir, rel);
  }
}
