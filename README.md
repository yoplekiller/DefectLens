# DefectLens

QA 결함 증적 편집 도구 — 스크린샷을 **붙여넣고, 표시하고, 바로 복사해서** 티켓에 붙입니다.
원본은 절대 바꾸지 않고, 외부로 아무것도 보내지 않습니다.

> **현재 상태 (2026-12-09): Phase 1 이미지 편집 완료 + Phase 2 AI 결함 분석 진행 중**
> 첫 화면은 **프로젝트 분석**입니다. 프로젝트마다 피그마·기획서(Confluence, 여러 개) 링크를 저장해 두고, 캡쳐만 넣으면 비슷한 시안 화면을 추천한 뒤 시안·기획서와 다른 곳을 표시합니다. AI 제공자는 Gemini·Anthropic을 연결했고(기본 none, 외부 전송 기본 꺼짐), 실제 호출로 확인한 것은 AI는 Gemini, 링크 연결은 Confluence·피그마입니다(Anthropic은 미확인). 모바일 증적 수집·동영상 편집·증적 보관함은 **아직 없습니다**('준비 중' 표시). 버튼별 동작은 **[동작 설명](docs/HOW_IT_WORKS.md)**, 계획은 [ROADMAP](docs/ROADMAP.md).
> 12-09 실측(Gemini, Claude 채점, 각 3회): 결함 5개 넣은 합성 캡쳐에서 시안+기획서 규칙 비교로 ⑤ 화면 2/5 → 5/5, 정상 화면 오탐 0. 실제 앱 캡쳐 3장에서는 지적 45건 중 34건이 시안과 실제 앱이 원래 다른 부분, 오탐 3건 — [실측 기록](docs/changes/2026-12-09-real-app-captures.md), [프롬프트 변경](docs/changes/2026-12-09-design-prompt-spec-rules.md).
- AI 분석 비용(1회 약 $0.0063, 유료 등급 단가 기준): [docs/COST.md](docs/COST.md)

![편집 화면](docs/images/editor-light.png)
<sub>스크린샷의 이미지는 테스트용 합성 이미지입니다.</sub>

## 왜 만들었나
결함 하나를 티켓에 올릴 때마다 반복되는 일:

| 기존 방식 | DefectLens (Phase 1) |
|---|---|
| 스크린샷 → 그림판/편집툴 열기 → 붙여넣기 | 앱에 `Ctrl+V` |
| 박스·화살표 그리고 번호는 손으로 씀 | 번호 배지 자동 증가, 단축키로 도구 전환 |
| 설명 글자가 화면 UI를 가림 | 번호별 설명을 **이미지 아래 설명 영역**에 자동 배치 |
| 파일명 수동 정리 | 티켓 번호 기반 파일명 자동 생성 (`PROJ-123_20261205_153000.png`) |
| 저장 → 탐색기에서 Jira로 끌어오기 | `Ctrl+C`로 이미지 자체를 복사 → Jira에 바로 붙여넣기 |
| 실수로 원본 덮어쓰기 | 원본은 읽기만 함. "로컬 보관" 시 원본 바이트 동일성을 SHA-256으로 검증 |

