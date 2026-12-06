(()=>{
 const root=document.documentElement, dialog=document.getElementById('effectDialog'), open=document.getElementById('effectOpen');
 open.addEventListener('click',()=>dialog.showModal());
 const narrow=matchMedia('(max-width:820px)');narrow.addEventListener('change',()=>{if(narrow.matches&&dialog.open)dialog.close()});
 for(const name of ['Ink', 'Pet']){const input=document.getElementById('effect'+name),key='fox-judge-v1:display:'+name.toLowerCase();
  const isInk=name==='Ink', reduced=matchMedia('(prefers-reduced-motion: reduce)'), contrast=matchMedia('(forced-colors: active)');
  const hint=document.getElementById('effectsHint');let choice=null;
  const read=()=>{try{const v=localStorage.getItem(key);return v==='on'||v==='off'?v:null}catch{return null}};
  const sync=()=>{
    const locked=isInk&&contrast.matches, followsReduced=choice===null&&reduced.matches;
    const enabled=!locked&&(choice===null?!followsReduced:choice==='on');input.checked=enabled;input.disabled=locked;
    root.dataset['fox'+name]=enabled?'on':(!isInk&&followsReduced?'still':'off');document.dispatchEvent(new Event('fox:effect:'+name.toLowerCase()));
    if(!isInk)document.getElementById('petModeHint').textContent=enabled?'桌宠会在狐审团未提交的题目上走动，首页插画保持静止。':followsReduced?'桌宠正跟随系统，显示为静帧。勾选「作答桌宠动态」即可让它走动。':'作答桌宠已关闭。';
    if(isInk)hint.textContent=locked?'高对比度模式下暂停墨痕。':enabled?'移动鼠标试墨，无需按键。设置只保存在此浏览器。':reduced.matches&&choice===null?'已跟随系统减少动态。可单独开启鼠标墨痕。':'墨痕已关闭。可在这里重新开启。';
  };
  choice=read();sync();
  input.addEventListener('change',()=>{choice=input.checked?'on':'off';sync();try{localStorage.setItem(key,choice)}catch{hint.textContent='本次设置已生效，刷新后可能恢复默认。'}});
  reduced.addEventListener('change',sync);if(isInk)contrast.addEventListener('change',sync);
  window.addEventListener('storage',e=>{if(e.key===key||e.key===null){choice=read();sync()}});
 }
})();