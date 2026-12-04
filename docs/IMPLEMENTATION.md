# 구현 작업 내용 — Phase 1 (v0.1.0, 2026-12-05)

이 문서는 Phase 1에서 **실제로 구현한 것**을 기능 → 코드 위치 → 동작 방식 → 검증 순서로 정리합니다.
요구사항·범위는 [PRD](PRD.md), 설계 근거는 [ARCHITECTURE](ARCHITECTURE.md), 작업 경과는 [changes/2026-12-05-phase1-mvp.md](changes/2026-12-05-phase1-mvp.md)에 있습니다.

## 1. 구현 범위 요약

| 영역 | 구현 | 미구현(이월) |
|---|---|---|
| 이미지 입력 | 붙여넣기·드롭·파일 선택, 여러 장, 형식 검증, SHA-256 | — |
| 표시 편집 | 도구 8종, 선택·이동·크기·숫자 좌표·삭제·순서, Undo/Redo, 원본 비교, 줌·이동 | 이미지 자르기 |
| 내보내기 | PNG/JPEG 저장, 클립보드 이미지 복사, 하단 설명 영역, 설명 텍스트 복사, 티켓 파일명 | — |
| 로컬 보관 | 원본+편집본+annotations+meta 저장, 무결성 검증 | 보관함 화면·재불러오기(Phase 4) |
| 앱 셸 | 사이드바, 홈, 설정, 준비 중 화면, 다크/라이트, 패널 크기 조절 | 영어 UI |
| 보안 | 로컬 바인딩, Host·헤더 가드, 업로드 검증, 경로 조작 차단, 커밋 방지 검사 | AI 전송 통제(Phase 2) |

## 2. 기능별 구현 상세

### 2.1 이미지 입력 — `frontend/src/modules/image-input/`
| 파일 | 역할 |
|---|---|
| `validate.ts` | 매직바이트로 PNG/JPEG/WebP/GIF 판별, 0바이트·50MB 초과 거부, 사용자용 오류 문구 |
| `loadImage.ts` | `Blob` → `ImageDoc`(원본 blob, objectURL, 디코드된 `<img>`, 크기, SHA-256). 붙여넣기/드롭 `DataTransfer`에서 파일 추출 |

- 전역 `paste` 리스너(`ImageEditorPage.tsx`)가 클립보드 이미지만 골라 엽니다. 텍스트 입력 중의 일반 붙여넣기는 방해하지 않습니다.
- 원본 `blob`은 이후 어디서도 수정되지 않습니다. 화면 표시는 objectURL, 내보내기는 별도 캔버스에 합성합니다.
- SHA-256은 `crypto.subtle`(보안 컨텍스트 = 127.0.0.1)로 계산해 우측 "원본 정보"에 표시합니다.

### 2.2 표시 객체 모델 · 히스토리 — `frontend/src/modules/annotation-editor/`
| 파일 | 역할 |
|---|---|
| `model.ts` | `Annotation` 타입, 도구별 기본값(마스킹=검정, 형광펜=노랑), 번호 자동 증가, 이미지 폭 비례 기본 선 두께/글자 크기 |
| `history.ts` | 순수 리듀서: add/update/remove/clear/reorder/undo/redo. `mergeKey`로 연속 입력 1단계 병합, 100단계 제한, 변화 없는 update는 단계 미생성 |
| `workspace.ts` | 열린 이미지 목록 + 이미지별 독립 히스토리, 닫을 때 이웃 이미지 활성화 |
| `WorkspaceContext.tsx` | 작업공간을 라우팅 위에 두어 메뉴 이동 후에도 편집 상태 유지 |
| `geometry.ts` | 화면↔이미지 좌표, 화면 맞춤, 커서 기준 줌, 경계 clamp/clip, 0~1 정규화 변환 |
| `color.ts` | 배경색 대비 글자색(흰/검) 선택 |

좌표는 **원본 이미지 픽셀** 단위로 저장합니다. 화면 배율은 Konva Stage의 scale/position에만 존재하므로 확대해도 저장 좌표가 바뀌지 않습니다.

