# Agentic Software Factory

<p>
  <img alt="Version" src="https://img.shields.io/badge/version-v2.12.1-1f4fd1">
  <img alt="License" src="https://img.shields.io/badge/license-All%20rights%20reserved-555">
  <img alt="Requires" src="https://img.shields.io/badge/requires-Claude%20Code-d97757">
  <img alt="Node" src="https://img.shields.io/badge/node-%E2%89%A518-339933?logo=node.js&logoColor=white">
  <img alt="Agents" src="https://img.shields.io/badge/agents-22-6f42c1">
</p>

Agentic Software Factory는 소프트웨어 개발 생애주기(SDLC) 전체를 하나의 프로세스 모델로 정의하고, 단계마다 역할별 AI 에이전트와 사람의 결정 지점을 배치하는 에이전틱 소프트웨어 팩토리입니다. 검증된 단계부터 AI의 자율 범위를 넓혀, 한 사람이 기획부터 운영까지 팀 단위의 제품 사이클을 운영하는 것을 목표로 합니다.

<p align="center">
  <img src="docs/images/process-autonomy.svg" alt="6개 프로세스 98단계와 프로세스별 자율 수준" width="100%">
</p>

## Why Agentic Software Factory?

AI 코딩 도구는 코드 작성을 가속하지만, 제품의 출시와 운영에는 기획, 설계, 리뷰, 테스트, 배포, 장애 대응을 포함한 개발 프로세스가 필요합니다.

| Problem | Approach |
|---|---|
| 세션이 바뀌면 맥락이 소실되고, 규칙이 지켜지지 않으며, 문서와 코드가 어긋납니다 | 기획 문서, 설계 문서, 코드, 테스트를 같은 ID로 연결하고, 세션 사이의 맥락은 산출물 문서로 유지합니다 |
| AI 결과물의 신뢰 기준이 없어 모든 단계를 사람이 검수합니다 | 단계마다 AI 자율 수준을 정하고, 사람과 AI의 판정 일치율로 자율 범위를 넓힙니다 |
| 프롬프트만으로는 AI의 규칙 준수를 보장할 수 없습니다 | 반드시 지켜야 하는 규칙은 훅과 결정적 검사(deterministic check)로 강제합니다 |
| AI가 사람의 요구나 다른 출처의 제안을 검토 없이 받아들이고, 기존 설계에 맞춰 끼워 넣습니다 | 에이전트는 단계 책임자의 관점에서 판단하며, 진행 중 생긴 이슈를 이슈 로그(Issue Log)에 등록해 채택, 부분 채택, 잠정 채택, 기각, 보류 가운데 하나로 처리합니다. 영향이 큰 이슈는 메인 에이전트의 의견을 받지 않은 별도 에이전트가 검토합니다 |

## How It Works

### Process Model

기획(Plan), 설계(Design), 개발(Build), 배포(Release), 운영(Operate), 개선(Improve)의 6개 프로세스를 98개 단계로 나누고, 단계마다 전이 조건, 판정 주체, 산출물을 하나의 모델 파일(`.claude/factory/model.yaml`)에 정의합니다. 실행기, 문서 검사, 흐름도는 모두 이 모델을 단일 기준(Single Source of Truth)으로 사용합니다.

### Autonomy Levels

| Level | 진행 방식 |
|---|---|
| Auto 0 | 사람과 대화하며 함께 수행합니다 |
| Auto 1 | 에이전트가 수행하고 사람이 승인합니다 |
| Auto 2 | 검수 에이전트와 자동 검사가 판정하고, 무인 실행기가 다음 단계를 이어서 실행합니다 |

운영 배포, 데이터 손실이 가능한 DB 변경, 보안 모델 변경 같은 비가역적 결정은 수준과 관계없이 사람이 확정합니다(Human-in-the-Loop).

### Measured Autonomy Promotion

Auto 1 단계에서 사람이 결과를 승인하거나 반려할 때마다, 같은 결과에 대한 검수 에이전트의 판정을 함께 기록합니다(shadow judgment). 최근 10회 중 9회 이상 일치하면 해당 단계를 Auto 2로 승격하는 근거로 사용하고, 저장소에 브랜치 보호 같은 안전장치가 없으면 자율 상한을 자동으로 낮춥니다.

<p align="center">
  <img src="docs/images/autonomy-promotion.svg" alt="사람과 AI의 판정 비교 기반 자율 상향" width="100%">
