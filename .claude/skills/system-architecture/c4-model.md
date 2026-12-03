# C4 모델 참조

시스템 구조 도식 작성 시 적용하는 C4 모델의 정의와 표기 규칙이다. 공식 사이트 [c4model.com](https://c4model.com) 의 정의를 따르고, 팩토리가 추가한 규칙은 별도로 표시한다.

C4 모델은 소프트웨어 구조를 확대 배율이 다른 네 수준으로 표현한다. 지도를 나라에서 도시로, 도시에서 거리로 확대하듯 한 수준씩 상세화한다.

---

## 1. 요소

| 요소 | 정의 | 예 |
|---|---|---|
| 사람 (Person) | 시스템을 사용하는 사람이나 역할 | 직원, 고객사 관리자 |
| 소프트웨어 시스템 (Software System) | 사용자에게 가치를 제공하는 가장 높은 수준의 단위. 우리가 만드는 시스템과 그 시스템이 의존하는 외부 시스템 | 우리 제품, 사내 인증 시스템, 결제 서비스 |
| 컨테이너 (Container) | 시스템이 동작하려면 실행되고 있어야 하는 애플리케이션이나 데이터 저장소 | 서버 웹 애플리케이션, 브라우저에서 실행되는 클라이언트 웹 애플리케이션, 모바일 앱, 배치 프로세스, 서버리스 함수, 데이터베이스, 객체 저장소, 파일 시스템 |
| 컴포넌트 (Component) | 컨테이너 하나 안에서 관련 기능을 인터페이스 뒤로 묶은 단위 | 예약 모듈, 인증 모듈 |
| 코드 (Code) | 컴포넌트를 구현하는 클래스, 함수, 테이블 | — |

**C4 의 컨테이너는 Docker 컨테이너가 아니다.** 실행 단위라는 논리 개념이다. 팩토리 용어로 C4 의 컨테이너는 실행 단위와 데이터 저장소, C4 의 컴포넌트는 모듈이나 모듈 내부 계층에 대응한다. 「컴포넌트」는 C4 도식의 요소 이름으로만 쓰며, 문서 본문의 구조 단위는 모듈과 실행 단위로 쓴다. 같은 컨테이너가 Docker 컨테이너 여러 개에서 실행될 수도 있고, 데이터베이스처럼 Docker 를 사용하지 않는 컨테이너도 있다. 컨테이너가 배치되는 위치와 방식은 배포 다이어그램이 표현한다.

---

## 2. 다이어그램

### 핵심 다이어그램

| 다이어그램 | 범위 | 표현 대상 | 공식 권고 | 팩토리 규칙 |
|---|---|---|---|---|
| 시스템 컨텍스트 다이어그램 (System Context Diagram) | 소프트웨어 시스템 하나 | 우리 시스템과 사람, 외부 시스템의 관계 | 권장 | 필수 |
| 컨테이너 다이어그램 (Container Diagram) | 소프트웨어 시스템 하나 | 시스템 안의 컨테이너와 그 기술, 컨테이너 사이의 통신 | 권장 | 필수 |
| 컴포넌트 다이어그램 (Component Diagram) | 컨테이너 하나 | 컨테이너 안의 컴포넌트와 책임, 기술 | 가치가 있을 때만. 오래 유지할 문서면 자동 생성을 고려 | 필요 시 |
| 코드 다이어그램 (Code Diagram) | 컴포넌트 하나 | 클래스, ERD 수준의 구현 | 권장하지 않음. 필요할 때 IDE 로 생성 | 작성하지 않음 |

C4 공식 사이트는 「네 수준을 모두 쓸 필요는 없고 가치를 더하는 것만 쓰면 된다. 대부분의 팀에는 시스템 컨텍스트와 컨테이너 다이어그램으로 충분하다」고 밝힌다.

### 보조 다이어그램

| 다이어그램 | 범위 | 표현 대상 | 팩토리 규칙 |
|---|---|---|---|
| 배포 다이어그램 (Deployment Diagram) | 배포 환경 하나 (개발, 검증, 운영 가운데 하나) | 소프트웨어 시스템과 컨테이너의 인스턴스가 배포되는 인프라 | 필수. 환경마다 한 장 |
| 동적 다이어그램 (Dynamic Diagram) | 기능, 사용자 스토리, 유스케이스 하나 | 정적 구조의 요소들이 실행 중에 협력하는 순서 | 복잡하거나 반복되는 흐름에만 |
| 시스템 랜드스케이프 다이어그램 (System Landscape Diagram) | 조직 전체 | 여러 소프트웨어 시스템과 사람의 관계 | 다른 사내 시스템과의 관계를 표현해야 할 때 |

배포 다이어그램을 필수로 둔 것은 팩토리 규칙이다. 공용 서비스와 설치형처럼 제공 형태가 여럿인 제품이 흔하고, 목표 성숙도가 상승할 때 변경이 가장 많은 부분이므로 처음부터 작성한다.

배포 다이어그램의 요소는 배포 노드와 인프라 노드다.

- 배포 노드: 인스턴스가 실행되는 곳. 물리 서버, 가상 머신, 컨테이너 런타임, 클라우드 서비스, 데이터베이스 서버. 노드 안에 노드를 포함할 수 있다
- 인프라 노드: 배포를 지원하는 요소. 로드밸런서, DNS, 방화벽

동적 다이어그램은 번호를 붙인 상호작용으로 순서를 표현하는 협업형과, 시간 축을 따라 배열하는 시퀀스형으로 나뉜다. 포함하는 정보가 같으므로 어느 형식이든 사용할 수 있다. 팩토리는 번호를 붙인 Mermaid 시퀀스형(`sequenceDiagram` 과 `autonumber`)을 기본으로 한다.

---

## 3. 표기 규칙

C4 공식 표기 지침이며 모든 다이어그램에 적용한다.

| 대상 | 규칙 |
|---|---|
| 제목 | 다이어그램마다 종류와 범위를 밝힌 제목. 예: 「컨테이너 다이어그램 — 회의실 예약 서비스」 |
| 범례 | 모양, 색, 선 종류의 의미 명시 |
| 요소 종류 | 요소마다 사람, 소프트웨어 시스템, 컨테이너, 컴포넌트 가운데 어느 종류인지 명시 |
| 요소 설명 | 요소마다 한눈에 읽히는 짧은 설명 |
| 기술 | 컨테이너와 컴포넌트에는 기술을 명시. 예: `Spring Boot`, `PostgreSQL` |
| 관계선 방향 | 선 하나는 한 방향의 관계 |
| 관계선 라벨 | 모든 선에 방향과 의도에 맞는 라벨. 컨테이너 사이의 선에는 프로토콜이나 기술도 표기. 예: 「예약을 저장한다 [JDBC]」 |
| 약어 | 모든 독자가 아는 약어가 아니면 범례에서 풀이 |
| 색 | 지정 색 없음. 문서 안에서 일관되게 사용하고 흑백 인쇄와 색각 이상을 고려 |

### 팩토리 작성 규칙

- C4 는 표기법이 아니라 요소와 수준에 대한 규약이다. 공식 사이트도 C4 가 특정 표기법이나 도구에 종속되지 않는다고 밝힌다. 팩토리는 요소 정의와 표기 규칙을 준수하며, 작성 도구는 Mermaid 작성 표준을 따른다.
- Mermaid 의 C4 전용 문법(`C4Context`, `C4Container`, `C4Deployment` 등)은 사용하지 않는다. 공식 문서가 실험적 기능으로 표시하고 있으며, 실제로 렌더링하면 관계선과 라벨이 겹쳐 보고용으로 사용하기 어렵다. 인프라 노드를 표현하는 요소도 없다. 대신 `flowchart` 에 C4 의 모양과 색을 적용해 작성한다. 자동 배치가 안정적이고 GitHub 에서 바로 렌더링된다.
- 다이어그램 아래에 같은 내용을 표로 둔다. 다이어그램만 있으면 검색과 비교가 어렵고, 표만 있으면 구조가 드러나지 않는다.
- 요소 이름은 문서 전체에서 하나로 통일한다. 컨텍스트 다이어그램의 「사내 인증」이 컨테이너 다이어그램에서 「SSO」가 되지 않게 한다.
- 렌더링해서 확인한다. 보고에 사용할 도식은 `/compile-spec` 이 이미지로 변환할 때 겹침과 잘림을 확인한다.

### Mermaid 작성 표준

| C4 요소 | Mermaid 표현 | 클래스 |
|---|---|---|
| 제목 | 블록 맨 앞의 `---` `title: <종류> — <범위>` `---` | — |
| 사람 | `id(["이름<br/>[사람]<br/>설명"])` | `person` |
| 우리 소프트웨어 시스템 | `id["이름<br/>[소프트웨어 시스템]<br/>설명"]` | `system` |
| 외부 소프트웨어 시스템 | `id["이름<br/>[외부 소프트웨어 시스템]<br/>설명"]` | `external` |
| 컨테이너 (애플리케이션) | `id["이름<br/>[컨테이너: 기술]<br/>설명"]` | `container` |
| 컨테이너 (데이터 저장소) | `id[("이름<br/>[컨테이너: 기술]<br/>설명")]` | `container` |
| 컴포넌트 | `id["이름<br/>[컴포넌트: 기술]<br/>설명"]` | `component` |
| 시스템 경계, 컨테이너 경계 | `subgraph id["이름 [소프트웨어 시스템]"]` 와 점선 스타일 | — |
| 배포 노드 | `subgraph id["이름 ×인스턴스 수 [배포 노드: 기술]"]` | `node` |
| 인프라 노드 | `id{{"이름<br/>[인프라 노드: 기술]"}}` | `infra` |
| 관계 | `a -- "무엇을 한다<br/>[프로토콜]" --> b` | — |

문서마다 다음 클래스 정의를 다이어그램 끝에 추가한다. 색은 C4 공식 예시에서 흔히 사용하는 조합이다.

```text
  classDef person fill:#08427B,stroke:#073B6F,color:#fff
  classDef system fill:#1168BD,stroke:#0B4884,color:#fff
  classDef external fill:#999999,stroke:#8A8A8A,color:#fff
  classDef container fill:#438DD5,stroke:#3C7FC0,color:#fff
  classDef component fill:#85BBF0,stroke:#78A8D8,color:#000
  classDef infra fill:#ffffff,stroke:#666666,color:#000
  classDef node fill:#ffffff,stroke:#888888,color:#000
```

시스템 경계는 `style <경계 id> fill:#fff,stroke:#444,stroke-dasharray:6 4,color:#000` 로 점선을 지정한다. 배포 노드는 `class <id>,<id> node` 로 한 번에 지정한다.

범례는 다이어그램 바로 아래에 한 줄로 기록한다. 예: `범례: 남색 = 사람, 진한 파랑 = 우리 시스템, 파랑 = 컨테이너, 원통 = 데이터 저장소, 회색 = 외부 시스템, 점선 = 시스템 경계, 화살표 = 한 방향 관계 [프로토콜]`

예시 — 컨테이너 다이어그램:

```mermaid
---
title: 컨테이너 다이어그램 — 회의실 예약 서비스
---
flowchart TB
  employee(["직원<br/>[사람]<br/>회의실을 찾고 예약한다"]):::person
  subgraph rsv["회의실 예약 서비스 [소프트웨어 시스템]"]
    web["웹 애플리케이션<br/>[컨테이너: React]<br/>예약 화면"]:::container
    api["API 서버<br/>[컨테이너: Spring Boot 3]<br/>예약 규칙과 REST API"]:::container
    db[("예약 DB<br/>[컨테이너: PostgreSQL 16]<br/>회의실과 예약")]:::container
  end
  sso["사내 인증<br/>[외부 소프트웨어 시스템]"]:::external
  employee -- "예약 화면을 연다<br/>[HTTPS]" --> web
  web -- "예약을 요청한다<br/>[JSON/HTTPS]" --> api
  api -- "예약을 저장한다<br/>[JDBC]" --> db
  api -- "토큰을 검증한다<br/>[OIDC]" --> sso
  classDef person fill:#08427B,stroke:#073B6F,color:#fff
  classDef system fill:#1168BD,stroke:#0B4884,color:#fff
  classDef external fill:#999999,stroke:#8A8A8A,color:#fff
  classDef container fill:#438DD5,stroke:#3C7FC0,color:#fff
  classDef component fill:#85BBF0,stroke:#78A8D8,color:#000
  classDef infra fill:#ffffff,stroke:#666666,color:#000
  classDef node fill:#ffffff,stroke:#888888,color:#000
  style rsv fill:#fff,stroke:#444,stroke-dasharray:6 4,color:#000
```

보고용으로 더 정교한 배치가 필요하거나 모델 하나에서 여러 다이어그램을 생성하는 방식이 필요해지면 Structurizr DSL 을 검토한다. 전환 결정은 ADR 로 기록한다.

---

## 4. C4 이외의 다이어그램

| 다이어그램 | 작성 위치 | 사용 시점 |
|---|---|---|
| ERD | `data-architecture.md` 1.1 논리 모델 (Mermaid `erDiagram`) | 논리 데이터 모델과 물리 데이터 모델 작성 시 |
| 상태 다이어그램 | `data-architecture.md` 또는 기능 명세 (Mermaid `stateDiagram-v2`) | 상태 전이가 규칙의 핵심인 엔티티만 |
| UML 클래스 다이어그램 | 작성하지 않음 | 코드로 대체 |

---

## 출처

- [C4 model](https://c4model.com)
- [Abstractions — Container](https://c4model.com/abstractions/container)
- [Diagrams](https://c4model.com/diagrams)
- [Notation](https://c4model.com/diagrams/notation)
- [Deployment diagram](https://c4model.com/diagrams/deployment)
- [Dynamic diagram](https://c4model.com/diagrams/dynamic)
- [Component diagram](https://c4model.com/diagrams/component)
- [Code diagram](https://c4model.com/diagrams/code)
- [Mermaid C4 Diagrams](https://mermaid.js.org/syntax/c4.html) — 실험적 기능 표시
- [Mermaid Flowchart](https://mermaid.js.org/syntax/flowchart.html)
