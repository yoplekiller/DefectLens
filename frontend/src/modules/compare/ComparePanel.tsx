import { useState } from "react";
import { Button, SectionTitle } from "../../components/ui";
import type { Box } from "../annotation-editor/geometry";
import { useWorkspace } from "../annotation-editor/WorkspaceContext";
import type { ImageDoc } from "../image-input/loadImage";
import { SizeMismatchError, findDiffRegions, statusBarRegion, type DiffResult, type PixelImage } from "./diff";
import { IgnorePreview } from "./IgnorePreview";
import { regionsToAnnotations } from "./toAnnotations";

function pixels(doc: ImageDoc): PixelImage {
  const c = document.createElement("canvas");
  c.width = doc.width;
  c.height = doc.height;
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(doc.element, 0, 0, doc.width, doc.height);
  return { width: doc.width, height: doc.height, data: ctx.getImageData(0, 0, doc.width, doc.height).data };
}

const SENSITIVITY = [
  { label: "낮음 (큰 변화만)", threshold: 80 },
  { label: "보통", threshold: 40 },
  { label: "높음 (옅은 변화도)", threshold: 15 },
];

type Result = { diff: DiffResult; baseId: string; targetId: string; added: number | null };

/**
 * 정상 화면과 결함 화면을 픽셀로 비교해 달라진 영역을 찾는다. 이 PC 안에서만 계산(AI·네트워크 없음).
 * 원본은 읽기만 하고, 결과는 결함 화면에 편집 가능한 박스(source="diff")로만 추가한다.
 */
