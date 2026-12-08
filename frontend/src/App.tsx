import { useEffect, useState } from "react";
import { fetchAiStatus, fetchHealth, setAiExternal, type AiGateStatus, type Health } from "./core/api";
import { MODULES, type ModuleInfo } from "./core/modules";
import { useTheme } from "./core/theme";
import { WorkspaceProvider } from "./modules/annotation-editor/WorkspaceContext";
import { AiAnalysisPage } from "./pages/AiAnalysisPage";
import { ImageEditorPage } from "./pages/ImageEditorPage";
import { ProjectPage } from "./pages/ProjectPage";
import { QuickAnalysisPage } from "./pages/QuickAnalysisPage";
import { HomePage, PlannedPage, SettingsPage, StatusBadge } from "./pages/OtherPages";

type PageId = ModuleInfo["id"];

function useHealth(): [Health | null, AiGateStatus | null, (s: AiGateStatus) => void] {
  const [health, setHealth] = useState<Health | null>(null);
  const [ai, setAi] = useState<AiGateStatus | null>(null);
  useEffect(() => {
    let alive = true;
    const poll = async () => {
      const [h, a] = await Promise.all([fetchHealth(), fetchAiStatus()]);
      if (alive) {
        setHealth(h);
        setAi(a);
      }
    };
    void poll();
    const id = window.setInterval(poll, 15000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, []);
  return [health, ai, setAi];
}

/** 왼쪽 아래 외부 AI 전송 상태 + 켜기/끄기. 켜도 보낼 때마다 확인 화면은 그대로 뜬다. */
function ExternalToggle({ ai, onChange }: { ai: AiGateStatus | null; onChange: (s: AiGateStatus) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const on = !!ai?.external_enabled;
  const canToggle = !!ai?.external;
  const disabledReason = !ai ? "백엔드 미연결" : !ai.external ? `외부 AI 제공자가 설정되지 않음 (현재: ${ai.provider})` : undefined;

  const toggle = async () => {
    setBusy(true);
    setError(null);
    try {
      onChange(await setAiExternal(!on));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-0.5">
      <div className="flex items-center justify-between gap-2">
        <span className={on ? "text-amber-700 dark:text-amber-400" : "text-slate-500"} data-testid="external-indicator">
          외부 AI 전송: {on ? `켜짐 (${ai?.provider})` : "꺼짐"}
        </span>
        <button
          type="button"
          data-testid="external-toggle"
          aria-pressed={on}
          disabled={!canToggle || busy}
          title={disabledReason ?? (on ? "외부 AI 전송 끄기" : "외부 AI 전송 켜기 (보낼 때마다 확인은 그대로)")}
          onClick={() => void toggle()}
          className="rounded border border-slate-300 px-1.5 py-0.5 text-[11px] text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          {on ? "끄기" : "켜기"}
        </button>
      </div>
      {error && (
        <div className="text-red-700 dark:text-red-400" role="alert" data-testid="external-toggle-error">
          {error}
        </div>
      )}
    </div>
  );
}

export default function App() {
  const [page, setPage] = useState<PageId>(() => (location.hash.slice(1) as PageId) || "project");
  const [theme, setTheme] = useTheme();
  const [health, ai, setAi] = useHealth();

  useEffect(() => {
    history.replaceState(null, "", `#${page}`);
  }, [page]);

  const module = MODULES.find((m) => m.id === page) ?? MODULES[0];

  return (
    <WorkspaceProvider>
      <div className="flex h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
        <nav className="flex w-56 shrink-0 flex-col border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900" aria-label="주 메뉴">
          <div className="px-4 py-3">
            <div className="text-base font-bold tracking-tight">DefectLens</div>
            <div className="text-[11px] text-slate-500">QA 결함 증적 도구 · v0.1.0</div>
          </div>
          <ul className="flex-1 space-y-0.5 px-2">
            {MODULES.map((m) => (
              <li key={m.id}>
                <button
                  type="button"
                  aria-current={page === m.id ? "page" : undefined}
                  data-testid={`nav-${m.id}`}
                  onClick={() => setPage(m.id)}
                  className={`flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left text-sm ${
                    page === m.id
                      ? "bg-blue-600 text-white"
                      : m.status === "planned"
                        ? "text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
                        : "text-slate-800 hover:bg-slate-100 dark:text-slate-100 dark:hover:bg-slate-800"
                  }`}
                >
                  <span>{m.label}</span>
                  {m.status === "planned" && page !== m.id && <StatusBadge status="planned" />}
                </button>
              </li>
            ))}
          </ul>
          <div className="border-t border-slate-200 px-4 py-2 text-[11px] dark:border-slate-800">
            <span className={health ? "text-green-700 dark:text-green-400" : "text-slate-500"} data-testid="backend-indicator">
              ● 로컬 백엔드 {health ? "연결됨" : "미연결"}
            </span>
            <ExternalToggle ai={ai} onChange={setAi} />
          </div>
        </nav>
        <main className="min-w-0 flex-1 overflow-auto">
          {page === "image-editor" ? (
            <ImageEditorPage health={health} />
          ) : page === "home" ? (
            <HomePage onNavigate={setPage} health={health} />
          ) : page === "project" ? (
            <ProjectPage onNavigate={setPage} />
          ) : page === "quick" ? (
            <QuickAnalysisPage onNavigate={setPage} />
          ) : page === "ai-analysis" ? (
            <AiAnalysisPage />
          ) : page === "settings" ? (
            <SettingsPage theme={theme} setTheme={setTheme} health={health} />
          ) : (
            <PlannedPage module={module} />
          )}
        </main>
      </div>
    </WorkspaceProvider>
  );
}
