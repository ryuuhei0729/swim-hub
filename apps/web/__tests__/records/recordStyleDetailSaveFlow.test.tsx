/**
 * 代理入力の種目画面 — 保存し直し・二度押し・最後の1件の削除・退会者の記録 (B3 と関連指摘)
 *
 *   - 保存に失敗した後に保存し直しても、前回書けた行をもう一度 INSERT しない
 *   - 保存に成功した後、一覧へ移るまでの間に保存ボタンをもう一度押せない (成功の表示を出す)
 *   - 種目の最後の1件 (リレーは最後の1組) を、確認ダイアログを経て消せる
 *   - チームを抜けたメンバーの記録は読み取り専用で出し、保存の対象にしない
 *   - リアクションタイムの範囲外は保存前に止める
 */
import React from "react";
import {
  renderWithQueryClient as render,
  screen,
  waitFor,
  fireEvent,
} from "@/__tests__/helpers/teamQueryTestUtils";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { Style } from "@apps/shared/types";
import {
  buildRecordSaveSupabaseMock,
  type RecordSaveSupabaseMock,
} from "../utils/supabaseRecordSaveMock";
import RecordClient from "../../app/[locale]/(authenticated)/teams/[teamId]/competitions/[competitionId]/records/_client/RecordClient";

vi.mock("@/components/video/TeamVideoUploader", () => ({ default: () => null }));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ push: mocks.push, replace: mocks.replace }),
}));
vi.mock("next-intl", async (importOriginal) => {
  const original = await importOriginal<typeof import("next-intl")>();
  return {
    ...original,
    useTranslations: () =>
      ((key: string) => key) as unknown as ReturnType<typeof original.useTranslations>,
    useLocale: () => "ja",
  };
});

const mocks = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));

let fake: RecordSaveSupabaseMock;
vi.mock("@/contexts/AuthProvider", () => ({
  useAuth: () => ({ supabase: fake.supabase, subscription: null }),
}));

const STYLE_FREE_50: Style = { id: 2, name_jp: "自由形50m", name: "Freestyle", style: "Fr", distance: 50 };
const STYLES = [STYLE_FREE_50];

const competition = {
  id: "comp-1",
  user_id: "user-1",
  team_id: "team-1",
  title: "テスト大会",
  date: "2026-01-01",
  end_date: null,
  place: null,
  pool_type: 0 as const,
  note: null,
  created_at: "2020-01-01T00:00:00Z",
  updated_at: "2020-01-01T00:00:00Z",
  team: { id: "team-1", name: "チーム" },
};

const members = ["太郎", "次郎", "三郎", "四郎"].map((name, idx) => ({
  id: `user-${idx + 1}`,
  user_id: `user-${idx + 1}`,
  role: idx === 0 ? "admin" : "user",
  users: { id: `user-${idx + 1}`, name, gender: 0 },
}));

type Props = Parameters<typeof RecordClient>[0];
type ExistingRecord = Props["existingRecords"][number];

function makeRecord(opts: {
  id: string;
  userId: string;
  name: string;
  time: number;
  isRelaying?: boolean;
}): ExistingRecord {
  return {
    id: opts.id,
    user_id: opts.userId,
    style_id: 2,
    time: opts.time,
    video_path: null,
    note: null,
    is_relaying: opts.isRelaying ?? false,
    reaction_time: null,
    pool_type: null,
    team_id: "team-1",
    split_times: [],
    users: { id: opts.userId, name: opts.name },
    styles: { id: 2, name_jp: "自由形50m", distance: 50 },
  };
}

/** エントリー由来の新規行 (太郎・次郎) だけの自由形50m */
const ENTRIES: Props["entries"] = [
  { id: "entry-1", user_id: "user-1", style_id: 2, entry_time: 28.0, note: null, users: { id: "user-1", name: "太郎" } },
  { id: "entry-2", user_id: "user-2", style_id: 2, entry_time: 29.0, note: null, users: { id: "user-2", name: "次郎" } },
];

