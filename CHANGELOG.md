# CHANGELOG

형식: [Keep a Changelog](https://keepachangelog.com/ko/1.1.0/), 버전: SemVer.

## [Unreleased] — Phase 2
### 추가
- 시안 비교 프롬프트에 '기획서 규칙 확인'(값끼리 기획서 규칙으로 맞는지, 시안과 다른 값만으로는 결함 아님). 실측 결함 캡쳐 2/5 고정(#1·#2), 정상 오탐 0, #3 누락은 잃음 — `docs/changes/2026-12-09-design-prompt-spec-rules.md`
- 기획서 링크 여러 개(최대 10) + '다시 분석'은 이전 결과 안 쓰고 새로 호출. 실측: 결함 5개 캡쳐 1/5 → 1·2·2/5(오탐 0, 3회) — `docs/changes/2026-12-09-multi-spec.md`
- AI 분석 비용 정리 `docs/COST.md`: gemini-3.8-flash 공식 단가(2026: 입력 $0.75·출력 $3.75 /1M, 2027 2배) × 12-07 실측 토큰 → 1회 시안 비교 약 $0.0063(약 9원), 티켓 기준 약 $0.0036. 청구서 대조 안 함 — `docs/changes/2026-12-09-ai-cost.md`
- **프로젝트 분석(새 첫 화면)**: 프로젝트마다 피그마·기획서 링크를 한 번 저장(`/api/projects`, 토큰은 저장 안 함) → 불러오기(피그마 화면 목록·미리보기, Confluence 제목 단위 나누기) → 사진만 넣으면 비교할 화면(모양)·기획서 부분(이름) 자동 추천, 바꿀 수 있음 → 분석하기(확인 화면 생략은 프로젝트별 옵션, 기본 유지). **12-09: 피그마 링크가 기본 — 불러오기 한 번에 화면들을 이 컴퓨터에 저장(호출 2번 남짓), 분석은 저장본(호출 0), 보드 안 묶인 화면도 찾음**, 토큰 없으면 PNG 직접 넣기. **12-09 실제 피그마 첫 호출**(오늘뭐입지): 문제 3개(설명 프레임째 저장·납작한 메모 1위·그림자 투명 여백) 수정 후 실제 캡쳐 1장 1위 맞음(근소, 경고 표시). 실제 화면 7장·사진 1장 확인(1위 맞음, 비슷한 화면 동점), 피그마 링크 실제 호출·추천 정확도 측정 안 함 — `docs/changes/2026-12-08-projects.md`
- issue-parser: 티켓 본문 → 제목/재현 절차/기대 결과/실제 결과 자동 나누기(AI 없음, 인식 못한 내용은 `unparsed`로 보존) — `docs/changes/2026-12-05-issue-parser.md`
- AI 응답 스키마 검증기(백엔드, AI 호출 없음): 상태·좌표·image_id·문자열 검사, 정상 항목만 통과 — `docs/changes/2026-12-05-ai-response-schema.md`
- AI 제공자 인터페이스 + `none` 제공자(기본, 호출 시 거절) + 공통 프롬프트, `DEFECTLENS_AI_PROVIDER` 설정, health·설정 화면에 제공자 표시 — `docs/changes/2026-12-05-ai-provider-none.md`
- 외부 AI 전송 관문(백엔드): prepare→확인된 지문만 analyze, 기본 꺼짐, 성공 결과 캐시·동시 호출 1회, `/api/ai/*` API — `docs/changes/2026-12-05-send-gate.md`
- AI 결과 → 편집 가능한 표시(source=ai) 변환, 전송 확인 화면(마스킹·모자이크 적용본만 전송, 취소 가능), 결과 목록 — `docs/changes/2026-12-05-ai-to-annotation.md`
- 평가 도구: 합성 데이터셋 24건(결함 5종+정상), IoU·탐지율·정상 정확도·오탐 채점, `python -m defectlens.eval make/run`, Markdown 보고서 — `docs/changes/2026-12-05-iou-eval.md`
- 정상·비정상 화면 비교(브라우저 안에서만 계산): 달라진 영역 → 편집 가능한 박스(source=diff), 상태바 무시·민감도, 크기 다르면 비교 거부 — `docs/changes/2026-12-05-compare-mode.md`
- 비교 모드 무시 영역 직접 지정: 미리보기에서 드래그·개별 삭제, 조건이 바뀌면 이전 결과 지움 — `docs/changes/2026-12-05-custom-ignore.md`
- 이미지 자르기(비파괴): 원본·표시 좌표 그대로, 저장·복사·설명·로컬 보관·AI 전송은 자른 영역만, 보관 기록에 crop — `docs/changes/2026-12-05-crop.md`
- Step 8(코드만): Anthropic(Claude) 제공자 `DEFECTLENS_AI_PROVIDER=anthropic` — 이미지를 모델 처리 크기로 미리 줄이고 **픽셀 좌표로 요청 → 0~1로 변환 후 검증**, 구조화 출력(JSON 스키마), 거절·잘림은 오류, 인증 오류에 키·요청 내용 안 남김, 전송 전 이미지 토큰 추정, 평가 보고서에 모델·토큰·추정 비용. **실제 API 호출은 아직 안 함** — `docs/changes/2026-12-06-anthropic-provider.md`
- 시안(피그마) 비교 1~3단계: 시안+캡쳐 평가 데이터셋 24건(`make --kind design`), 분석 요청 `mode=design`·기준 시안 지정, 시안 비교 프롬프트, 시안 위 표시는 거부, AI 결함 분석 화면에서 "시안과 비교" 선택·기준 시안 선택·두 장 확인 화면(E2E-24·25). **실제 AI 호출·실측 안 함** — `docs/changes/2026-12-06-design-compare.md`
- Gemini 제공자 `DEFECTLENS_AI_PROVIDER=gemini` — box_2d(0~1000) 요청 → 0~1 변환 후 검증, JSON 스키마 출력, 429 재시도, 단가 미확인이라 금액 미표시·무료 등급 개인정보 안내. **첫 실제 실측(gemini-3.8-flash, 합성 24건)**: 티켓 탐지 85.0%·IoU 0.775, 시안 비교 탐지 93.8%·IoU 0.912, 두 데이터셋 모두 정상 화면 정확도 100% — `docs/changes/2026-12-07-gemini-provider.md`
- **간단 분석(새 첫 화면)**: ① 피그마 프레임 링크/PNG ② Confluence 페이지 링크/붙여넣기 ③ 사진·영상 장면 → 분석하기 한 번. 새 방식 `spec`(기획서 비교), 시안 비교에 기획서 함께, `/api/sources/*`(토큰 없으면 꺼짐·설정 호스트만 호출). 외부 AI 전송 표시를 실제 상태로, 낡은 안내 문구 정리. **실제 피그마·Confluence 호출·spec 실측 안 함** — `docs/changes/2026-12-07-quick-analysis.md`
- 시안 비교 화면에 "① 기준 시안"·"② 확인할 캡쳐" 칸 분리(칸마다 미리보기·목록·파일 열기, 같은 이미지 중복 불가), 이미지 없을 때 전송 버튼은 비활성으로 표시(E2E-16 변경, E2E-26 추가) — `docs/changes/2026-12-07-design-slots.md`
- 외부 AI 전송 켜기/끄기 버튼(왼쪽 아래, 외부 제공자일 때만 활성), 전환 즉시 간단 분석·전송 패널 반영(E2E-31·32) — `docs/changes/2026-12-08-external-toggle.md`
- "AI 결함 분석" 화면 입력 영역(본문 붙여넣기 + 개별 칸 수정), 모듈 상태 `partial`. AI 분석 버튼은 없음(준비 중)
- 테스트: Vitest +62(총 110), pytest +119(총 163), E2E-12~23 추가(총 23), E2E-01 갱신

### 수정 (개발 중 발견)
- 홈 화면 옛 문구(가져오기 버튼·검증 상태) 정정, 동작 설명 문서 `docs/HOW_IT_WORKS.md` 추가 — `docs/changes/2026-12-08-home-text-and-how-it-works.md`
- GitHub Windows 러너에서 E2E-06 경로 비교 실패(8.3 짧은 경로 추정) → 기준 경로를 realpathSync.native로, CI 수동 실행 추가 — `docs/changes/2026-12-08-ci-first-run.md`
- 재현 절차 번호가 1000 이상이면 앞 단계에 붙던 문제 → 자릿수 제한 제거
- (무시 영역 개발 중) 영역 추가 시 버튼이 생기며 미리보기가 밀리던 문제
- (비교 모드 개발 중) 이미지 경계에서 잘린 박스의 폭이 줄지 않던 문제
- (평가 도구 개발 중) IoU 부동소수 1 초과, Windows 콘솔 출력 오류, 2열 화면 카드 겹침 정답 라벨 오류
- E2E 간헐 실패 2건: E2E-20은 AI 패널이 상태 응답 뒤 그려지며 비교 미리보기를 밀던 문제(상태 확인 중 자리표시 추가 + 테스트가 상태 확정 후 측정), E2E-14는 병렬 부하에서 전송 준비가 최대 약 7.3초 걸려 5초 한도 초과(준비 대기 한도 20초) — `docs/changes/2026-12-06-e2e-flaky.md`

## [0.1.0] — 2026-12-05 — Phase 1 MVP
### 추가
- 이미지 열기: 붙여넣기·드래그 앤 드롭·파일 선택, 여러 장, 매직바이트 형식 검증, SHA-256 계산
- 표시 도구 8종(사각형·원형·화살표·텍스트·번호·형광펜·불투명 마스킹·모자이크), 선택·이동·크기 조절·숫자 좌표·삭제·순서
- 이미지별 Undo/Redo(최대 100단계, 연속 입력 병합), 원본 비교 보기
- 확대/축소(휠, 버튼, 단축키), 화면 맞춤, Space 이동
- PNG/JPEG 저장(원본 해상도), 클립보드 이미지 복사, 하단 설명 영역, 설명 텍스트 복사, 티켓 기반 파일명
- 로컬 보관 API `POST /api/exports` (원본+편집본+annotations+meta, 덮어쓰기 금지, SHA-256 검증), `GET /api/health`
- 보안: 127.0.0.1 바인딩, Host 검사, 커스텀 헤더 가드, 업로드 크기·형식·경로 검증, 저장소 위생 검사(pre-commit/CI)
- UI: 사이드바(미구현 모듈 '준비 중' 표시), 홈(모듈 상태·단축키), 설정(테마·백엔드 상태·AI 정책), 다크/라이트, 패널 크기 조절
- 테스트: pytest 44, Vitest 48, Playwright E2E 11
- 문서: README, IMPLEMENTATION(구현 작업 내용), PRD, ARCHITECTURE, ROADMAP, TEST_PLAN, SECURITY, AI_USAGE, CONTRIBUTING, CLAUDE.md

### 수정 (개발 중 발견)
- 번호 배지·화살표를 이미지 바깥에 만들 수 있던 문제 → 그리기 좌표를 이미지 경계로 제한 (회귀 E2E-11)
