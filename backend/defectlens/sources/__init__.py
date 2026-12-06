"""링크로 자료 가져오기: 피그마 프레임 → PNG, Confluence 페이지 → 텍스트.

외부 네트워크 호출이므로
- 토큰 환경변수가 없으면 꺼짐(기본). 토큰은 백엔드 환경변수에서만 읽고 응답·로그·파일에 남기지 않는다.
- 호출은 사용자가 화면에서 '가져오기'를 누를 때만 한다(자동·백그라운드 호출 없음).
- Confluence는 설정한 사이트 주소와 같은 호스트만 부른다(토큰을 다른 호스트로 보내지 않음).
"""


class SourceError(Exception):
    """사용자에게 그대로 보여줄 문장 + HTTP 상태. 토큰·응답 본문은 넣지 않는다."""

    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.message = message
        self.status = status