function renderDetail(overrides: Partial<Props> = {}) {
  return render(
    <RecordClient
      teamId="team-1"
      competitionId="comp-1"
      competition={competition}
      members={members}
      existingRecords={[]}
      styles={STYLES}
      entries={[]}
      bestTimesByUser={{}}
      selection={{ kind: "individual", styleId: 2 }}
      {...overrides}
    />,
  );
}

const saveButton = () => screen.getByRole("button", { name: /record\.(saveButton|saving|savedButton)/ });
const recordInserts = () => fake.insertCalls.filter((c) => c.table === "records");
const timeInputs = () => screen.getAllByPlaceholderText("timePlaceholder") as HTMLInputElement[];

let alertSpy: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  fake = buildRecordSaveSupabaseMock();
  mocks.push.mockClear();
  mocks.replace.mockClear();
  alertSpy = vi.spyOn(window, "alert").mockImplementation(() => undefined);
});
afterEach(() => {
  alertSpy.mockRestore();
});

describe("保存に失敗した後に保存し直す", () => {
  it("1回目で split_times だけ失敗しても、保存し直したときに records をもう一度 INSERT しない (以前は2件→4件)", async () => {
    let failSplit = true;
    fake = buildRecordSaveSupabaseMock({
      insertError: (table) => (table === "split_times" && failSplit ? { message: "boom" } : null),
    });
    renderDetail({ entries: ENTRIES });

    // 2人ともタイムとラップを入れる (ゴール以外のラップがあると split_times を書く)
    const [taro, jiro] = timeInputs();
    fireEvent.change(taro!, { target: { value: "27.50" } });
    fireEvent.change(jiro!, { target: { value: "28.50" } });
    for (const button of screen.getAllByRole("button", { name: "splitAdd25m" })) {
      fireEvent.click(button);
    }
    for (const [idx, input] of (
      screen.getAllByPlaceholderText("splitTimePlaceholder") as HTMLInputElement[]
    ).entries()) {
      if (input.value === "") fireEvent.change(input, { target: { value: idx < 2 ? "13.00" : "13.50" } });
    }

    fireEvent.click(saveButton());
    await waitFor(() => expect(alertSpy).toHaveBeenCalledWith("error.saveFailed"));
    expect(recordInserts()).toHaveLength(2);
    // 一覧へ戻る遷移は replace、それ以外の遷移は push。どちらも起きていないこと
    expect(mocks.push).not.toHaveBeenCalled();
    expect(mocks.replace).not.toHaveBeenCalled();

    failSplit = false;
    fireEvent.click(saveButton());
    await waitFor(() =>
      expect(mocks.replace).toHaveBeenCalledWith("/teams/team-1/competitions/comp-1/records"),
    );
    // 2回目は前回作成できた2行の UPDATE になり、INSERT は増えない
    expect(recordInserts()).toHaveLength(2);
    const updatedIds = fake.updateCalls
      .filter((c) => c.table === "records")
      .map((c) => c.eq[0]?.value);
    expect([...updatedIds].sort()).toEqual([...fake.insertedIds.records!].sort());
  });

  it("新規行はクライアントで決めた records.id で INSERT する (応答が失われた INSERT を保存し直しで見分けるため)", async () => {
    renderDetail({ entries: ENTRIES });
    fireEvent.change(timeInputs()[0]!, { target: { value: "27.50" } });

    fireEvent.click(saveButton());
    await waitFor(() => expect(mocks.replace).toHaveBeenCalled());
    const payload = recordInserts()[0]?.payload as { id?: string };
    expect(payload.id).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe("保存に成功した後の二度押し", () => {
  it("成功後は一覧へ移るまで保存ボタンを押せないままにし、成功の表示を出す (押しても二重に保存しない)", async () => {
    renderDetail({ entries: ENTRIES });
    fireEvent.change(timeInputs()[0]!, { target: { value: "27.50" } });

    fireEvent.click(saveButton());
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledTimes(1));
    // 一覧の描画し直しが終わるまで入力画面が残る (テストでは遷移しない)
    await waitFor(() => expect(screen.getByTestId("record-saved-status")).toBeTruthy());
    expect((saveButton() as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(saveButton());
    fireEvent.submit(saveButton().closest("form")!);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(recordInserts()).toHaveLength(1);
    expect(mocks.replace).toHaveBeenCalledTimes(1);
  });

  it("保存の処理中に続けて押しても、保存は1回しか走らない", async () => {
    renderDetail({ entries: ENTRIES });
    fireEvent.change(timeInputs()[0]!, { target: { value: "27.50" } });

    const form = saveButton().closest("form")!;
    fireEvent.submit(form);
    fireEvent.submit(form);
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledTimes(1));
    expect(recordInserts()).toHaveLength(1);
  });
});

describe("種目の最後の1件を消す", () => {
  it("最後の1件のタイムを空にして保存すると確認を出し、了承するとその記録を消して一覧へ戻る", async () => {
    renderDetail({ existingRecords: [makeRecord({ id: "rec-taro", userId: "user-1", name: "太郎", time: 27.5 })] });
    fireEvent.change(timeInputs()[0]!, { target: { value: "" } });

    fireEvent.click(saveButton());
    await waitFor(() => expect(screen.getByText("record.deleteAllConfirmTitle")).toBeTruthy());
    expect(fake.deleteCalls).toHaveLength(0);
    expect(alertSpy).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "record.deleteAllConfirmButton" }));
    await waitFor(() =>
      expect(mocks.replace).toHaveBeenCalledWith("/teams/team-1/competitions/comp-1/records"),
    );
    const deletedIds = fake.inCalls.filter((c) => c.table === "records" && c.op === "delete");
    expect(deletedIds.map((c) => c.values)).toEqual([["rec-taro"]]);
  });

  it("リレーは1組しか無くても削除ボタンが出て、外して保存すると (確認のあと) 4レグとリレー記録を消す", async () => {
    fake = buildRecordSaveSupabaseMock({
      selectRows: { relay_record_legs: [{ relay_record_id: "relay-rec-1" }] },
    });
    const relay = [
      makeRecord({ id: "leg-0", userId: "user-1", name: "太郎", time: 27.0 }),
      makeRecord({ id: "leg-1", userId: "user-2", name: "次郎", time: 26.8, isRelaying: true }),
      makeRecord({ id: "leg-2", userId: "user-3", name: "三郎", time: 26.6, isRelaying: true }),
      makeRecord({ id: "leg-3", userId: "user-4", name: "四郎", time: 26.4, isRelaying: true }),
    ];
    renderDetail({ existingRecords: relay, selection: { kind: "relay", relayEventId: "relay_4x50_free" } });

    fireEvent.click(screen.getByRole("button", { name: "record.removeHeatButtonLabel" }));
    fireEvent.click(saveButton());
    await waitFor(() => expect(screen.getByText("record.deleteAllConfirmTitle")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "record.deleteAllConfirmButton" }));

    await waitFor(() =>
      expect(mocks.replace).toHaveBeenCalledWith("/teams/team-1/competitions/comp-1/records"),
    );
    const deletedRecordIds = fake.inCalls
      .filter((c) => c.table === "records" && c.op === "delete")
      .flatMap((c) => c.values);
    expect([...deletedRecordIds].sort()).toEqual(["leg-0", "leg-1", "leg-2", "leg-3"]);
    const deletedRelayIds = fake.inCalls
      .filter((c) => c.table === "relay_records" && c.op === "delete")
      .flatMap((c) => c.values);
    expect(deletedRelayIds).toEqual(["relay-rec-1"]);
    expect(fake.insertCalls.filter((c) => c.table === "relay_records")).toHaveLength(0);
  });
});

