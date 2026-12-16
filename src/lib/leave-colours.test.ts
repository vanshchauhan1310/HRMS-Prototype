import { describe, expect, it } from "vitest";
import { leaveTone } from "./leave-colours";

describe("leaveTone (REQ-028)", () => {
  it("PL, CL, SL, CO and OD each have their own colour", () => {
    const chips = ["PL", "CL", "SL", "CO", "OD"].map((c) => leaveTone(c).chip);
    expect(new Set(chips).size).toBe(5);
    expect(leaveTone("sl").chip).toContain("rose");
    expect(leaveTone("OD").chip).toContain("orange");
    expect(leaveTone("EL")).toBe(leaveTone("PL"));
  });
  it("any other code gets a fixed colour that is not grey", () => {
    for (const code of ["ML", "LOP", "BL", "WFH"]) {
      expect(leaveTone(code)).toBe(leaveTone(code.toLowerCase()));
      expect(leaveTone(code).chip).not.toContain("bg-muted");
    }
  });
});
