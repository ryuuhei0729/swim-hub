/**
 * StaleDataBanner — 「前回読み込んだ内容を表示しています」の帯
 *
 * X-02 (Android のオフライン): オフラインでは引っ張って更新も走らず、キャッシュが新鮮なあいだは
 * 取り直しも起きないため、「再取得に失敗したら出す」(visible) だけでは帯がいつまでも出ない。
 * showWhenOffline を付けた画面 (手元にデータがある画面) は、オフラインなら失敗を待たずに出す。
 */
import { act, render, screen } from "@testing-library/react";
import { onlineManager } from "@tanstack/react-query";
import { afterEach, describe, expect, it } from "vitest";
import ja from "@apps/shared/messages/ja.json";
import { StaleDataBanner } from "../StaleDataBanner";

const OFFLINE_TEXT = ja.common.staleData.offline;
const FAILED_TEXT = ja.common.staleData.failed;
/** 帯 (View の testID は DOM では testID 属性のまま残る) */
const banner = () => document.querySelector('[testID="stale-data-banner"]');

afterEach(() => {
  onlineManager.setOnline(true);
});

describe("StaleDataBanner — showWhenOffline (X-02)", () => {
  it("オフラインで showWhenOffline なら、再取得の失敗が無くても (visible=false) オフラインの文言で出す", () => {
    onlineManager.setOnline(false);
    render(<StaleDataBanner visible={false} showWhenOffline />);
    expect(banner()).not.toBeNull();
    expect(screen.getByText(OFFLINE_TEXT)).toBeTruthy();
  });

  it("オンラインなら、showWhenOffline でも失敗が無ければ出さない", () => {
    onlineManager.setOnline(true);
    render(<StaleDataBanner visible={false} showWhenOffline />);
    expect(banner()).toBeNull();
  });

  it("showWhenOffline を付けない画面は、オフラインでも失敗が無ければ出さない (今までどおり)", () => {
    onlineManager.setOnline(false);
    render(<StaleDataBanner visible={false} />);
    expect(banner()).toBeNull();
  });

  it("オンラインで再取得に失敗した (visible) ときは、失敗の文言で出す (今までどおり)", () => {
    onlineManager.setOnline(true);
    render(<StaleDataBanner visible onRetry={() => {}} />);
    expect(screen.getByText(FAILED_TEXT)).toBeTruthy();
  });

  it("オフラインからオンラインに戻ると、失敗が無ければ消える", () => {
    onlineManager.setOnline(false);
    render(<StaleDataBanner visible={false} showWhenOffline />);
    expect(banner()).not.toBeNull();
    act(() => {
      onlineManager.setOnline(true);
    });
    expect(banner()).toBeNull();
  });
});
