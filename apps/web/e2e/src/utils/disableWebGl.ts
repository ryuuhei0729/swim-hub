import type { Page } from "@playwright/test";

/**
 * LP の水面 (WebGL) を、使えない端末と同じ静止画の表示にする。LP を開くテストで、goto の前に呼ぶ。
 *
 * GPU の無い CI では描画を CPU が肩代わりし、クリックが 5 秒の上限を超えることがある。
 */
export const disableWebGl = (page: Page) =>
  page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
      return type === "webgl2" ? null : Reflect.apply(original, this, [type, ...rest]);
    } as typeof original;
  });
