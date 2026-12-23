import js from "@eslint/js";
import reactPlugin from "eslint-plugin-react";
import hooksPlugin from "eslint-plugin-react-hooks";
import typescriptEslint from "typescript-eslint";
import { fileURLToPath } from "url";
import path from "path";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export default [
  js.configs.recommended,
  ...typescriptEslint.configs.recommended,
  {
    files: ["**/*.{js,jsx,ts,tsx}"],
    plugins: {
      react: reactPlugin,
      "react-hooks": hooksPlugin,
    },
    languageOptions: {
      parser: typescriptEslint.parser,
      parserOptions: {
        ecmaVersion: "latest",
        sourceType: "module",
        ecmaFeatures: {
          jsx: true,
        },
        tsconfigRootDir: __dirname,
        project: ["./tsconfig.json"],
      },
      globals: {
        console: "readonly",
        process: "readonly",
        require: "readonly",
        module: "readonly",
        __dirname: "readonly",
        __filename: "readonly",
        Buffer: "readonly",
      },
    },
    settings: {
      react: {
        version: "detect",
      },
    },
    rules: {
      ...reactPlugin.configs["jsx-runtime"].rules,
      ...hooksPlugin.configs.recommended.rules,
      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
        },
      ],
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-require-imports": "off",
      "prefer-const": "error",
      "no-var": "error",
      "no-undef": "off",
      "react-hooks/exhaustive-deps": "error",
      "react-hooks/set-state-in-effect": "off",
    },
  },
  {
    // 日本語 LP の動き。静的サイトとして作られた js をそのまま移したもので、書き方は元に合わせる
    // (使っていない分割代入の名前と、画面の文言に入る全角スペースが引っかかる)
    files: ["app/[[]locale[]]/_components/lp/ja/js/*.js"],
    rules: {
      "@typescript-eslint/no-unused-vars": "off",
      "no-irregular-whitespace": "off",
    },
  },
  {
    ignores: [
      ".next/**",
      ".open-next/**",
      ".wrangler/**",
      "node_modules/**",
      "out/**",
      "dist/**",
      "*.config.js",
      "*.config.ts",
      "coverage/**",
      "e2e/**",
      "server.js", // Next.js HTTPS開発サーバー（CommonJS）
      "next-env.d.ts", // Next.js自動生成ファイル
      "scripts/**", // ビルド外の生成スクリプト
    ],
  },
];
