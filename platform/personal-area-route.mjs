/** Independent personal navigation; this result never authorizes a company request.
 * verifiedIdentity must come from a trusted backend, not Auth user_metadata,
 * URL parameters, a local store, or tenant membership. No caller is enabled yet.
 */
const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function resolvePersonalAreaRoute({auth,verifiedIdentity,enabled=false}={}){
  if(enabled!==true)return Object.freeze({decision:"disabled"});
  if(auth?.authStatus==="unauthenticated")return Object.freeze({decision:"sign_in"});
  if(auth?.authStatus!=="authenticated"||typeof auth.userId!=="string"||!UUID.test(auth.userId)){
    return Object.freeze({decision:"blocked"});
  }
  if(verifiedIdentity?.userId!==auth.userId||verifiedIdentity.accountStatus!=="active"||
    verifiedIdentity.emailVerified!==true||verifiedIdentity.anonymous!==false){
    return Object.freeze({decision:"blocked"});
  }
  return Object.freeze({decision:"personal_profile",userId:auth.userId});
}
