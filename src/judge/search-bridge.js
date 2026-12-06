
const foxSearch = (() => {
 const root = document.getElementById('searchScreen');
 const homeFrame = document.getElementById('searchTitle');
 const source = '@@JSON(search/page.html)@@';
 let homeReady;
 let summaryFrame;
 let summaryGeneration = 0;
 function prepare(frame) {
  return new Promise((resolve, reject) => {
   frame.addEventListener('load', async () => {
    try {
     const api = frame.contentWindow.boyunSearch;
     if (!api) throw new Error('搜索界面加载失败');
     await api.ready;
     resolve(api);
    } catch (error) { reject(error); }
   }, { once: true });
   frame.srcdoc = source;
  });
 }
 function showHome() {
  if (!homeReady) homeReady = prepare(homeFrame);
  return homeReady;
 }
 return {
  summaryAvailable: true,
  enter() {
   if (!summaryFrame) showHome().then(api => api.focus()).catch(error => {
    homeFrame.title = error.message;
   });
  },
  openSummaryExample() {
   if (summaryFrame) return;
   const request = ++summaryGeneration;
   homeFrame.hidden = true;
   summaryFrame = document.createElement('iframe');
   summaryFrame.title = '小结引导的化妆品实时搜索';
   root.append(summaryFrame);
   prepare(summaryFrame).then(api => {
    if (request === summaryGeneration) api.search('化妆品');
   }).catch(error => {
    if (summaryFrame) summaryFrame.title = error.message;
   });
  },
  restoreHomeSearch() {
   summaryGeneration += 1;
   summaryFrame?.remove();
   summaryFrame = null;
   homeFrame.hidden = false;
  }
 };
})();
const notice = document.getElementById('experienceNotice');
if (notice) {
 const key = 'fox-judge-v2:notice';
 let acknowledged = false;
 try { acknowledged = localStorage.getItem(key) === 'seen'; } catch (_) {}
 notice.addEventListener('close', () => {
  try { localStorage.setItem(key, 'seen'); } catch (_) {}
  document.getElementById('homeTitle').focus({preventScroll:true});
 });
 if (!acknowledged) notice.showModal();
}