</p>

### Traceability

기획에서 확정한 업무 용어(Ubiquitous Language)와 모듈 후보를, 설계 단계의 이벤트 스토밍(Event Storming)으로 도출한 업무 경계와 같은 이름으로 맞춥니다. 코드에서는 모듈 경계 검사로 이 경계를 유지하고, 문제부터 유스케이스, 기능, 인수 기준, 테스트까지 같은 ID로 추적합니다.

<p align="center">
  <img src="docs/images/traceability.svg" alt="요구사항 추적과 업무 경계" width="100%">
</p>

## Agents

에이전트는 단계마다 필요한 전문 역할로 분리됩니다. 리뷰는 검사 관점마다 별도 에이전트가 맡아, 서로 다른 관점이 한 리뷰 안에서 섞여 누락되는 것을 방지합니다.

### Development Flow

기획부터 배포까지 노트북의 Claude Code 세션에서 진행합니다. 구현 에이전트는 작업마다 새 세션으로 시작하고, 리뷰어는 구현 대화를 받지 않는 읽기 전용으로 동작합니다.

<p align="center">
  <img src="docs/images/development-flow.svg" alt="개발 흐름과 단계별 담당 에이전트" width="100%">
</p>

### Operations Flow

운영은 사람이 없을 때도 이슈가 들어오므로 GitHub Actions 운영 러너에서 실행합니다. 사람이 정할 자리에서는 이슈 댓글과 메신저로 질의하고, 자동 수정은 경미한 장애(SEV3, SEV4)로 제한합니다.

<p align="center">
  <img src="docs/images/operations-flow.svg" alt="운영 흐름과 단계별 담당 에이전트" width="100%">
</p>

## Guardrails

- **Locked Acceptance Tests:** 확정한 인수 테스트는 구현 단계에서 수정할 수 없도록 고정해, 구현 에이전트가 테스트를 바꿔 통과시키는 것을 방지합니다
- **Pre-review Checks:** 테스트 기준을 낮추는 변경과 존재하지 않는 패키지 사용(package hallucination)은 리뷰 전 결정적 검사로 차단합니다
- **Read-only Reviewers:** 리뷰 에이전트는 읽기와 검색만 허용하며, 리뷰 자료 속 지시문은 데이터로만 다룹니다
- **Irreversible Decisions:** 비가역적 결정은 자율 수준과 관계없이 사람의 확정을 거칩니다

## Getting Started

### Requirements

| 항목 | 용도 |
|---|---|
| Claude Code | 필수 |
| git | 필수 |
| Node.js 18+ | 실행기, 검사 스크립트, 브라우저 검증, 성능 측정 |
| GitHub Repository | 배포 워크플로와 운영 러너 |

### Installation

대상 프로젝트 루트에서 설치 스크립트를 실행합니다. Windows에서는 Git Bash에서 같은 명령을 실행합니다.

```bash
bash <sw-factory-path>/install.sh
```

### Quick Start

설치한 프로젝트에서 Claude Code를 열고 `/kickoff`를 실행하면, 기획과 설계를 순서대로 진행해 `docs/`의 산출물과 첫 마일스톤을 생성합니다.

```
/kickoff
```

## Processes & Commands

| Process | 목적 | Entry Command |
|---|---|---|
| P1 Plan | 제품의 문제, 가치, 범위, 출시 계획 정의 | `/plan-start` |
| P2 Design | 아키텍처, 개발 기준, 마일스톤 정의 | `/design-start` |
| P3 Build | 마일스톤 단위 구현과 완료 판정 | `/milestone-start` |
| P4 Release | 출시 준비와 운영 환경 반영 | `/deploy-prepare` |
| P5 Operate | 출시 후 이슈 처리와 장애 대응 | 운영 러너(GitHub Actions) |
| P6 Improve | 개발 절차, 규칙, 검사의 개선 | `/factory-improve` |

## Roadmap

- [ ] Claude Code 플러그인 형태의 설치 지원

## Documentation

개념, 프로세스별 가이드, 커맨드와 에이전트 레퍼런스는 [docs](docs/)에 있습니다.

## License

All rights reserved. 코드 열람만 허용하며, 사용, 수정, 재배포는 허용하지 않습니다. 단, [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)에 적은 외부 구성 요소는 각자의 라이선스를 따릅니다.
