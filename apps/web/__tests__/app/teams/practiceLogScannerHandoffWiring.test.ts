/**
 * logs/page.tsx → PracticeLogDataLoader → PracticeLogClient の scannerHandoff の配線
 *
 * 仕様: docs/specs/scanner-handoff.md §2 W9、成功条件 29
 *   logs/page.tsx が searchParams.scannerHandoff を受け、PracticeLogDataLoader に渡す。
 *   PracticeLogDataLoader は scanner_handoffs の行を読み (RLS で ok の行だけ読める)、parseScannerHandoffPayload を
 *   通して PracticeLogClient に scannerHandoff = { id, payload } で渡す。読めない・形が不正なら渡さない。
 *
 * 前提 (★ は QA が決めた名前):
 *   ★ PracticeLogDataLoader の prop: scannerHandoffId?: string
 *   ★ PracticeLogClient の prop:     scannerHandoff?: { id: string; payload: ScannerHandoffPayload }
 *   logs/page.tsx の props: { params: Promise<{ teamId; practiceId }>, searchParams: Promise<{ scannerHandoff?: string }> }
 *
 * モック方針は practiceLogDataLoaderGender.test.ts と同じ (テーブルごとの応答キュー)。
 * 同じモック一式が practiceLogDataLoader{Gender,MemberSort,SwimmerFlag}.test.ts にもある (共通化は QA の報告に記載)。
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const mockGetServerUser = vi.fn();
const mockCreateAuthenticatedServerClient = vi.fn();
const mockGetLocale = vi.fn().mockResolvedValue("ja");

vi.mock("@/lib/supabase-server-auth", () => ({
  createAuthenticatedServerClient: mockCreateAuthenticatedServerClient,
}));
vi.mock("@/lib/supabase-server", () => ({
  getServerUser: mockGetServerUser,
}));
vi.mock("next-intl/server", () => ({
  getLocale: mockGetLocale,
  getTranslations: vi.fn().mockResolvedValue((key: string) => key),
}));
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  notFound: vi.fn(() => {
    throw new Error("NOT_FOUND");
  }),
}));
vi.mock(
  "../../../app/[locale]/(authenticated)/teams-admin/[teamId]/practices/[practiceId]/logs/_client/PracticeLogClient",
  () => ({
    default: (props: unknown) => ({ type: "PracticeLogClientMock", props }),
  }),
);

const LOGS_DIR = "../../../app/[locale]/(authenticated)/teams-admin/[teamId]/practices/[practiceId]/logs";
const H = "8f5b8c2e-1a2b-4c3d-9e8f-0123456789ab";

type QueuedResponse = { data: unknown; error: unknown };

function buildQueueSupabaseMock(queues: Record<string, QueuedResponse[]>) {
  const tables: string[] = [];
  const consumed: Record<string, number> = {};
  const from = vi.fn((table: string) => {
    tables.push(table);
    const idx = consumed[table] ?? 0;
    consumed[table] = idx + 1;
    const response = (queues[table] ?? [])[idx] ?? { data: null, error: null };
    const builder: Record<string, unknown> = {};
    for (const m of ["select", "eq", "neq", "in", "is", "order", "limit", "gt", "gte"]) builder[m] = vi.fn(() => builder);
    builder.single = vi.fn(() => Promise.resolve(response));
    builder.maybeSingle = vi.fn(() => Promise.resolve(response));
    (builder as { then: unknown }).then = (
      onFulfilled?: (value: QueuedResponse) => unknown,
      onRejected?: (reason: unknown) => unknown,
    ) => Promise.resolve(response).then(onFulfilled, onRejected);
    return builder;
  });
  return { from, tables };
}

const practiceRow = {
  id: "practice-1",
  user_id: "user-1",
  team_id: "team-1",
  date: "2026-12-06",
  place: null,
  note: null,
  created_at: "2020-01-01T00:00:00Z",
  team: { id: "team-1", name: "チーム" },
};

const handoffRow = (menu: Record<string, unknown> = {}) => ({
  id: H,
  user_id: "user-1",
  created_at: "2026-12-05T15:30:00+00:00",
  menu: { distance: 50, repCount: 2, setCount: 1, circle: 60, description: "2 x 50", ...menu },
  swimmers: [{ no: 1, name: "山田", style: "fr", times: [30.1, 30.5] }],
});

function baseQueues(handoff: QueuedResponse): Record<string, QueuedResponse[]> {
  return {
    team_memberships: [
      { data: { id: "m-1", role: "admin" }, error: null },
      { data: [], error: null },
    ],
    practices: [{ data: practiceRow, error: null }],
    practice_logs: [{ data: [], error: null }],
    practice_tags: [{ data: [], error: null }],
    team_attendance: [{ data: [], error: null }],
    scanner_handoffs: [handoff],
  };
}

type LoaderProps = { teamId: string; practiceId: string; scannerHandoffId?: string };
type ClientElement = { type: string; props: Record<string, unknown> };

async function runLoader(props: LoaderProps): Promise<ClientElement> {
  const mod = await import(`${LOGS_DIR}/_server/PracticeLogDataLoader`);
  const Loader = mod.default as unknown as (p: LoaderProps) => Promise<ClientElement>;
  return Loader(props);
}

beforeEach(() => {
  mockGetServerUser.mockResolvedValue({ id: "user-1" });
  mockGetLocale.mockResolvedValue("ja");
});

describe("PracticeLogDataLoader — scannerHandoffId", () => {
  it("行を読み、parseScannerHandoffPayload を通した解析結果を PracticeLogClient に渡す", async () => {
    const { from } = buildQueueSupabaseMock(baseQueues({ data: handoffRow(), error: null }));
    mockCreateAuthenticatedServerClient.mockResolvedValue({ from });

    const el = await runLoader({ teamId: "team-1", practiceId: "practice-1", scannerHandoffId: H });
    const handoff = el.props.scannerHandoff as { id: string; payload: { menu: unknown; swimmers: Array<{ style: string }> } };
    expect(handoff.id).toBe(H);
    expect(handoff.payload.menu).toEqual({ distance: 50, repCount: 2, setCount: 1, circle: 60, description: "2 x 50" });
    expect(handoff.payload.swimmers[0]!.style).toBe("Fr");
  });

  it("行が読めなければ (期限切れ・使用済みは RLS で読めない) scannerHandoff を渡さない", async () => {
    const { from } = buildQueueSupabaseMock(baseQueues({ data: null, error: null }));
    mockCreateAuthenticatedServerClient.mockResolvedValue({ from });

    const el = await runLoader({ teamId: "team-1", practiceId: "practice-1", scannerHandoffId: H });
    expect(el.props.scannerHandoff).toBeUndefined();
  });

  it("形が不正 (distance 4001) なら scannerHandoff を渡さない", async () => {
    const { from } = buildQueueSupabaseMock(baseQueues({ data: handoffRow({ distance: 4001 }), error: null }));
    mockCreateAuthenticatedServerClient.mockResolvedValue({ from });

    const el = await runLoader({ teamId: "team-1", practiceId: "practice-1", scannerHandoffId: H });
    expect(el.props.scannerHandoff).toBeUndefined();
  });

  it("scannerHandoffId が UUID でなければ読まない", async () => {
    const { from, tables } = buildQueueSupabaseMock(baseQueues({ data: handoffRow(), error: null }));
    mockCreateAuthenticatedServerClient.mockResolvedValue({ from });

    const el = await runLoader({ teamId: "team-1", practiceId: "practice-1", scannerHandoffId: "not-a-uuid" });
    expect(tables).not.toContain("scanner_handoffs");
    expect(el.props.scannerHandoff).toBeUndefined();
  });

  it("scannerHandoffId が無ければ scanner_handoffs を読まない (回帰)", async () => {
    const { from, tables } = buildQueueSupabaseMock(baseQueues({ data: handoffRow(), error: null }));
    mockCreateAuthenticatedServerClient.mockResolvedValue({ from });

    const el = await runLoader({ teamId: "team-1", practiceId: "practice-1" });
    expect(tables).not.toContain("scanner_handoffs");
    expect(el.props.scannerHandoff).toBeUndefined();
  });
});

describe("logs/page.tsx — searchParams.scannerHandoff を PracticeLogDataLoader に渡す", () => {
  /** 要素ツリーから type が fn の要素の props を探す (描画はしない) */
  function findProps(node: unknown, fn: unknown): Record<string, unknown> | null {
    if (!node || typeof node !== "object") return null;
    const el = node as { type?: unknown; props?: Record<string, unknown> };
    if (el.type === fn) return el.props ?? null;
    const children = el.props?.children;
    for (const child of Array.isArray(children) ? children : [children]) {
      const found = findProps(child, fn);
      if (found) return found;
    }
    return null;
  }

  it("?scannerHandoff={id} を scannerHandoffId として渡す", async () => {
    const page = await import(`${LOGS_DIR}/page`);
    const loader = (await import(`${LOGS_DIR}/_server/PracticeLogDataLoader`)).default;
    const Page = page.default as unknown as (p: {
      params: Promise<{ teamId: string; practiceId: string }>;
      searchParams: Promise<Record<string, string | string[] | undefined>>;
    }) => Promise<unknown>;

    const tree = await Page({
      params: Promise.resolve({ teamId: "team-1", practiceId: "practice-1" }),
      searchParams: Promise.resolve({ scannerHandoff: H }),
    });
    expect(findProps(tree, loader)).toEqual(
      expect.objectContaining({ teamId: "team-1", practiceId: "practice-1", scannerHandoffId: H }),
    );
  });

  it("?scannerHandoff が無ければ scannerHandoffId を渡さない", async () => {
    const page = await import(`${LOGS_DIR}/page`);
    const loader = (await import(`${LOGS_DIR}/_server/PracticeLogDataLoader`)).default;
    const Page = page.default as unknown as (p: {
      params: Promise<{ teamId: string; practiceId: string }>;
      searchParams: Promise<Record<string, string | string[] | undefined>>;
    }) => Promise<unknown>;

    const tree = await Page({
      params: Promise.resolve({ teamId: "team-1", practiceId: "practice-1" }),
      searchParams: Promise.resolve({}),
    });
    const props = findProps(tree, loader);
    expect(props, "PracticeLogDataLoader が見つからない").not.toBeNull();
    expect(props!.scannerHandoffId).toBeUndefined();
  });
});
