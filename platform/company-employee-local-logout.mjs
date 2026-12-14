/** Sign out the current employee browser session, without revoking others. */
export async function signOutCurrentCompanyEmployee({auth,employeeId,ownsScreen}){
  if (!employeeId || typeof ownsScreen!=="function" || !ownsScreen()) return false;
  const before=await auth.getSession();
  if(!ownsScreen() || (before.data?.session && before.data.session.user?.id!==employeeId))return false;
  if(before.error) throw before.error;
  if(!before.data?.session)return true; // Already signed out on this device.
  if(before.data.session.user?.is_anonymous===true)return false;
  let revokeError=null;
  try { revokeError=(await auth.signOut({scope:"local"})).error; }
  catch(error){ revokeError=error; }
  // Some SDK versions erase the device session before the server request.
  // Confirm local storage through Auth; don't clear a replacement session.
  const after=await auth.getSession();
  if(after.error)throw after.error;
  if(!after.data?.session)return true;
  if(after.data.session.user?.id!==employeeId)return false;
  if(revokeError)throw revokeError;
  throw new Error("The local session is still active.");
}
