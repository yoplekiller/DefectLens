/**
 * Single source of truth for which feature modules exist and whether they work.
 * The sidebar and home screen read this, so an unbuilt module can never look finished.
 */
export type ModuleStatus = "ready" | "partial" | "planned";

export interface ModuleInfo {
  id: "home" | "project" | "quick" | "ai-analysis" | "image-editor" | "evidence-bridge" | "video-editor" | "evidence-manager" | "settings";
  label: string;
  status: ModuleStatus;
  phase: number;
  summary: string;
  planned: string[];
}

export const MODULES: ModuleInfo[] = [
  { id: "home", label: "홈", status: "ready", phase: 1, summary: "모듈 상태와 단축키 안내", planned: [] },
  {
    id: "project",
    label: "프로젝트 분석",
    status: "partial",
    phase: 2,
    summary: "프로젝트에 피그마 화면 PNG(내보낸 파일, 토큰 불필요)와 기획서 링크를 한 번 넣기 → 사진만 넣고 분석하기. 비교할 화면은 사진과 모양으로 자동 추천(실제 화면 7장·사진 1장에서 1위 맞음, 비슷한 상태 화면 3개 동점), 기획서 부분은 화면 이름으로 추천, 둘 다 바꿀 수 있음. 피그마 링크 방식은 토큰 필요·실제 호출 안 해 봄",
    planned: ["추천 정확도 측정 (실제 사진 여러 장)", "피그마 링크 방식: 화면이 한 프레임 안에 묶인 파일 지원 + 실제 호출 확인 (토큰 설정 후)"],
  },
  {
    id: "quick",
    label: "간단 분석",
    status: "partial",
    phase: 2,
    summary: "① 피그마 링크/PNG ② Confluence 링크/붙여넣기 ③ 사진·영상 장면 → 분석하기 한 번 (링크는 토큰 설정 시 분석하기 때 자동으로 가져옴. Confluence·Gemini 실제 호출 확인, 피그마 실제 호출은 아직 검증 안 함)",
    planned: ["피그마 링크·Confluence 링크 실제 연결 확인 (토큰 설정 후)", "영상 여러 장면 한 번에 비교"],
  },
  {
    id: "ai-analysis",
    label: "AI 결함 분석",
    status: "partial",
    phase: 2,
    summary: "티켓 본문 나누기 · 정상 화면 비교(로컬) · 전송 확인(티켓 기준 / 시안과 비교) · AI 결과를 편집 가능한 표시로 추가 (Gemini 제공자는 평가 CLI 실측·앱 화면 실제 전송 확인, Anthropic 실제 호출은 아직 검증 안 함)",
    planned: [
      "실제 AI 호출 실측·IoU 측정 (유료 API — API 키 설정 후)",
      "시안(피그마) 비교 실측: 탐지율·오탐률 (유료 API)",
    ],
  },
  {
    id: "image-editor",
    label: "이미지 편집",
    status: "ready",
    phase: 1,
    summary: "붙여넣기 → 박스·화살표·번호·설명 → 자르기(비파괴) → 복사/저장",
    planned: ["고객사별 스타일 프리셋", "재현 절차 다중 이미지 배치"],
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
