import test from "node:test";
import assert from "node:assert/strict";
import {attendanceWorkClock} from "../supabase/functions/employee-attendance/work-clock.mjs";
import {supportsSameDayAttendanceSchedule} from "../supabase/functions/_shared/same-day-attendance-schedule.mjs";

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

test("only ordered minute ranges in one company date can start; midnight end is explicit",()=>{
  for(const pair of [["09:00","17:00:00"],["00:00","24:00:00"],["23:59:00","24:00"],["09:00:15.123456","09:01"]]){
    assert.equal(supportsSameDayAttendanceSchedule(...pair),true);
  }
  for(const pair of [["22:00","06:00"],["00:00","00:00"],["09:00","09:00:25"],["24:00","24:00"],["09:00","24:01"],["09:60","17:00"],["09:00","17:00\n"],[null,"17:00"]]){
    assert.equal(supportsSameDayAttendanceSchedule(...pair),false);
  }
});