describe("チームを抜けたメンバーの記録", () => {
  it("読み取り専用で出し、保存しても UPDATE / DELETE の対象にしない (RLS で書けず、保存のたびに失敗していた)", async () => {
    renderDetail({
      existingRecords: [
        makeRecord({ id: "rec-taro", userId: "user-1", name: "太郎", time: 27.5 }),
        makeRecord({ id: "rec-left", userId: "user-left", name: "退会した人", time: 29.9 }),
      ],
    });

    const section = screen.getByTestId("record-readonly-section");
    expect(section.textContent).toContain("退会した人");
    expect(section.textContent).toContain("29.9");
    // 入力欄は在籍メンバー (太郎) の1行だけ
    expect(timeInputs()).toHaveLength(1);

    fireEvent.click(saveButton());
    await waitFor(() => expect(mocks.replace).toHaveBeenCalled());
    const touchedIds = [
      ...fake.updateCalls.filter((c) => c.table === "records").map((c) => c.eq[0]?.value),
      ...fake.inCalls.filter((c) => c.table === "records" && c.op === "delete").flatMap((c) => c.values),
    ];
    expect(touchedIds).toEqual(["rec-taro"]);
  });

  it("名前を読めない (users が null) ときは英語の「Unknown」ではなく翻訳した文言を出す", () => {
    const left = makeRecord({ id: "rec-left", userId: "user-left", name: "", time: 29.9 });
    renderDetail({
      existingRecords: [
        makeRecord({ id: "rec-taro", userId: "user-1", name: "太郎", time: 27.5 }),
        // 管理者からは退会者の users 行を読めないので、埋め込みは null で返る
        { ...left, users: null } as unknown as ExistingRecord,
      ],
    });

    const section = screen.getByTestId("record-readonly-section");
    expect(section.textContent).toContain("record.readOnlyFormerMember");
    expect(section.textContent).not.toContain("Unknown");
  });
});

