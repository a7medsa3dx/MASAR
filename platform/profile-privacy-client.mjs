export const PROFILE_VISIBILITY = Object.freeze(["private","company","connections","public"]);
export const CONNECTION_POLICY = Object.freeze(["nobody","company_only","any_teamhub_user"]);

function settings(value) {
  if (!value || typeof value.discoverable!=="boolean" ||
      !PROFILE_VISIBILITY.includes(value.profile_visibility) ||
      !CONNECTION_POLICY.includes(value.connection_policy) ||
      !(value.headline===null || (typeof value.headline==="string" && value.headline.trim().length<=160))) {
    throw new TypeError("Invalid profile privacy settings");
  }
  return Object.freeze({discoverable:value.discoverable,headline:value.headline?.trim()||null,
    profile_visibility:value.profile_visibility,connection_policy:value.connection_policy});
}

export function createProfilePrivacyClient({supabase,sessionUserId}={}) {
  if (typeof supabase?.functions?.invoke!=="function") throw new TypeError("Supabase functions client required");
  async function invoke(body) {
    const options={body};
    if (sessionUserId) {
      const {data,error}=await supabase.auth.getSession();
      const session=data?.session;
      if (error || session?.user?.id!==sessionUserId || typeof session.access_token!=="string" || !session.access_token) {
        throw new Error("The profile privacy session changed");
      }
      // Pin the request to the same signed-in session; no identity selector is sent in the body.
      options.headers={Authorization:"Bearer "+session.access_token};
    }
    const {data,error}=await supabase.functions.invoke("profile-privacy-settings",options);
    if (error) throw error;
    if (data?.success!==true) throw new Error("Profile privacy unavailable");
    return settings(data.privacy);
  }
  return Object.freeze({load:()=>invoke({action:"read"}),save:value=>invoke(settings(value))});
}
