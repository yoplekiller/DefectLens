# 2026-12-05 — Phase 2 Step 2: AI 응답 스키마 검증기

브랜치 `feat/ai-response-schema`

## 무엇을
- `backend/defectlens/ai/schema.py` — `validate_ai_response(raw_text, images) -> ValidationResult`. **AI·네트워크 호출 없음.** 아직 API나 화면에 연결하지 않음(Step 3 Provider에서 사용).
- 응답 형식(schema_version `"1"`, 좌표 0~1 정규화)은 모듈 docstring에 정의.

## 왜 백엔드인가
API Key 규칙상 AI 호출은 백엔드에서만 한다. 응답이 들어오는 경계에서 검증해 프론트엔드에는 검증된 데이터만 넘긴다.

## 결정한 규칙 (테스트로 고정)
| 상황 | 처리 | 이유 |
|---|---|---|
| `found`인데 box 없음/null | 항목 거부 | 상태와 영역이 모순 |
| `uncertain` + box | box 유지(후보 영역) / box 없어도 허용 | 사람이 확인할 초안 |
| `not_visible` + box | box만 버리고 경고 | "안 보인다"는 정보는 유효 |
| x/y 0~1 밖, width/height ≤ 0, 경계 0.01 초과 | 거부(보정 안 함) | 픽셀 좌표·환각을 숨기지 않기 위해 |
| 경계 초과 ≤ 0.01 | 경계로 맞추고 경고 | 부동소수 오차 |
| 원본 기준 2px 미만 영역 | 거부 | 화면에 의미 없는 표시 |
| 요청에 없는 `image_id` / 없음 | 거부 | 이미지가 하나여도 추측 안 함 |
| 숫자 대신 문자열·bool·NaN·Infinity | 거부 | |
| status 대소문자·공백 | 정규화 | |
| label 없음/빈 값 | 거부, 120자 초과는 자르고 경고 | |
| reason·confidence 형식 오류 | 해당 값만 버리고 경고 | 선택 필드라 항목은 살림 |
| 제어 문자 | 제거(줄바꿈 유지) | 화면 표시 안전 |
| 항목 20개 초과 | 앞 20개만 검사, 경고 | |
| 정상·비정상 섞임 | 정상만 통과, 비정상은 index+사유 | |
| 빈 응답·JSON 아님·최상위 배열·findings 없음/배열 아님·schema_version≠1·20만 자 초과 | 전체 실패(`ok=false`, `error`) | |
| ```json 블록, 앞뒤 설명문 | JSON 부분만 추출해 허용 | 모델 출력 습관 |

## 어떻게 검증했나 (2026-12-05 실행)
- 테스트 먼저 작성 → 모듈 없음 상태에서 실패 확인 → 구현.
- pytest `test_ai_schema.py` 48개(파라미터 포함) 통과.
  - 첫 실행 1건 실패: 테스트가 오류 문구 "너무 큽니다"에서 "크"를 찾음(한글 음절 단위라 불일치) → **테스트 기대값 수정**, 코드는 정상.
- 뮤테이션 확인: ① 경계 허용치를 0.01→1.0으로 바꾸면 경계 밖 거부 테스트 2개 실패 ② found+box 없음 거부를 지우면 테스트 2개 실패 → 원복 후 48 통과.
- `scripts/test.ps1` ALL PASSED: pytest 92 / Vitest 68 / E2E 12 / 타입 검사 / 저장소 위생.

## 하지 않은 것
- 실제 AI 응답으로는 검증 안 함(제공자 미연결). 실제 모델이 이 형식을 얼마나 지키는지는 Step 3 이후 측정.
- 결과를 `Annotation(source="ai")`로 바꾸는 변환은 Step 5.
