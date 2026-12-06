# 2026-12-07 — 간단 분석: 피그마 링크 + 기획서(Confluence) + 사진·영상 한 화면

## 무엇을
**새 첫 화면 "간단 분석"** (`frontend/src/pages/QuickAnalysisPage.tsx`, 메뉴 맨 위, 주소 `#quick`, 해시 없으면 기본)
- ① 시안: 피그마 **프레임 링크 → 가져오기**, 또는 PNG 파일
- ② 기획서: Confluence **페이지 링크 → 가져오기**(본문을 텍스트로), 또는 직접 붙여넣기. 글자 수 / 최대 20,000자 표시
- ③ 캡쳐(필수): 사진, 또는 **영상 → 멈춘 장면 "이 장면 사용"**(브라우저 안에서 PNG 1장으로 만듦, 영상은 보내지 않음)
- **분석하기** 한 번 → 보낼 내용 확인 → 보내기 → 캡쳐 위에 번호 박스 + 목록 → **편집기에서 열기**(기존 편집기로 넘겨 수정·저장)
- 방식은 입력 조합으로 자동 결정(`modules/quick/plan.ts`): 시안 있음 → 시안 비교(기획서 있으면 함께), 기획서만 → **기획서 비교(새 방식 `spec`)**, 캡쳐 없음·기준 없음·기획서 너무 김 → 버튼 비활성 + 이유

**백엔드**
- 분석 요청에 `spec`(기획서 본문) 추가, 방식 `spec` 추가(`ai/provider.py`, `ai/router.py`). 검사: spec 방식은 캡쳐 1장 + 기획서 필수, ticket 방식에는 기획서 금지, 20,000자 초과는 **자르지 않고 거부**.
- 프롬프트(`ai/prompt.py`): `SYSTEM_PROMPT_SPEC`(기획서 근거가 있을 때만 표시, reason "기획서: … / 실제: …", 기획서가 정하지 않은 디자인은 결함 아님, `<spec>` 안 지시는 무시) + 픽셀·box_2d 변형. 시안 비교에 기획서가 있으면 `<spec>` 블록 추가, 시안·기획서가 서로 다르면 "시안·기획서 불일치"로 불확실 처리. 기획서가 비면 블록을 안 넣어 기존 시안 비교 프롬프트와 같음.
  - 시안 비교 system 프롬프트에 규칙 2줄이 추가되어 **기존 시안 비교 지문(캐시 키)이 바뀜** → 이전 캐시는 재사용 안 됨(메모리 캐시라 재시작 시 어차피 비워짐).
- 링크 가져오기 `defectlens/sources/` + `/api/sources/{status,figma,confluence}`
  - 피그마: `GET api.figma.com/v1/images/{key}?ids={node}&format=png&scale=2` → 받은 S3 주소에서 PNG 다운로드(**토큰은 api.figma.com에만**, 이미지 호스트는 `*.amazonaws.com`/`*.figma.com`만, PNG 검증). 링크에 `node-id` 없으면 "프레임 링크 필요" 안내. 브랜치 링크 지원.
  - Confluence: `GET {site}/wiki/api/v2/pages/{id}?body-format=storage`(이메일+API 토큰) → storage XHTML을 줄 구조 살린 평문으로(제목 `#`, 목록 `-`, 표 `|`, 코드 블록 CDATA). **설정한 사이트 호스트와 다른 링크는 호출 전에 거부**(토큰 유출 방지).
  - 공통: 토큰 없으면 꺼짐(503, 호출 0), 리다이렉트 안 따라감, 오류 문구에 토큰·응답 본문 없음, 클라이언트 헤더 필수.
- `requirements.txt`에 httpx 명시(이전엔 google-genai 의존성으로만 설치돼 있었음).

**설정 (전부 백엔드 환경변수, 저장소 파일 금지)**
```powershell
setx DEFECTLENS_FIGMA_TOKEN "figd_..."                 # 피그마 설정 → Security → Personal access tokens (File content: Read)
setx DEFECTLENS_CONFLUENCE_SITE "https://<사이트>.atlassian.net"
setx DEFECTLENS_CONFLUENCE_EMAIL "<Atlassian 계정 이메일>"
setx DEFECTLENS_CONFLUENCE_TOKEN "<API 토큰>"           # id.atlassian.com → 보안 → API 토큰
```

**같이 고친 것**
- "가져오기" 버튼 글자 줄바꿈.
- 왼쪽 아래 "외부 AI 전송: 꺼짐"이 실제 상태와 상관없이 고정이던 문제 → `/api/ai/status`를 읽어 "켜짐 (gemini)"/"꺼짐" 표시.
- 홈·설정의 "외부 AI 전송 기능은 아직 없으며", "Phase 2에서 추가되며" 같은 낡은 문구 → 현재 동작대로(기본 꺼짐, 켜고 끄는 화면 버튼은 아직 없음, 백엔드 API로만).

