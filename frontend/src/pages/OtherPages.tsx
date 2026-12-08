import type { Health } from "../core/api";
import { MODULES, STATUS_LABEL, type ModuleInfo, type ModuleStatus } from "../core/modules";
import type { ThemePref } from "../core/theme";
import { Button, Kbd, SectionTitle } from "../components/ui";

export function StatusBadge({ status }: { status: ModuleStatus }) {
  const cls = {
    ready: "bg-green-100 text-green-800 dark:bg-green-900/60 dark:text-green-200",
    partial: "bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-200",
    planned: "bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-300",
  }[status];
  return <span className={`shrink-0 whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] font-semibold ${cls}`}>{STATUS_LABEL[status]}</span>;
}

const SHORTCUTS: [string, string][] = [
  ["Ctrl+V", "이미지 붙여넣기"],
  ["Ctrl+O", "이미지 파일 열기"],
  ["V / R / E / A", "선택 / 사각형 / 원형 / 화살표"],
  ["T / N / H", "텍스트 / 번호 / 형광펜"],
  ["K / M", "불투명 마스킹 / 모자이크"],
  ["Del", "선택 객체 삭제"],
  ["방향키 (Shift)", "선택 객체 1px (10px) 이동"],
  ["Ctrl+Z / Ctrl+Y", "실행 취소 / 다시 실행"],
  ["Ctrl+C / Ctrl+S", "편집 이미지 복사 / 저장"],
  ["B", "원본 ↔ 편집 결과 전환"],
  ["휠 / + / - / 0 / 1", "확대·축소 / 화면 맞춤 / 100%"],
  ["Space + 드래그", "화면 이동"],
];

