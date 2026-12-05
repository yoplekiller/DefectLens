# ARCHITECTURE

> 기준: v0.1.0 (Phase 1). 구현된 것과 계획된 것을 구분해 표기합니다. **[구현]** / **[계획]**

## 1. 전체 구조

```
┌──────────────────────────── Browser (127.0.0.1) ─────────────────────────────┐
│ React + TS + Tailwind                                                       │
│  ├─ core/            api client, module registry(상태 표시의 단일 출처), theme│
│  ├─ i18n/            t() + ko 사전 (en 추가 지점)                             │
│  ├─ modules/                                                                 │
│  │   ├─ image-input/       [구현] 붙여넣기·드롭·파일, 매직바이트 검증, SHA-256 │
│  │   ├─ annotation-editor/ [구현] 모델·히스토리(undo/redo)·좌표·Konva 캔버스  │
│  │   ├─ export/            [구현] 원본 해상도 렌더·하단 설명영역·파일명·클립보드│
│  │   └─ (issue-parser, defect-analyzer …)  [계획]                            │
│  └─ pages/           Home / ImageEditor / Planned(준비 중) / Settings          │
└───────────────┬──────────────────────────────────────────────────────────────┘
                │  /api/*  (same-origin, X-DefectLens-Client 헤더 필수)
┌───────────────▼──────────── FastAPI (127.0.0.1:8765) ────────────────────────┐
│  core/config        환경변수 설정, 안전한 기본값                              │
│  security/          파일 형식 검증·안전 파일명·경로 이탈 차단·요청 가드        │
│  export/            [구현] 원본+편집본+annotations+meta 비파괴 저장           │
│  api/system         [구현] /api/health                                        │
│  (ai_provider, evidence_bridge, android_adapter, video_editor, evidence_manager) [계획]│
│  StaticFiles        빌드된 프론트엔드 서빙 (단일 명령 실행)                    │
└──────────────────────────────────────────────────────────────────────────────┘
        저장 위치: %LOCALAPPDATA%\DefectLens\data  (저장소·OneDrive 밖)
```

**핵심 설계 결정: 이미지 편집은 전부 브라우저에서 처리합니다.** 백엔드가 꺼져 있어도 붙여넣기·편집·복사·다운로드 저장이 동작합니다(E2E-02~05로 검증). 백엔드는 "로컬 보관"과, 이후 Phase의 ADB/FFmpeg/AI 호출처럼 브라우저가 할 수 없는 일을 맡습니다.

## 2. 데이터 모델

### Annotation (표시 객체) — `frontend/src/modules/annotation-editor/model.ts`

| 필드 | 설명 |
|---|---|
| `id` | 고유 ID |
| `kind` | rect / ellipse / arrow / text / number / highlight / mask / mosaic |
| `x, y, width, height` | **원본 이미지 픽셀 좌표**. 확대/축소와 무관. arrow는 (x,y)=꼬리, (x+w,y+h)=머리 |
| `color, strokeWidth, fontSize` | 스타일 (이미지 픽셀 단위) |
| `text` | text 종류는 이미지에 표시할 글자, 그 외는 **결함 설명**(하단 설명영역·텍스트 복사용) |
| `number` | 번호 배지 숫자 |
| `source` | `manual` / `ai` — AI 결과도 같은 모델로 들어와 동일하게 편집됨 |

- 원본 이미지(`ImageDoc.blob`)는 읽기 전용으로만 쓰입니다. 편집 상태는 `Annotation[]`뿐이며, 픽셀 합성은 내보낼 때만 일어납니다.
- AI 교환 형식(0~1 정규화 좌표)은 `geometry.toNormalized / fromNormalized`로 변환합니다(단위 테스트 있음). 내부 저장을 픽셀로 한 이유: 편집 UI의 숫자 입력(X/Y/W/H)과 좌표 정확도 테스트가 직관적이고, 정규화 ↔ 픽셀 변환은 이미지 크기를 아는 한 손실이 없습니다.

### History — `history.ts`
`{past, present, future}` 스냅샷 방식. 같은 필드 연속 입력(타이핑, 방향키 이동)은 `mergeKey`로 1단계로 합칩니다. 최대 100단계. 이미지별로 독립(`workspace.ts`).

