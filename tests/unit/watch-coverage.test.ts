import { describe, expect, it } from "vitest";
import {
  acceptClaim,
  coveredLength,
  isComplete,
  mergeIntervals,
  type Interval,
} from "@/modules/progress/coverage";

describe("mergeIntervals", () => {
  it("joins overlapping and touching intervals and sorts them", () => {
    expect(
      mergeIntervals([
        [10, 20],
        [0, 5],
        [5, 8],
        [15, 30],
      ]),
    ).toEqual([
      [0, 8],
      [10, 30],
    ]);
  });
  it("drops empty, inverted and non-finite intervals", () => {
    expect(
      mergeIntervals([
        [5, 5],
        [9, 3],
        [Number.NaN, 4],
        [0, Infinity],
        [1, 2],
      ]),
    ).toEqual([[1, 2]]);
  });
  it("does not change its input", () => {
    const input: Interval[] = [
      [5, 6],
      [1, 2],
    ];
    mergeIntervals(input);
    expect(input).toEqual([
      [5, 6],
      [1, 2],
    ]);
  });
});

describe("coveredLength", () => {
  it("counts overlapping seconds once", () => {
    expect(
      coveredLength([
        [0, 10],
        [5, 15],
        [5, 15],
      ]),
    ).toBe(15);
  });
});

describe("acceptClaim", () => {
  it("accepts an honest claim in full", () => {
    const r = acceptClaim([[0, 15]], { durationSec: 100, budgetSec: 20 });
    expect(r).toEqual({
      intervals: [[0, 15]],
      acceptedSec: 15,
      rejectedSec: 0,
    });
  });
  it("cuts a claim that real time cannot explain, keeping the earliest seconds", () => {
    const r = acceptClaim([[0, 100]], { durationSec: 100, budgetSec: 7 });
    expect(r.intervals).toEqual([[0, 7]]);
    expect(r.acceptedSec).toBe(7);
    expect(r.rejectedSec).toBe(93);
  });
  it("counts duplicates and overlaps once against the budget", () => {
    const r = acceptClaim(
      [
        [0, 10],
        [0, 10],
        [5, 10],
      ],
      { durationSec: 100, budgetSec: 10 },
    );
    expect(r.acceptedSec).toBe(10);
    expect(r.rejectedSec).toBe(15);
  });
  it("clips to the video and ignores nonsense", () => {
    const r = acceptClaim(
      [
        [-5, 4],
        [95, 500],
        [8, 2],
        [Number.NaN, 3],
      ],
      { durationSec: 100, budgetSec: 1000 },
    );
    expect(r.intervals).toEqual([
      [0, 4],
      [95, 100],
    ]);
    expect(r.acceptedSec).toBe(9);
  });
  it("accepts nothing when there is no budget", () => {
    expect(
      acceptClaim([[0, 10]], { durationSec: 100, budgetSec: 0 }).acceptedSec,
    ).toBe(0);
  });
});

describe("isComplete", () => {
  it("allows the tolerance at the end, and no more", () => {
    expect(isComplete(98, 100, 2)).toBe(true);
    expect(isComplete(97.9, 100, 2)).toBe(false);
    expect(isComplete(100, 100, 2)).toBe(true);
  });
  it("a zero-length video is never complete", () => {
    expect(isComplete(0, 0, 2)).toBe(false);
  });
});
