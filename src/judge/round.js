
(function(){
'use strict';
var labels=['有明确推广线索','未见明确推广线索','无法判断'];
var mockVotes=[[69,21,10],[14,75,11],[29,25,46]];
var voteById='@@JSON(judge/votes.json)@@';
var el=function(id){return document.getElementById(id);};
var bankNode=el('questionBank');
var questions=new Map(JSON.parse(bankNode.textContent).map(function([id,group,title,summary,url]){
 return [id,{group_label:group,title:title,summary:summary,answer_url:url}];
}));
var round=null, votes={};
var index=0, selected=null;
// Match the reviewed 15-question contest bank. These are preset demo values, not secret answers or real votes.
var localFeedback={
 '01':[1,'通篇肯定产品，未见明确购买引导。'],'02':[1,'回答讨论接口功能及计费变化。'],
 '04':[0,'回答给出了免费课程和资料包的报名入口。'],
 '05':[0,'回答主动提供留学方案免费评估。'],
 '07':[0,'原回答文末附有商品链接。'],'08':[1,'回答解释材料和制造工艺，并给出通用选购考虑，未见明确推广线索。'],
 '09':[0,'原回答文末推荐装修平台。'],'10':[0,'回答提示先领取电商红包，购物时用于抵扣。'],
 '11':[0,'回答包含商品入口，并提示打开电商应用领红包。'],'12':[2,'原回答有产品推荐，未附链接，队内复核后保留无法判断。'],
 '13':[1,'回答以个人穿着体验为主。'],'14':[1,'回答围绕锻炼方式与装备使用展开。'],
 '15':[2,'当前回答的攻略卡片通向另一篇帖子，商品链接出现在跳转后的帖子里。本题对当前回答保留「无法判断」。'],
 '17':[1,'回答分享用餐和使用团购优惠的经历。'],
 '19':[0,'回答列出订房返利比例，并给出入口。'],
};
var bankIds=Object.keys(localFeedback);
function shuffle(items){
 var list=items.slice();
 for(var i=list.length-1;i>0;i--){var j=Math.floor(Math.random()*(i+1));[list[i],list[j]]=[list[j],list[i]];}
 return list;
}
var FIXED_ID='02',FIXED_INDEX=13;
function drawIds(){var rest=shuffle(bankIds.filter(function(id){return id!==FIXED_ID;}));rest.splice(FIXED_INDEX,0,FIXED_ID);return rest;}
// 同一题组在多个标签页同时作答时，先提交的选择生效。
function roundKey(day){return 'fox-judge-v2:round:'+day;}
function validateRound(data){
 if(!data||!Array.isArray(data.ids)||data.ids.length!==15||new Set(data.ids).size!==15||data.ids.some(function(id){return !bankIds.includes(id);})||!data.votes||Array.isArray(data.votes)||typeof data.votes!=='object'||Object.entries(data.votes).some(function(pair){return !data.ids.includes(pair[0])||![0,1,2].includes(pair[1]);}))throw new Error('invalid local round');
 return data;
}
function openRoundDb(){
 return new Promise(function(resolve,reject){
  var request=indexedDB.open('fox-judge-v2:rounds',1), blocked=false;
  request.onupgradeneeded=function(){
   if(blocked){request.transaction.abort();return;}
   request.result.createObjectStore('rounds');
  };
  request.onblocked=function(){blocked=true;reject(new Error('local database blocked'));};
  request.onerror=function(){reject(request.error);};
  request.onsuccess=function(){
   var db=request.result;
   if(blocked){db.close();return;}
   db.onversionchange=function(){db.close();};
   resolve(db);
  };
 });
}
async function transactRound(key,change){
 var db=await openRoundDb();
 try{
  return await new Promise(function(resolve,reject){
   var tx=db.transaction('rounds','readwrite'), store=tx.objectStore('rounds'), result, failure;
   tx.oncomplete=function(){resolve(result);};
   tx.onabort=function(){reject(failure||tx.error||new Error('local transaction aborted'));};
   var request=store.get(key);
   request.onsuccess=function(){
    try{
     var current=request.result===undefined?null:validateRound(request.result);
     result=change(current);
     if(result!==current)store.put(result,key);
    }catch(error){failure=error;tx.abort();}
   };
  });
 }finally{db.close();}
}
var screen='home', gameScreen=null, gameScroll=0;
var loadingRound=false, submitting=false, summarySearchActive=false, summaryReview=false;
var summaryPosition=null, midRoundReview=false;
const desktopResult=matchMedia('(min-width:821px)');
function placeResultActions(){
 const row=el('bottomRow'), card=el('result');
 const link=el('verifySource'),next=el('next'),focused=document.activeElement;
 if(desktopResult.matches){
  card.append(row);el('feedbackNav').querySelector('.source-lane').append(link);el('feedbackNav').querySelector('.next-lane').append(next);
 }else{card.querySelector('.result-head').after(link);row.prepend(next);card.after(row);}
 if(focused===link||focused===next)focused.focus({preventScroll:true});
}
placeResultActions();desktopResult.addEventListener('change',placeResultActions);
const summaryViewport=matchMedia('(min-width:901px) and (min-height:600px)');
const reduceMotion=matchMedia('(prefers-reduced-motion: reduce)');
function syncSummaryFocus(){
 if(summaryViewport.matches)el('summaryList').tabIndex=0;
 else el('summaryList').removeAttribute('tabindex');
}
summaryViewport.addEventListener('change',syncSummaryFocus);syncSummaryFocus();
function todayStr(){return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());}
function submittedCount(){return Object.keys(votes).length;}
var commentChoices=['有推广','未见推广','无法判断'];
// Keep demo IDs unchanged so existing likes and replies stay attached.
var demoComments={
 '01':[{id:'demo-01-a',name:'用户2731',choice:1,text:'没有链接，应该不是推广吧。',replies:[
  {name:'榴莲飘飘',choice:2,text:'不好说，感觉作者就是在一味地夸产品吧，也没有说什么缺点什么的。'}]}],
 '02':[{id:'demo-02-a',name:'我不是token神',choice:1,text:'居然有人认为是推广？推广大肥鱼吗？'}],
 '04':[{id:'demo-04-a',name:'沉默的潜水艇',choice:0,text:'不是推广我把电脑屏幕吃下去。',replies:[
  {name:'阿哈哈哈',choice:0,text:'可惜了，你走眼了，这不是推广doge'}]}],
 '05':[{id:'demo-05-a',name:'向山里走去',choice:0,text:'明显是机构自卖自夸，但是我觉得还是有一定的参考价值的。'}],
 '07':[{id:'demo-07-a',name:'香芋番薯煲',choice:0,text:'666演都不演了。'}],
 '08':[
  {id:'demo-review-a',name:'用户0731',choice:1,text:'我会先区分材料对比和购买引导，再看回答有没有推荐具体购买入口。',likes:2},
  {id:'demo-review-b',name:'用户0812',choice:2,text:'技术解释提供了背景。我还想核对它最后有没有指向具体商品。',likes:1}],
 '09':[{id:'demo-09-a',name:'白日梦想家',choice:0,text:'感觉前面经验可以看看，至于文末推荐的机构还是要谨慎对待，不要被骗了。'}],
 '10':[{id:'demo-10-a',name:'雨落霜下',choice:0,text:'谁懂一下滑就全是链接的救赎感？'}],
 '11':[{id:'demo-11-a',name:'补药放香菜QwQ',choice:0,text:'化妆品这块真的是广告的重灾区，姐妹们要擦亮眼睛！'}],
 '12':[{id:'demo-12-a',name:'如梦似花',choice:2,text:'虽然后面有推荐，但是也没上链接，而且列的产品比较多，感觉不太好判断。',replies:[
  {name:'be myself',choice:2,text:'对，选无法判断稳一点。'}]}],
 '13':[{id:'demo-13-a',name:'追风的少年',choice:1,text:'很中肯的建议，也结合了自己的体验。'}],
 '14':[{id:'demo-14-a',name:'羽',choice:1,text:'不了解骑行，但是感觉作者好专业。'}],
 '17':[{id:'demo-17-a',name:'尽力局局长',choice:1,text:'每个菜都有打分，有高分有低分，不像推广。'}],
 '19':[{id:'demo-19-a',name:'黄山',choice:0,text:'推荐一个返利平台，是要干什么，好难猜啊doge'}],

};
var replyTarget=null;
function discussionKey(id){return 'fox-judge-v2:discussion:'+id;}
function activeDiscussion(){
 if(screen!=='round'||!round||el('result').classList.contains('hidden'))return null;
 var id=round.ids[index];
 return votes[id]!==undefined?id:null;
}
function readDiscussion(id){
 var empty={posts:[],likes:[],replies:[]};
 var key=discussionKey(id);
 try{
  var raw=JSON.parse(localStorage.getItem(key));
  if(!raw)return empty;
  var isPost=function(x){return x&&typeof x.id==='string'&&typeof x.text==='string';};
  return {posts:Array.isArray(raw.posts)?raw.posts.filter(isPost):[],
   likes:Array.isArray(raw.likes)?raw.likes.filter(function(x){return typeof x==='string';}):[],
   replies:Array.isArray(raw.replies)?raw.replies.filter(function(x){return x&&typeof x.parent==='string'&&typeof x.text==='string';}):[]};
 }catch(e){return empty;}
}
function saveDiscussion(id,data,message){
 var key=discussionKey(id);
 if(activeDiscussion()!==id)return false;
 try{localStorage.setItem(key,JSON.stringify(data));}
 catch(e){el('commentStatus').textContent='浏览器存储不可用，操作未保存。';return false;}
 el('commentStatus').textContent=message;return true;
}
function commentNode(tag,cls,text){
 var node=document.createElement(tag);node.className=cls;node.textContent=text||'';return node;
}
function commentName(entry){return entry.demo?(entry.name||'演示用户'):'我';}
function commentEntry(entry,recipient){
 const row=commentNode('div','comment-entry');
 const meta=commentNode('div','comment-meta comment-header');
 const stack=document.createElement('div');
 const name=commentName(entry);
 const avatar=commentNode('span','comment-avatar',entry.demo?name.slice(-2):'我');
 avatar.setAttribute('aria-hidden','true');
 meta.append(commentNode('span','comment-name comment-author',name));
 if(recipient)meta.append(commentNode('span','comment-recipient','回复 '+recipient));
 if([0,1,2].includes(entry.choice)){
  const badge=commentNode('span','comment-choice',commentChoices[entry.choice]);
  badge.title='作答选择：'+labels[entry.choice];meta.append(badge);
 }
 if(!entry.demo)meta.append(commentNode('span','comment-origin','仅本机'));
 stack.append(meta,commentNode('p','comment-body',entry.text));row.append(avatar,stack);return row;
}
function fieldFeedback(prefix,message=''){
 const input=el(prefix+'Text'), error=el(prefix+'Error');
 el(prefix+'Count').textContent=input.value.length+' / 300';
 error.textContent=message;error.hidden=!message;
 if(message)input.setAttribute('aria-invalid','true');else input.removeAttribute('aria-invalid');
}
function closeReply(restore=false){
 const trigger=replyTarget?.trigger, form=el('replyForm');
 trigger?.setAttribute('aria-expanded','false');replyTarget=null;
 form.reset();form.hidden=true;el('commentForm').after(form);fieldFeedback('reply');
 if(restore)trigger?.focus({preventScroll:true});
}
function repliesFor(post,data){
 const seeded=(post.replies||[]).map((item,i)=>({...item,id:post.id+'-reply-'+(i+1),demo:true}));
 const local=data.replies.flatMap((item,i)=>item.parent===post.id?[{...item,id:item.id||'legacy-reply-'+i}]:[]);
 return seeded.concat(local);
}
function renderDiscussion(id){
 const data=readDiscussion(id);
 const posts=(demoComments[id]||[]).map(post=>({...post,demo:true})).concat(data.posts);
 const list=el('commentList');list.replaceChildren();el('commentEmpty').hidden=posts.length>0;
 function actions(post,entry,mount){
  const row=commentNode('div','comment-actions'+(entry===post?'':' reply-actions'));
  const like=commentNode('button','discussion-action like-trigger');like.type='button';like.disabled=votes[id]===undefined;
  const label=document.createTextNode('');like.append(el('likeIcon').content.cloneNode(true),label);
  function showLike(liked){like.setAttribute('aria-pressed',String(liked));label.data='点赞 '+((entry.demo?(entry.likes||0):0)+Number(liked));}
  showLike(data.likes.includes(entry.id));
  like.addEventListener('click',()=>{
   if(activeDiscussion()!==id)return;
   const current=readDiscussion(id), liked=current.likes.includes(entry.id);
   current.likes=liked?current.likes.filter(value=>value!==entry.id):current.likes.concat(entry.id);
   if(saveDiscussion(id,current,liked?'已取消点赞。':'已点赞。'))showLike(!liked);
  });
  const reply=commentNode('button','discussion-action reply-trigger','回复');reply.type='button';
  reply.disabled=votes[id]===undefined;
  reply.setAttribute('aria-label','回复 '+commentName(entry));
  reply.setAttribute('aria-controls','replyForm');reply.setAttribute('aria-expanded','false');
  reply.addEventListener('click',()=>{
   if(activeDiscussion()!==id)return;
   if(replyTarget?.trigger===reply){closeReply(true);return;}
   closeReply();replyTarget={threadId:post.id,targetId:entry.id,trigger:reply};
   el('replyLabel').textContent='回复 '+commentName(entry);
   const form=el('replyForm');mount.append(form);form.hidden=false;reply.setAttribute('aria-expanded','true');el('replyText').focus();
  });
  row.append(like,reply);return row;
 }
 for(const post of posts){
  const li=commentNode('li','comment-thread');li.dataset.entryId=post.id;li.append(commentEntry(post),actions(post,post,li));
  const replies=repliesFor(post,data), entries=new Map([post,...replies].map(item=>[item.id,item]));
  if(replies.length){
   const sub=commentNode('ul','comment-replies');sub.setAttribute('aria-label','一级回复');
   for(const item of replies){
    const child=document.createElement('li');child.dataset.entryId=item.id;
    child.append(commentEntry(item,commentName(entries.get(item.replyTo)||post)),actions(post,item,child));sub.append(child);
   }
   li.append(sub);
  }
  list.append(li);
 }
}
function clearDiscussion(){
 closeReply();el('commentForm').reset();fieldFeedback('comment');el('commentStatus').textContent='';
 el('commentList').replaceChildren();
}
function loadComment(id){clearDiscussion();renderDiscussion(id);el('commentList').scrollTop=0;el('result').parentElement.scrollTop=0;}
function submitComment(event,isReply){
 event.preventDefault();
 const id=activeDiscussion();if(!id||isReply&&!replyTarget)return;
 const prefix=isReply?'reply':'comment', input=el(prefix+'Text'), value=input.value.trim();
 if(!value||value.length>300){fieldFeedback(prefix,'请输入 1 至 300 字。');input.focus();return;}
 const data=readDiscussion(id), entry={id:'local-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2),text:value,choice:votes[id]};
 if(isReply){
  const {threadId,targetId}=replyTarget;
  const post=(demoComments[id]||[]).concat(data.posts).find(item=>item.id===threadId);
  if(!post||(threadId!==targetId&&!repliesFor(post,data).some(item=>item.id===targetId)))return;
  data.replies.push({...entry,parent:threadId,replyTo:targetId});
 }else data.posts.push(entry);
 if(saveDiscussion(id,data,isReply?'回复已保存。':'评论已保存。')){
  input.value='';closeReply();fieldFeedback('comment');renderDiscussion(id);
  const list=el('commentList'), inserted=Array.from(list.querySelectorAll('[data-entry-id]')).find(n=>n.dataset.entryId===entry.id);
  if(inserted && list.scrollHeight>list.clientHeight){const bottom=inserted.getBoundingClientRect().bottom-list.getBoundingClientRect().bottom;if(bottom>0)list.scrollTop+=bottom;else if(inserted.getBoundingClientRect().top<list.getBoundingClientRect().top)list.scrollTop+=inserted.getBoundingClientRect().top-list.getBoundingClientRect().top;}
  el('commentText').focus({preventScroll:true});
 }else fieldFeedback(prefix,'浏览器存储不可用，操作未保存。');
}
for(const field of ['reply','comment'])el(field+'Text').addEventListener('input',()=>fieldFeedback(field));
el('commentForm').addEventListener('submit',event=>submitComment(event,false));
el('replyForm').addEventListener('submit',event=>submitComment(event,true));
el('cancelReply').addEventListener('click',()=>closeReply(true));
el('commentJump').addEventListener('click',()=>el('commentText').focus());

function syncRoundNav(){
 el('openEarlySummary').hidden=screen!=='round'||summaryReview||!round||submittedCount()===round.ids.length;
 el('back').classList.toggle('hidden',screen!=='round'||index===0||summaryReview);
 el('returnToSummary').hidden=!((screen==='searchScreen'&&summarySearchActive)||(screen==='round'&&summaryReview));
}
function showScreen(target,focusId){
 screen=target;
 ['home','loadingScreen','round','done','searchScreen'].forEach(id=>el(id).classList.toggle('hidden',id!==target));
 if(target!=='done')detectiveGuide.leave();
 if(target!=='loadingScreen')leaveRoundTransition();
 if(target!=='searchScreen'&&summarySearchActive){foxSearch.restoreHomeSearch();summarySearchActive=false;}
 el('activeModule').textContent=target==='searchScreen'?'山间寻答':'狐审团';
 el('goHome').classList.toggle('hidden',target==='home');
 el('loadingSearch').hidden=target!=='loadingScreen';
 syncRoundNav();
 if(focusId)el(focusId).focus({preventScroll:true});
}
function enterHome(){
 if(screen==='round'||screen==='done')gameScroll=window.scrollY;
 showScreen('home','homeTitle');window.scrollTo(0,0);
}
function rememberSummary(origin){
 summaryPosition={origin,y:window.scrollY,list:el('summaryList').scrollTop,pane:summaryViewport.matches};
}
function openSummarySearch(){
 if(screen!=='done'||!round||!foxSearch.summaryAvailable)return;
 rememberSummary(el('openSummarySearch'));summarySearchActive=true;
 showScreen('searchScreen');foxSearch.openSummaryExample();window.scrollTo(0,0);
}
function backToSummary(){
 if(!(screen==='searchScreen'&&summarySearchActive)&&!(screen==='round'&&summaryReview))return;
 const pos=summaryPosition;
 summaryPosition=null;summaryReview=false;gameScreen='done';closeReply();
 showScreen('done');
 if(pos){
  el('summaryList').scrollTop=pos.list;window.scrollTo(0,pos.y);
  pos.origin.focus({preventScroll:true});
  if(pos.pane!==summaryViewport.matches)pos.origin.scrollIntoView({block:'nearest'});
 }else{window.scrollTo(0,0);el('doneTitle').focus({preventScroll:true});}
}
let roundEntry=null, openingTimer=0, finishOpening=null, callRun=0;
const loadingPet=el('loadingPet');
const newDayNotice='已到新的一天，请重新进入狐审团。';
function leaveRoundTransition(){
 if(roundEntry){roundEntry.left=true;clearTimeout(roundEntry.waitTimer);}
 finishOpening?.();
 if(loadingPet.hasAttribute('src'))loadingPet.removeAttribute('src');
}
function showRoundTransition(title,detail,busy){
 el('loadingScreen').setAttribute('aria-busy',String(busy));
 el('loadingTitle').textContent=title;el('loadingDetail').textContent=detail;
 if(screen!=='loadingScreen'){showScreen('loadingScreen','loadingTitle');window.scrollTo(0,0);}
}
function showRoundWait(saved){
 if(!saved)showRoundTransition('正在载入狐审团','正在读取当前浏览器的今日进度。',true);
 else{
  const count=Object.keys(saved.votes).length, pending=saved.ids.findIndex(id=>saved.votes[id]===undefined);
  const detail=count?(pending<0?'已答完 15 道题，正在打开小结。':('已答 '+count+' 道题，接着做第 '+(pending+1)+' 题。')):'本轮共 15 道题，从第 1 题开始。';
  showRoundTransition(count?'正在恢复答题进度':'正在准备今日题组',detail,true);
 }
 if(loadingPet.getAttribute('src')!==callRest)loadingPet.src=callRest;
}
function playRoundOpening(detail='本轮共 15 道题，从第 1 题开始。'){
 showRoundTransition('看山取题中',detail,false);
 return new Promise(resolve=>{
  finishOpening=()=>{
   clearTimeout(openingTimer);finishOpening=null;
   if(screen==='loadingScreen')loadingPet.src=callRest;
   resolve();
  };
  openingTimer=setTimeout(finishOpening,openingDuration);
  loadingPet.src=reduceMotion.matches?callRest:callAnimation+'#call-'+(++callRun);
 });
}
loadingPet.addEventListener('error',()=>finishOpening?.());
reduceMotion.addEventListener('change',()=>{if(reduceMotion.matches)finishOpening?.();});
async function openGame(){
 if(screen!=='home'||loadingRound)return;
 const day=todayStr(), key=roundKey(day);
 if(gameScreen&&round&&round.date===day){
  const focus=gameScreen==='done'?'doneTitle':el('result').classList.contains('hidden')?'title':'result';
  showScreen(gameScreen,focus);window.scrollTo(0,gameScroll);return;
 }
 loadingRound=true;el('openGame').disabled=true;el('homeStatus').textContent='';
 const waitDelay=150, waitAt=performance.now()+waitDelay;
 const entry=roundEntry={left:false,waitTimer:0};
 let pendingRound=null, opening=null, ready=false;
 entry.waitTimer=setTimeout(()=>{if(!entry.left&&!opening)showRoundWait(pendingRound);},waitDelay);
 try{
  if(bankIds.length!==15||questions.size!==15||bankIds.some(function(id){
   var q=questions.get(id);
   return !q||!q.title||!q.summary||!/^https:\/\/www\.zhihu\.com\/question\/\d+\/answer\/\d+$/.test(q.answer_url);
  }))throw new Error('题库未就绪');
  let saved;
  try{
   saved=await transactRound(key,function(current){
    if(day!==todayStr())throw new Error('new day');
    const fresh=!current;
    pendingRound=current||{ids:drawIds(),votes:{},details:{}};
    if(!entry.left){
     // Only the tab creating the new set can open; a slow read never queues a late intro.
     if(fresh&&!reduceMotion.matches&&performance.now()<waitAt){
      opening=playRoundOpening();
      opening.then(()=>{if(roundEntry===entry&&!ready&&!entry.left)showRoundWait(pendingRound);});
     }else if(screen==='loadingScreen')showRoundWait(pendingRound);
    }
    return pendingRound;
   });
  }catch(e){el('homeStatus').textContent=e.message==='new day'?newDayNotice:'无法保存本轮进度，请允许浏览器保存站点数据，或使用最新版桌面浏览器。搜索仍可使用。';return;}
  ready=true;clearTimeout(entry.waitTimer);
  if(day!==todayStr()){el('homeStatus').textContent=newDayNotice;return;}
  midRoundReview=false;round={date:day,ids:saved.ids,key:key,details:saved.details||{}};gameScroll=0;summaryPosition=null;summaryReview=false;
  votes=saved.votes;
  const pending=saved.ids.findIndex(id=>votes[id]===undefined);
  if(pending<0)renderDone(false);
  else{index=pending;render(false);}
  if(opening&&!entry.left)await opening;
  if(day!==todayStr()){el('homeStatus').textContent=newDayNotice;return;}
  if(!entry.left){showScreen(gameScreen,gameScreen==='done'?'doneTitle':'title');window.scrollTo(0,0);}
 }catch(e){
  el('homeStatus').textContent='暂时无法打开狐审团。请刷新后重试，仍可先体验搜索。';
 }finally{
  clearTimeout(entry.waitTimer);roundEntry=null;
  loadingRound=false;el('openGame').disabled=false;
  if(screen==='loadingScreen')enterHome();
 }
}

function renderProgress(){
 const extra=commentNode('span','sr-only',' · 已答 '+submittedCount());
 extra.setAttribute('aria-hidden','true');
 el('stepLabel').replaceChildren('第 ',commentNode('strong','',String(index+1)),' 题',commentNode('span','',' / '+round.ids.length),extra);
 el('roundProgress').textContent='已答 '+submittedCount()+' 题';
 el('progress').replaceChildren(...round.ids.map((id,i)=>{
  const line=document.createElement('span');
  if(votes[id]!==undefined)line.dataset.answered='';
  if(i===index)line.setAttribute('aria-current','step');
  return line;
 }));
}
const causeInputs=Array.from(el('branchCauses').querySelectorAll('input'));
function readBranchDetail(){
 if(selected===0)return el('branchReason').value.trim();
 if(selected===2)return causeInputs.find(n=>n.checked)?.value||'';
 return '';
}
function refreshBranchButton(){
 el('submit').hidden=selected!==0&&selected!==2;
 el('submit').disabled=submitting||el('submit').hidden||!readBranchDetail();
}
function showBranchEditor(){
 const draft=round?.draft;
 el('branchReasonPanel').hidden=selected!==0;
 el('branchCausePanel').hidden=selected!==2;
 el('branchReason').value=selected===0?(draft?.text||''):'';
 for(const n of causeInputs)n.checked=selected===2&&n.value===draft?.text;
 el('submit').textContent='提交判断';refreshBranchButton();
}
function saveBranchDraft(){
 if(submitting||!round?.draft||round.draft.id!==round.ids[index]||round.draft.choice!==selected)return;
 round.draft.text=selected===0?el('branchReason').value:readBranchDetail();refreshBranchButton();
}
el('branchReason').addEventListener('input',saveBranchDraft);
causeInputs.forEach(n=>n.addEventListener('change',saveBranchDraft));
function render(present=true){
 gameScreen='round';
 const id=round.ids[index], q=questions.get(id)||{};
 renderProgress();
 el('topic').textContent=q.group_label||'';
 el('title').textContent=q.title||('题目 '+id);
 el('answerText').textContent=q.summary||'';
 el('reviewTopic').textContent='第 '+(index+1)+' 题 / '+round.ids.length+' · '+(q.group_label||'');
 el('reviewTitle').textContent=el('title').textContent;
 el('reviewExcerpt').textContent=q.summary||'';
 for(const name of ['source','verifySource']){
  const link=el(name);
  if(q.answer_url)link.href=q.answer_url;else link.removeAttribute('href');
  link.classList.toggle('hidden',!q.answer_url);
 }
 el('sourceNote').classList.toggle('hidden',!q.answer_url);
 selected=votes[id]===undefined&&round.draft?.id===id?round.draft.choice:null;
 el('roundStatus').classList.add('hidden');
 const box=el('options');box.replaceChildren();
 labels.forEach((label,i)=>{
  const b=document.createElement('button');b.type='button';b.className='option';b.textContent=label;b.setAttribute('aria-pressed',String(selected===i));
  if(i!==1){b.setAttribute('aria-controls',i===0?'branchReasonPanel':'branchCausePanel');b.setAttribute('aria-expanded',String(selected===i));}
  b.addEventListener('click',()=>{
   if(votes[id]!==undefined||submitting)return;
   if(!round.draft||round.draft.choice!==i||round.draft.id!==id)round.draft={id,choice:i,text:''};
   selected=i;el('roundStatus').classList.add('hidden');
   Array.from(box.children).forEach((n,j)=>{n.setAttribute('aria-pressed',String(j===i));if(j!==1)n.setAttribute('aria-expanded',String(j===i));});
   showBranchEditor();if(i===1)commitBranch();
  });
  box.appendChild(b);
 });
 showBranchEditor();
 el('draftScreen').classList.remove('hidden');el('readbackHeading').hidden=true;
 el('settlement').classList.add('hidden');el('result').classList.add('hidden');el('bottomRow').classList.add('hidden');
 el('back').disabled=index===0;
 if(votes[id]!==undefined||summaryReview)reveal(id,votes[id],false);
 if(present){showScreen('round',votes[id]===undefined&&!summaryReview?'title':'result');window.scrollTo(0,0);}
}

async function reveal(id,choice,record,detail=''){
 var activeRound=round;
 if(record){
  var saved=await transactRound(activeRound.key,function(current){
   if(activeRound.date!==todayStr())throw new Error('new day');
   if(!current||!current.ids.includes(id))throw new Error('missing local round');
   if(current.votes[id]!==undefined)return current;
   const details=Object.assign({},current.details||{});
   if(detail)details[id]=detail;
   return {ids:current.ids,votes:Object.assign({},current.votes,{[id]:choice}),details};
  });
  if(round!==activeRound)return;
  activeRound.details=saved.details||{};votes=saved.votes;choice=votes[id];
 }
 if(votes[id]!==undefined&&activeRound.draft?.id===id)delete activeRound.draft;
 if(round.ids[index]!==id)return;
 el('feedbackBody').scrollTop=0;
 const majority=localFeedback[id][0], dist=voteById[id]||mockVotes[majority], same=choice===majority;
 el('options').querySelectorAll('.option').forEach((b,i)=>{b.disabled=true;b.setAttribute('aria-pressed',String(i===choice));});
 el('submit').disabled=true;el('submit').textContent='已提交';
 el('choiceResult').replaceChildren('你的选择：',commentNode('strong','',labels[choice]||'未作答'));
 const readback=el('branchReadback'), value=activeRound.details?.[id];
 readback.hidden=choice===undefined||choice===1||typeof value!=='string'||!value;
 readback.textContent=readback.hidden?'':(choice===0?'你的理由：':'无法判断的原因：')+value;
 el('majorityText').replaceChildren(commentNode('strong','','模拟多数'),'：'+labels[majority]);
 const bars=el('bars');bars.replaceChildren();
 dist.forEach((v,i)=>{
  const row=commentNode('li','bar'+(i===majority?' is-majority':''));
  const track=commentNode('span','track');track.setAttribute('aria-hidden','true');
  const fill=commentNode('span','fill');fill.style.width=v+'%';track.append(fill);
  row.append(commentNode('span','bar-label',labels[i]),track,commentNode('strong','bar-pct',v+'%'));bars.append(row);
 });
 el('match').hidden=choice===undefined;
 el('match').textContent=choice===undefined?'':same?'与模拟多数一致':'与模拟多数不一致';
 loadComment(id);
 el('commentForm').classList.toggle('hidden',choice===undefined);
 el('commentJump').hidden=choice===undefined;
 el('commentSeedNote').textContent=choice===undefined?'含预置评论，仅供演示。作答后可参与讨论。':'含预置评论，仅供演示。';
 renderProgress();
 el('draftScreen').classList.add('hidden');el('readbackHeading').hidden=!summaryReview;
 el('settlement').classList.remove('hidden');el('result').classList.remove('hidden');el('bottomRow').classList.remove('hidden');
 const backtrack=midRoundReview&&!summaryReview;
 el('result').toggleAttribute('data-backtrack',backtrack);
 el('resultHeading').textContent=backtrack?el('reviewTitle').textContent:'本题结果';
 const pending=round.ids.findIndex(key=>votes[key]===undefined);
 el('next').textContent=summaryReview?'返回本轮小结':pending<0?'查看本轮总结':backtrack?`继续作答 · 第 ${pending+1} 题`:'下一题';
 if(record&&screen==='round'){
  window.scrollTo(0,0);el('result').focus({preventScroll:true});
 }
}

function renderDone(present=true){
 gameScreen='done';midRoundReview=false;summaryReview=false;summaryPosition=null;
 const answered=submittedCount();
 el('completedCount').textContent=answered;
 el('summarySearchGuide').hidden=!foxSearch.summaryAvailable;
 el('continueRound').hidden=answered===round.ids.length;
 el('openShareCard').hidden=false;
 document.querySelector('.index-head p').textContent=answered===round.ids.length?'按作答顺序':'全部 15 道题';
 el('openShareCard').disabled=false;
 const list=el('summaryList');list.replaceChildren();list.scrollTop=0;
 const arrow='<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m8 5 5 5-5 5"/></svg>';
 round.ids.forEach((id,i)=>{
  const title=questions.get(id)?.title||id, choice=labels[votes[id]]||'未作答';
  const li=document.createElement('li'), row=commentNode('button','record-button');row.type='button';
  const num=commentNode('span','record-number',String(i+1).padStart(2,'0'));num.setAttribute('aria-hidden','true');
  row.setAttribute('aria-label','回看第 '+(i+1)+' 题：'+title+'；你的选择：'+choice);
  row.append(num,commentNode('span','record-title',title),commentNode('span','record-choice',choice));
  row.insertAdjacentHTML('beforeend',arrow);
  row.addEventListener('click',()=>{rememberSummary(row);summaryReview=true;index=i;render();});
  li.append(row);list.append(li);
 });
 if(present){showScreen('done','doneTitle');window.scrollTo(0,0);}
}

var shareDialog=el('shareDialog'), shareRun=0, shareImageUrl='';

const openingDuration = 2000;
const callAnimation = '@@ASSET(image/webp,1ed6d66b945be49b.webp)@@';
const callRest = '@@ASSET(image/png,f050428348b738ba.png)@@';

const dawnBackdrop = '@@ASSET(image/webp,a5465978611f5811.webp)@@';
// 4:5 crop and type placement from the selected Dawn proof.
async function paintShareCard(ctx, model) {
 const photo = new Image();
 photo.src = dawnBackdrop;
 await photo.decode();
 const w = 364, h = 455, crop = photo.naturalWidth * h / w;
 ctx.scale(1080 / w, 1350 / h);
 ctx.imageSmoothingQuality = 'high';
 ctx.drawImage(photo, 0, (photo.naturalHeight - crop) * .22, photo.naturalWidth, crop, 0, 0, w, h);
 ctx.fillStyle = '#fefefe'; ctx.fillRect(0, 421, w, 34);
 ctx.strokeStyle = '#dadada'; ctx.strokeRect(.5, .5, w - 1, h - 1);
 ctx.fillStyle = '#d0d0d0'; ctx.fillRect(23, 42, 318, .6); ctx.fillRect(0, 421, w, .6);
 const sans = '"Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", sans-serif';
 const type = (word, x, y, size, weight, align = 'left', face = sans, color = '#191817') => {
  ctx.font = `${weight} ${size}px ${face}`; ctx.textBaseline = 'alphabetic';
  ctx.textAlign = align; ctx.fillStyle = color; ctx.fillText(word, x, y);
  return ctx.measureText(word).width;
 };
 type('拨云见山', 23, 32, 15, 700);
 type('完成卡', 340, 32, 12, 400, 'right', sans, '#464645');
 const rightEdge = w - 24;
 type('我完成了今日狐审', rightEdge, 79, 24, 700, 'right');
 const count = String(model.completed), countY = 158;
 const countFace = '"Times New Roman", "Liberation Serif", Times, Arial, sans-serif';
 ctx.font = `400 76px ${countFace}`;
 const countBottom = countY + (ctx.measureText(count).actualBoundingBoxDescent ?? 0);
 ctx.font = `700 17px ${sans}`;
 const unitY = countBottom - (ctx.measureText('道题').actualBoundingBoxDescent ?? 1);
 const unitWidth = type('道题', rightEdge, unitY, 17, 700, 'right');
 type(count, rightEdge - unitWidth - 6, countY, 76, 400, 'right', countFace);
 type('狐审团', 23, 444, 13, 700);
 type(model.date, 340, 444, 13, 400, 'right');
}

// Play when the whole guide is visible; the static illustration is the fallback and end pose.
const detectiveGuide = (() => {
 const guide = document.querySelector('.search-guide');
 const pet = guide.querySelector('.guide-pet');
 const rest = pet.getAttribute('src');
 const motionPreference = matchMedia('(prefers-reduced-motion: reduce)');
 let phase = 'settled', complete = false, observer, timer;
 function stop() {
  if (phase === 'settled') return;
  phase = 'settled';
  observer.disconnect();
  clearTimeout(timer);
  motionPreference.removeEventListener('change', preferenceChanged);
  document.removeEventListener('visibilitychange', visibilityChanged);
  shareDialog.removeEventListener('close', maybePlay);
  pet.removeEventListener('load', filmReady);
  pet.removeEventListener('error', stop);
  pet.src = rest;
 }
 function leave() { if (phase === 'playing') stop(); }
 function preferenceChanged() { if (motionPreference.matches) stop(); }
 function visibilityChanged() {
  if (document.hidden && phase === 'playing') stop();
  if (!document.hidden) maybePlay();
 }
 function filmReady() {
  if (pet.currentSrc !== film) return;
  clearTimeout(timer);
  timer = setTimeout(stop, 960);
 }
 function maybePlay() {
  if (phase !== 'waiting' || !complete || shareDialog.open || document.hidden || screen !== 'done') return;
  const bounds = guide.getBoundingClientRect();
  if (bounds.top < 0 || bounds.bottom > document.documentElement.clientHeight + .5) return;
  phase = 'playing';
  observer.disconnect();
  pet.addEventListener('load', filmReady);
  pet.addEventListener('error', stop, {once:true});
  timer = setTimeout(stop, 1800);
  pet.src = film;
 }
 if (motionPreference.matches || typeof IntersectionObserver !== 'function') return {leave};
 const film = '@@ASSET(image/webp,47bbccdc8a73cedc.webp)@@';
 pet.src = '@@ASSET(image/webp,c4ad9a303a912992.webp)@@';
 phase = 'waiting';
 observer = new IntersectionObserver(([entry]) => {
  complete = entry.isIntersecting && entry.intersectionRatio >= .999;
  maybePlay();
 }, {threshold:1});
 observer.observe(guide);
 document.addEventListener('visibilitychange', visibilityChanged);
 motionPreference.addEventListener('change', preferenceChanged);
 shareDialog.addEventListener('close', maybePlay);
 return {leave};
})();

async function openCompletionCard(){
 if(screen!=='done'||!round||shareDialog.open)return;
 var run=++shareRun;
 var model={completed:submittedCount(),date:round.date.replace(/-/g,'.')};
 var image=el('shareImage'), save=el('saveShareCard'), status=el('shareImageStatus');
 image.removeAttribute('src');
 image.alt='狐审团完成卡：'+model.date+'，完成 '+model.completed+' 道题。';
 save.removeAttribute('href');save.setAttribute('aria-disabled','true');
 save.download='拨云见山-狐审团-'+round.date+'.png';
 if(shareImageUrl.startsWith('blob:'))URL.revokeObjectURL(shareImageUrl);
 shareImageUrl='';
 el('sharePreview').value='我在「拨云见山」完成了一轮狐审：看过 '+model.completed+' 道题，练习从知乎回答里辨认推广线索。';
 el('shareManual').hidden=true;
 el('copyShare').setAttribute('aria-expanded','false');el('copyShare').disabled=false;
 el('copyStatus').textContent='';status.textContent='正在生成图片…';
 shareDialog.showModal();shareDialog.scrollTop=0;
 try{
  var canvas=document.createElement('canvas');canvas.width=1080;canvas.height=1350;
  var ctx=canvas.getContext('2d');if(!ctx)throw new Error('Canvas unavailable');
  await paintShareCard(ctx,model);
  if(!shareDialog.open||run!==shareRun)return;
  var blob=canvas.toBlob?await new Promise(resolve=>canvas.toBlob(resolve,'image/png')):null;
  if(!shareDialog.open||run!==shareRun)return;
  shareImageUrl=blob&&typeof URL.createObjectURL==='function'?URL.createObjectURL(blob):canvas.toDataURL('image/png');
  if(!/^(blob:|data:image\/png[;,])/.test(shareImageUrl))throw new Error('PNG unavailable');
  image.src=shareImageUrl;save.href=shareImageUrl;save.removeAttribute('aria-disabled');
  status.textContent='';
 }catch(e){if(shareDialog.open&&run===shareRun)status.textContent='图片生成失败。关闭后重试，或先复制配文。';}
}
el('openShareCard').addEventListener('click',openCompletionCard);
shareDialog.addEventListener('close',function(){
 if(!shareDialog.open&&screen==='done')el('openShareCard').focus({preventScroll:true});
});
el('saveShareCard').addEventListener('click',function(event){
 if(!this.hasAttribute('href')){event.preventDefault();return;}
 el('shareImageStatus').textContent='已发起下载。也可以长按图片保存。';
});

el('openGame').addEventListener('click',openGame);
function openHomeSearch(){
 if(screen!=='home'&&screen!=='loadingScreen')return;
 showScreen('searchScreen');foxSearch.enter();window.scrollTo(0,0);
}
el('searchOpen').addEventListener('click',openHomeSearch);
el('loadingSearch').addEventListener('click',openHomeSearch);
const experience=el('experienceNotice');
if(experience)el('inkNoticeOpen').addEventListener('click',()=>experience.showModal());
else el('inkNoticeOpen').hidden=true;
el('openEarlySummary').addEventListener('click',()=>{
 if(screen==='round'&&round&&!submitting)renderDone();
});
el('continueRound').addEventListener('click',()=>{
 if(screen!=='done'||!round)return;
 const pending=round.ids.findIndex(id=>votes[id]===undefined);
 if(pending<0)return;
 midRoundReview=false;summaryReview=false;
 index=round.draft&&votes[round.draft.id]===undefined?round.ids.indexOf(round.draft.id):pending;
 render();
});
el('openSummarySearch').addEventListener('click',openSummarySearch);
el('returnToSummary').addEventListener('click',backToSummary);
el('goHome').addEventListener('click',enterHome);
async function commitBranch(){
 if(screen!=='round'||!round||selected===null||submitting||votes[round.ids[index]]!==undefined)return;
 const detail=readBranchDetail();
 if(selected!==1&&!detail)return;
 submitting=true;el('submit').disabled=true;el('back').disabled=true;
 el('roundStatus').classList.add('hidden');
 try{await reveal(round.ids[index],selected,true,detail);}
 catch(e){el('roundStatus').textContent=e.message==='new day'?'已到新的一天，请回首页进入新一轮。':'选择未保存，请检查浏览器存储后重试。';el('roundStatus').classList.remove('hidden');}
 finally{
  submitting=false;el('back').disabled=index===0;
  if(round&&votes[round.ids[index]]===undefined)refreshBranchButton();
 }
}
el('submit').addEventListener('click',commitBranch);
el('next').addEventListener('click',function(){
 if(summaryReview){backToSummary();return;}
 midRoundReview=false;
 var pending=round.ids.filter(function(id){return votes[id]===undefined;});
 if(!pending.length){renderDone();return;}
 index=round.ids.indexOf(pending[0]);render();
});
el('back').addEventListener('click',function(){if(!submitting&&index>0){midRoundReview=true;index--;render();}});
el('copyShare').addEventListener('click',async function(){
 if(!shareDialog.open)return;
 var b=el('copyShare'), input=el('sharePreview'), run=shareRun;
 b.disabled=true;
 try{
  await navigator.clipboard.writeText(input.value);
  if(run!==shareRun||!shareDialog.open)return;
  el('shareManual').hidden=true;b.setAttribute('aria-expanded','false');
  el('copyStatus').textContent='配文已复制。';
 }catch(e){
  if(run!==shareRun||!shareDialog.open)return;
  el('shareManual').hidden=false;b.setAttribute('aria-expanded','true');
  input.focus();input.select();el('copyStatus').textContent='请复制已选中的配文。';
 }finally{if(run===shareRun){b.disabled=false;if(shareDialog.open&&el('shareManual').hidden)b.focus({preventScroll:true});}}
});
(() => {
  const draft = el('draftScreen'), note = el('sourceNote'), card = draft.querySelector('.judgment-controls');
  const field = el('contestPetField'), pet = el('contestPet');
  const pictures = Object.fromEntries([...pet.querySelectorAll('img')].map(img => [img.dataset.pose,img]));
  pictures.still.src = draft.querySelector('.desk-pet').src;
  const motion = () => document.documentElement.dataset.foxPet==='on';
  const clamp = n => Math.max(0, Math.min(1, n));
  const positions = new WeakMap();
  let owner, position, bounds, drag, frame = 0, timer = 0, phase, pose, deadline, began, last;

  function place() {
    pet.style.transform = `translate3d(${position.x*bounds.dx}px,${position.y*bounds.dy}px,0)`;
    pet.style.setProperty('--pet-facing', position.face);
    paintOverlap();
  }
  function stopClock() {
    cancelAnimationFrame(frame); clearTimeout(timer); frame = timer = 0;
  }
  function setPhase(name, image) {
    stopClock(); phase = pet.dataset.phase = name;
    if (image === pose) return;
    if (pose) pictures[pose].removeAttribute('data-current');
    const next = pictures[image];
    if (!next.hasAttribute('src')) next.src = next.dataset.src;
    next.setAttribute('data-current',''); pose = image;
  }
  function tick(now) {
    if (now >= deadline) { rest(); return; }
    const ease = clamp((now-began)/350) * clamp((deadline-now)/450);
    const step = Math.min(60, now-last)/1000 * bounds.size * .1625 * ease;
    position.x += position.face * step / bounds.dx; last = now;
    if (position.x <= 0 || position.x >= 1) {
      position.x = clamp(position.x); position.face *= -1;
    }
    place(); frame = requestAnimationFrame(tick);
  }
  function walk() {
    if (!motion()) { setPhase('still','still'); return; }
    setPhase('walking','walk');
    began = last = performance.now(); deadline = began + 6000 + Math.random()*2000;
    frame = requestAnimationFrame(tick);
  }
  function rise() {
    if (drag || !bounds) return;
    setPhase('rising','still'); timer = setTimeout(walk,380);
  }
  function drop() {
    if (!drag) return;
    const id = drag.id; drag = null; pet.removeAttribute('data-dragging');
    if (pet.hasPointerCapture(id)) pet.releasePointerCapture(id);
    if (!bounds || !motion()) return;
    if (phase === 'resting') { if (performance.now() >= deadline) rise(); }
    else { setPhase('paused','still'); timer = setTimeout(walk,3000); }
  }
  function hide() {
    bounds = null; drop(); stopClock(); field.hidden = true;
    for(const img of Object.values(pictures)){ if(img!==pictures.still)img.removeAttribute('src');img.removeAttribute('data-current'); }pose=null;
    for(const kind of Object.keys(urls)){URL.revokeObjectURL(urls[kind]);delete urls[kind];}
  }
  const BOX = 140, PAD = 4;
  const REST_MS={computer:6000,sleep:15000}; // 120×50ms once; 100×50ms three times.
  const blobs={}, urls={};

  function rest() {
    const kind=Math.random()<.5?'computer':'sleep';
    const img=pictures[kind];
    if (!blobs[kind]) {
      const raw=atob(img.dataset.src.split(',')[1]);
      blobs[kind]=new Blob([Uint8Array.from(raw,c=>c.charCodeAt(0))],{type:'image/gif'});
    }
    if (urls[kind]) URL.revokeObjectURL(urls[kind]);
    const url=urls[kind]=URL.createObjectURL(blobs[kind]);
    img.src=url; setPhase('resting',kind); deadline=Infinity;
    function current(){return bounds && phase==='resting' && pose===kind && urls[kind]===url;}
    img.decode().then(()=>{
      if (!current()) return;
      deadline=performance.now()+REST_MS[kind]; timer=setTimeout(rise,REST_MS[kind]);
    }).catch(()=>{ if(current()){deadline=performance.now();rise();} });
  }
  let press = null, suppressClick = false, clearClick = 0, protectedRects = [];
  function paintOverlap() {
    if (!bounds || !position) return;
    const x = PAD + position.x*bounds.dx, y = PAD + position.y*bounds.dy;
    const overlaps = protectedRects.some(r => x+BOX*.8>r.left && x+BOX*.18<r.right && y+BOX*.86>r.top && y+BOX*.10<r.bottom);
    pet.toggleAttribute('data-over-text',overlaps);
  }
  function fit() {
    if (!motion() || document.hidden || screen!=='round' || draft.classList.contains('hidden') || innerWidth<=820 || innerHeight<=BOX+2*PAD) {
      press=null; document.documentElement.removeAttribute('data-pet-grab'); hide(); return;
    }
    const fresh=!bounds || owner!==round;
    if (owner!==round) {
      hide(); owner=round;
      if (!positions.has(owner)) positions.set(owner,{x:.82,y:.92,face:1});
      position=positions.get(owner);
    }
    bounds={left:PAD,top:PAD,size:BOX,dx:innerWidth-2*PAD-BOX,dy:innerHeight-2*PAD-BOX};
    protectedRects=[...document.querySelectorAll('#draftScreen :is(h1,.excerpt,.judgment-controls,.meta),#goHome,#stepLabel')].map(n=>n.getBoundingClientRect()).filter(r=>r.width&&r.height);
    Object.assign(field.style,{left:PAD+'px',right:PAD+'px',top:PAD+'px',bottom:PAD+'px'});
    field.dataset.lane='viewport';field.style.setProperty('--pet-size',BOX+'px');field.hidden=false;place();
    if (fresh) walk();
  }
  const overBody = (x,y) => {
    if (!bounds || field.hidden) return false;
    const r=pet.getBoundingClientRect();
    return x>=r.left+BOX*.08 && x<=r.right-BOX*.08 && y>=r.top+BOX*.06 && y<=r.bottom-BOX*.08;
  };
  // Keep the painted overlay pointer-transparent. A tap below it remains a real, trusted native click.
  // A drag claims the pointer only after a small movement; releasing over a button must not answer a question.
  document.addEventListener('pointerdown',e=>{
    if (!e.isPrimary || e.button!==0 || e.pointerType!=='mouse' || document.querySelector('dialog[open]') || !overBody(e.clientX,e.clientY)) return;
    const r=pet.getBoundingClientRect();press={id:e.pointerId,sx:e.clientX,sy:e.clientY,x:(e.clientX-r.left)/BOX,y:(e.clientY-r.top)/BOX};
  },true);
  document.addEventListener('pointermove',e=>{
    if (!press && !drag) {
      document.documentElement.toggleAttribute('data-pet-grab',e.pointerType==='mouse' && overBody(e.clientX,e.clientY) && !e.target.closest?.('button,a,input,textarea,dialog'));
      return;
    }
    if (!bounds || (drag||press)?.id!==e.pointerId) return;
    if (!drag) {
      if (Math.hypot(e.clientX-press.sx,e.clientY-press.sy)<4) return;
      drag=press;press=null;pet.setPointerCapture(e.pointerId);pet.setAttribute('data-dragging','');document.documentElement.setAttribute('data-pet-grab','dragging');
      if (phase!=='resting') setPhase(motion()?'held':'still','still');
      const selection=getSelection();if (selection?.type==='Range') selection.collapseToEnd();
    }
    e.preventDefault();
    position.x=clamp((e.clientX-PAD-drag.x*BOX)/bounds.dx);position.y=clamp((e.clientY-PAD-drag.y*BOX)/bounds.dy);place();
  },true);
  function finish(e) {
    if (press?.id===e.pointerId) press=null;
    if (drag?.id!==e.pointerId) return;
    suppressClick=e.type==='pointerup';clearTimeout(clearClick);clearClick=setTimeout(()=>{suppressClick=false;},0);
    document.documentElement.removeAttribute('data-pet-grab');drop();
  }
  for (const ev of ['pointerup','pointercancel','lostpointercapture']) document.addEventListener(ev,finish,true);
  document.addEventListener('selectstart',e=>{if(press||drag)e.preventDefault();},true);
  document.addEventListener('dragstart',e=>{if(press||drag)e.preventDefault();},true);
  document.addEventListener('click',e=>{if(suppressClick){suppressClick=false;e.preventDefault();e.stopImmediatePropagation();}},true);
  window.addEventListener('blur',()=>{press=null;document.documentElement.removeAttribute('data-pet-grab');});
  const resize = new ResizeObserver(fit);
  for (const element of [draft,card,draft.querySelector('.excerpt'),el('title')]) resize.observe(element);
  const screens = new MutationObserver(fit);
  for (const element of [draft,el('round')]) screens.observe(element,{attributes:true,attributeFilter:['class']});
  window.addEventListener('scroll',fit,{passive:true}); window.addEventListener('resize',fit,{passive:true});
  document.addEventListener('visibilitychange',fit); window.addEventListener('blur',drop);
  reduceMotion.addEventListener('change',()=>{hide(); fit();});
  document.addEventListener('fox:effect:pet',fit);
  fit();
})();

})();
