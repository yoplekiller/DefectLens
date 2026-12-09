# 작업 인수인계 — 다음 세션 시작점

> 마지막 갱신: 2026-12-09 · **브랜치는 main 하나** (12-09 병합 끝난 로컬 브랜치 21개 삭제 — 작업 내용은 main 기록과 `docs/changes/`에 있음) · 원격 https://github.com/yoplekiller/DefectLens (**public**, 원격도 main만) · CI 초록(수동 실행 run 48311318720, 0f6fae3 기준 — 이후 커밋은 문서만)

## 1. 지금 상태 한 줄
**2026-12-09 main=fb03a3c push, CI 초록(수동 run 48299334657)**: 프로젝트 기획서 링크 여러 개 + '다시 분석'은 새로 호출 + 시안 비교 프롬프트 '기획서 규칙 확인'. 실측(결함 5개 합성 캡쳐, 3회): 2·2·2/5(#1 4℃·#2 코트를 기획서 절 근거로), 정상 오탐 0, **#3 요소 누락 감지는 잃음(사용자 감수 결정)**. **다른 화면(⑤) 검증 완료: 예전 2/5 → 새 5/5(3회), 오탐 0.** **실제 앱 캡쳐 오탐 측정 완료(45건 중 오탐 3, `2026-12-09-real-app-captures.md`)** 다음 후보: ①'일부만 보이는 값' 오탐 프롬프트 보강 ②✅ ⑥ 원본 추천 뒤집힘 수정(여백 대응, `2026-12-09-rank-border.md`) — 실제 캡쳐 ①·④ 동점은 그대로 ③#3 회귀. 상세 `docs/changes/2026-12-09-design-prompt-spec-rules.md`.

**2026-12-08 방향 전환 → 프로젝트 분석(`feat/projects`, 미병합·미push)**: 프로젝트마다 피그마·기획서 링크 저장 → 불러오기 한 번(피그마 화면을 이 컴퓨터에 저장, 12-09 링크를 다시 기본으로; 토큰 없으면 PNG 직접) → 사진만 넣으면 화면·기획서 부분 자동 추천(바꿀 수 있음) → 분석하기. 새 첫 화면. test.ps1 ALL PASSED(pytest 283·Vitest 127·E2E 37). 실제 화면 7장·사진 1장 확인(1위 맞음, 비슷한 상태 화면 3개 동점). 12-09 실제 피그마 확인(오늘뭐입지, 문제 3개 수정 후 1위 맞음·근소). 남은 것: 사용자 `setx DEFECTLENS_FIGMA_TOKEN`(채팅에 붙인 토큰은 재발급 권고) → 실제로 써 보기, 사진 여러 장 정확도. 다음: 사용자가 실제로 써 보기 → 추천 정확도 여러 장 측정. 상세 `docs/changes/2026-12-08-projects.md`.

이전 상태:
**Gemini 제공자 추가 + 이 프로젝트 첫 실제 AI 실측 완료** (`feat/gemini-provider`, 2026-12-07). `gemini-3.8-flash`, 합성 24건씩: 티켓 탐지 85.0%·IoU 0.775, **시안 비교 탐지 93.8%·IoU 0.912**, 정상 화면 정확도 둘 다 100%. 같은 '버튼 누락'이 캡쳐만 50% → 시안 비교 100%. pytest 216. 상세 `docs/changes/2026-12-07-gemini-provider.md`.
- 시안 비교 1~3단계(`feat/design-compare`)는 이 브랜치에 포함됨 → 병합은 design-compare → gemini 순서 또는 gemini 하나로.
- Anthropic(Step 8)은 여전히 코드만(결제·인증 대기). 이제 필수는 아님 — Gemini로 실측 경로가 열림.

- **2026-12-07 간단 분석(새 첫 화면)**: 피그마 링크 + Confluence 링크 + 사진·영상 장면 → 분석하기 한 번, 새 방식 `spec`(`docs/changes/2026-12-07-quick-analysis.md`). Confluence는 AutoTC Atlassian 토큰으로 **실제 연결 확인**(SPEC-OMIP-01), spec 방식 실제 Gemini 1회(2건 중 1건 맞음·1건 기획서 문장 애매). 피그마는 **토큰 대기**(실호출 0). 서버 실행 시 DEFECTLENS_CONFLUENCE_* 환경변수 필요(사용자 환경변수 설정은 사용자 몫).
- **2026-12-07 추가**: 시안 비교에 "① 기준 시안"·"② 확인할 캡쳐" 칸 분리(`feat/design-slots`, `docs/changes/2026-12-07-design-slots.md`). 실제 피그마 PNG·앱 캡쳐 한 쌍은 저장소 밖 `Desktop\DefectLens-real-pair\`. 화면 문구 "외부 AI 전송: 꺼짐" 고정·외부 전송 켜는 버튼 없음(API만) → 다음 수정 후보.

- **2026-12-08 외부 AI 전송 켜기/끄기 버튼**(`feat/external-toggle`, `docs/changes/2026-12-08-external-toggle.md`): 왼쪽 아래, 외부 제공자일 때만 활성, 전환 즉시 간단 분석·전송 패널 반영. test.ps1 ALL PASSED(E2E 32). 육안·실제 gemini 서버 확인은 안 함.

- **2026-12-08 실제 사용 점검(Claude, 브라우저)**: 간단 분석 전 과정(켜기→Confluence 자동 가져오기→확인 화면→gemini 전송→결과 3건→편집기→끄기) 설계대로 동작. 결과 3건 정확, 단 제목·부제 문구·버튼 띄어쓰기 등 문구 차이 놓침(재현성은 1회라 미확인). 상세 `docs/AI_USAGE.md` 12-08 항목.

### 다음 세션(2026-12-08) 여기서부터
1. ✅ 5분 체크(12-08 ALL PASSED)
2. ✅ GitHub push(12-08): 사용자가 public 저장소 생성 → Claude가 히스토리 키 점검(가짜 테스트 값만) 후 `git push -u origin --all`. 한 번에 브랜치 3개 초과 push는 Actions가 안 돌아서 다음 커밋으로 첫 CI 실행
3. **환경변수(사용자)**: `GEMINI_API_KEY`, `DEFECTLENS_AI_PROVIDER=gemini`, `DEFECTLENS_CONFLUENCE_SITE/EMAIL/TOKEN`(AutoTC Atlassian 토큰 그대로 쓰기로 결정) → `setx`. 그 뒤 저장소 루트 `.env` 삭제. 12-07엔 Claude가 서버 프로세스에만 넘겨 실행했음(재시작하면 사라짐)
4. 사용자: 간단 분석에서 실제로 써 보기(피그마 PNG + Confluence URL + 캡쳐 → 분석하기 → 보내기). 외부 전송은 서버 켤 때마다 꺼짐 → ✅ 12-08 왼쪽 아래 "켜기" 버튼으로 켬
5. 피그마 토큰(사용자 발급) → `DEFECTLENS_FIGMA_TOKEN` → 피그마 URL 실제 연결 확인(실호출 0회)
6. ✅ 브랜치 병합(12-08, external-toggle까지 main ff)
7. **push로 Actions가 안 돎**(원인 미확인) → 지금은 `gh workflow run ci.yml --ref main`으로 수동 실행. 12-08 사용자가 Actions 탭 확인함 → 이 커밋 push로 자동 실행 여부 확인. 상세 `docs/changes/2026-12-08-ci-first-run.md`
8. E2E-05(클립보드) CI 1회 flaky — 원인 미조사
- 남은 작은 것: 간단 분석엔 자르기·마스킹 없음, 확인 화면 "자르기" 줄이 시안 자르기 안 보여줌, "예상 비용" JSON 그대로, spec 방식 정확도 미측정(1회만)

## 2. 시작할 때 5분 체크
```powershell
cd C:\Users\jmlim\OneDrive\Desktop\DefectLens
git status; git log --oneline -3; git branch           # feat/design-compare 커밋 이후 변경 없는지
powershell -ExecutionPolicy Bypass -File scripts\test.ps1   # ALL PASSED 확인 (~1분)
powershell -ExecutionPolicy Bypass -File scripts\start.ps1  # 앱 실행 → http://127.0.0.1:8765
```
- venv(`backend\.venv`), `frontend\node_modules`, Playwright Chromium은 설치되어 있음. 없으면 `scripts\setup.ps1`.
- `feat/design-compare` 병합 여부 결정 → 인증·결제 후 Haiku 5.5로 티켓·시안 두 데이터셋 실측 → 보고서 비용 보고 Sonnet/Opus 비교

## 3. 다음 작업 (순서대로)
### A. 사용자 결정 대기
- [ ] GitHub 원격 저장소 생성·push 여부 (비공개 권장) → push 시 CI 첫 실행, 결과 확인 필요
- [ ] (맨 마지막, 8번 때) AI 제공자 선택·API 결제 — 추천: Anthropic(Claude) Python SDK + 구조화 출력, Opus 5.5로 시작해 Sonnet 5.5/Haiku 5.5와 IoU 비교. API는 구독과 별도 종량제 → 소액 충전 + Console 지출 한도
- [x] `fix/e2e-flaky`·`feat/anthropic-provider` → main 병합 (2026-12-06)
- [ ] `feat/design-compare` → main 병합 여부
- [ ] Anthropic 인증(`ant auth login` 권장, 또는 API 키) + Console 월 지출 한도
- [ ] 실제 앱 스크린샷 2장(정상·결함)으로 비교 모드·무시 영역 직접 확인 (개발자가 하기로 함)
- [x] test.ps1 1회 E2E 실패(2026-12-05) → 2026-12-06 재발, 원인 2건 확인·수정(`fix/e2e-flaky`). 12-05 실패가 둘 중 어느 것인지는 확인 불가
- [ ] 합성 결함 5종(토스트·깨진 이미지·버튼 누락·글자 넘침·카드 겹침)이 QA 관점에서 대표적인지 검토

### B. 사용자 수동 검증 (12-08: 홈 화면 문구가 12-07 변경 전 상태였던 것 발견 → `fix/stale-home-text`에서 수정) (README "사용자 수동 검증 항목")
- [ ] Ctrl+C → 실제 Jira에 이미지로 붙는지
- [ ] 고해상도 실기기 스크린샷 열기 속도·선명도
- [ ] 박스 크기 핸들 / 화살표 끝점 드래그 조작감
- [x] 모자이크로 가린 글자 판독 불가 여부 — 12-08 Claude 확인: 실제 앱 캡쳐(360×808) 16px 제목·12px 작은 글자 모두 판독 불가(화면 표시 기준, 저장 파일은 안 봄)
- [~] 1366×768 화면, 다크 모드 가독성 — 12-08 Claude 확인: 홈·간단 분석·이미지 편집은 1366×768에서 안 깨짐, 다크 모드 읽힘(12px 회색 안내문은 조금 흐림). AI 결함 분석·전송 확인 화면은 아직 (AI 결함 분석 화면·전송 확인 화면 포함 — 육안 점검 안 함)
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
9. 🟡 **시안(피그마) 비교** — 1~3단계 완료(2026-12-06, `feat/design-compare`, 가짜 AI 검증만) / **실측 남음(유료)**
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
