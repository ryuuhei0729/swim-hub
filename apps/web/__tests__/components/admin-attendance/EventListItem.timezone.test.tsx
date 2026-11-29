// @vitest-environment jsdom
/**
 * 管理者の出欠一覧の日付 (F12)
 * 練習・大会の日付は日付だけの値 (yyyy-MM-dd)。以前は Asia/Tokyo へ変換してから整形していたので、
 * 日本より東のタイムゾーン (Australia/Sydney 等) では前日の日付になっていた。
 */
import React from "react";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import type { TeamEvent } from "@swim-hub/shared/types";
import { renderWithI18n } from "@/__tests__/helpers/teamQueryTestUtils";
import { EventListItem } from "@/components/admin-attendance/EventListItem";

const event = {
  id: "p1",
  type: "practice",
  date: "2026-12-01",
  title: "朝練",
  place: null,
  attendance_status: "open",
} as unknown as TeamEvent;

describe.each(["Australia/Sydney", "Asia/Tokyo", "America/Los_Angeles"])(
  "EventListItem の日付 (TZ=%s)",
  (timeZone) => {
    const originalTz = process.env.TZ;
    beforeAll(() => {
      process.env.TZ = timeZone;
    });
    afterAll(() => {
      process.env.TZ = originalTz;
    });

    it("登録した日付のまま出す (前日・翌日にならない)", () => {
      renderWithI18n(
        <EventListItem event={event} isSaving={false} onStatusChange={vi.fn()} onClick={vi.fn()} />,
      );
      expect(screen.getByRole("button", { name: /12月1日/ })).toBeInTheDocument();
      expect(document.body.textContent).toContain("12月1日");
      expect(document.body.textContent).not.toContain("11月30日");
    });
  },
);