## 3. 좌표계

```
screen = image * scale + offset      (Konva Stage의 scale/position)
image  = (screen - offset) / scale   (stage.getRelativePointerPosition)
```
- 그리기 좌표는 이미지 경계로 clamp (E2E-11 회귀 테스트).
- 내보내기는 Stage 변환을 1회 동기적으로 scale=1, offset=0으로 바꿔 원본 해상도로 렌더한 뒤 즉시 복원합니다 → 화면 확대 상태와 무관하게 결과 해상도 = 원본 해상도(E2E-04).

## 4. 기술 선택

| 영역 | 선택 | 이유 | 대안 / 보류 이유 |
|---|---|---|---|
| UI | React 19 + TypeScript | 요구사항 지정, 생태계 | — |
| 스타일 | Tailwind v4 | 다크모드·밀도 높은 툴 UI를 빠르게 | CSS Modules |
| 캔버스 | **Konva + react-konva** | 객체(노드) 모델이 표시 객체와 1:1, Transformer로 선택/크기조절, 노드 단위 hit 검사, React 선언형과 궁합 | Fabric.js: 기능은 비슷하나 명령형 API라 React 상태(undo/redo)와 이중 상태가 생기기 쉬움 |
| 백엔드 | FastAPI + Pillow | 향후 ADB·FFmpeg·AI SDK 호출이 Python이 편함, 파일 검증을 서버에서 한 번 더 | Node 백엔드: 단일 언어 장점이 있으나 Pillow/FFmpeg 래핑·AI SDK 측면에서 Python 우위 |
| 상태관리 | useReducer (순수 리듀서) | 테스트 쉬움, 의존성 0 | Zustand: Phase 2 이후 상태가 커지면 재검토 |
| DB | **Phase 1에서 미사용** | 보관 데이터가 폴더+meta.json으로 충분 | SQLite는 Phase 4 증적 보관함(검색·필터)에서 도입 |
| WebSocket | **미사용** | Phase 1에 실시간 통신 없음 | Phase 3 QR 업로드 진행률/ADB 이벤트에서 도입 |
| 데스크톱 | **Phase 5에서 결정** | 지금은 로컬 웹앱(127.0.0.1) | Tauri: 용량 작음, Python 백엔드는 sidecar(PyInstaller) 필요 / Electron: Python 프로세스 관리·클립보드 쉬움, 용량 큼 |
| 테스트 | pytest / Vitest / Playwright | 요구사항 지정 | — |

불필요한 의존성을 피하기 위해 런타임 의존성은 프론트 4개(react, react-dom, konva, react-konva), 백엔드 4개(fastapi, uvicorn, python-multipart, pillow)입니다.

## 5. 모듈 경계와 인터페이스 (현재 + 계획)

| 모듈 (요구사항 §14) | 위치 | 상태 | 공개 인터페이스 |
|---|---|---|---|
| core | `frontend/src/core`, `backend/defectlens/core` | 구현 | `Settings.from_env()`, `fetchHealth()`, `MODULES` |
| annotation-editor | `frontend/src/modules/annotation-editor` | 구현 | `Annotation`, `historyReducer`, `workspaceReducer`, `<EditorCanvas>` |
| export | `frontend/src/modules/export`, `backend/defectlens/export` | 구현 | `exportCanvas()`, `buildEvidenceFilename()`, `POST /api/exports` |
| security | `backend/defectlens/security` | 구현(파일·요청) | `verify_image()`, `safe_component()`, `safe_join()`, `ClientHeaderGuard` |
| issue-parser | — | 계획(P2) | `parseTicket(text) -> {title, steps[], expected, actual, unparsed}` 순수 함수 |
| ai-eval | `backend/defectlens/eval/` | 완료(P2) | 합성 데이터셋·IoU 채점·CLI 보고서 (실측은 실제 제공자 연결 후) |
| ai-provider | `backend/defectlens/ai/provider.py`, `prompt.py`, `gate.py`(전송 관문), `router.py`(`/api/ai/*`) | 일부(P2): 인터페이스·`none`·프롬프트 ✅, 실제 제공자 계획 | `Provider.analyze(images, issue) -> AnalysisResult` (OpenAI/Anthropic/Gemini/로컬/없음) |
| crop | `frontend/src/modules/annotation-editor/crop.ts`, `workspace.ts`(crops) | 완료 | 비파괴 자르기: 출력 영역만 기억, 저장·보관·AI 전송에 적용 |
| compare | `frontend/src/modules/compare/` | 완료(P2) | 정상·결함 화면 픽셀 비교 → 변경 영역 박스(source=diff), AI·네트워크 없음 |
| defect-analyzer | `backend/defectlens/ai/schema.py`, `frontend/src/modules/ai-analysis/` | 일부(P2) | AI 응답 스키마 검증 ✅ → `Annotation[]`(source=ai) 변환 ✅, 전송 확인 화면 ✅ |
| evidence-bridge / android-adapter / ios-adapter | — | 계획(P3) | QR 세션, ADB 래퍼 |
| video-editor | — | 계획(P4) | FFmpeg 래퍼 |
| evidence-manager | — | 계획(P4) | SQLite 인덱스 + 현재 exports 폴더 형식 재사용 |
| integrations | — | 계획(P5) | Jira (사용자 승인 후에만 등록) |