**실제 업무 시간 절감 효과는 아직 측정하지 않았습니다.** 측정 방법은 [TEST_PLAN §6](docs/TEST_PLAN.md#6-실무-효과-측정-계획-요구사항-17--측정-전)에 있고, 측정 후에만 여기에 수치를 적습니다.

## 기능 (Phase 1)
- **열기**: `Ctrl+V` 붙여넣기 / 드래그 앤 드롭 / 파일 선택(`Ctrl+O`), 여러 장. PNG·JPEG·WebP·GIF (확장자가 아니라 파일 내용으로 판별)
- **표시 도구**: 사각형 `R` · 원형 `E` · 화살표 `A` · 텍스트 `T` · 번호 `N` · 형광펜 `H` · 불투명 마스킹 `K` · 모자이크 `M` · 선택 `V`
- **편집**: 이동·크기 조절, 숫자 좌표(X/Y/W/H) 입력, 방향키 1px(Shift 10px) 이동, 색·선 두께·글자 크기, 맨 앞/뒤, `Del` 삭제, 전체 삭제
- **Undo/Redo**: `Ctrl+Z` / `Ctrl+Y` (이미지별 독립, 연속 타이핑은 한 단계)
- **보기**: 휠 확대/축소, `0` 화면 맞춤, `1` 100%, `Space`+드래그 이동, `B` 원본↔편집 결과 비교
- **내보내기**: PNG/JPEG 저장(`Ctrl+S`, 화면 배율과 무관하게 **원본 해상도**), 클립보드 이미지 복사(`Ctrl+C`), 하단 설명 영역 on/off, 설명 목록 텍스트 복사(티켓 본문용)
- **로컬 보관**: 원본 + 편집본 + `annotations.json`(다시 편집 가능한 표시 데이터) + `meta.json`(SHA-256, 크기, 티켓). 단말/OS 정보는 Phase 1에서 알 수 없으므로 `null`(추측하지 않음)
- 다크/라이트 모드, 좌우 패널 크기 조절

## 실행 방법 (Windows)
필요: Python 3.11+, Node.js 20+

```powershell
cd C:\Users\<you>\OneDrive\Desktop\DefectLens
powershell -ExecutionPolicy Bypass -File scripts\setup.ps1   # 최초 1회: venv, npm ci, 빌드, pre-commit 훅
powershell -ExecutionPolicy Bypass -File scripts\start.ps1   # 실행 → http://127.0.0.1:8765 자동으로 열림
```

수동 실행:
```powershell
cd backend
python -m venv .venv; .\.venv\Scripts\python -m pip install -r requirements-dev.txt
cd ..\frontend; npm ci; npm run build
cd ..\backend; .\.venv\Scripts\python -m defectlens          # http://127.0.0.1:8765
```
개발 모드(핫 리로드): `scripts\dev.ps1` → http://127.0.0.1:5173

백엔드 없이도 됩니다: `cd frontend; npm run dev`만 실행하면 편집·복사·다운로드 저장은 모두 동작하고 "로컬 보관" 버튼만 비활성화됩니다. **AI API Key는 필요 없습니다.**

| 환경변수 | 기본값 | 설명 |
|---|---|---|
| `DEFECTLENS_PORT` | 8765 | 백엔드 포트 (항상 127.0.0.1) |
| `DEFECTLENS_DATA_DIR` | `%LOCALAPPDATA%\DefectLens\data` | 로컬 보관 위치. **OneDrive 동기화 폴더나 저장소 안으로 지정하지 마세요** |
| `DEFECTLENS_MAX_UPLOAD_MB` | 50 | 업로드 한도 |

## 아키텍처
```
Browser (React+TS+Konva)  ──/api (127.0.0.1, 커스텀 헤더 필수)──▶  FastAPI (Pillow)
 편집·렌더링·복사는 전부 브라우저 안                                 형식 검증·비파괴 보관
```
표시 객체는 원본 이미지 픽셀 좌표로 원본과 **분리 저장**되고, 내보낼 때만 합성됩니다. 자세한 내용·기술 선택 이유·위험 요소는 [ARCHITECTURE](docs/ARCHITECTURE.md).

| 기술 | 선택 이유 (요약) |
|---|---|
| Konva (vs Fabric.js) | 노드=표시 객체 1:1, Transformer, React 선언형 상태와 충돌 없음 |
| FastAPI + Pillow | 이후 ADB·FFmpeg·AI SDK 연동이 Python 쪽이 자연스러움, 서버측 이중 검증 |
| SQLite·WebSocket 미도입 | Phase 1에 필요 없음 → Phase 3·4에서 도입 |
| 데스크톱 패키징 보류 | 로컬 웹앱으로 시작, Phase 5에서 Tauri/Electron 결정 |

## 보안
127.0.0.1 전용 · 외부 네트워크 호출 0건(E2E로 검증) · 업로드 매직바이트 검증 · 경로 조작 차단 · 원본 덮어쓰기 금지 + SHA-256 · 증적/API Key 커밋 차단(pre-commit + CI). 상세: [SECURITY](SECURITY.md)

## 테스트 결과 (2026-12-05, 로컬 Windows 11 / Chromium)
| 스위트 | 결과 |
|---|---|
| Backend pytest | **163 passed** |
| Frontend Vitest | **110 passed** |
| E2E Playwright | **23 passed** (전체 × 3회 69/69, E2E-17~19 × 3회 9/9, 반복 실행: E2E-11 추가 전 10개 × 3회 30/30, E2E-01·12 × 3회 6/6) |
| TypeScript 타입 검사 | 0 errors |
| 저장소 위생 검사 | passed |

GitHub Actions CI는 2026-12-08부터 돌고 있습니다(push로 자동 실행되지 않아 수동 실행 중, 원인 미확인). 아래 표는 12-05 로컬 결과이며 최신 수치는 [HANDOFF](docs/HANDOFF.md)에 있습니다. 테스트케이스와 미검증 항목은 [TEST_PLAN](docs/TEST_PLAN.md).

## 알려진 제한사항
- 이미지 자르기 미구현 (Phase 2 초반).
- 자동 테스트는 Chromium만. Edge/Firefox 미확인.
- 텍스트 객체는 자동 줄바꿈 없음(Enter로 줄바꿈).
- 모자이크 강도 고정 — 민감정보는 불투명 마스킹 권장.
- 작업공간은 메모리에만 있음: 새로고침하면 열린 이미지가 사라집니다(저장/로컬 보관한 파일은 남음).
- "로컬 보관"한 annotations.json을 다시 불러오는 기능은 아직 없음(Phase 4 보관함).
- 영어 UI 미제공(문자열 일부만 i18n 분리).

## 사용자 수동 검증 항목 (아직 사람이 확인하지 않음)
1. 실제 업무 스크린샷(고해상도 AOS/iOS)을 `Ctrl+V`로 열었을 때 속도·선명도
2. `Ctrl+C` 후 **실제 Jira** 본문/댓글에 붙여넣기 → 이미지로 첨부되는지
3. 변형 핸들로 박스 크기 조절, 화살표 끝점 드래그 조작감
4. 다크 모드 가독성, 작은 노트북 화면(1366×768)에서 레이아웃
5. 모자이크로 가린 글자가 실제로 읽히지 않는지
6. "로컬 보관" 폴더(`%LOCALAPPDATA%\DefectLens\data\exports`)의 파일 확인
7. 실제 Jira 티켓 본문(팀 템플릿)을 "AI 결함 분석" 화면에 붙여넣고 "본문에서 칸 채우기" → 칸이 맞게 나뉘는지
8. 위 항목 중 확인한 것은 [AI_USAGE](docs/AI_USAGE.md)의 "개발자 검토·수동 검증" 칸에 기록

## 향후 계획
Phase 2 AI 결함 분석 → 3 Evidence Bridge(QR/ADB) → 4 동영상·증적 보관함 → 5 프리셋·Jira·패키징. [ROADMAP](docs/ROADMAP.md)

## 문서
[동작 설명](docs/HOW_IT_WORKS.md) · [구현 작업 내용](docs/IMPLEMENTATION.md) · [인수인계](docs/HANDOFF.md) · [PRD](docs/PRD.md) · [ARCHITECTURE](docs/ARCHITECTURE.md) · [ROADMAP](docs/ROADMAP.md) · [TEST_PLAN](docs/TEST_PLAN.md) · [SECURITY](SECURITY.md) · [AI_USAGE](docs/AI_USAGE.md) · [CHANGELOG](CHANGELOG.md) · [CONTRIBUTING](CONTRIBUTING.md) · [CLAUDE.md](CLAUDE.md)