describe("チームを抜けたメンバーのエントリー (記録はまだ無い)", () => {
  it("入力の行にも読み取り専用の欄にも出さない (「名前 0.00」と出さない)", () => {
    renderDetail({
      existingRecords: [makeRecord({ id: "rec-taro", userId: "user-1", name: "太郎", time: 27.5 })],
      entries: [
        { id: "entry-left", user_id: "user-left", style_id: 2, entry_time: 30.0, note: null, users: { id: "user-left", name: "退会した人" } },
      ],
    });

    expect(screen.queryByTestId("record-readonly-section")).toBeNull();
    expect(screen.queryByText("退会した人")).toBeNull();
    expect(timeInputs()).toHaveLength(1);
  });

  it("同じ人に既存の記録があれば、記録の行だけを読み取り専用で出す", () => {
    renderDetail({
      existingRecords: [makeRecord({ id: "rec-left", userId: "user-left", name: "退会した人", time: 29.9 })],
      entries: [
        { id: "entry-left", user_id: "user-left", style_id: 2, entry_time: 30.0, note: null, users: { id: "user-left", name: "退会した人" } },
      ],
    });

    const items = screen.getByTestId("record-readonly-section").querySelectorAll("li");
    expect(items).toHaveLength(1);
    expect(items[0]?.textContent).toContain("29.9");
  });
});

describe("リアクションタイムの範囲", () => {
  it("範囲外 (2秒を超える) の RT は保存前に止めて知らせる", async () => {
    renderDetail({ existingRecords: [makeRecord({ id: "rec-taro", userId: "user-1", name: "太郎", time: 27.5 })] });
    fireEvent.change(screen.getByPlaceholderText("0.65"), { target: { value: "5" } });

    // ボタンで送信すると、ブラウザ (と jsdom) は <input min max> の制約検証で先に止める。
    // その検証を通らない経路 (form の submit を直接発火) でも、保存処理側で止まることを確かめる
    fireEvent.submit(saveButton().closest("form")!);
    await waitFor(() => expect(alertSpy).toHaveBeenCalledWith("validation.reactionTimeOutOfRange"));
    expect(fake.updateCalls).toHaveLength(0);
    // 一覧へ戻る遷移は replace、それ以外の遷移は push。どちらも起きていないこと
    expect(mocks.push).not.toHaveBeenCalled();
    expect(mocks.replace).not.toHaveBeenCalled();
  });
});
