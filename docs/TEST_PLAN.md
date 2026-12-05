# TEST PLAN

## 1. 범위와 레벨
| 레벨 | 도구 | 위치 | 대상 |
|---|---|---|---|
| 단위 | Vitest | `frontend/src/**/*.test.ts` | 좌표 변환, 히스토리, 작업공간, 파일명, 설명 영역 레이아웃, 파일 형식 감지, 티켓 본문 파서(20개), AI 결과 변환·가림 영역(8개) |
| 단위/API | pytest | `backend/tests` | 파일 검증, 안전 경로, `/api/health`, `/api/exports`, 요청 가드, 커밋 방지 검사, AI 응답 스키마 검증(48개, 뮤테이션 2건 확인), AI 제공자·프롬프트(20개, 뮤테이션 1건 확인), 외부 전송 관문·`/api/ai/*`(25개, 뮤테이션 4건 확인) |
| E2E | Playwright (Chromium) | `frontend/e2e` | 실제 브라우저에서 붙여넣기~저장·복사·로컬 보관 |
| 정적 | `tsc` | — | 타입 검사 (검사 대상 파일 25개 이상인지 `--listFilesOnly`로 확인함) |
| 저장소 위생 | `scripts/check_repo_hygiene.py` | CI, pre-commit | 증적 이미지·영상·비밀값 커밋 차단 |

테스트 이미지는 모두 `scripts/make_e2e_fixtures.py`로 만든 **합성 이미지**입니다. 실제 서비스 화면은 저장소에 넣지 않습니다.

## 2. 실행
```powershell
powershell -File scripts\test.ps1          # 전부
cd backend;  .\.venv\Scripts\python -m pytest
cd frontend; npm run typecheck; npx vitest run; npx playwright test
```

## 3. 요구사항 기반 테스트케이스 (E2E)
| ID | 시나리오 | 관련 요구사항 | 결과(2026-12-05) |
|---|---|---|---|
| E2E-01 | 미구현 모듈은 '준비 중', 준비 중 화면에 동작 버튼 0개 | N-UX-02 | Pass |
| E2E-02 | ClipboardEvent 붙여넣기로 이미지 열기, API Key 없이 | F-IMG-01 | Pass |
| E2E-03 | 박스·화살표·번호·텍스트 추가 → 설명/좌표 수정 → Del 삭제 → Undo/Redo → 삭제 버튼 | F-IMG-02~04 | Pass |
| E2E-04 | PNG 저장: 해상도=원본, 박스 테두리 픽셀=빨강, 박스 내부 픽셀=원본 그대로, 원본 보기 중에도 표시 포함, 설명 영역 켜면 높이 증가, 티켓 파일명 | F-IMG-06/07, F-EVD-02 | Pass |
| E2E-05 | 클립보드에 `image/png` 자체가 들어가고 크기=원본 | F-IMG-06 | Pass |
| E2E-06 | 로컬 보관: `original.png`가 입력 파일과 **바이트 동일**, meta/annotations 기록 | F-EVD-01 | Pass |
| E2E-07 | 확장자만 .png인 텍스트 파일 거부 + 오류 메시지 | N-SEC-02 | Pass |
| E2E-08 | 가로 JPEG, 100%에서 100px 드래그 = 100 이미지px, 확대 후 기존 좌표 불변, 156%에서 100px 드래그 ≈ 64px | 좌표 정확도 | Pass |
| E2E-09 | 열기·그리기·저장·로컬보관 동안 127.0.0.1 외 요청 0건 | N-SEC-01 | Pass |
| E2E-10 | 여러 이미지, 이미지별 표시 분리 | F-IMG-01 | Pass |
| E2E-11 | (회귀) 이미지 밖 클릭/드래그 시에도 표시는 이미지 안에 생성 | 좌표 경계 | Pass — clamp 제거 시 실패(x=-280) 확인 |
| E2E-14 | AI 전송: 확인 전 요청 0건, 업로드 PNG의 마스킹 영역 검정(원본은 아님), 확인된 지문 전송, 그릴 수 있는 결과만 편집기 추가·좌표·삭제·Undo (`/api/ai/*` 응답 가로채기) | Phase 2 Step 5 | Pass — 마스킹 제거 시 실패 확인 |
| E2E-15 | 확인 화면 취소 시 분석 요청 0건 | Phase 2 Step 5 | Pass |
| E2E-16 | 이미지 없으면 전송 버튼 대신 안내 | Phase 2 Step 5 | Pass |
| E2E-13 | 설정 화면에 백엔드의 AI 제공자(none) 표시 | Phase 2 provider | Pass |
| E2E-12 | 티켓 본문 붙여넣기 → 재현 절차·기대·실제 결과 채움, 메뉴 이동 후 유지, 헤더 없는 본문은 안 채움, 제공자 none이면 전송 버튼 없이 이유 안내, 외부 요청 0건 | Phase 2 issue-parser | Pass |

