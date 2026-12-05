import { describe, expect, it } from "vitest";
import { hasParsedFields, matchHeader, parseTicket } from "./parseTicket";

describe("parseTicket — 기본 섹션", () => {
  it("한국어 헤더(재현 절차/기대 결과/실제 결과)를 나눈다", () => {
    const r = parseTicket(
      ["재현 절차", "1. 앱 실행", "2. 로그인 버튼 탭", "3. 비밀번호 입력 후 확인", "", "기대 결과", "메인 화면으로 이동", "", "실제 결과", "흰 화면이 표시됨"].join("\n"),
    );
    expect(r.steps).toEqual(["앱 실행", "로그인 버튼 탭", "비밀번호 입력 후 확인"]);
    expect(r.expected).toBe("메인 화면으로 이동");
    expect(r.actual).toBe("흰 화면이 표시됨");
    expect(r.unparsed).toBe("");
  });

  it("영어 헤더(Steps to Reproduce/Expected Result/Actual Result)를 나눈다", () => {
    const r = parseTicket(
      ["Steps to Reproduce:", "1) Open the app", "2) Tap Login", "Expected Result:", "Home screen is shown", "Actual Result:", "App crashes"].join("\n"),
    );
    expect(r.steps).toEqual(["Open the app", "Tap Login"]);
    expect(r.expected).toBe("Home screen is shown");
    expect(r.actual).toBe("App crashes");
  });

  it("헤더 대소문자·공백·전각 콜론 차이를 무시한다", () => {
    const r = parseTicket(["STEPS TO REPRODUCE", "- a", "기대결과：", "b", "actual results", "c"].join("\n"));
    expect(r.steps).toEqual(["a"]);
    expect(r.expected).toBe("b");
    expect(r.actual).toBe("c");
  });

  it("섹션 순서가 바뀌어도 맞게 채운다", () => {
    const r = parseTicket(["실제 결과", "앱 종료", "재현 절차", "1. 결제 진입", "기대 결과", "결제 완료"].join("\n"));
    expect(r.actual).toBe("앱 종료");
    expect(r.steps).toEqual(["결제 진입"]);
    expect(r.expected).toBe("결제 완료");
  });

  it("제목/Summary 헤더를 title로 읽는다", () => {
    expect(parseTicket("제목: [AOS] 로그인 후 흰 화면\n재현 절차\n1. 로그인").title).toBe("[AOS] 로그인 후 흰 화면");
    expect(parseTicket("Summary\nCrash on checkout").title).toBe("Crash on checkout");
  });
});

describe("parseTicket — 헤더 형태", () => {
  it("헤더 줄에 내용이 같이 있으면(헤더: 내용) 내용을 살린다", () => {
    const r = parseTicket("기대 결과: 토스트 노출\n실제 결과: 아무 반응 없음\n추가로 로그 에러 발생");
    expect(r.expected).toBe("토스트 노출");
    expect(r.actual).toBe("아무 반응 없음\n추가로 로그 에러 발생");
  });

  it("Jira 위키·마크다운 장식(h3. / ### / *굵게* / [대괄호] / ■ / 번호)을 벗긴다", () => {
    for (const header of ["h3. 재현 절차", "### 재현 절차", "*재현 절차*", "**재현 절차:**", "[재현 절차]", "【재현 절차】", "■ 재현 절차", "1. 재현 절차", "<재현 절차>"]) {
      expect(matchHeader(header)?.kind, header).toBe("steps");
    }
  });

  it("헤더 단어로 시작하는 일반 문장은 헤더로 보지 않는다", () => {
    expect(matchHeader("Expected the button to be blue")).toBeNull();
    expect(matchHeader("실제 결과 확인 필요")).toBeNull();
    expect(matchHeader("1. 기대 결과 화면 캡처")).toBeNull();
  });

  it("같은 섹션이 두 번 나오면 이어 붙인다", () => {
    const r = parseTicket("기대 결과\nA\n실제 결과\nB\n기대 결과\nC");
    expect(r.expected).toBe("A\nC");
  });
});

