import { useEffect, useState, type ChangeEvent, type ReactNode } from "react";
import { Button, SectionTitle } from "../components/ui";
import { AiSendPanel } from "../modules/ai-analysis/AiSendPanel";
import { ComparePanel } from "../modules/compare/ComparePanel";
import { hasParsedFields, parseTicket } from "../modules/issue-parser/parseTicket";

interface TicketFields {
  title: string;
  steps: string; // 한 줄에 한 단계
  expected: string;
  actual: string;
  unparsed: string;
}

const EMPTY: TicketFields = { title: "", steps: "", expected: "", actual: "", unparsed: "" };
const STORAGE_KEY = "defectlens.ticket-input";

/** 다른 메뉴로 갔다 와도 입력이 남도록 탭 단위(sessionStorage)로만 보관한다. 네트워크 전송 없음. */
function useSessionState<T>(key: string, initial: T): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = sessionStorage.getItem(key);
      return raw ? { ...initial, ...JSON.parse(raw) } : initial;
    } catch {
      return initial;
    }
  });
  useEffect(() => {
    sessionStorage.setItem(key, JSON.stringify(value));
  }, [key, value]);
  return [value, setValue];
}

const inputCls =
  "w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-blue-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100";

function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block space-y-1">
      <span className="text-sm font-medium text-slate-700 dark:text-slate-200">{label}</span>
      {children}
      {hint && <span className="block text-xs text-slate-500">{hint}</span>}
    </label>
  );
}

export function AiAnalysisPage() {
  const [raw, setRaw] = useSessionState<{ body: string }>(`${STORAGE_KEY}.raw`, { body: "" });
  const [fields, setFields] = useSessionState<TicketFields>(STORAGE_KEY, EMPTY);
  const [message, setMessage] = useState<{ kind: "info" | "warn"; text: string } | null>(null);

  const set = (k: keyof TicketFields) => (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setFields({ ...fields, [k]: e.target.value });

  const fill = () => {
    const r = parseTicket(raw.body);
    setFields({
      title: r.title ?? "",
      steps: r.steps.join("\n"),
      expected: r.expected ?? "",
      actual: r.actual ?? "",
      unparsed: r.unparsed,
    });
    if (!hasParsedFields(r)) {
      setMessage({
        kind: "warn",
        text: "재현 절차 / 기대 결과 / 실제 결과 헤더를 찾지 못해 아무 칸도 채우지 않았습니다. 본문은 '인식 못한 내용'에 그대로 두었으니 직접 나눠 입력하세요.",
      });
      return;
    }
    const filled = [
      r.title && "제목",
      r.steps.length > 0 && `재현 절차 ${r.steps.length}단계`,
      r.expected && "기대 결과",
      r.actual && "실제 결과",
    ].filter(Boolean);
    const leftover = r.unparsed ? ` 인식 못한 내용 ${r.unparsed.split("\n").length}줄은 아래에 따로 남겼습니다.` : "";
    setMessage({ kind: "info", text: `${filled.join(", ")}을(를) 채웠습니다.${leftover} 결과를 확인하고 고쳐 쓰세요.` });
  };

  const clearAll = () => {
    setRaw({ body: "" });
    setFields(EMPTY);
    setMessage(null);
  };

  const stepCount = fields.steps.split("\n").filter((l) => l.trim()).length;

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-8" data-testid="ai-analysis-page">
      <header>
        <h1 className="text-xl font-bold text-slate-900 dark:text-slate-50">AI 결함 분석</h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
          티켓 본문 붙여넣기 → 재현 절차·기대 결과·실제 결과 자동 나누기는 이 PC 안에서만 처리합니다(AI·네트워크 사용 안 함). AI 분석은 아래에서 보낼 내용을 확인한 뒤에만 전송됩니다.
        </p>
      </header>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="space-y-3">
          <SectionTitle>티켓 본문 붙여넣기</SectionTitle>
          <textarea
            data-testid="ticket-body"
            aria-label="티켓 본문"
            className={`${inputCls} h-80 font-mono text-xs`}
            placeholder={"Jira 티켓 본문을 통째로 붙여넣으세요.\n\n재현 절차\n1. 앱 실행\n2. 로그인 버튼 탭\n\n기대 결과\n메인 화면으로 이동\n\n실제 결과\n흰 화면 표시"}
            value={raw.body}
            onChange={(e) => setRaw({ body: e.target.value })}
          />
          <div className="flex gap-2">
            <Button variant="primary" data-testid="parse-ticket" disabled={!raw.body.trim()} onClick={fill}>
              본문에서 칸 채우기
            </Button>
            <Button variant="ghost" data-testid="clear-ticket" onClick={clearAll}>
              모두 지우기
            </Button>
          </div>
          <p className="text-xs text-slate-500">
            "칸 채우기"는 오른쪽 칸을 본문 분석 결과로 덮어씁니다. 헤더로 확실히 구분되는 내용만 채우고, 나머지는 추측하지 않습니다.
          </p>
          {message && (
            <p
              role="status"
              data-testid="parse-message"
              className={`rounded-md px-3 py-2 text-sm ${
                message.kind === "warn"
                  ? "bg-amber-50 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200"
                  : "bg-blue-50 text-blue-900 dark:bg-blue-950/60 dark:text-blue-200"
              }`}
            >
              {message.text}
            </p>
          )}
        </section>

        <section className="space-y-3">
          <SectionTitle>결함 정보 (직접 입력·수정 가능)</SectionTitle>
          <Field label="제목">
            <input data-testid="field-title" className={inputCls} value={fields.title} onChange={set("title")} />
          </Field>
          <Field label={`재현 절차${stepCount ? ` (${stepCount}단계)` : ""}`} hint="한 줄에 한 단계">
            <textarea data-testid="field-steps" className={`${inputCls} h-28`} value={fields.steps} onChange={set("steps")} />
          </Field>
          <Field label="기대 결과">
            <textarea data-testid="field-expected" className={`${inputCls} h-16`} value={fields.expected} onChange={set("expected")} />
          </Field>
          <Field label="실제 결과">
            <textarea data-testid="field-actual" className={`${inputCls} h-16`} value={fields.actual} onChange={set("actual")} />
          </Field>
          <Field label="인식 못한 내용" hint="헤더 앞 내용이나 환경·비고 같은 섹션. 필요하면 위 칸으로 옮겨 적으세요.">
            <textarea data-testid="field-unparsed" className={`${inputCls} h-16 text-slate-600`} value={fields.unparsed} onChange={set("unparsed")} />
          </Field>
        </section>
      </div>

      <AiSendPanel
        issue={{
          title: fields.title,
          steps: fields.steps.split("\n").map((l) => l.trim()).filter(Boolean),
          expected: fields.expected,
          actual: fields.actual,
        }}
      />

      <ComparePanel />
    </div>
  );
}
