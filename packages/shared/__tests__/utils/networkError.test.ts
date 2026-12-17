import { describe, expect, it } from "vitest";
import {
  getNetworkErrorKind,
  isNetworkError,
  NetworkTimeoutError,
} from "../../utils/networkError";

describe("getNetworkErrorKind", () => {
  it("React Native の fetch 失敗 (TypeError: Network request failed) を network と判定する", () => {
    expect(getNetworkErrorKind(new TypeError("Network request failed"))).toBe(
      "network",
    );
  });

  it("React Native の fetch タイムアウト (TypeError: Network request timed out) を timeout と判定する", () => {
    expect(
      getNetworkErrorKind(new TypeError("Network request timed out")),
    ).toBe("timeout");
  });

  it("ブラウザの fetch 失敗も network と判定する", () => {
    expect(getNetworkErrorKind(new TypeError("Failed to fetch"))).toBe(
      "network",
    );
    expect(getNetworkErrorKind(new TypeError("Load failed"))).toBe("network");
  });

  it("postgrest-js が包んだプレーンオブジェクト (code が空) を判定する", () => {
    expect(
      getNetworkErrorKind({
        message: "TypeError: Network request failed",
        code: "",
        details: "",
      }),
    ).toBe("network");
    expect(
      getNetworkErrorKind({
        message: "TimeoutError: Network request timed out",
        code: "",
      }),
    ).toBe("timeout");
  });

  it("サーバーが返した PostgREST エラーは、文言に timeout を含んでも通信エラーにしない", () => {
    expect(
      getNetworkErrorKind({
        message: "canceling statement due to statement timeout",
        code: "57014",
      }),
    ).toBeNull();
    expect(
      getNetworkErrorKind({ message: "duplicate key value", code: "23505" }),
    ).toBeNull();
  });

  it("auth-js の AuthRetryableFetchError (status 0) を判定し、5xx は除外する", () => {
    const offline = Object.assign(new Error("Network request failed"), {
      name: "AuthRetryableFetchError",
      status: 0,
    });
    const timedOut = Object.assign(new Error("Network request timed out"), {
      name: "AuthRetryableFetchError",
      status: 0,
    });
    const serverError = Object.assign(new Error("Service Unavailable"), {
      name: "AuthRetryableFetchError",
      status: 503,
    });
    expect(getNetworkErrorKind(offline)).toBe("network");
    expect(getNetworkErrorKind(timedOut)).toBe("timeout");
    expect(getNetworkErrorKind(serverError)).toBeNull();
  });

  it("NetworkTimeoutError を timeout と判定する", () => {
    expect(getNetworkErrorKind(new NetworkTimeoutError())).toBe("timeout");
  });

  it("storage-js の originalError や cause をたどって判定する", () => {
    expect(
      getNetworkErrorKind({
        name: "StorageUnknownError",
        message: "unknown",
        originalError: new TypeError("Network request failed"),
      }),
    ).toBe("network");
    expect(
      getNetworkErrorKind(
        new Error("wrapped", { cause: new NetworkTimeoutError() }),
      ),
    ).toBe("timeout");
  });

  it("文字列のエラーメッセージも判定する", () => {
    expect(getNetworkErrorKind("TypeError: Network request failed")).toBe(
      "network",
    );
    expect(getNetworkErrorKind("保存に失敗しました")).toBeNull();
  });

  it("通信と無関係なエラーや値は null", () => {
    expect(getNetworkErrorKind(new Error("認証が必要です"))).toBeNull();
    expect(getNetworkErrorKind(null)).toBeNull();
    expect(getNetworkErrorKind(undefined)).toBeNull();
    expect(getNetworkErrorKind(42)).toBeNull();
  });

  it("cause が循環していても止まる", () => {
    const a: { message: string; cause?: unknown } = { message: "a" };
    a.cause = a;
    expect(getNetworkErrorKind(a)).toBeNull();
  });
});

describe("isNetworkError", () => {
  it("通信エラーなら true", () => {
    expect(isNetworkError(new TypeError("Network request failed"))).toBe(true);
    expect(isNetworkError(new Error("boom"))).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// HOME-41 / CMP-31 / X-02 (Android): Android の expo/fetch (OkHttp) は Java の例外名が入った文言で失敗する。
// これを通信エラーと判定しないと、オフライン起動でオンボーディングが出たり、保存の途中で通信が切れたときに
// 「セッションが見つかりません」と出たりする。iOS の既存の文言の判定は変えない
// ---------------------------------------------------------------------------
describe("getNetworkErrorKind — Android の通信エラー", () => {
  it.each([
    "fetch failed: java.net.ConnectException: Failed to connect to localhost/127.0.0.1:54321",
    "java.net.UnknownHostException: Unable to resolve host \"example.supabase.co\": No address associated with hostname",
    "Unable to resolve host \"example.supabase.co\": No address associated with hostname",
    "java.net.SocketException: Software caused connection abort",
    "Software caused connection abort",
    "java.net.ConnectException: Failed to connect to /10.0.2.2:54321",
    // expo/fetch が Java の例外名を付けずに返すとき
    "fetch failed: Failed to connect to localhost/127.0.0.1:54321",
    "TypeError: fetch failed",
  ])("「%s」は network", (message) => {
    expect(getNetworkErrorKind(new TypeError(message))).toBe("network");
    expect(getNetworkErrorKind(message)).toBe("network");
  });

  it.each([
    "java.net.SocketTimeoutException: timeout",
    "fetch failed: java.net.SocketTimeoutException: failed to connect to example.supabase.co/1.2.3.4 (port 443) after 10000ms",
  ])("「%s」は timeout (network より先に見る)", (message) => {
    expect(getNetworkErrorKind(new TypeError(message))).toBe("timeout");
  });

  it("auth-js の AuthRetryableFetchError (status 0) に包まれた Android の失敗も network", () => {
    const err = Object.assign(
      new Error("fetch failed: java.net.ConnectException: Failed to connect to localhost/127.0.0.1:54321"),
      { name: "AuthRetryableFetchError", status: 0 },
    );
    expect(getNetworkErrorKind(err)).toBe("network");
  });

  it("postgrest-js が包んだプレーンオブジェクト (code が空) でも network", () => {
    expect(
      getNetworkErrorKind({ message: "TypeError: fetch failed: java.net.UnknownHostException", code: "" }),
    ).toBe("network");
  });

  it("サーバーが返した PostgREST エラー (code あり) は、文言に java.net. を含んでも通信エラーにしない", () => {
    expect(getNetworkErrorKind({ message: "java.net.ConnectException in function", code: "P0001" })).toBeNull();
  });

  it("iOS の既存の文言の判定は変わらない", () => {
    expect(getNetworkErrorKind(new TypeError("Network request failed"))).toBe("network");
    expect(getNetworkErrorKind(new TypeError("Network request timed out"))).toBe("timeout");
    expect(getNetworkErrorKind(new Error("The Internet connection appears to be offline."))).toBe("network");
    expect(getNetworkErrorKind(new Error("The network connection was lost."))).toBe("network");
    expect(getNetworkErrorKind(new TypeError("The request timed out."))).toBe("timeout");
    expect(getNetworkErrorKind(new Error("Invalid login credentials"))).toBeNull();
    expect(getNetworkErrorKind(new Error("Auth session missing!"))).toBeNull();
  });
});
