import { describe, expect, it } from "vitest";
import { toCsv } from "@/server/http/csv";

describe("toCsv", () => {
  it("prefixes a leading formula character with a single quote", () => {
    const csv = toCsv(
      [{ reason: "=1+1", count: 3 }],
      [
        { key: "reason", header: "Reason" },
        { key: "count", header: "Count" },
      ],
    );
    const lines = csv.trim().split("\r\n");
    expect(lines[0]).toBe('"Reason","Count"');
    expect(lines[1]).toBe('"\'=1+1","3"');
  });

  it("quotes and prefixes a value that also contains a comma", () => {
    const csv = toCsv(
      [{ reason: "@SUM(1,2)", count: 1 }],
      [
        { key: "reason", header: "Reason" },
        { key: "count", header: "Count" },
      ],
    );
    const lines = csv.trim().split("\r\n");
    expect(lines[1]).toBe('"\'@SUM(1,2)","1"');
  });

  it("quotes every cell", () => {
    expect(toCsv([{ a: "x" }], [{ key: "a", header: "A" }])).toBe(
      '"A"\r\n"x"\r\n',
    );
  });

  it("guards a formula after a semicolon, a tab, a lone CR or a line break", () => {
    const cell = (value: string) =>
      toCsv([{ a: value }], [{ key: "a", header: "A" }]).split("\r\n")[1];
    expect(cell("x;=cmd()")).toBe('"x;\'=cmd()"');
    expect(cell("x; =cmd()")).toBe('"x; \'=cmd()"');
    expect(cell("x,+1")).toBe('"x,\'+1"');
    expect(cell("x\t@A1")).toBe('"x\t\'@A1"');
    expect(cell("x\r=1+1")).toBe('"x\r\'=1+1"');
    expect(cell("x\n-2")).toBe('"x\n\'-2"');
    expect(cell("  =1+1")).toBe('"  \'=1+1"');
    expect(cell("a;b;=c")).toBe('"a;b;\'=c"');
  });

  it("escapes embedded quotes and keeps ordinary text intact", () => {
    const cell = (value: string) =>
      toCsv([{ a: value }], [{ key: "a", header: "A" }]).split("\r\n")[1];
    expect(cell('say "hi"')).toBe('"say ""hi"""');
    expect(cell("a-b = c")).toBe('"a-b = c"');
  });

  it("leaves an ordinary value untouched", () => {
    const csv = toCsv(
      [{ reason: "Off-brand tone", count: 1 }],
      [
        { key: "reason", header: "Reason" },
        { key: "count", header: "Count" },
      ],
    );
    expect(csv).toContain('"Off-brand tone","1"');
  });
});
