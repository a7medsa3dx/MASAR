import {test} from "node:test";
import assert from "node:assert/strict";
import {isReportExemptionDate} from "../platform/company-report-exemption-view.mjs";

test("report exemptions accept only a real calendar day no later than today in Cairo",()=>{
  const today="2026-12-12";
  for(const valid of [today,"2026-12-11","2024-02-29"])assert.equal(isReportExemptionDate(valid,today),true);
  for(const invalid of ["2026-12-13","2026-02-29","2026-04-31","2026-12-02T00:00:00","0000-01-01","",null])
    assert.equal(isReportExemptionDate(invalid,today),false);
});

test("Cairo deadline uses the correct seasonal offset and refuses gap or overlap",async()=>{
  const {cairoReportDeadline}=await import("../platform/company-report-exemption-view.mjs");
  assert.equal(cairoReportDeadline("2026-01-15T16:30"),"2026-01-15T14:30:00.000Z");
  assert.equal(cairoReportDeadline("2026-07-15T16:30"),"2026-07-15T13:30:00.000Z");
  assert.equal(cairoReportDeadline("2026-04-24T00:30"),null);
  assert.equal(cairoReportDeadline("2026-10-29T23:30"),null);
  for(const v of ["2026-02-29T10:00","2026-12-05T16:00Z","2026-12-05T24:00","2026-12-05",null])assert.equal(cairoReportDeadline(v),null);
});
