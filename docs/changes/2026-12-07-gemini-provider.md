# 2026-12-07 — Gemini 제공자 + 첫 실제 AI 실측

브랜치 `feat/gemini-provider` (`feat/design-compare` 위에서 분기) · **이 프로젝트 첫 실제 AI 호출·실측**

## 왜
- Step 8(Anthropic)은 코드만 있고 결제·인증 대기라 실측을 못 하고 있었음. 개발자가 Gemini API 키를 받아 와서 "Gemini를 붙이자"고 결정.
- 제공자 구조(`provider.py`)가 이미 있어 제공자 하나만 추가하면 되고, 시안 비교(9번)까지 같은 키로 실측 가능.

## 무엇을
- `backend/defectlens/ai/gemini_provider.py` — `GeminiProvider`(name `gemini`, external=True), `PROVIDERS`에 등록. SDK `google-genai>=2.34,<3`(설치 확인 2.34.0).
  - 인증: SDK 기본(`GEMINI_API_KEY` → `GOOGLE_API_KEY` 환경변수). 모듈이 키를 읽거나 기록하지 않음. 클라이언트는 첫 분석 때 만듦.
  - 설정: `DEFECTLENS_GEMINI_MODEL`(기본 `gemini-3.8-flash`), `DEFECTLENS_GEMINI_THINKING`(생략 시 모델 기본, minimal/low/medium/high, 오타는 시작 시 오류).
- **좌표 방식**: Gemini 공식 객체 검출 가이드의 `box_2d` = `[ymin, xmin, ymax, xmax]` 0~1000 정규화로 요청 → 0~1 x/y/width/height로 변환 후 기존 검증기. 공통 프롬프트의 비율 규칙 문장을 `to_box2d_prompt`로 치환(문장이 바뀌면 assert로 실패). 정규화 좌표라 Anthropic처럼 리사이즈 계산이 필요 없어 이미지를 원본 그대로 보냄.
  - 변환은 선형이고 보정 안 함: 1000 초과·뒤집힌 좌표(ymin>ymax)는 변환 후에도 검증기가 거부.
- 출력 강제: `response_mime_type=application/json` + `response_json_schema`(box_2d는 정수 4개 또는 null).
- 실패 처리: 차단(`prompt_feedback.block_reason`)·잘림(`MAX_TOKENS`)·기타 비정상 종료·빈 텍스트 → 빈 결과 대신 오류. 429는 20·40·60초 대기 후 최대 3회 재시도(무료 등급 분당 한도 대비). 오류 메시지엔 예외 종류·HTTP 코드만(본문·키 안 씀).
- `estimate`: **금액은 비움**(Gemini 단가 미확인 — 지어내지 않음). 대신 개인정보 안내 문구: 무료 등급 키로 보낸 내용은 Google 제품 개선에 쓰일 수 있음(유료 등급은 아님). 평가 보고서도 "단가표에 없음"으로 표시.
- `.gitignore`에 `/eval-ds*/`, `/eval-out*/` 추가(생성물, 시드로 재생성 가능 — 지금까지 무시 목록에 없었음).

## 어떻게 검증했나 (2026-12-07 실행)
### 가짜 클라이언트 (네트워크 없음)
- `tests/test_gemini_provider.py` 21개: 등록·설정, box_2d 변환, null·형식 오류 처리, 범위 밖·뒤집힌 좌표 거부, 요청 모양(티켓·시안, 원본 크기 표기, thinking 설정), 외부 전송 꺼짐이면 호출 0회, 429 재시도/포기, 오류에 예외 본문 미노출, 비정상 응답 4종, 관문 prepare에 개인정보 문구·호출 0회.
- `test_ai_provider.py` 제공자 목록 기대값 갱신(`anthropic, gemini, none`).
- 뮤테이션 2건: box_2d 축 순서 뒤바꿈 → 실패, 정규화 1000→100 → 실패.
- pytest 195 → 216 통과.

### 실제 API 실측 (`gemini-3.8-flash`, thinking 기본값, 합성 데이터셋 seed 7)
| 데이터셋 | 탐지 성공률 | 평균 IoU | 정상 화면 정확도 | 오탐 | 채점 실패 | 토큰(입력/출력) |
|---|---|---|---|---|---|---|
| 티켓(`make`, 24건) | 85.0% (17/20) | 0.775 | 100% (4/4) | 1 | 0 | 38,130 / 15,126 |
| 시안(`make --kind design`, 24건) | 93.8% (15/16) | 0.912 | 100% (8/8) | 0 | 0 | 69,552 / 26,478 |

- 티켓 결함별: 오류 토스트·깨진 이미지·카드 겹침 100%(IoU 0.95~0.99), **버튼 누락 50%(IoU 0.262)**, 글자 넘침 75%(오탐 1).
- 시안 결함별: 버튼 색·헤더 색·버튼 누락 100%(IoU 0.96~0.98), 버튼 위치 75%. 데이터만 다른 정상 쌍 포함 정상 8건 전부 "결함 없음".
- 관찰: **같은 '버튼 누락'이 캡쳐만 볼 때 50% → 시안과 비교하면 100%.** 빈 자리는 기준 없이는 결함인지 보이지 않음(missing_button-03·04는 IoU 0, 박스 없음). 시안 비교 기능을 추가한 근거가 수치로 확인됨.
- 비용: 단가 미확인으로 계산 안 함. 키가 무료/유료 등급인지 확인 안 함.
- 보고서: `eval-out/eval_gemini_20261207_*.md/json` (git 무시, 재실행으로 재생성).

## 검증 안 된 것
- 실제 앱 스크린샷·실제 피그마 내보내기 PNG(합성 화면만 측정). 1회 실행(반복 실행 편차 미측정).
- 다른 Gemini 모델·thinking 수준 비교, Anthropic과의 비교(Anthropic은 여전히 결제 대기).
- 앱 화면(전송 확인 화면)에서 gemini 선택 후 실제 전송은 해보지 않음 — 백엔드 관문·평가 CLI 경로만.

## 사용 방법
```powershell
$env:GEMINI_API_KEY = "<키>"            # 저장소 안 파일에 넣지 말 것(CLAUDE.md). 사용자 환경변수 권장
cd backend
.\.venv\Scripts\python -m defectlens.eval make --kind design --out ..\eval-ds-design
.\.venv\Scripts\python -m defectlens.eval run --dataset ..\eval-ds-design --out ..\eval-out --provider gemini --allow-external
# 앱: $env:DEFECTLENS_AI_PROVIDER="gemini" 후 scripts\start.ps1 → 설정에서 외부 전송 켜기 → 요청마다 확인
```
E2E-09(외부 요청 0건)는 그대로 유지: 기본 제공자 `none`, 외부 전송 기본 꺼짐, E2E는 `/api/ai/*` 가로채기.
