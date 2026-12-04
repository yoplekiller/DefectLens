# CLAUDE.md — DefectLens 작업 규칙

## 프로젝트
QA 결함 증적 편집 도구. 로컬 전용(127.0.0.1). Phase 1(이미지 편집) 완료, 다음은 Phase 2(AI 결함 분석). 현황은 `docs/ROADMAP.md`.

## 세션 시작
먼저 `docs/HANDOFF.md`를 읽고 그 문서의 '시작할 때 5분 체크'와 '다음 작업'부터 진행한다. 세션 끝에 HANDOFF 상단을 갱신한다.

## 구조
- `backend/defectlens/` FastAPI. `core/`(설정) `security/`(파일·요청 검증) `export/`(비파괴 보관) `api/`(health)
- `frontend/src/modules/` 기능 모듈. `annotation-editor/`(모델·히스토리·좌표·캔버스) `export/` `image-input/`
- `frontend/src/core/modules.ts` = 모듈 상태(ready/partial/planned)의 단일 출처. 기능을 추가하면 여기 상태도 바꾼다.

## 명령
```powershell
cd backend;  .\.venv\Scripts\python -m pytest
cd frontend; npm run typecheck; npx vitest run; npx playwright test
powershell -File scripts\test.ps1     # 전부 + 저장소 위생 검사
```
타입 검사는 `tsc -p tsconfig.json --noEmit` (프로젝트 참조 없음, 검사 파일 수가 0이 아닌지 `--listFilesOnly`로 확인할 것).

## 반드시 지킬 것
- 원본 이미지/영상은 읽기만 한다. 편집 상태는 `Annotation[]`로만 표현한다.
- 미구현 기능을 동작하는 것처럼 보이게 하지 않는다(가짜 데이터, 동작 안 하는 버튼 금지). `modules.ts`의 `planned`로 표시.
- 실행하지 않은 테스트/측정하지 않은 수치를 문서에 쓰지 않는다. 테스트 결과는 실행 날짜와 함께.
- 외부 네트워크 호출 추가 시: 기본 비활성 + 사용자 명시 동의 + E2E-09(외부 요청 0건) 유지 방법 문서화.
- API Key는 환경변수/OS 자격 증명 저장소에서 백엔드만 읽는다. 프론트엔드·로그·파일에 남기지 않는다.
- 실제 증적 이미지를 저장소에 넣지 않는다. 테스트 이미지는 `scripts/make_e2e_fixtures.py`로 합성.
- 업로드되는 모든 파일은 `security/files.py`의 `verify_image`(또는 이후 동등한 검증)를 통과시킨다. 사용자 문자열은 `safe_component` 후에만 경로에 쓴다.
- AutoTC, CommerceQAToolkit 등 다른 프로젝트 파일을 수정하지 않는다.
- 변경마다 `docs/changes/YYYY-MM-DD-<주제>.md`에 무엇을/왜/어떻게 검증했는지 기록하고 `CHANGELOG.md`, `docs/AI_USAGE.md`를 갱신한다.

## 좌표 규칙
`Annotation`은 원본 이미지 픽셀 좌표. AI 교환은 0~1 정규화(`geometry.toNormalized/fromNormalized`). 화면 좌표 변환은 Konva Stage가 담당하며 그리기 좌표는 이미지 경계로 clamp한다.
