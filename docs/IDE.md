# IDE에서 작업하기

이 프로젝트는 빌드 도구가 없는 순수 HTML/CSS/JS라, 어떤 에디터로 열어도 바로 작업할 수 있습니다.
아래는 IDE별로 가장 편하게 세팅하는 방법입니다.

## 어떤 IDE를 쓸까

| IDE | 이 프로젝트에 쓸 수 있나 | 비고 |
| --- | --- | --- |
| **WebStorm** | ✅ 가장 잘 맞음 | 개인 프로젝트라면 **비상업용 무료 라이선스** 사용 가능 |
| **IntelliJ IDEA Ultimate** | ✅ 그대로 사용 | WebStorm의 웹 기능이 전부 포함되어 있음 |
| **IntelliJ IDEA (무료 버전)** | ⚠️ 부분적 | HTML/CSS는 되지만 **JavaScript 지원은 유료 기능**이라 자동완성·검사가 약할 수 있음 |
| **VS Code** | ✅ 무료 | 별도 라이선스 없이 JS/HTML/CSS 전부 지원 |

IntelliJ를 쓰고 싶으시면 **Ultimate 라이선스가 있는지**가 갈림길입니다.
없다면 같은 JetBrains 계열이라 단축키·UI가 거의 동일한 **WebStorm**을 쓰는 게 가장 매끄럽습니다.
WebStorm은 2024년 10월부터 비상업용(취미·학습·오픈소스) 목적에 한해 무료로 풀렸습니다.

> 무료 라이선스는 개인 사용자 대상이며, 익명 사용 통계 전송을 끌 수 없다는 조건이 있습니다.
> 회사 업무로 쓴다면 유료 라이선스가 필요합니다.

무료 IntelliJ에서 JavaScript 지원 여부를 확인하려면
**Settings → Plugins → Installed** 에서 `JavaScript and TypeScript` 플러그인이 있는지 보면 됩니다.

---

## WebStorm / IntelliJ IDEA 세팅

### 1. 프로젝트 열기

**File → Open** 에서 `yongdon-moa` 폴더를 선택합니다.
(폴더째로 열어야 합니다. 파일 하나만 열면 안 돼요.)

`package.json`이 있어서 IDE가 자동으로 Node 프로젝트로 인식합니다.

### 2. Node 인터프리터 확인

**Settings → Languages & Frameworks → Node.js** 에서 Node interpreter가 잡혀 있는지 확인합니다.
비어 있다면 Node.js를 설치한 뒤 다시 지정해 주세요. ([nodejs.org](https://nodejs.org))

Node는 개발 서버와 테스트 실행에만 씁니다. 앱 자체는 Node 없이 동작합니다.

### 3. 실행 구성

저장소에 실행 구성이 들어 있어서, 프로젝트를 열면 우측 상단 드롭다운에 두 개가 바로 보입니다.

- **Dev Server** — `http://localhost:8123` 에 앱을 띄웁니다
- **E2E Test** — Playwright로 전체 플로우를 자동 검증합니다

▶︎ 버튼만 누르면 됩니다. 터미널에서 직접 하려면:

```bash
npm run dev     # 개발 서버
npm test        # 전체 플로우 테스트
```

### 4. 브라우저에서 확인

Dev Server를 실행한 뒤 `http://localhost:8123` 을 엽니다.
`localhost`는 브라우저가 보안 컨텍스트로 취급하기 때문에 **서비스 워커와 PWA 설치 기능이 그대로 동작**합니다.

> **Node 없이 바로 보고 싶다면**
> `public/index.html` 을 우클릭 → **Open In → Browser** 를 쓰면
> IDE 내장 웹서버(`localhost:63342`)로 열립니다. 간단히 확인할 때 편합니다.

### 5. 디버깅

WebStorm/Ultimate에서는 브레이크포인트를 걸고 디버깅할 수 있습니다.

1. Dev Server 실행
2. **Run → Edit Configurations → + → JavaScript Debug**
3. URL에 `http://localhost:8123` 입력 후 저장
4. 디버그 실행 → 크롬이 뜨고 `public/app.js` 의 브레이크포인트가 걸립니다

### 6. 코드 스타일

`.editorconfig` 가 들어 있어서 들여쓰기·줄바꿈 규칙이 자동 적용됩니다.
JetBrains IDE는 EditorConfig를 기본 지원하므로 별도 설정이 필요 없습니다.

---

## VS Code 세팅

```bash
code yongdon-moa
```

권장 확장:

- **EditorConfig for VS Code** — `.editorconfig` 적용
- **Live Server** — 또는 그냥 `npm run dev` 사용

`npm run dev` / `npm test` 는 터미널에서 그대로 쓰면 됩니다.
디버깅은 **Run and Debug → Chrome** 구성에서 URL을 `http://localhost:8123` 으로 지정하면 됩니다.

---

## 테스트 준비 (최초 1회)

E2E 테스트는 Playwright를 씁니다.

```bash
npm install          # playwright 설치
npm run test:install # 테스트용 크로미움 다운로드
npm test
```

테스트는 개발 서버를 알아서 띄웠다가 끝나면 내리므로, 따로 실행해 둘 필요가 없습니다.
스크린샷은 `tools/shots/` 에 저장됩니다 (git에는 올라가지 않습니다).

---

## 자주 만지게 될 파일

| 하고 싶은 것 | 파일 |
| --- | --- |
| 화면 구조·문구 바꾸기 | `public/index.html` |
| 계산 로직·데이터 저장 | `public/app.js` |
| 색상·여백·디자인 | `public/styles.css` (상단 `:root` 변수) |
| 앱 이름·아이콘 | `public/manifest.json` |
| 오프라인 캐시 | `public/service-worker.js` (수정 시 `CACHE_NAME` 버전 올리기) |
| DB 스키마 | `db/supabase-setup.sql` |

`public/app.js` 는 섹션별로 주석이 달려 있습니다.
IDE의 **구조 보기**(IntelliJ: `Alt+7`, VS Code: 아웃라인 패널)로 함수 목록을 보면 찾기 쉽습니다.