export function ComparePanel() {
  const { state, dispatch, style } = useWorkspace();
  const target = state.docs.find((d) => d.id === state.activeId) ?? null;
  const candidates = state.docs.filter((d) => d.id !== target?.id);
  const [baseId, setBaseId] = useState<string>("");
  const [ignoreBar, setIgnoreBar] = useState(true);
  const [sens, setSensRaw] = useState(1);
  const setSens = (v: number) => {
    setSensRaw(v);
    setResult(null);
  };
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** 결함 화면(doc id)별 사용자 무시 영역, 원본 픽셀 좌표 */
  const [ignoreByDoc, setIgnoreByDoc] = useState<Record<string, Box[]>>({});
  const userIgnores = target ? (ignoreByDoc[target.id] ?? []) : [];
  const setUserIgnores = (next: Box[]) => {
    if (!target) return;
    setIgnoreByDoc({ ...ignoreByDoc, [target.id]: next });
    setResult(null); // 조건이 바뀌면 이전 결과는 맞지 않으므로 지운다
  };

  const base = candidates.find((d) => d.id === baseId) ?? candidates[0] ?? null;

  const run = () => {
    if (!target || !base) return;
    setError(null);
    setResult(null);
    try {
      const ignore: Box[] = [...(ignoreBar ? [statusBarRegion(target.width, target.height)] : []), ...userIgnores];
      const diff = findDiffRegions(pixels(base), pixels(target), { threshold: SENSITIVITY[sens].threshold, ignore });
      setResult({ diff, baseId: base.id, targetId: target.id, added: null });
    } catch (e) {
      setError(e instanceof SizeMismatchError ? e.message : `비교하지 못했습니다: ${(e as Error).message}`);
    }
  };

  const add = (r: Result) => {
    const doc = state.docs.find((d) => d.id === r.targetId);
    if (!doc) {
      setError("비교한 결함 화면이 닫혀 있어 추가할 수 없습니다.");
      return;
    }
    const created = regionsToAnnotations(r.diff.regions, style, Math.max(2, Math.round(Math.min(doc.width, doc.height) / 200)), doc);
    for (const a of created) dispatch({ type: "edit", id: doc.id, action: { type: "add", annotation: a } });
    setResult({ ...r, added: created.length });
  };

  const nameOf = (d: ImageDoc) => d.name || "붙여넣은 이미지";

  return (
    <section className="space-y-3 rounded-lg border border-slate-200 p-4 dark:border-slate-800" data-testid="compare-panel">
      <SectionTitle>정상 화면과 비교 (AI 사용 안 함)</SectionTitle>
      {!target || candidates.length === 0 ? (
        <p className="text-sm text-slate-600 dark:text-slate-400" data-testid="compare-need-images">
          "이미지 편집"에서 <strong>정상 화면</strong>과 <strong>결함 화면</strong>을 둘 다 여세요. 현재 선택된 이미지를 결함 화면으로 봅니다.
        </p>
      ) : (
        <>
          <div className="grid gap-3 text-sm sm:grid-cols-2">
            <label className="flex flex-col gap-1">
              <span className="text-xs text-slate-500">정상 화면 (기준)</span>
              <select
                data-testid="compare-base"
                className="rounded border border-slate-300 bg-white px-2 py-1 dark:border-slate-700 dark:bg-slate-900"
                value={base?.id ?? ""}
                onChange={(e) => setBaseId(e.target.value)}
              >
                {candidates.map((d) => (
                  <option key={d.id} value={d.id}>
                    {nameOf(d)} ({d.width}×{d.height})
                  </option>
                ))}
              </select>
            </label>
            <div className="flex flex-col gap-1">
              <span className="text-xs text-slate-500">결함 화면 (현재 선택)</span>
              <span data-testid="compare-target" className="py-1">
                {nameOf(target)} ({target.width}×{target.height})
              </span>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-sm">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                data-testid="compare-ignore-bar"
                checked={ignoreBar}
                onChange={(e) => {
                  setIgnoreBar(e.target.checked);
                  setResult(null);
                }}
              />
              상단 상태바(시간·배터리) 무시
            </label>
            <label className="flex items-center gap-2">
              민감도
              <select
                data-testid="compare-sensitivity"
                className="rounded border border-slate-300 bg-white px-2 py-1 dark:border-slate-700 dark:bg-slate-900"
                value={sens}
                onChange={(e) => setSens(Number(e.target.value))}
              >
                {SENSITIVITY.map((s, i) => (
                  <option key={s.label} value={i}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
            <Button variant="primary" data-testid="compare-run" onClick={run}>
              차이 찾기
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <span data-testid="compare-ignore-count">직접 지정한 무시 영역 {userIgnores.length}개</span>
            {/* 항상 자리를 차지해 영역 추가 시 미리보기가 밀리지 않게 한다 */}
            <Button data-testid="compare-ignore-clear" disabled={userIgnores.length === 0} onClick={() => setUserIgnores([])}>
              무시 영역 모두 지우기
            </Button>
          </div>
          <IgnorePreview
            doc={target}
            statusBar={ignoreBar ? statusBarRegion(target.width, target.height) : null}
            ignores={userIgnores}
            found={result && result.targetId === target.id ? result.diff.regions : []}
            onAdd={(b) => setUserIgnores([...userIgnores, b])}
            onRemove={(i) => setUserIgnores(userIgnores.filter((_, j) => j !== i))}
          />
        </>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-600" data-testid="compare-error">
          {error}
        </p>
      )}
      {result && (
        <div className="space-y-2 text-sm" data-testid="compare-result">
          {result.diff.regions.length === 0 ? (
            <p data-testid="compare-none">달라진 영역을 찾지 못했습니다. 민감도를 높이거나 무시 영역을 확인하세요.</p>
          ) : (
            <>
              <p data-testid="compare-count">
                달라진 영역 {result.diff.regions.length}곳
                {result.diff.truncated ? ` (전체 ${result.diff.totalRegions}곳 중 큰 것부터)` : ""} · 변경 픽셀 {(result.diff.changedRatio * 100).toFixed(1)}%.
                다른 곳이 곧 결함이라는 뜻은 아닙니다(광고·시간·데이터 차이일 수 있음).
              </p>
              {result.added === null ? (
                <Button data-testid="compare-add" onClick={() => add(result)}>
                  결함 화면에 박스로 추가
                </Button>
              ) : (
                <p data-testid="compare-added" className="text-emerald-700 dark:text-emerald-400">
                  {result.added}개를 추가했습니다. "이미지 편집"에서 옮기거나 지울 수 있습니다(실행 취소 가능).
                </p>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
