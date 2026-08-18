# 🐷 티끌모아

아낀 만큼 모이는 저축 앱. 하루 식비 예산과 실제 지출의 **차액**이 그대로 목표 저축액이 됩니다.

하루 예산이 20,000원인데 오늘 15,000원만 썼다면 **+5,000원**, 25,000원을 썼다면 **−5,000원**.
식비 말고도 "택시 대신 버스를 타서 8,500원 아꼈다" 같은 절약을 직접 기록해서 더 얹을 수 있어요.

설치형 PWA라 안드로이드 홈 화면에 아이콘을 만들어 앱처럼 쓸 수 있고, 오프라인에서도 동작합니다.

<p align="center">
  <img src="docs/screenshots/onboarding.png" width="190" alt="예산 설정">
  <img src="docs/screenshots/home.png" width="190" alt="홈 화면">
  <img src="docs/screenshots/food-entry.png" width="190" alt="식비 입력">
  <img src="docs/screenshots/celebrate.png" width="190" alt="목표 달성">
</p>

---

## 주요 기능

| 기능 | 설명 |
| --- | --- |
| 목표 관리 | 사진·이름·가격으로 목표를 등록. 여러 개 등록하되 **모으는 목표는 항상 1개** |
| 식비 절약 | 하루 예산 대비 차액을 자동 계산해 활성 목표에 적립. 같은 날 재입력 시 덮어쓰기 |
| 추가 절약 | "원래 쓸 예정이던 금액 − 실제 쓴 금액"을 직접 기록 |
| 목표 전환 | 언제든 다른 목표로 교체. **이전 목표에 모은 돈은 그대로 보존** |
| 달성 축하 | 목표 금액 도달 시 축하 화면 → 다음 목표 선택 또는 새로 등록 |
| 기록 캘린더 | 월별 달력에 절약(초록)·초과(빨강)·미입력(회색) 표시, 지난 날짜도 소급 입력 가능 |
| 알림 | 정해둔 시간까지 입력하지 않으면 알려주기 |

## 설계 원칙

**활성 목표는 하나.** 하루 절약 금액은 한 번만 입력하므로, 여러 목표에 나눠 담으면 계산이 모호해집니다. 그래서 적립은 항상 활성 목표 하나로만 들어가고, 나머지는 대기 상태로 둡니다.

**하루 평균 식비는 필수.** 이 값이 없으면 절약 금액을 계산할 수 없습니다. 앱을 처음 열면 예산 입력 화면이 먼저 뜨고, 예산이 없는 상태에서는 절약 입력 화면으로 들어갈 수 없습니다.

**데이터는 기기에 귀속.** 서버도, 계정도, 로그인도 없습니다. 모든 기록은 브라우저의 IndexedDB에만 저장되고 어디에도 전송되지 않습니다. 그만큼 앱 데이터를 지우거나 기기를 바꾸면 기록도 사라집니다.

**의존성 0.** 빌드 도구도, 프레임워크도, 외부 CDN도, 네트워크 호출도 없습니다. `public/` 폴더를 정적 서버에 올리면 그게 전부입니다.

## 저장소 구조

```
public/                 배포되는 앱 본체 (이 폴더가 사이트 루트)
  index.html            모든 화면의 마크업
  app.js                상태 관리 · IndexedDB · 화면 렌더링
  styles.css            디자인 시스템
  manifest.json         PWA 매니페스트
  service-worker.js     오프라인 캐시
  icons/                앱 아이콘 192 / 512
docs/
  IDE.md                IDE 세팅 및 디버깅
  PUSH.md               GitHub 저장소 생성과 push
tools/
  dev-server.js         의존성 없는 로컬 개발 서버
  test_walkthrough.js   Playwright 전체 플로우 테스트
.run/                   JetBrains 공유 실행 구성
.github/workflows/
  deploy.yml            main push 시 GitHub Pages 자동 배포
CLAUDE.md               AI 에이전트용 프로젝트 컨텍스트
```

## 로컬에서 실행

```bash
npm run dev     # http://localhost:8123
```

의존성 없는 Node 기반 정적 서버라 `npm install` 없이 바로 실행됩니다.
`localhost`는 보안 컨텍스트로 취급되므로 서비스 워커와 PWA 기능이 그대로 동작합니다.

IDE(WebStorm·IntelliJ·VS Code)에서 작업하는 방법은 [docs/IDE.md](docs/IDE.md)에 정리해 뒀습니다.
JetBrains용 실행 구성(`Dev Server`, `E2E Test`)이 저장소에 포함되어 있어 프로젝트를 열면 바로 ▶︎ 버튼으로 실행할 수 있습니다.

## 배포

`main` 브랜치에 push하면 GitHub Actions가 `public/` 폴더를 GitHub Pages로 배포합니다.

최초 1회만 설정이 필요합니다: **Settings → Pages → Build and deployment → Source** 를 **GitHub Actions** 로 변경.

아직 GitHub에 올리기 전이라면 [docs/PUSH.md](docs/PUSH.md)에 저장소 생성부터 push까지 단계별로 적어뒀습니다.

배포 후 주소는 `https://eogus0512.github.io/tikkeul-moa/` 입니다. 안드로이드 Chrome에서 이 주소를 열고 메뉴(⋮) → **앱 설치**를 누르면 홈 화면에 추가됩니다.

## 테스트

```bash
npm install          # 최초 1회
npm run test:install # 테스트용 크로미움 다운로드, 최초 1회
npm test
```

예산 입력 게이트부터 목표 등록, 활성 목표 전환, 달성 축하, 새로고침 후 데이터 유지까지 33개 항목을 스크린샷과 함께 검증합니다.
개발 서버는 테스트가 알아서 띄웠다가 내리고, 검증 실패나 콘솔 에러가 있으면 종료 코드 1로 실패합니다.

## 만든 사람

윤대현 · 문의 010-9564-3580

## 라이선스

MIT