describe("parseTicket — 재현 절차 목록", () => {
  it("여러 목록 기호(1. 1) (1) - * • # ①)를 제거한다", () => {
    const r = parseTicket(["재현 절차", "1. a", "2) b", "(3) c", "- d", "* e", "• f", "# g", "④ h", "Step 9: i", "10.j"].join("\n"));
    expect(r.steps).toEqual(["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"]);
  });

  it("목록 기호 없는 줄은 앞 단계의 이어지는 설명으로 붙인다", () => {
    const r = parseTicket(["재현 절차", "1. 장바구니 진입", "   (상품 2개 이상 담긴 상태)", "2. 결제하기 탭"].join("\n"));
    expect(r.steps).toEqual(["장바구니 진입 (상품 2개 이상 담긴 상태)", "결제하기 탭"]);
  });

  it("목록 기호가 하나도 없으면 줄마다 한 단계로 본다", () => {
    expect(parseTicket("재현 절차\n앱 실행\n로그인\n").steps).toEqual(["앱 실행", "로그인"]);
  });

  it("숫자로 시작하는 일반 내용(2.5초 / 100원)은 번호로 오인하지 않는다", () => {
    expect(parseTicket("재현 절차\n- 2.5초 대기\n- 100원 결제").steps).toEqual(["2.5초 대기", "100원 결제"]);
  });
});

describe("parseTicket — 인식 못한 내용", () => {
  it("헤더가 하나도 없으면 전부 unparsed로 남기고 아무 필드도 추측하지 않는다", () => {
    const body = "로그인하면 흰 화면이 나옵니다.\n갤럭시 S24에서 재현됨";
    const r = parseTicket(body);
    expect(r).toEqual({ steps: [], unparsed: body });
    expect(hasParsedFields(r)).toBe(false);
  });

  it("첫 헤더 앞의 내용과 모르는 섹션(환경/Environment)은 unparsed로 보낸다", () => {
    const r = parseTicket(["PROJ-123 로그인 오류", "재현 절차", "1. 로그인", "환경", "iOS 17.2 / iPhone 15", "기대 결과", "성공"].join("\n"));
    expect(r.steps).toEqual(["로그인"]);
    expect(r.expected).toBe("성공");
    expect(r.unparsed).toBe("PROJ-123 로그인 오류\n환경\niOS 17.2 / iPhone 15");
  });

  it("내용이 빈 섹션은 필드를 만들지 않는다", () => {
    const r = parseTicket("재현 절차\n\n기대 결과\n   \n실제 결과\n오류");
    expect(r.steps).toEqual([]);
    expect(r.expected).toBeUndefined();
    expect(r.actual).toBe("오류");
    expect("expected" in r).toBe(false);
  });
});

describe("parseTicket — 경계 입력", () => {
  it("빈 입력·공백만 있는 입력", () => {
    expect(parseTicket("")).toEqual({ steps: [], unparsed: "" });
    expect(parseTicket(" \n\t\n ")).toEqual({ steps: [], unparsed: "" });
  });

  it("CRLF 줄바꿈(Windows 복사)을 처리한다", () => {
    const r = parseTicket("재현 절차\r\n1. a\r\n기대 결과\r\nb\r\n");
    expect(r.steps).toEqual(["a"]);
    expect(r.expected).toBe("b");
  });

  it("매우 긴 입력(1만 단계, 약 20만 자)도 빠르게 처리한다", () => {
    const lines = ["재현 절차", ...Array.from({ length: 10_000 }, (_, i) => `${i + 1}. 단계 ${i + 1} 버튼을 탭한다`), "기대 결과", "완료"];
    const started = performance.now();
    const r = parseTicket(lines.join("\n"));
    const ms = performance.now() - started;
    expect(r.steps).toHaveLength(10_000);
    expect(r.steps[9_999]).toBe("단계 10000 버튼을 탭한다");
    expect(r.expected).toBe("완료");
    expect(ms).toBeLessThan(1000);
  });

  it("한 줄이 매우 길어도 정규식이 멈추지 않는다", () => {
    const long = "*".repeat(50_000) + "a";
    const started = performance.now();
    parseTicket(`재현 절차\n${long}\n${"[".repeat(50_000)}`);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});