export function HomePage({ onNavigate, health }: { onNavigate: (id: ModuleInfo["id"]) => void; health: Health | null }) {
  return (
    <div className="mx-auto max-w-5xl space-y-8 p-8">
      <header>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-50">DefectLens</h1>
        <p className="mt-1 text-slate-600 dark:text-slate-300">
          QA 결함 증적 편집 도구 — 스크린샷을 붙여넣고, 표시하고, 바로 복사해서 티켓에 붙입니다.
        </p>
        <div className="mt-4 flex gap-2">
          <Button variant="primary" onClick={() => onNavigate("image-editor")} data-testid="start-editing">
            이미지 편집 시작
          </Button>
        </div>
      </header>

      <section>
        <SectionTitle>모듈 상태 (v0.1.0 · Phase 1)</SectionTitle>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {MODULES.filter((m) => m.id !== "home").map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => onNavigate(m.id)}
              className="rounded-lg border border-slate-200 bg-white p-4 text-left hover:border-blue-400 dark:border-slate-800 dark:bg-slate-900"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-900 dark:text-slate-100">{m.label}</span>
                <StatusBadge status={m.status} />
              </div>
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">{m.summary}</p>
              {m.status === "planned" && <p className="mt-1 text-xs text-slate-500">Phase {m.phase}에서 제공 예정</p>}
            </button>
          ))}
        </div>
      </section>

      <section className="grid gap-6 md:grid-cols-2">
        <div>
          <SectionTitle>단축키</SectionTitle>
          <table className="w-full text-sm">
            <tbody>
              {SHORTCUTS.map(([k, d]) => (
                <tr key={k} className="border-b border-slate-100 dark:border-slate-800">
                  <td className="py-1.5 pr-3">
                    <Kbd>{k}</Kbd>
                  </td>
                  <td className="py-1.5 text-slate-700 dark:text-slate-300">{d}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="space-y-3 text-sm text-slate-700 dark:text-slate-300">
          <SectionTitle>데이터 처리 원칙</SectionTitle>
          <ul className="list-disc space-y-1 pl-5">
            <li>원본 이미지는 수정·덮어쓰기하지 않습니다. 표시 객체는 별도 레이어입니다.</li>
            <li>외부 AI 전송은 기본 꺼짐이며, 켜져 있어도 보낼 때마다 보낼 내용을 먼저 확인받습니다. 피그마·Confluence 링크는 토큰을 설정했을 때만, "분석하기"를 누르면 그때 가져옵니다(AI 전송은 그다음 확인 화면에서 따로).</li>
            <li>이미지 편집은 브라우저 안에서만 처리되며 네트워크로 전송되지 않습니다.</li>
            <li>
              "로컬 보관"은 이 PC의 로컬 백엔드(127.0.0.1)에만 저장합니다
              {health ? ` → ${health.data_dir}` : " (현재 백엔드 미연결)"}.
            </li>
          </ul>
        </div>
      </section>
    </div>
  );
}

export function PlannedPage({ module }: { module: ModuleInfo }) {
  return (
    <div className="mx-auto max-w-3xl p-8" data-testid="planned-page">
      <div className="flex items-center gap-3">
        <h1 className="text-xl font-bold text-slate-900 dark:text-slate-50">{module.label}</h1>
        <StatusBadge status={module.status} />
      </div>
      <p className="mt-2 text-slate-600 dark:text-slate-300">
        이 기능은 아직 구현되지 않았습니다. <strong>Phase {module.phase}</strong>에서 제공할 예정이며, 현재 화면에는 동작하는 버튼이나 예시 데이터가 없습니다.
      </p>
      <SectionTitle>
        <span className="mt-6 block">계획된 내용</span>
      </SectionTitle>
      <ul className="list-disc space-y-1 pl-5 text-sm text-slate-700 dark:text-slate-300">
        {module.planned.map((p) => (
          <li key={p}>{p}</li>
        ))}
      </ul>
    </div>
  );
}

export function SettingsPage({ theme, setTheme, health }: { theme: ThemePref; setTheme: (t: ThemePref) => void; health: Health | null }) {
  return (
    <div className="mx-auto max-w-3xl space-y-8 p-8">
      <h1 className="text-xl font-bold text-slate-900 dark:text-slate-50">설정</h1>
      <section>
        <SectionTitle>화면</SectionTitle>
        <div className="flex gap-2" role="radiogroup" aria-label="테마">
          {(["system", "light", "dark"] as ThemePref[]).map((p) => (
            <Button key={p} active={theme === p} aria-pressed={theme === p} onClick={() => setTheme(p)}>
              {{ system: "시스템 설정", light: "라이트", dark: "다크" }[p]}
            </Button>
          ))}
        </div>
        <p className="mt-2 text-sm text-slate-500">언어: 한국어 (영어 UI는 준비 중)</p>
      </section>
      <section>
        <SectionTitle>로컬 백엔드</SectionTitle>
        {health ? (
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm text-slate-700 dark:text-slate-300" data-testid="backend-status">
            <dt className="text-slate-500">상태</dt>
            <dd className="text-green-700 dark:text-green-400">연결됨 (v{health.version})</dd>
            <dt className="text-slate-500">보관 위치</dt>
            <dd className="font-mono text-xs">{health.data_dir}</dd>
            <dt className="text-slate-500">업로드 한도</dt>
            <dd>{health.max_upload_mb} MB</dd>
          </dl>
        ) : (
          <p className="text-sm text-amber-700 dark:text-amber-400" data-testid="backend-status">
            미연결 — 이미지 편집·복사·다운로드 저장은 그대로 사용할 수 있고, "로컬 보관"만 비활성화됩니다.
          </p>
        )}
      </section>
      <section>
        <SectionTitle>AI 사용</SectionTitle>
        <p className="text-sm text-slate-700 dark:text-slate-300">
          외부 AI 전송은 서버를 켤 때마다 <strong>꺼짐</strong>으로 시작하고, 지금 상태와 켜기/끄기 버튼은 왼쪽 아래에 있습니다(외부 AI 제공자가 설정된 경우에만 켤 수 있음).
          켜져 있어도 보낼 때마다 보낼 내용을 확인받습니다. API Key·토큰은 백엔드 환경변수로만 설정합니다.
        </p>
        <p className="mt-1 text-sm text-slate-700 dark:text-slate-300" data-testid="ai-provider">
          AI 제공자: <strong>{health ? (health.ai_provider === "none" ? "없음 (none)" : health.ai_provider) : "확인 불가 (백엔드 미연결)"}</strong>
          {health?.ai_provider === "none" && " — 실제 AI 제공자는 아직 연결되지 않았습니다."}
        </p>
      </section>
    </div>
  );
}
