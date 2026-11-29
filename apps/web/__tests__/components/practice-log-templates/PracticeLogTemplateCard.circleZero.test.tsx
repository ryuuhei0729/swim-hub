/**
 * PracticeLogTemplateCard — circle=0 (以前の web で保存したテンプレート) で「0」を描画しない
 *
 * 修正前は `{template.circle && ...}` だったので、circle が 0 のとき React が数値の 0 を
 * そのまま描画し、カードに「0」が出ていた。
 */
import { describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithI18n as render } from "../../utils/render";
import { PracticeLogTemplateCard } from "@/components/practice-log-templates/PracticeLogTemplateCard";
import type { PracticeLogTemplate } from "@swim-hub/shared/types";

const template = (circle: number | null): PracticeLogTemplate => ({
  id: "tpl-1",
  user_id: "u-1",
  name: "メイン",
  style: "Fr",
  swim_category: "Swim",
  distance: 100,
  rep_count: 4,
  set_count: 1,
  circle,
  note: null,
  tag_ids: [],
  is_favorite: false,
  use_count: 0,
  last_used_at: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
});

const renderCard = (circle: number | null) =>
  render(
    <PracticeLogTemplateCard
      template={template(circle)}
      onToggleFavorite={vi.fn()}
      onDelete={vi.fn()}
      onEdit={vi.fn()}
    />,
  );

describe("PracticeLogTemplateCard の circle 表示", () => {
  it("circle=0 のときは何も出さない (「0」を描画しない)", () => {
    renderCard(0);
    const line = screen.getByText(/Fr Swim/);
    expect(line.textContent?.trim()).toBe("Fr Swim");
  });

  it("circle があるときはサークルを出す", () => {
    renderCard(90);
    expect(screen.getByText(/Fr Swim/).textContent).toContain("1'30");
  });
});
