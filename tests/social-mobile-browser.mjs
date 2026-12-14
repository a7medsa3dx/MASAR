// Run with TEAMHUB_PLAYWRIGHT_MODULE pointing to playwright-core/index.mjs.
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {resolve} from "node:path";
import {pathToFileURL} from "node:url";

const {chromium}=await import(pathToFileURL(resolve(
  process.env.TEAMHUB_PLAYWRIGHT_MODULE??"node_modules/playwright-core/index.mjs",
)).href);
const origin="http://127.0.0.1:49153";
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const author={userId:id(1),username:"fixture-author",displayName:"Fixture Author",company:id(11)};
const viewer={userId:id(2),username:"fixture-viewer",displayName:"Fixture Viewer",company:id(12)};
const created_at="2026-12-01T12:00:00Z";
const publicPost={id:id(21),visibility:"public",created_at,
  body:"منشور عام من فريق تجريبي. A public update from the fixture team."};
const privatePost={id:id(22),visibility:"private",created_at,body:"Owner-only fixture draft"};
const commentBody="تعليق تجريبي. A fixture comment.";
const source=await readFile(new URL("../index.html",import.meta.url),"utf8");
const viewport=source.match(/<meta name="viewport"[^>]*>/)?.[0];
assert.ok(viewport,"Production viewport metadata is missing");
const styles=[...source.matchAll(/<style\b[^>]*>[\s\S]*?<\/style>/gi)].map(match=>match[0]).join("\n");
assert.ok(styles,"Production inline styles are missing");

function fixturePage(account,locale){
  const session={user:{id:account.userId},access_token:account.userId};
  return `<!doctype html><html lang="${locale}" dir="${locale==="ar"?"rtl":"ltr"}"><head>${viewport}
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'">
    ${styles}</head><body><script type="module">
    import {installLegacyGlobalSocialBridge} from "/platform/legacy-global-social-bridge.mjs";
    const session=${JSON.stringify(session)};
    window.getAppLocale=()=>document.documentElement.lang;
    const db={
      auth:{async getSession(){return {data:{session}};},
        onAuthStateChange(){return {data:{subscription:{unsubscribe(){}}}};}},
      functions:{async invoke(name,{headers,body}){
        const response=await fetch("/fixture/"+name,{
          method:"POST",headers:{...(name!=="profile-text-posts"?{Authorization:"Bearer "+session.access_token}:{}),
            ...headers,"Content-Type":"application/json"},body:JSON.stringify(body),
        });
        return response.ok?{data:await response.json()}:{error:new Error("Fixture API rejected "+name)};
      }},
    };
    installLegacyGlobalSocialBridge({db,enabled:true,textPostsEnabled:true,publicTextPostsEnabled:true,
      publicTextPostCommentsEnabled:true,publicTextPostReactionsEnabled:true});
  </script></body></html>`;
}

function fixtureApi(account){
  const calls=[],unexpected=[];
  let reaction=null;
  const comments=[];
  async function dispatch(route){
    const request=route.request(),url=new URL(request.url());
    if(url.origin!==origin)return route.abort();
    if(url.pathname==="/")return route.fulfill({contentType:"text/html",body:fixturePage(account,url.searchParams.get("lang"))});
    if(/^\/platform\/[a-z-]+\.mjs$/.test(url.pathname)){
      const body=await readFile(new URL(".."+url.pathname,import.meta.url),"utf8");
      return route.fulfill({contentType:"text/javascript",body});
    }
    const body=request.postDataJSON();
    calls.push(body);
    const respond=data=>route.fulfill({json:{success:true,...data}});
    if(request.method()!=="POST"||request.headers().authorization!=="Bearer "+account.userId){
      unexpected.push("Unauthenticated fixture request");
      return route.fulfill({status:401});
    }
    switch(url.pathname){
      case "/fixture/connection-inbox": return respond({view:body.view,items:[]});
      case "/fixture/global-user-discovery": return respond({users:account.company!==author.company?[author]:[]});
      case "/fixture/profile-text-posts": {
        const page={page:body.page,has_next:false};
        if(body.action==="list")return respond({...page,posts:account===author?[publicPost,privatePost]:[]});
        if(body.action==="list_public"&&body.profile_id===author.userId&&account!==author){
          return respond({...page,profile_id:body.profile_id,posts:[publicPost]});
        }
        if(body.post_id!==publicPost.id||account===author)break;
        if(body.action==="list_comments")return respond({...page,post_id:body.post_id,comments});
        if(body.action==="create_comment"){
          const comment={id:id(31+comments.length),post_id:body.post_id,body:body.body,
            author_username:account.username,created_at};
          comments.push(comment);
          return respond({comment});
        }
        if(body.action==="reaction_summary"||body.action==="set_reaction"){
          if(body.action==="set_reaction")reaction=body.reaction;
          return respond({post_id:body.post_id,my_reaction:reaction,
            counts:{like:Number(reaction==="like"),love:0,angry:0,clap:0}});
        }
        break;
      }
    }
    unexpected.push({path:url.pathname,body});
    return route.fulfill({status:400});
  }
  return {dispatch,calls,unexpected};
}