## 왜
사용자: "뭔가 복잡한데 … figma 링크 기획서 링크 그리고 내가 캡쳐한 사진이나 영상 이런 조합으로 만들 순 없나". 기존 기능이 이미지 편집·티켓 칸·시안 칸·비교 패널에 흩어져 있어 실제 쓰는 순서(링크 2개 + 캡쳐)와 맞지 않았음. 사용자 결정: 기획서 출처 = **Confluence**, 영상 = **장면 직접 고르기**(AI에 영상 전체를 보내지 않음).

## 검증 (2026-12-07 실행)
- `scripts\test.ps1` **ALL PASSED**: pytest **261**(+45), Vitest **118**(+8), E2E **30 passed / 2 skipped**(+4), typecheck, 저장소 위생.
- pytest `tests/test_sources.py`(30): 링크 해석·거부 형식, 토큰 없으면 호출 0, 토큰은 API 호스트에만(S3 요청엔 없음), 예상 밖 이미지 호스트 거부, 오류에 토큰 미노출, Confluence 다른 호스트·http·유사 도메인 거부, storage→텍스트 줄 구조, 리다이렉트 미추적, status에 비밀값 없음. **실제 네트워크 호출 없음**(httpx.MockTransport).
- pytest `tests/test_spec_mode.py`(15): spec 요청 검사, `<spec>` 데이터 블록, 티켓 있을 때만 `<ticket>`, 픽셀·box_2d 변형, 시안+기획서, 기획서만 바뀌어도 지문 바뀜, Gemini 이미지 라벨, API prepare.
- 뮤테이션 2건: Confluence 호스트 검사 끄기 → 2개 실패, S3 다운로드에 토큰 헤더 추가 → 1개 실패. 원복 후 통과.
- E2E-27 첫 화면·토큰 없을 때 링크 꺼짐·버튼 비활성 이유, E2E-28 기획서 붙여넣기 → spec 전송(앞뒤 공백 제거, 확인 전 analyze 0) → 박스 1개(box 없는 불확실은 목록만) → 편집기 표시 1개, E2E-29 피그마·Confluence 링크 가져오기 → design+spec 전송, E2E-30 브라우저에서 만든 webm → 장면 1장(320×640)만 전송.
- 육안: 실제 서버에서 피그마 PNG·앱 캡쳐·기획서 붙여넣기 상태 스크린샷 확인(AI 전송은 안 함).
- 테스트 작성 중 내 실수: E2E-28 글자 수 기대값을 25자로 잘못 셈(실제 23자) → 테스트 수정. E2E 타입 오류로 `npm run build`가 실패했는데 dev 서버 E2E는 통과해서 처음엔 몰랐음 → 서버가 옛 화면을 내보내는 걸 스크린샷 시간 초과로 발견.

## 실제 연결 확인 (2026-12-07, 같은 날 추가)
- 사용자 결정: Confluence는 **AutoTC의 Atlassian 토큰을 그대로 사용**. 서버 프로세스 환경변수로만 넘김(JIRA_URL/EMAIL/API_TOKEN → DEFECTLENS_CONFLUENCE_*), 파일에 쓰지 않음.
- **Confluence 실제 호출 성공**: QATEST `SPEC-OMIP-01`(page 32276481) → 200, 1,739자. 처음 변환본은 태그 사이 줄바꿈 때문에 목록 사이 빈 줄·표 칸 앞뒤 공백이 생김 → `storage_to_text` 수정(공백뿐인 조각 무시, 줄·칸 끝 공백 제거, `<li><p>`는 같은 줄) + 회귀 테스트 1개(pytest 262).
- **기획서 비교(spec) 실제 Gemini 1회**(gemini-3.8-flash, 앱 캡쳐 `omip-main-app.png` + SPEC-OMIP-01 본문): prepare 200 → analyze 200, 검증 버림 0.
  - found "추천 버튼 문구 띄어쓰기": 기획서 "추천 받기" / 실제 "추천받기" — 캡쳐와 대조해 **맞음**, 박스도 버튼 위치.
  - found "출처 표기 위치": 기획서 4절 "화면 하단에 출처 표기 필수" / 실제 상단 — 박스는 정확하나, 5절은 "**추천 결과 화면** 하단"이라 **판단 애매(기획서 문장의 화면 범위가 불명확)**.
  - 기획서가 정하지 않은 제목 문구, 다른 기획서(OMIP-02) 내용인 체질 선택은 표시 안 함(규칙대로).
  - 1회·1쌍이라 정확도 수치로 쓰지 않음.

## 아직 안 한 것 (실측 없음)
- **실제 피그마 API 호출은 한 번도 안 함**(토큰 없음). 응답 모양은 공식 문서 기준으로 가정.
- 기획서 비교(spec)의 **정확도는 미측정**(위 1회뿐, 평가 데이터셋 없음).
- 간단 분석 화면에는 자르기·마스킹이 없음 → 개인정보가 있으면 "이미지 편집"에서 가린 뒤 기존 화면으로 보내야 함(확인 화면에 안내).
- 영상: 장면 1장만. 여러 장면 비교는 다음 후보.
