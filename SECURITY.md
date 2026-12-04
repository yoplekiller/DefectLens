# SECURITY

DefectLens는 결함 증적(고객사 화면, 개인정보가 포함될 수 있는 스크린샷)을 다룹니다. 기본값은 항상 "외부로 나가지 않음"입니다.

## 현재 구현된 통제 (v0.1.0)
| 통제 | 구현 위치 | 검증 |
|---|---|---|
| 127.0.0.1에만 바인딩 (LAN 비공개) | `backend/defectlens/core/config.py` | 설정 고정값 |
| Host 헤더 검사(DNS rebinding 차단) | `app.py` TrustedHostMiddleware | `test_foreign_host_header_is_rejected` |
| 상태 변경 요청에 `X-DefectLens-Client` 헤더 필수 → 다른 사이트의 교차 출처 POST 차단 (CORS 미허용) | `security/request_guard.py` | `test_post_without_client_header_is_forbidden` |
| 업로드 형식: 확장자/MIME 무시, 매직바이트 + Pillow 디코드 | `security/files.py`, 프론트 `image-input/validate.ts` | pytest·vitest·E2E-07 |
| 업로드 크기 제한(기본 50MB), 픽셀 수 상한(60MP) | `config.py`, `files.py` | `test_oversized_upload_is_rejected` |
| 경로 조작 방지: 파일명/티켓은 정제 후에만 경로 성분 사용, `safe_join`으로 데이터 폴더 이탈 차단 | `files.py`, `export/service.py` | traversal 테스트 3종 |
| 원본 보존: `xb` 모드(덮어쓰기 불가) 기록 → 읽기 전용 → SHA-256 재계산 비교, 앱 측 해시와도 대조 | `export/service.py`, `ImageEditorPage.tsx` | `test_export_preserves_original_bytes`, E2E-06 |
| 증적 저장 위치를 저장소·OneDrive 밖(`%LOCALAPPDATA%`)으로 | `config.py` | 문서/설정 |
| 외부 네트워크 호출 없음 | 전체 | E2E-09 (요청 감시) |
| 증적·비밀값 Git 커밋 차단 | `.gitignore`, `scripts/check_repo_hygiene.py`(CI + pre-commit) | `test_repo_hygiene.py` |
| 민감정보 로그 미출력 | 백엔드 로그 레벨 warning, 요청 본문·파일명 로깅 없음 | 코드 검토 |
| 마스킹/모자이크로 개인정보 가리기 (원본은 그대로) | `annotation-editor` | E2E 일부(마스킹 정량 검증은 미실시) |

## 계획된 통제
- **Phase 2 (AI)**: 외부 AI 전송 기본 비활성, 매 전송 전 확인(전송될 마스킹 적용 이미지 미리보기), 마스킹 영역이 전송 이미지에서 실제로 제거되었는지 픽셀 검증, API Key는 환경변수 또는 Windows 자격 증명 관리자에만 저장하고 백엔드에서만 사용(프론트 노출 금지), AI 응답은 신뢰하지 않는 데이터로 스키마 검증 후 표시만(명령 실행 없음).
- **Phase 3 (QR/LAN)**: LAN 기능 명시적 활성화, 일회용 세션 토큰 + 만료, 허용 단말만 업로드, 업로드 형식·크기 검증 재사용, 임시 파일 삭제.
- **Phase 4**: 자동 삭제 기간, 일괄 삭제.

## 알려진 한계
- 로컬 PC의 다른 프로세스는 127.0.0.1 API에 접근할 수 있습니다(커스텀 헤더는 브라우저 기반 공격만 막음). 로컬 악성코드는 위협 모델 밖입니다.
- 원본 파일의 읽기 전용 속성은 실수 방지용이며 권한 있는 사용자는 해제할 수 있습니다. 무결성은 meta.json의 SHA-256으로 확인하세요.
- 모자이크 강도는 고정(이미지 폭/60)입니다. 아주 큰 글자는 형태가 남을 수 있으므로 민감정보는 **불투명 마스킹**을 권장합니다.

## 취약점 제보
개인 프로젝트입니다. 저장소 소유자에게 비공개로 알려주세요. 실제 고객 데이터가 포함된 재현 자료는 보내지 마세요.
