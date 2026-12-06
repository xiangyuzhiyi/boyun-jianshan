

(function(){
 const $=id=>document.getElementById(id);
 const dialog=$('experienceNotice');
 if(!dialog||!dialog.querySelector('.guide-panel'))return;
 const panels=[...dialog.querySelectorAll('.guide-panel')];
 const figs=[...dialog.querySelectorAll('.guide-figure img')];
 const dots=[...dialog.querySelectorAll('.guide-dots i')];
 const count=$('guideCount'),prev=$('guidePrev'),next=$('guideNext');
 const reduce=matchMedia('(prefers-reduced-motion: reduce)');
 const titles=panels.map(p=>p.querySelector('h2').id);
 let step=0;
 function activate(img){
  if(!img||!img.dataset.gif)return;
  if(reduce.matches){img.src=img.dataset.still;return;}
  if(img.dataset.played)return;
  img.dataset.played='1';
  img.src=img.dataset.gif;
  setTimeout(()=>{img.src=img.dataset.still;},Number(img.dataset.hold||4100));
 }
 function show(i){
  step=Math.max(0,Math.min(panels.length-1,i));
  panels.forEach((p,n)=>{p.hidden=n!==step;});
  figs.forEach((f,n)=>{f.hidden=n!==step;});
  dots.forEach((d,n)=>d.classList.toggle('on',n===step));
  count.textContent='第 '+(step+1)+' 步，共 '+panels.length+' 步';
  prev.hidden=step===0;
  next.textContent=step===panels.length-1?'开始体验':'下一步';
  dialog.setAttribute('aria-labelledby',titles[step]);
  activate(figs[step]);
 }
 next.addEventListener('click',()=>{
  if(step===panels.length-1){dialog.close();return;}
  show(step+1);panels[step].querySelector('h2').focus();
 });
 prev.addEventListener('click',()=>{
  show(step-1);panels[step].querySelector('h2').focus();
 });
 $('guideSkip').addEventListener('click',()=>dialog.close());
 dialog.addEventListener('close',()=>show(0));
 const openBtn=$('inkNoticeOpen');
 if(openBtn)openBtn.addEventListener('click',()=>show(0));
 show(0);
})();