모듈 간 의존 방향: `pages → modules → core`. `modules` 끼리는 `annotation-editor/model` 타입만 공유합니다. AutoTC·CommerceQAToolkit에 대한 의존은 없습니다(향후 `integrations`에서 선택 연동).

## 6. 기술적 제약 및 위험 요소

| # | 위험 / 제약 | 영향 | 대응 |
|---|---|---|---|
| R1 | 저장소가 **OneDrive 바탕화면**에 있음 → 증적을 저장소 안에 두면 자동 클라우드 업로드 | 보안 요구 위반 | 기본 보관 위치를 `%LOCALAPPDATA%\DefectLens\data`로, `.gitignore`·hygiene 검사로 2중 차단 |
| R2 | 클립보드 이미지 쓰기는 보안 컨텍스트(localhost/https) + 사용자 동작 필요 | 복사 실패 가능 | 127.0.0.1 바인딩, 버튼/단축키에서만 호출, 실패 시 명확한 오류 |
| R3 | 다른 웹사이트가 로컬 API(127.0.0.1)에 폼 POST 가능 (CSRF 유사) / DNS rebinding | 원치 않는 파일 기록 | 커스텀 헤더 필수(→ 프리플라이트 → CORS 미허용으로 차단), TrustedHost 검사 (pytest로 검증) |
| R4 | AI 좌표 부정확 / 환각 | 잘못된 증적 | (P2) 스키마·범위 검증, `uncertain/not_visible` 허용, 결과는 항상 사람이 수정 가능한 초안 |
| R5 | iOS는 백그라운드 수집·원격 녹화 불가 | 기능 비대칭 | QR 웹 업로드/단축어로 한정, AOS와 동일 기능을 약속하지 않음 |
| R6 | 사내망에서 LAN 포트 차단 / 보안 정책 | QR 전송 불가 | LAN 기능은 명시적 활성화, 실패 시 USB(ADB)·파일 선택 대안 |
| R7 | 대용량 화면 녹화 업로드 | 메모리·시간 | (P3) 청크 업로드 + 크기 제한 + 재시도 |
| R8 | 모자이크가 약하면 원문 추정 가능 | 개인정보 노출 | 블록 크기 = 이미지 폭/60(최소 8px), 원본 픽셀이 아닌 축소본 확대 결과만 표시. (P5) 마스킹 검증 고도화 |
| R9 | 매우 큰 이미지(8K 등) 렌더 성능 | UI 지연 | Pillow 픽셀 상한(60MP), 프론트 50MB 제한. 성능 측정은 미실시 |
| R10 | Konva 번들 크기(~600KB) | 로컬 앱이라 영향 작음 | 코드 분할은 필요 시 |

## 7. 보안 경계 요약
`SECURITY.md` 참고. 요약: 127.0.0.1 전용, 외부 AI 기능 없음(기본값 꺼짐 예정), 업로드 형식은 매직바이트+디코드로 검증, 파일명/티켓은 경로 성분으로 쓰기 전 정제, 원본은 `xb`(덮어쓰기 금지) 모드로 기록 후 읽기 전용 설정 + SHA-256 재검증.