const cases=[
  {locale:"ar",width:360,height:800,dir:"rtl",own:"منشوراتي",private:"خاص",empty:"مفيش منشورات في الصفحة دي.",open:"فتح الملف الشخصي",
    profile:"معاينة الملف الشخصي العام",public:"المنشورات العامة",reactions:"التفاعلات",like:"إعجاب",
    comments:"التعليقات",comment:"نص التعليق",post:"نشر التعليق"},
  {locale:"en",width:390,height:844,dir:"ltr",own:"My posts",private:"Private",empty:"No posts on this page.",open:"Open profile",
    profile:"Public profile preview",public:"Public posts",reactions:"Reactions",like:"Like",
    comments:"Comments",comment:"Comment text",post:"Post comment"},
];

const browser=await chromium.launch({executablePath:process.env.TEAMHUB_CHROMIUM??"/usr/bin/chromium",
  args:["--no-sandbox","--disable-dev-shm-usage","--disable-background-networking"]});
const gaps=[];
try{
  for(const copy of cases){
    for(const account of [author,viewer]){
      const api=fixtureApi(account);
      const context=await browser.newContext({viewport:{width:copy.width,height:copy.height},
        isMobile:true,hasTouch:true,deviceScaleFactor:2,serviceWorkers:"block"});
      try{
        await context.route("**/*",api.dispatch);
        await context.routeWebSocket("**/*",socket=>socket.close());
        const page=await context.newPage();
        page.setDefaultTimeout(8000);
        const shell=page.locator("#teamhub-global-social");
        const section=(root,title)=>root.locator("summary").getByText(title,{exact:true});
        const openShell=async()=>{
          await shell.locator(":scope > summary").click();
          assert.equal(await page.locator("html").getAttribute("lang"),copy.locale);
          assert.equal(await page.locator("html").getAttribute("dir"),copy.dir);
        };
        const checkWidth=async label=>{
          const overflow=await shell.evaluate(root=>{
            const width=document.documentElement.clientWidth;
            const clipped=[...root.querySelectorAll("p,textarea,button,summary")].filter(node=>{
              if(!node.getClientRects().length)return false;
              const rect=node.getBoundingClientRect();
              return rect.left< -1||rect.right>width+1||node.scrollWidth>node.clientWidth+1;
            }).map(node=>node.tagName+" "+node.textContent.trim().slice(0,50));
            return {width,document:document.documentElement.scrollWidth,clipped};
          });
          if(overflow.width!==copy.width||overflow.document>overflow.width||overflow.clipped.length){
            gaps.push(`${copy.locale} ${label}: ${JSON.stringify(overflow)}`);
          }
        };
        await page.goto(origin+"/?lang="+copy.locale);
        await openShell();
        await section(shell,copy.own).click();
        if(account===author){
          const draft=shell.locator("article").filter({hasText:privatePost.body});
          await draft.getByText(privatePost.body,{exact:true}).waitFor();
          await draft.getByText(copy.private,{exact:true}).waitFor();
          await shell.getByText(publicPost.body,{exact:true}).waitFor();
          await checkWidth("owner posts");
        }else{
          await shell.getByText(copy.empty,{exact:true}).waitFor();
          assert.equal(await shell.getByText(privatePost.body,{exact:true}).count(),0);
          const openPublic=async()=>{
            await shell.getByRole("searchbox").fill("Fixture Author");
            await shell.getByRole("button",{name:copy.open,exact:true}).click();
            const profile=shell.getByRole("region",{name:copy.profile});
            await profile.getByRole("heading",{name:author.displayName}).waitFor();
            await section(profile,copy.public).click();
            const post=profile.locator("article").filter({hasText:publicPost.body});
            await post.getByText(publicPost.body,{exact:true}).waitFor();
            assert.equal(await shell.getByText(privatePost.body,{exact:true}).count(),0);
            await section(post,copy.reactions).click();
            await section(post,copy.comments).click();
            return post;
          };

          const post=await openPublic();
          await post.getByRole("button",{name:copy.like+" (0)",exact:true}).click();
          await post.getByRole("button",{name:copy.like+" (1)",pressed:true}).waitFor();
          await post.getByRole("textbox",{name:copy.comment,exact:true}).fill(commentBody);
          await post.getByRole("button",{name:copy.post,exact:true}).click();
          await post.getByText(commentBody,{exact:true}).waitFor();
          await checkWidth("public post, reactions and comments");

          const beforeReload=api.calls.length;
          await page.reload();
          await openShell();
          const reloaded=await openPublic();
          await reloaded.getByRole("button",{name:copy.like+" (1)",pressed:true}).waitFor();
          await reloaded.getByText(commentBody,{exact:true}).waitFor();
          const reads=api.calls.slice(beforeReload);
          for(const action of ["reaction_summary","list_comments"]){
            assert.ok(reads.some(call=>call.action===action&&call.post_id===publicPost.id),action);
          }
          assert.equal(api.calls.filter(call=>call.action==="set_reaction").length,1);
          assert.equal(api.calls.filter(call=>call.action==="create_comment").length,1);
          await checkWidth("reloaded public post");
        }
        assert.deepEqual(api.unexpected,[]);
      }finally{await context.close();}
    }
    console.log(`${copy.locale} ${copy.width}×${copy.height}: owner-only draft, cross-company public post, reaction and comment after reload passed.`);
  }
  assert.deepEqual(gaps,[],"Horizontal overflow in the mobile profile fixture");
  console.log("Arabic RTL and English LTR passed without horizontal overflow.");
}finally{await browser.close();}
