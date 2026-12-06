# 작업 인수인계 — 다음 세션 시작점

> 마지막 갱신: 2026-12-06 · main = a593190(Step 1~7 + 무시 영역·자르기 병합 완료) · 작업 브랜치 `feat/anthropic-provider`(main 미병합) · 원격 저장소 없음(push 안 함)

## 1. 지금 상태 한 줄
Step 8 **코드만** 완료: Anthropic 제공자(`backend/defectlens/ai/anthropic_provider.py`, 픽셀 좌표 요청 → 0~1 변환). 가짜 클라이언트로만 검증(pytest 180). **실제 API 호출·IoU 실측은 안 함 — 인증(`ant auth login` 또는 `ANTHROPIC_API_KEY`) + 결제 필요.** 실측 명령은 `docs/changes/2026-12-06-anthropic-provider.md` 맨 아래.

### 2026-12-06 추가: E2E 간헐 실패 수정 — 브랜치 `fix/e2e-flaky` f67984b (main에서 분기, **병합 결정 대기**)
- 5분 체크에서 test.ps1이 E2E-20 실패 → 원인: AI 패널이 상태 응답 뒤 그려지며 비교 미리보기를 밀어냄. E2E-14는 병렬 부하에서 전송 준비가 최대 약 7.3초(5초 한도 초과)
- 상세·측정값: `docs/changes/2026-12-06-e2e-flaky.md` (그 브랜치에 있음)
- **이 브랜치(feat/anthropic-provider)에는 아직 수정이 없음** → 병합 전엔 test.ps1이 가끔 실패할 수 있음. 병합 순서 추천: fix/e2e-flaky → main, 그다음 feat/anthropic-provider

### 다음 세션(2026-12-07) 여기서부터
1. 5분 체크(아래) — 브랜치 `feat/anthropic-provider`, 커밋 `ff3081e` 이후 변경 없는지, `test.ps1` ALL PASSED
2. 사용자 결정: `fix/e2e-flaky`, `feat/anthropic-provider` → main 병합 여부
3. 사용자 작업: `ant auth login`(또는 `ANTHROPIC_API_KEY`) + 결제 + Console 월 지출 한도
4. 인증 확인 후 Haiku 5.5로 평가 실측(명령: `docs/changes/2026-12-06-anthropic-provider.md` 맨 아래) → 보고서 토큰·비용 보고 Sonnet/Opus 비교 여부 결정
5. 실측 결과로 changes·AI_USAGE·README 수치 갱신(측정한 값만)

## 2. 시작할 때 5분 체크
```powershell
cd C:\Users\jmlim\OneDrive\Desktop\DefectLens
git status; git log --oneline -3; git branch           # feat/anthropic-provider 커밋 이후 변경 없는지
powershell -ExecutionPolicy Bypass -File scripts\test.ps1   # ALL PASSED 확인 (~1분)
powershell -ExecutionPolicy Bypass -File scripts\start.ps1  # 앱 실행 → http://127.0.0.1:8765
```
- venv(`backend\.venv`), `frontend\node_modules`, Playwright Chromium은 설치되어 있음. 없으면 `scripts\setup.ps1`.
- `feat/anthropic-provider` 병합 여부 결정 → 인증·결제 후 Haiku 5.5로 평가 실측 → 보고서 비용 보고 Sonnet/Opus 비교

## 3. 다음 작업 (순서대로)
### A. 사용자 결정 대기
- [ ] GitHub 원격 저장소 생성·push 여부 (비공개 권장) → push 시 CI 첫 실행, 결과 확인 필요
- [ ] (맨 마지막, 8번 때) AI 제공자 선택·API 결제 — 추천: Anthropic(Claude) Python SDK + 구조화 출력, Opus 5.5로 시작해 Sonnet 5.5/Haiku 5.5와 IoU 비교. API는 구독과 별도 종량제 → 소액 충전 + Console 지출 한도
- [ ] `feat/anthropic-provider` → main 병합 여부
- [ ] Anthropic 인증(`ant auth login` 권장, 또는 API 키) + Console 월 지출 한도
- [ ] 실제 앱 스크린샷 2장(정상·결함)으로 비교 모드·무시 영역 직접 확인 (개발자가 하기로 함)
- [x] test.ps1 1회 E2E 실패(2026-12-05) → 2026-12-06 재발, 원인 2건 확인·수정(`fix/e2e-flaky`). 12-05 실패가 둘 중 어느 것인지는 확인 불가
- [ ] 합성 결함 5종(토스트·깨진 이미지·버튼 누락·글자 넘침·카드 겹침)이 QA 관점에서 대표적인지 검토