### 2.3 캔버스 — `EditorCanvas.tsx`
- 레이어 2개: ① 원본 이미지 ② 표시 객체 + 선택 Transformer. "원본 보기"는 ②를 숨기기만 합니다.
- 그리기: mousedown에서 이미지 좌표(clamp) 기록 → mousemove로 초안 갱신 → mouseup(창 밖 해제 포함)에서 최소 크기 확인 후 이미지 범위로 잘라 확정.
- 텍스트·번호는 클릭 한 번으로 생성. 텍스트는 생성 즉시 우측 입력창에 포커스.
- 선택 도구일 때만 객체가 드래그/선택 가능. 화살표는 Transformer 대신 양 끝점 핸들.
- 테두리만 있는 도형은 `hitStrokeWidth`를 화면 기준 12px로 넓혀 클릭하기 쉽게 했습니다.
- 모자이크: 이미지 전체를 한 번 축소→확대한 픽셀화 캔버스를 만들어 두고(`mosaic.ts`), 모자이크 영역은 그 캔버스의 같은 위치를 잘라 보여줍니다. 원본 픽셀은 건드리지 않고, 내보낸 이미지에는 픽셀화된 값만 들어갑니다.

### 2.4 편집 화면 — `frontend/src/pages/ImageEditorPage.tsx`, `SidePanels.tsx`
- 3단 구성: 좌(열기·티켓 번호·열린 이미지 목록) / 중앙(도구 막대·캔버스·하단 동작 막대·상태 줄) / 우(표시 객체 목록·속성·원본 정보). 좌우 폭은 드래그로 조절, 로컬 저장.
- 단축키: V R E A T N H K M(도구), Del, 방향키(Shift), Ctrl+Z/Y/C/S/O, B(원본 비교), +/−/0/1, Space+드래그, Esc. 입력창에 포커스가 있으면 단축키를 무시합니다.
- 알림은 팝업 없이 하단 상태 줄(`role=status` / 오류는 `role=alert`)에 표시합니다.

### 2.5 내보내기 — `frontend/src/modules/export/`
| 파일 | 역할 |
|---|---|
| `exportImage.ts` | Stage 변환을 잠시 1:1로 바꿔 원본 해상도로 렌더 후 즉시 복원. 선택 핸들은 숨기고, 원본 보기 중이어도 표시 레이어는 포함. 하단 설명 영역 합성, JPEG는 흰 배경. 다운로드·클립보드(`ClipboardItem image/png`)·텍스트 복사 |
| `legend.ts` | 설명이 있는 표시만 목록화(번호는 `1.`, 그 외 `•`), 공백/문자 단위 줄바꿈, 이미지 폭에 맞춘 높이 계산 |
| `filename.ts` | `[OS]_[단말]_[티켓]_[YYYYMMDD_HHMMSS].ext`. 모르는 항목은 생략(추측하지 않음), 경로·예약 문자 제거 |

### 2.6 로컬 보관 — `backend/defectlens/`
| 파일 | 역할 |
|---|---|
| `core/config.py` | 환경변수 설정. 기본값: 127.0.0.1:8765, 데이터 `%LOCALAPPDATA%\DefectLens\data`, 50MB, 외부 AI 꺼짐 |
| `security/files.py` | 매직바이트 + Pillow 디코드 검증, 60MP 상한, `safe_component`(파일명 정제), `safe_join`(데이터 폴더 이탈 차단), SHA-256 |
| `security/request_guard.py` | `/api/*` 상태 변경 요청에 `X-DefectLens-Client: web` 헤더 필수 |
| `export/service.py` | `exports/<시각>_<id>[_티켓]/` 에 `original.*`(덮어쓰기 금지 `xb` 모드 → 읽기 전용), `edited.*`, `annotations.json`, `meta.json` 기록 후 원본 해시 재검증 |
| `export/router.py` | `POST /api/exports` (크기 제한 읽기, meta 검증, 413/415/422 응답) |
| `api/system.py` | `GET /api/health` |
| `app.py`, `__main__.py` | TrustedHost + 헤더 가드, 빌드된 프론트엔드 정적 서빙 → `python -m defectlens` 한 번으로 실행 |

