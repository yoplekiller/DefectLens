/**
 * Jira 등 결함 티켓 본문을 재현 절차 / 기대 결과 / 실제 결과로 나누는 순수 함수.
 * AI를 쓰지 않는다. 헤더로 확실히 구분되는 내용만 필드에 넣고,
 * 나머지는 추측하지 않고 `unparsed`에 원문 그대로 남긴다.
 */

export interface ParsedTicket {
  title?: string;
  steps: string[];
  expected?: string;
  actual?: string;
  /** 어느 필드에도 넣지 않은 원문(첫 헤더 앞 내용, 환경·비고 등 모르는 섹션). */
  unparsed: string;
}

export type SectionKind = "title" | "steps" | "expected" | "actual" | "other";

export interface HeaderMatch {
  kind: SectionKind;
  /** 같은 줄에서 헤더 뒤(콜론 다음)에 이어진 내용. */
  rest: string;
}

/** 공백 제거 + 소문자로 정규화한 헤더 이름. */
const LABELS: Record<SectionKind, string[]> = {
  title: ["제목", "요약", "이슈제목", "결함제목", "summary", "title"],
  steps: [
    "재현절차", "재현단계", "재현방법", "재현경로", "재현순서", "재현스텝", "테스트절차", "절차",
    "stepstoreproduce", "steps", "str", "reprosteps", "reproductionsteps", "howtoreproduce",
  ],
  expected: [
    "기대결과", "예상결과", "기대동작", "기대값",
    "expected", "expectedresult", "expectedresults", "expectedbehavior", "expectedbehaviour",
  ],
  actual: [
    "실제결과", "실제동작", "실제값", "현상", "문제현상", "발생현상",
    "actual", "actualresult", "actualresults", "actualbehavior", "actualbehaviour",
  ],
  // 알지만 필드로 옮기지 않는 섹션: 내용은 unparsed로 보낸다(앞 섹션에 섞이지 않게).
  other: [
    "환경", "테스트환경", "재현환경", "단말", "단말기", "기기", "버전", "앱버전", "빌드", "비고", "참고", "참고사항",
    "첨부", "첨부파일", "재현율", "재현빈도", "우선순위", "심각도", "전제조건", "사전조건", "설명",
    "environment", "env", "device", "os", "build", "version", "notes", "note", "attachments",
    "reproducibility", "frequency", "priority", "severity", "precondition", "preconditions", "description",
  ],
};

const LABEL_TO_KIND = new Map<string, SectionKind>();
for (const kind of Object.keys(LABELS) as SectionKind[]) for (const l of LABELS[kind]) LABEL_TO_KIND.set(l, kind);

/** 헤더는 짧다. 이보다 앞에서 콜론을 못 찾은 긴 줄은 헤더 검사 자체를 건너뛴다(긴 입력 성능). */
const MAX_HEADER_SCAN = 80;
const LEAD_DECOR = new Set([..."#*_[【<(■□▶▷►●○◆◇•·-–—>"]);
const TRAIL_DECOR = new Set([..."*_]】>)"]);
const isSpace = (c: string) => c.trim() === "";

function stripDecoration(s: string): string {
  let start = 0;
  let end = s.length;
  const trimLead = () => {
    while (start < end && (isSpace(s[start]) || LEAD_DECOR.has(s[start]))) start++;
  };
  trimLead();
  // Jira 위키 제목: h1. ~ h6.
  const h = /^h[1-6]\.\s*/i.exec(s.slice(start, start + 4));
  if (h) start += h[0].length;
  // "1. 재현 절차" 같은 번호 붙은 템플릿 헤더
  const n = /^\d{1,2}[.)]\s*/.exec(s.slice(start, start + 5));
  if (n) start += n[0].length;
  trimLead();
  while (end > start && (isSpace(s[end - 1]) || TRAIL_DECOR.has(s[end - 1]))) end--;
  return s.slice(start, end);
}

const normalize = (s: string) => s.replace(/\s+/g, "").toLowerCase();

/** 한 줄이 섹션 헤더인지 판단한다. 헤더 이름과 정확히 같을 때만 헤더로 본다. */
export function matchHeader(line: string): HeaderMatch | null {
  const s = line.trim();
  if (!s) return null;
  const head = s.slice(0, MAX_HEADER_SCAN);
  const colon = head.search(/[:：]/);
  if (colon >= 0) {
    const kind = LABEL_TO_KIND.get(normalize(stripDecoration(s.slice(0, colon))));
    if (kind) {
      const rest = s.slice(colon + 1).replace(/^[\s*_]+/, "");
      return { kind, rest: /^[\s*_]*$/.test(rest) ? "" : rest.trim() };
    }
  }
  if (s.length > MAX_HEADER_SCAN) return null;
  const kind = LABEL_TO_KIND.get(normalize(stripDecoration(s)));
  return kind ? { kind, rest: "" } : null;
}

/**
 * 목록 기호: "1." "1)" "1:" "(1)" "Step 1:" "-" "*" "•" "#"(Jira 번호 목록) "①".
 * 숫자 뒤에 숫자가 이어지면(2.5초, 10:30) 번호로 보지 않는다.
 */
const STEP_MARKER = /^(?:(?:step\s*)?\d+\s*[.):](?!\d)|\(\d+\)|[-*•·#]+|[①-⑳])\s*/i;

function toSteps(lines: string[]): string[] {
  const items = lines.map((l) => l.trim()).filter(Boolean);
  const marked = items.map((l) => STEP_MARKER.exec(l));
  if (!marked.some(Boolean)) return items;
  const steps: string[] = [];
  items.forEach((line, i) => {
    const m = marked[i];
    if (m) {
      const text = line.slice(m[0].length).trim();
      if (text) steps.push(text);
    } else if (steps.length > 0) {
      steps[steps.length - 1] += ` ${line}`;
    } else {
      steps.push(line);
    }
  });
  return steps;
}

const joinText = (lines: string[], sep = "\n") => lines.map((l) => l.trim()).filter(Boolean).join(sep);

export function parseTicket(text: string): ParsedTicket {
  const buckets: Record<"title" | "steps" | "expected" | "actual" | "unparsed", string[]> = {
    title: [],
    steps: [],
    expected: [],
    actual: [],
    unparsed: [],
  };
  let current: keyof typeof buckets = "unparsed";

  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    const h = matchHeader(line);
    if (!h) {
      buckets[current].push(line);
      continue;
    }
    if (h.kind === "other") {
      current = "unparsed";
      buckets.unparsed.push(line.trim());
    } else {
      current = h.kind;
      if (h.rest) buckets[current].push(h.rest);
    }
  }

  const result: ParsedTicket = {
    steps: toSteps(buckets.steps),
    unparsed: buckets.unparsed
      .map((l) => l.trimEnd())
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim(),
  };
  const title = joinText(buckets.title, " ");
  const expected = joinText(buckets.expected);
  const actual = joinText(buckets.actual);
  if (title) result.title = title;
  if (expected) result.expected = expected;
  if (actual) result.actual = actual;
  return result;
}

/** 헤더로 인식해 채운 필드가 하나라도 있는지. */
export function hasParsedFields(r: ParsedTicket): boolean {
  return Boolean(r.title || r.expected || r.actual || r.steps.length);
}
