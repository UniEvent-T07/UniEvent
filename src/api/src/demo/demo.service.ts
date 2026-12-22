import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  type OnModuleDestroy,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { PrismaClient } from '../../generated/prisma/client.js';
import type { SessionRequest } from '../auth/session.service.js';
import { PrismaService } from '../prisma.service.js';
import { databaseContext } from './database-context.js';
import { demoSchemaSql } from './demo-schema.js';
import { seedDemo, type DemoIdentity } from './demo-seed.js';

type Run = {
  id: string;
  schema_name: string;
  created_at: Date;
  active: boolean;
};
type User = NonNullable<SessionRequest['sessionUser']>;
type Lease = { client: PrismaClient; release: () => Promise<void> };

// Every demo request of one run shares this many connections. Together with the
// ten of the primary client it stays inside a 15-connection session pooler.
const demoPoolSize = 5;

@Injectable()
export class DemoService implements OnModuleDestroy {
  private readonly clients = new Map<
    string,
    { client: PrismaClient; leases: number }
  >();
  private activeRunId?: string;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ConfigService) private readonly config: ConfigService,
  ) {}

  get enabled() {
    return this.config.get('DEMO_ENABLED') === 'true';
  }

  private connectionString() {
    if (!this.enabled)
      throw new ServiceUnavailableException('Demo is disabled.');
    const url =
      this.config.get<string>('DEMO_DATABASE_URL')?.trim() ||
      this.config.get<string>('DIRECT_URL')?.trim() ||
      this.config.getOrThrow<string>('DATABASE_URL');
    const parsed = new URL(url);
    if (parsed.port === '6543' || parsed.searchParams.has('pgbouncer'))
      throw new ServiceUnavailableException(
        'Demo requires a direct or session-pooled database connection.',
      );
    parsed.searchParams.delete('options');
    parsed.searchParams.delete('schema');
    return parsed.toString();
  }

  private async current() {
    const rows = await this.prisma.primary.$queryRaw<
      Run[]
    >`SELECT * FROM public.demo_runs WHERE active`;
    if (!rows[0])
      throw new ServiceUnavailableException('Demo has not been initialised.');
    return rows[0];
  }

  // Leases the shared client of a run. The active run keeps its connections open
  // between requests; a retired run is disconnected after its last lease ends.
  private lease(run: Run): Lease {
    if (run.active) this.activeRunId = run.id;
    const entry = this.clients.get(run.id) ?? {
      client: this.createClient(run),
      leases: 0,
    };
    entry.leases++;
    this.clients.set(run.id, entry);
    // A retired run may already be idle, so nothing else would close it.
    void this.closeRetired().catch(() => undefined);
    let released = false;
    return {
      client: entry.client,
      release: async () => {
        if (released) return;
        released = true;
        entry.leases--;
        await this.closeRetired();
      },
    };
  }

  private async closeRetired() {
    const retired = [...this.clients].filter(
      ([id, entry]) => entry.leases === 0 && id !== this.activeRunId,
    );
    for (const [id] of retired) this.clients.delete(id);
    await Promise.all(retired.map(([, entry]) => entry.client.$disconnect()));
  }

  async onModuleDestroy() {
    const entries = [...this.clients.values()];
    this.clients.clear();
    await Promise.all(entries.map((entry) => entry.client.$disconnect()));
  }

  private createClient(run: Run) {
    if (
      !/^[a-f0-9]{32}$/.test(run.id) ||
      run.schema_name !== `unievent_demo_${run.id}`
    )
      throw new ServiceUnavailableException('Invalid demo registry.');
    return new PrismaClient({
      adapter: new PrismaPg(
        {
          connectionString: this.connectionString(),
          options: `-c search_path=${run.schema_name},pg_catalog`,
          max: demoPoolSize,
        },
        { schema: run.schema_name },
      ),
      // Transactions now queue for a shared connection; the 2 s default is too short.
      transactionOptions: { maxWait: 10_000 },
    });
  }

  async activate(user: User, resourceRequest: boolean) {
    const run = await this.current();
    const { client, release } = this.lease(run);
    try {
      const local = await client.user.findUnique({
        where: { id: user.id },
        include: {
          roleAssignments: {
            where: { revokedAt: null },
            select: { role: true, scopeType: true, scopeId: true },
          },
        },
      });
      if (!local || local.status !== 'ACTIVE' || !local.emailVerifiedAt)
        throw new UnauthorizedException();
      user.roles = local.roleAssignments;
      user.demoRun = run.id;
      if (resourceRequest) {
        const store = databaseContext.getStore();
        if (!store)
          throw new ServiceUnavailableException(
            'Demo request context is missing.',
          );
        store.client = client;
        store.runId = run.id;
        store.release = release;
      }
    } catch (error) {
      await release();
      throw error;
    }
    if (!resourceRequest) await release();
  }

  async status(user: User) {
    if (!user.demo) throw new ForbiddenException();
    if (!this.enabled)
      throw new ServiceUnavailableException('Demo is disabled.');
    const run = await this.current();
    return {
      runId: run.id,
      createdAt: run.created_at.toISOString(),
      canReset: user.roles.some((r) => r.role === 'ADMINISTRATOR'),
    };
  }

  async reset(
    user: User,
    expectedRunId: unknown,
    confirm: unknown,
    initial = false,
  ) {
    if (!user.demo || !user.roles.some((r) => r.role === 'ADMINISTRATOR'))
      throw new ForbiddenException();
    if (confirm !== 'RESET_DEMO')
      throw new BadRequestException(
        'Explicit demo reset confirmation is required.',
      );
    const sql = demoSchemaSql();
    const pool = new Pool({
      connectionString: this.connectionString(),
      max: 1,
    });
    const connection = await pool.connect();
    try {
      await connection.query('BEGIN');
      await connection.query(
        "SELECT pg_advisory_xact_lock(hashtext('unievent:demo-reset'))",
      );
      const { rows } = await connection.query<Run>(
        'SELECT * FROM public.demo_runs WHERE active FOR UPDATE',
      );
      if ((!initial || rows.length > 0) && rows[0]?.id !== expectedRunId)
        throw new ConflictException(
          'Demo was reset on another device. Reload before trying again.',
        );
      const rootUsers = await connection.query<DemoIdentity>(
        `SELECT id,email,demo_slot FROM public.users WHERE demo_slot BETWEEN 1 AND 6 AND status='ACTIVE'
         AND email_verified_at IS NOT NULL ORDER BY demo_slot FOR SHARE`,
      );
      if (
        rootUsers.rows.length !== 6 ||
        !rootUsers.rows.some(
          (u) => u.id === user.id && (!initial || u.demo_slot === 1),
        )
      )
        throw new ServiceUnavailableException(
          'Exactly six provisioned demo accounts are required.',
        );
      const runId = randomUUID().replaceAll('-', '');
      const schema = `unievent_demo_${runId}`;
      // Schema is built exclusively from a server-generated UUID, never request input.
      await connection.query(`CREATE SCHEMA "${schema}"`);
      await connection.query(`SET LOCAL search_path = "${schema}", pg_catalog`);
      await connection.query(sql);
      await seedDemo(connection, runId, rootUsers.rows, new Date());
      // Supabase roles must not gain direct access through default privileges.
      const roles = await connection.query<{ rolname: string }>(
        "SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated')",
      );
      for (const role of [
        'PUBLIC',
        ...roles.rows.map((r) => `"${r.rolname}"`),
      ]) {
        await connection.query(`REVOKE ALL ON SCHEMA "${schema}" FROM ${role}`);
        await connection.query(
          `REVOKE ALL ON ALL TABLES IN SCHEMA "${schema}" FROM ${role}`,
        );
        await connection.query(
          `REVOKE ALL ON ALL FUNCTIONS IN SCHEMA "${schema}" FROM ${role}`,
        );
        await connection.query(
          `REVOKE ALL ON ALL SEQUENCES IN SCHEMA "${schema}" FROM ${role}`,
        );
      }
      // The primary API session issuer checks the new run's users FOR SHARE.
      // Discover only the dedicated runtime roles configured by the operator.
      const apiRoles = await connection.query<{ rolname: string }>(`
        SELECT DISTINCT r.rolname FROM pg_policies p
        CROSS JOIN LATERAL unnest(p.roles) AS pr(role_name)
        JOIN pg_roles r ON r.rolname = pr.role_name
        WHERE p.schemaname='public' AND p.tablename='users'
          AND p.policyname='unievent_api_access'
          AND r.rolcanlogin AND NOT r.rolsuper AND NOT r.rolbypassrls
          AND NOT r.rolcreaterole AND NOT r.rolcreatedb
          AND r.rolname NOT IN ('anon','authenticated','service_role')
          AND NOT EXISTS (SELECT FROM pg_roles client
            WHERE client.rolname IN ('anon','authenticated')
              AND pg_has_role(client.oid,r.oid,'MEMBER'))
      `);
      for (const { rolname } of apiRoles.rows) {
        const role = `"${rolname.replaceAll('"', '""')}"`;
        const predicate =
          'id IN (SELECT id FROM public.users WHERE demo_slot BETWEEN 1 AND 6)';
        await connection.query(`GRANT USAGE ON SCHEMA "${schema}" TO ${role}`);
        await connection.query(
          `GRANT SELECT (id,status,email_verified_at), UPDATE (id) ON "${schema}".users TO ${role}`,
        );
        await connection.query(
          `CREATE POLICY unievent_session_read ON "${schema}".users FOR SELECT TO ${role} USING (${predicate})`,
        );
        // PostgreSQL row locks need UPDATE privilege. Reject actual row changes.
        await connection.query(
          `CREATE POLICY unievent_session_lock ON "${schema}".users FOR UPDATE TO ${role} USING (${predicate}) WITH CHECK (false)`,
        );
      }
      await connection.query(
        'UPDATE public.demo_runs SET active=false WHERE active',
      );
      await connection.query(
        'INSERT INTO public.demo_runs (id,schema_name,active) VALUES ($1,$2,true)',
        [runId, schema],
      );
      await connection.query(
        `INSERT INTO public.audit_logs (id,actor_id,action,target_type,target_id,result)
        VALUES ($1,$2,'DEMO_RESET','DemoRun',$3,'SUCCESS')`,
        [randomUUID(), user.id, runId],
      );
      await connection.query('COMMIT');
      return { runId, previousRunId: rows[0]?.id ?? null };
    } catch (error) {
      await connection.query('ROLLBACK');
      throw error;
    } finally {
      connection.release();
      await pool.end();
    }
  }

  // Snapshot the active run for one background operation. A concurrent reset
  // keeps this schema alive; the next sweep discovers the new active run.
  async withActiveRun<T>(action: () => Promise<T>): Promise<T | undefined> {
    if (!this.enabled) return undefined;
    const rows = await this.prisma.primary.$queryRaw<
      Run[]
    >`SELECT * FROM public.demo_runs WHERE active`;
    if (!rows[0]) return undefined;
    const run = rows[0];
    const { client, release } = this.lease(run);
    try {
      return await databaseContext.run({ client, runId: run.id }, action);
    } finally {
      await release();
    }
  }

  // The normal SePay endpoint routes invoices before processing them. The payment
  // service still independently authenticates the notification. Retired invoices
  // can only affect the archived schema, never the new run or regular resources.
  async withInvoice<T>(
    invoice: string | undefined,
    action: () => Promise<T>,
    forceDemo = false,
  ): Promise<T> {
    let run: Run;
    if (!invoice?.startsWith('DEMO-')) {
      if (!forceDemo) return action();
      run = await this.current();
    } else {
      const match = /^DEMO-([a-f0-9]{32})-UEINV-/.exec(invoice);
      if (!match) throw new BadRequestException('Invalid demo invoice.');
      const rows = await this.prisma.primary.$queryRaw<
        Run[]
      >`SELECT * FROM public.demo_runs WHERE id=${match[1]}`;
      if (!rows[0]) throw new BadRequestException('Unknown demo invoice.');
      run = rows[0];
    }
    const { client, release } = this.lease(run);
    try {
      return await databaseContext.run({ client, runId: run.id }, action);
    } finally {
      await release();
    }
  }
}
