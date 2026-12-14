import { mountPublicProfileRatingBadge } from "./public-profile-rating-badge-view.mjs";
import { mountOwnProfileCommentsView } from "./own-profile-comments-view.mjs";
import { mountPublicProfileTextPostsView } from "./public-profile-text-posts-view.mjs";
import { mountProfileTextPostsView } from "./profile-text-posts-view.mjs";
import { mountProfilePrivacyView } from "./profile-privacy-view.mjs";
import { mountGlobalSocialRuntime } from "./global-social-runtime.mjs";
import { mountAcceptedConnectionConversation } from "./accepted-connection-conversation.mjs";

/**
 * Optional bridge for the legacy TEAMHUB shell.
 * It never mounts for logged-out users and remains disabled unless the
 * deployment explicitly opts in through window.TEAMHUB_GLOBAL_SOCIAL_ENABLED.
 * Server-side Edge Function checks remain authoritative.
 */
export function installLegacyGlobalSocialBridge({
  db = globalThis.db,
  documentRef = globalThis.document,
  windowRef = globalThis.window,
  enabled = windowRef?.TEAMHUB_GLOBAL_SOCIAL_ENABLED === true,
  ownCommentsEnabled = windowRef?.TEAMHUB_PROFILE_TEXT_POST_COMMENT_REMOVAL_ENABLED === true,
  textPostsEnabled = windowRef?.TEAMHUB_PROFILE_TEXT_POSTS_ENABLED === true,
  textPostPublicationEnabled = windowRef?.TEAMHUB_PROFILE_TEXT_POST_PUBLICATION_ENABLED === true,
  textPostEditingEnabled = windowRef?.TEAMHUB_PROFILE_TEXT_POST_EDITING_ENABLED === true,
  textPostImageUploadEnabled = windowRef?.TEAMHUB_PROFILE_POST_IMAGE_UPLOAD_ENABLED === true,
  textPostRemovalEnabled = windowRef?.TEAMHUB_PROFILE_TEXT_POST_REMOVAL_ENABLED === true,
  publicRatingBadgeEnabled = windowRef?.TEAMHUB_PUBLIC_PROFILE_RATING_BADGE_ENABLED === true,
  publicTextPostsEnabled = windowRef?.TEAMHUB_PUBLIC_PROFILE_TEXT_POSTS_ENABLED === true,
  publicTextPostCommentsEnabled = windowRef?.TEAMHUB_PROFILE_TEXT_POST_COMMENTS_ENABLED === true,
  publicTextPostReactionsEnabled = windowRef?.TEAMHUB_PROFILE_TEXT_POST_REACTIONS_ENABLED === true,
  privacyEnabled = windowRef?.TEAMHUB_PROFILE_PRIVACY_ENABLED === true,
  messagingEnabled = windowRef?.TEAMHUB_CONNECTION_MESSAGING_ENABLED === true,
} = {}) {
  if (enabled !== true) return Object.freeze({ destroy() {} });
  if (!db?.auth?.getSession || !db?.auth?.onAuthStateChange ||
      !documentRef?.createElement || !documentRef?.body) {
    throw new TypeError("Authenticated TEAMHUB shell dependencies are required");
  }

  let runtime = null;
  let privacyView = null;
  let textPostsView = null;
  let ownCommentsView = null;
  let sessionUserId = null;
  let authVersion = 0;
  let conversation = null;
  let destroyed = false;
  let authSubscription = null;
  let shell = null;

  const locale = () => {
    try {
      // Reuse the legacy app's account-aware locale resolver when available.
      const value = windowRef?.getAppLocale?.() ||
        windowRef?.localStorage?.getItem("el_lithy_locale_last") ||
        windowRef?.localStorage?.getItem("el_lithy_locale_guest") || "ar";
      return value === "en" ? "en" : "ar";
    } catch { return "ar"; }
  };
  const clearConversation = () => {
    conversation?.destroy();
    conversation = null;
  };
  const unmount = () => {
    clearConversation();
    clearProfile();
    ownCommentsView?.destroy();
    ownCommentsView = null;
    textPostsView?.destroy();
    textPostsView = null;
    privacyView?.destroy();
    privacyView = null;
    runtime?.destroy();
    runtime = null;
    shell?.remove();
    shell = null;
    profileRoot = null;
  };
  let profileRoot = null;
  let publicPostsView = null;
  let publicRatingBadge = null;
  function clearProfile(){
    publicPostsView?.destroy();publicPostsView=null;
    publicRatingBadge?.destroy();publicRatingBadge=null;
    if(profileRoot){profileRoot.hidden=true;profileRoot.replaceChildren();}
  }
  const openProfile = (userId, profile) => {
    if (!profileRoot || typeof userId !== "string" ||
        !profile || profile.userId !== userId) return;
    clearProfile();
    const card = documentRef.createElement("section");
    card.setAttribute("aria-label", locale() === "en" ? "Public profile preview" : "معاينة الملف الشخصي العام");
    const heading = documentRef.createElement("h3");
    heading.textContent = profile.displayName || (locale() === "en" ? "Profile" : "الملف الشخصي");
    const username = documentRef.createElement("p");
    username.textContent = profile.username ? "@" + profile.username : "";
    const headline = documentRef.createElement("p");
    headline.textContent = profile.headline || "";
    const close = documentRef.createElement("button");
    close.type = "button";
    close.textContent = locale() === "en" ? "Close profile" : "إغلاق الملف الشخصي";
    close.addEventListener("click", () => {
      if(!profileRoot || card.parentNode!==profileRoot)return;
      clearProfile();
    });
    card.append(heading, username, headline, close);
    if (publicTextPostsEnabled === true && userId.toLowerCase() !== sessionUserId?.toLowerCase() &&
        /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(userId)) {
      const posts = documentRef.createElement("div");
      card.append(posts);
      publicPostsView = mountPublicProfileTextPostsView({
        root:posts,profileId:userId,supabase:db,sessionUserId,documentRef,locale:locale(),
        reactionsEnabled:publicTextPostReactionsEnabled === true,commentsEnabled:publicTextPostCommentsEnabled === true,
      });
    }
    profileRoot.append(card);
    profileRoot.hidden = false;
    if(publicRatingBadgeEnabled===true){
      const pinnedAccount=sessionUserId,pinnedShell=shell,pinnedRoot=profileRoot;
      publicRatingBadge=mountPublicProfileRatingBadge({
        enabled:true,root:card,profileId:userId,sessionUserId:pinnedAccount,supabase:db,documentRef,locale:locale(),
        isProfileOpen:()=>!destroyed&&sessionUserId===pinnedAccount&&shell===pinnedShell&&shell?.open===true&&
          profileRoot===pinnedRoot&&!pinnedRoot.hidden&&card.parentNode===pinnedRoot,
      });
    }
  };
  const mount = () => {
    if (destroyed || runtime || !documentRef.body) return;
    shell = documentRef.createElement("details");
    shell.id = "teamhub-global-social";
    shell.className = "teamhub-global-social";
    const summary = documentRef.createElement("summary");
    summary.textContent = locale() === "en" ? "People & connections" : "الأشخاص والتواصل";
    const discoveryRoot = documentRef.createElement("div");
    discoveryRoot.id = "teamhub-global-discovery";
    const inboxRoot = documentRef.createElement("div");
    inboxRoot.id = "teamhub-global-inbox";
    const conversationRoot = documentRef.createElement("div");
    conversationRoot.id = "teamhub-global-conversation";
    conversationRoot.hidden = true;
    profileRoot = documentRef.createElement("div");
    profileRoot.id = "teamhub-global-profile-preview";
    profileRoot.hidden = true;
    shell.append(summary, discoveryRoot, inboxRoot, profileRoot, conversationRoot);
    documentRef.body.append(shell);
    const currentShell=shell;
    currentShell.addEventListener("toggle",()=>{if(shell===currentShell&&!currentShell.open)clearProfile();});
    if (privacyEnabled === true) {
      const privacyRoot = documentRef.createElement("div");
      shell.append(privacyRoot);
      privacyView = mountProfilePrivacyView({root:privacyRoot,supabase:db,sessionUserId,documentRef,locale:locale()});
    }

    if (ownCommentsEnabled === true) {
      const commentsRoot = documentRef.createElement("div");
      shell.append(commentsRoot);
      ownCommentsView = mountOwnProfileCommentsView({root:commentsRoot,supabase:db,sessionUserId,documentRef,locale:locale()});
      const parent = shell;
      parent.addEventListener("toggle", () => { if (shell===parent&&!parent.open) ownCommentsView?.close(); });
    }

    if (textPostsEnabled === true) {
      const postsRoot = documentRef.createElement("div");
      shell.append(postsRoot);
      textPostsView = mountProfileTextPostsView({root:postsRoot,supabase:db,sessionUserId,documentRef,locale:locale(),
        publicationEnabled:textPostPublicationEnabled === true,editingEnabled:textPostEditingEnabled === true,
        removalEnabled:textPostRemovalEnabled === true,imageUploadEnabled:textPostImageUploadEnabled === true});
    }

    runtime = mountGlobalSocialRuntime({
      enabled: true,
      supabase: db,
      discoveryRoot,
      inboxRoot,
      documentRef,
      locale: locale(),
      onProfileOpen: openProfile,
      onOpenConversation: (connectionId) => {
        if (!messagingEnabled) {
          windowRef?.dispatchEvent?.(new windowRef.CustomEvent("teamhub:open-accepted-connection", {
            detail: { connectionId },
          }));
          return;
        }
        clearConversation();
        conversationRoot.hidden = false;
        conversation = mountAcceptedConnectionConversation({
          enabled: true,
          connectionStatus: "accepted",
          connectionId,
          supabase: db,
          root: conversationRoot,
          documentRef,
          locale: locale(),
        });
      },
    });
  };

  const handleSession = session => {
    const id = session?.user?.id ?? null;
    if (id !== sessionUserId) unmount();
    sessionUserId = id;
    if (session?.user?.id) mount();
    else unmount();
  };
  let active = true;
  const initialVersion = authVersion;
  db.auth.getSession().then(({ data, error }) => {
    if (!active || destroyed || authVersion !== initialVersion) return;
    if (error) unmount();
    else handleSession(data?.session);
  }).catch(() => { if (active && authVersion === initialVersion) unmount(); });
  const result = db.auth.onAuthStateChange((_event, session) => {
    ++authVersion;
    handleSession(session);
  });
  authSubscription = result?.data?.subscription || null;

  return Object.freeze({
    destroy() {
      if (destroyed) return;
      destroyed = true;
      active = false;
      authSubscription?.unsubscribe?.();
      unmount();
    },
  });
}
