/**
 * Single source of truth for which feature modules exist and whether they work.
 * The sidebar and home screen read this, so an unbuilt module can never look finished.
 */
export type ModuleStatus = "ready" | "partial" | "planned";

export interface ModuleInfo {
  id: "home" | "ai-analysis" | "image-editor" | "evidence-bridge" | "video-editor" | "evidence-manager" | "settings";
  label: string;
  status: ModuleStatus;
  phase: number;
  summary: string;
  planned: string[];
}

export const MODULES: ModuleInfo[] = [
  { id: "home", label: "홈", status: "ready", phase: 1, summary: "모듈 상태와 단축키 안내", planned: [] },
  {
    id: "ai-analysis",
    label: "AI 결함 분석",
    status: "planned",
    phase: 2,
    summary: "티켓 내용 + 스크린샷으로 결함 영역 표시 초안 생성",
    planned: [
      "Jira 티켓 본문 붙여넣기 및 재현 절차/기대 결과/실제 결과 자동 파싱",
      "멀티모달 AI에 구조화 JSON(정규화 좌표) 응답 요청, 스키마·좌표 검증",
      "found / uncertain / not_visible 상태 처리 (억지 표시 금지)",
      "AI가 만든 표시 객체를 수동 객체와 동일하게 편집",
      "외부 전송 전 사용자 확인, 기본값 비활성",
    ],
  },
  {
    id: "image-editor",
    label: "이미지 편집",
    status: "ready",
    phase: 1,
    summary: "붙여넣기 → 박스·화살표·번호·설명 → 복사/저장",
    planned: ["이미지 자르기", "고객사별 스타일 프리셋", "재현 절차 다중 이미지 배치"],
  },
  {
    id: "evidence-bridge",
    label: "모바일 증적 수집",
    status: "planned",
    phase: 3,
    summary: "Evidence Bridge: QR 전송(AOS/iOS), ADB 스크린샷·녹화",
    planned: [
      "QR 코드 기반 모바일 웹 업로드 (앱 설치 불필요, 세션 인증·만료)",
      "ADB 단말 감지, 스크린샷 촬영, 화면 녹화",
      "LAN 전송은 명시적으로 켰을 때만 동작",
    ],
  },
  {
    id: "video-editor",
    label: "동영상 편집",
    status: "planned",
    phase: 4,
    summary: "FFmpeg 기반 구간 자르기·압축·프레임 추출",
    planned: ["타임라인 탐색, 구간 지정/제거", "압축·해상도 변경·MP4/GIF 변환", "프레임 추출 → 이미지 편집으로 전달"],
  },
  {
    id: "evidence-manager",
    label: "증적 보관함",
    status: "planned",
    phase: 4,
    summary: "메타데이터·SHA-256·티켓별 관리",
    planned: ["검색, OS/유형/티켓 필터", "일괄 내보내기·삭제, 자동 삭제 기간", "현재는 '로컬 보관' 버튼으로 폴더 저장만 지원"],
  },
  { id: "settings", label: "설정", status: "partial", phase: 1, summary: "테마, 백엔드 상태, AI 사용 정책", planned: ["AI 제공자/API Key 관리(Phase 2)", "영어 UI"] },
];

export const STATUS_LABEL: Record<ModuleStatus, string> = {
  ready: "사용 가능",
  partial: "일부 제공",
  planned: "준비 중",
};
