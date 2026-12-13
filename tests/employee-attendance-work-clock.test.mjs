import test from "node:test";
import assert from "node:assert/strict";
import {attendanceWorkClock} from "../supabase/functions/employee-attendance/work-clock.mjs";

test("one instant maps to separate dates/minutes for different workplaces",()=>{
  const instant=new Date("2026-12-13T00:10:00Z");
  assert.deepEqual(attendanceWorkClock(instant,true,"UTC"),{date:"2026-12-13",minutes:10});
  assert.deepEqual(attendanceWorkClock(instant,true,"America/Los_Angeles"),{date:"2026-12-12",minutes:970});
  assert.deepEqual(attendanceWorkClock(instant,false,"America/Los_Angeles"),{date:"2026-12-13",minutes:130});
});

test("selected company elapsed schedule uses wall time across daylight saving",()=>{
  const at=(time)=>attendanceWorkClock(new Date(time),true,"America/New_York");
  assert.deepEqual(at("2026-03-08T06:59:00Z"),{date:"2026-03-08",minutes:119});
  assert.deepEqual(at("2026-03-08T07:00:00Z"),{date:"2026-03-08",minutes:180});
  assert.deepEqual(at("2026-11-01T05:30:00Z"),at("2026-11-01T06:30:00Z"));
});

test("missing, malformed or unavailable company zone never falls back",()=>{
  const instant=new Date("2026-12-13T00:10:00Z");
  for(const bad of [undefined,null,""," UTC","UTC\n","Mars/Olympus","+01:00",42,{}]){
    assert.equal(attendanceWorkClock(instant,true,bad),null);
    assert.deepEqual(attendanceWorkClock(instant,false,bad),{date:"2026-12-13",minutes:130});
  }
});