E2E-01은 2026-12-05 issue-parser 추가로 확인 대상을 ai-analysis → video-editor로 변경.

안정성: E2E-01·E2E-12 `--repeat-each=3` 6/6, E2E-14~16 `--repeat-each=3` 9/9 통과(2026-12-05). E2E 10개를 `--repeat-each=3`(30회)로 실행해 30/30 통과(2026-12-05, E2E-11 추가 전).

## 4. 경계값·예외
- 파일: 0바이트, 50MB 초과(프론트), 1MB 초과(테스트 설정 백엔드) → 413, 잘린 PNG, GIF를 편집본으로 → 415, 깨진 meta JSON → 422.
- 경로: 티켓 `../../../outside`, 원본 파일명 `../../evil.png` → 데이터 폴더 밖 기록 없음.
- 요청: `Host: evil.example` → 400, 커스텀 헤더 없는 POST → 403.
- 좌표: 0 크기 드래그 무시, 경계 밖 클램프, 줌 0.05~8 제한, 정규화 좌표 왕복.
- 히스토리: 빈 상태 undo/redo/clear no-op, 100단계 제한, 동일 필드 입력 병합.
- 설명 영역 줄바꿈: 정확히 최대폭인 줄은 줄바꿈하지 않음(경계값), 공백 없는 한국어 문자 단위 줄바꿈.

## 5. 아직 테스트하지 않은 것 (테스트 완료로 기록하지 않음)
- Firefox / Edge / Safari (Chromium만 자동화).
- 실제 고해상도 단말 스크린샷(1440×3120 등)의 체감 성능, 8K 이미지 처리 시간.
- 모자이크의 개인정보 복원 불가 수준(정량 검증 없음).
- 변형 핸들(Transformer)로 크기 조절하는 마우스 조작 — 숫자 입력 경로만 E2E로 검증.
- 화살표 끝점 핸들 드래그, 패널 크기 조절 드래그, 다크 모드 대비 수치.
- 실제 Jira에 붙여넣었을 때의 표시.
- GitHub Actions CI 실행 (원격 저장소 없음 — 워크플로 파일만 존재).

## 6. 실무 효과 측정 계획 (요구사항 §17) — **측정 전**
측정 전에는 어떤 수치도 README에 쓰지 않습니다.

| 지표 | 방법 |
|---|---|
| 수동 증적 작성 시간 | 동일 결함 10건을 기존 방식(그림판/기존 툴)으로 작성, 붙여넣기~Jira 첨부 가능 파일까지 스톱워치 |
| DefectLens 작성 시간 | 같은 10건을 DefectLens로, 순서 교차(학습 효과 상쇄) |
| 절감률 | (기존 − DefectLens) / 기존, 건별 중앙값 |
| 클릭/키 입력 수 | 화면 녹화로 계수 |
| (P2) AI 탐지 성공률, IoU, 수정 비율, 이미지당 비용 | 합성 데이터셋 + 정답 박스 JSON |
| (P3) 전송 시간·성공률 | 파일 크기별 20회 |

기록 형식: `docs/measurements/YYYY-MM-DD-<지표>.md` (원자료 포함, 실제 증적 이미지는 넣지 않음).
