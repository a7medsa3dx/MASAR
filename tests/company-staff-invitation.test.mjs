import test from "node:test";
import assert from "node:assert/strict";
import { verifiedStaffInvitation } from "../platform/company-staff-invitation.mjs";

const expected = { origin:"https://fixture.example", companyId:"company-fixture",
  userId:"actor-fixture", email:"candidate@example.invalid" };
const token = "a".repeat(64);
const url = expected.origin+"/invite?token="+token;
function receipt(row={}, override={}) {
  return {success:true, actor_user_id:expected.userId, invite_url:url, invitation:{
    id:"00000000-0000-4000-8000-000000000002", company_id:expected.companyId,
    email:expected.email, invited_role:"member", status:"pending", team_id:null,
    expires_at:new Date(Date.now()+60000).toISOString(), ...row,
  }, ...override};
}

test("only a pending employee invitation for the confirmed actor, company and email can display a link", () => {
  assert.equal(verifiedStaffInvitation(receipt(),expected),url);
  for (const row of [{company_id:"other"},{email:"wrong@example.invalid"},{invited_role:"owner"},
    {team_id:"other"},{status:"expired"},{expires_at:"2020-01-01T00:00:00Z"},{id:"other"}]) {
    assert.equal(verifiedStaffInvitation(receipt(row),expected),null);
  }
  for (const top of [{actor_user_id:"other"},{success:false},{invitation:null}]) {
    assert.equal(verifiedStaffInvitation(receipt({},top),expected),null);
  }
});

test("invitation links only accept the exact safe app route and a single opaque token", () => {
  for (const invite_url of [
    "https://other.example/invite?token="+token,url+"&foo=bar",url+"#test",
    url.replace("/invite","/users"),url.replace("token=","extra="),
    url.replace("://","://user@"),url.replace("https","http"),
    url+"&token="+token,expected.origin+"/invite?token=short",
  ]) assert.equal(verifiedStaffInvitation(receipt({}, {invite_url}),expected),null);
});
