// eslint.config.mjs 예 — react-typescript 스택 팩의 기계 검사
// 프론트엔드 앱 폴더(예: web/)에 두고 프로젝트에 맞게 고친다. 플러그인 버전은 npm 에서 확인해 package.json 에 고정한다.
//   npm i -D eslint typescript-eslint eslint-plugin-react eslint-plugin-react-hooks eslint-plugin-jsx-a11y eslint-plugin-boundaries
// 플러그인의 설정 이름과 규칙 문법은 메이저 버전마다 바뀐 적이 있다. 설치한 버전의 문서로 확인하고, 첫 실행에서 규칙이 실제로 걸리는지
// 위반 예 하나로 확인한다(예: 다른 기능 폴더의 내부 파일을 import 해 boundaries 오류가 나는지)
import tseslint from "typescript-eslint";
import react from "eslint-plugin-react";
import reactHooks from "eslint-plugin-react-hooks";
import jsxA11y from "eslint-plugin-jsx-a11y";
import boundaries from "eslint-plugin-boundaries";

export default tseslint.config(
  ...tseslint.configs.recommended,
  reactHooks.configs["recommended-latest"] ?? reactHooks.configs.recommended,
  jsxA11y.flatConfigs.recommended,
  {
    files: ["src/**/*.{ts,tsx}"],
    plugins: { react, boundaries },
    settings: {
      react: { version: "detect" },
      // 화면 기능(src/features/<기능>)과 공통(src/shared)을 나눈다. 폴더 구조는 system-architecture.md 3.3 의 프론트엔드 구조를 따른다
      "boundaries/elements": [
        { type: "feature", pattern: "src/features/*", capture: ["feature"] },
        { type: "shared", pattern: "src/shared/*" },
        { type: "app", pattern: "src/app/*" },
      ],
    },
    rules: {
      "react/no-danger": "error",
      "no-script-url": "error",
      "no-eval": "error",
      // 기능끼리는 서로의 공개 진입점(index.ts)으로만 쓰고, 공통은 기능을 쓰지 않는다
      "boundaries/element-types": [
        "error",
        {
          default: "disallow",
          rules: [
            { from: "app", allow: ["feature", "shared"] },
            { from: "feature", allow: ["shared", ["feature", { feature: "${from.feature}" }]] },
            { from: "shared", allow: ["shared"] },
          ],
        },
      ],
      "boundaries/entry-point": [
        "error",
        { default: "disallow", rules: [{ target: ["feature"], allow: "index.ts" }, { target: ["shared", "app"], allow: "**" }] },
      ],
    },
  },
);