### B. 사용자 수동 검증 (README "사용자 수동 검증 항목")
- [ ] Ctrl+C → 실제 Jira에 이미지로 붙는지
- [ ] 고해상도 실기기 스크린샷 열기 속도·선명도
- [ ] 박스 크기 핸들 / 화살표 끝점 드래그 조작감
- [ ] 모자이크로 가린 글자 판독 불가 여부
- [ ] 1366×768 화면, 다크 모드 가독성 (AI 결함 분석 화면·전송 확인 화면 포함 — 육안 점검 안 함)
- [ ] 실제 Jira 티켓 본문(팀 템플릿) 붙여넣기 → "본문에서 칸 채우기" 결과가 맞는지 (표 형식 템플릿은 미지원)
- 결과는 `docs/AI_USAGE.md` "개발자 검토·수동 검증" 칸에 기록 (지금은 "아직 기록 없음")

### C. Phase 2 구현 순서 (`docs/ROADMAP.md`)
1. ✅ **issue-parser** (2026-12-05 완료) — `frontend/src/modules/issue-parser/parseTicket.ts`, 화면 `pages/AiAnalysisPage.tsx`, 모듈 상태 `partial`
   - 지원/미지원 범위와 검증 내역은 `docs/changes/2026-12-05-issue-parser.md`
2. ✅ **AI 응답 스키마 검증기** (2026-12-05 완료) — `backend/defectlens/ai/schema.py`, 규칙 표는 changes 문서
3. ✅ 인터페이스 + `none` + 프롬프트 (2026-12-05)
4. ✅ **외부 전송 관문(백엔드)** (2026-12-05) — `ai/gate.py`, `/api/ai/prepare`→`/api/ai/analyze`(확인된 지문만)
5. ✅ **AI 결과 → 편집기 + 전송 확인 화면** (2026-12-05) — `frontend/src/modules/ai-analysis/`, E2E는 `/api/ai/*` 응답 가로채기(`e2e/ai-send.spec.ts`)
6. ✅ **정상·비정상 비교** (2026-12-05) — `frontend/src/modules/compare/`, AI 결함 분석 화면 하단
7. ✅ **합성 데이터셋 + IoU 평가 도구** (2026-12-05) — `backend/defectlens/eval/`, `python -m defectlens.eval make/run`
8. 🟡 **실제 제공자** — 코드 완료(2026-12-06, `ai/anthropic_provider.py`, 가짜 클라이언트 검증만) / **실측 남음(유료)**
- 이월 항목: ✅ 이미지 자르기, ✅ 무시 영역 직접 지정 (2026-12-05)

## 4. 작업 규칙 (요약, 전체는 `CLAUDE.md`)
- 원본은 읽기만. 미구현은 '준비 중'으로만. 실행 안 한 테스트·측정 안 한 수치 금지.
- 변경마다 `docs/changes/YYYY-MM-DD-<주제>.md` + `CHANGELOG.md` + `docs/AI_USAGE.md` 갱신, 이 문서(HANDOFF) 상단도 갱신.
- 다른 프로젝트(AutoTC, CommerceQAToolkit 등) 파일 수정 금지.

## 5. 알아두면 좋은 함정
- PowerShell 5.1에서 `Get-Content`는 UTF-8 한글을 깨진 것처럼 보여줌(파일은 정상). 커밋 메시지는 UTF-8 파일로 `git commit -F`.
- Playwright 업데이트 후 E2E가 전부 "Executable doesn't exist"로 실패하면 `npx playwright install chromium`.
- 타입 검사 결과를 믿기 전에 `npx tsc -p tsconfig.json --listFilesOnly`로 검사 파일 수가 0이 아닌지 확인.
- E2E는 포트 8766/5174를 씀. 앱(8765/5173)을 켜 둔 채로 돌려도 충돌 없음.
- 증적 데이터는 `%LOCALAPPDATA%\DefectLens\data` — 저장소/OneDrive 안으로 옮기지 말 것.
