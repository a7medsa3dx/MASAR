const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function mountPublicProfileRatingBadge({
  enabled=false,root,profileId,sessionUserId,supabase,documentRef,locale,isProfileOpen,
}={}){
  let node=null,destroyed=false;
  const lifecycle=Object.freeze({destroy(){destroyed=true;node?.remove();node=null;}});
  if(enabled!==true||!UUID.test(String(profileId??""))||!UUID.test(String(sessionUserId??""))||
    profileId.toLowerCase()===sessionUserId.toLowerCase()||typeof isProfileOpen!=="function"||
    !root?.append||!documentRef?.createElement||!supabase?.auth?.getSession||!supabase?.functions?.invoke)return lifecycle;
  const current=()=>!destroyed&&root.isConnected&&isProfileOpen();
  async function token(){
    if(!current())return null;
    const {data,error}=await supabase.auth.getSession(),session=data?.session;
    return !error&&current()&&session?.user?.id===sessionUserId&&session.user.is_anonymous!==true&&
      typeof session.access_token==="string"&&session.access_token?session.access_token:null;
  }
  void (async()=>{
    try{
      const bearer=await token();
      if(!bearer||!current())return;
      const {data,error}=await supabase.functions.invoke("company-employee-ratings",{
        headers:{Authorization:"Bearer "+bearer},
        body:{action:"get_public_badge",profile_id:profileId},
      });
      if(error||!data||Object.keys(data).length!==1||!Number.isInteger(data.score)||data.score<1||data.score>5)return;
      if(!await token()||!current())return;
      const badge=documentRef.createElement("p");
      badge.setAttribute("data-public-profile-rating-badge","");
      badge.textContent=(locale==="en"?"Shared rating: ":"التقييم المُشارك: ")+data.score+" / 5";
      root.append(badge);node=badge;
    }catch{ /* A missing or unavailable badge does not alter the public profile. */ }
  })();
  return lifecycle;
}