프론트는 응답의 `original_sha256`을 앱에서 계산한 값과 다시 비교해 "원본 SHA-256 일치"를 표시합니다.

### 2.7 앱 셸 — `frontend/src/App.tsx`, `pages/OtherPages.tsx`, `core/`
- `core/modules.ts`: 모듈 7개의 상태(사용 가능/일부 제공/준비 중)와 계획을 한 곳에서 정의 → 사이드바·홈·준비 중 화면이 모두 여기서 읽습니다.
- 백엔드 상태를 15초마다 확인해 사이드바 하단에 표시. 미연결이면 "로컬 보관"만 비활성화됩니다.
- `core/theme.ts`: 시스템/라이트/다크. `i18n/`: `t()` + 한국어 사전(도구·동작 라벨 분리 완료, 긴 안내문은 미분리).

### 2.8 개발 인프라
| 파일 | 역할 |
|---|---|
| `scripts/setup.ps1` · `start.ps1` · `dev.ps1` · `test.ps1` | 설치, 실행, 개발 서버, 전체 테스트 |
| `scripts/check_repo_hygiene.py` | 픽스처·문서 폴더 밖 이미지/영상, 비밀값 파일, API Key 패턴 커밋 차단 (pre-commit 훅 + CI) |
| `scripts/make_e2e_fixtures.py` | 합성 테스트 이미지 생성 |
| `.github/workflows/ci.yml` | Windows 러너에서 위생 검사 → pytest → 타입 검사 → Vitest → 빌드 → E2E (원격 미실행) |
| `.gitignore`, `.gitattributes` | 증적·비밀값 제외, 바이너리 픽스처 줄바꿈 변환 방지 |

## 3. 검증 결과 (2026-12-05, Windows 11 로컬)
| 항목 | 결과 |
|---|---|
| pytest | 44 passed |
| Vitest | 48 passed |
| Playwright E2E | 11 passed (+ 문서 스크린샷용 2개 opt-in skip) |
| 반복 실행 | E2E 10개 × 3회 = 30/30 (E2E-11 추가 전) |
| 타입 검사 | 0 errors (검사 파일 25개 확인) |
| 단일 명령 실행 스모크 | `/` 서빙, `/api/health` OK, 헤더 없는 POST 403 |
| pre-commit 훅 | 픽스처 밖 PNG 커밋 시도 → 차단 확인 |

테스트케이스별 내용은 [TEST_PLAN §3](TEST_PLAN.md).

## 4. 개발 중 발견·수정 사항
| 문제 | 발견 경로 | 조치 |
|---|---|---|
| 번호 배지·화살표를 이미지 밖에 생성 가능(저장 시 잘림) | 스크린샷 육안 점검 | 좌표 clamp + 배지 전체 경계 안 배치, 회귀 E2E-11 (수정 제거 시 실패 확인) |
| 사이드바 배지 줄바꿈, 버튼 색 전환 중 활성 도구 2개처럼 보임 | 스크린샷 | 배지 nowrap·폭 조정, transition 제거 |
| 줄바꿈 테스트 기대값 오류(정확히 최대폭인 줄) | Vitest 실패 | 테스트를 경계값 2케이스로 분리(코드 정상) |
| 프론트는 BMP 허용, 백엔드는 거부 | 코드 검토 | 프론트에서 BMP 제거 |
| 테스트 소스 내 개인키 헤더 문자열 | 위생 검사 | 문자열 분할 |
| Playwright 브라우저 미설치로 E2E 전체 실패 | 첫 실행 | `npx playwright install chromium` (setup.ps1에 포함) |

## 5. 사람이 아직 확인하지 않은 것
README의 "사용자 수동 검증 항목" 참고 (실제 Jira 붙여넣기, 고해상도 실기기 스크린샷, 핸들 조작감, 모자이크 판독 불가 여부, 작은 화면/다크 모드). 확인 결과는 [AI_USAGE](AI_USAGE.md)에 기록합니다.
