
(() => {
  const canvas = document.getElementById('contestInkTrail');
  const brush = canvas.getContext('2d');
  if (!brush) return;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const contrast = matchMedia('(forced-colors: active)');
  const inkDisabled = () => contrast.matches || document.documentElement.dataset.foxInk!=='on' || innerWidth<=820;
  const field = 'input,textarea,select,[contenteditable]:not([contenteditable="false"])';
  const life = 300, span = 148, points = [];
  let frame = 0, dirty, fitNeeded = true;
  function erase() {
    if (dirty) brush.clearRect(...dirty);
    dirty = null;
  }
  function stop() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0; points.length = 0; erase();
  }
  function fit() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return false;
    const scale = Math.min(devicePixelRatio || 1, 2, Math.sqrt(3200000 / (w * h)));
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    brush.setTransform(canvas.width / w, 0, 0, canvas.height / h, 0, 0);
    brush.strokeStyle = brush.fillStyle = '#191817';
    fitNeeded = false;
    return true;
  }
  function stroke(a, b, c, nx, ny, offset, width, opacity, cap) {
    if (opacity <= .008) return;
    const x = nx * offset, y = ny * offset;
    brush.lineWidth = width; brush.globalAlpha = opacity; brush.lineCap = cap;
    brush.beginPath();
    brush.moveTo((a.x + b.x) / 2 + x, (a.y + b.y) / 2 + y);
    brush.quadraticCurveTo(b.x + x, b.y + y, (b.x + c.x) / 2 + x, (b.y + c.y) / 2 + y);
    brush.stroke();
  }
  function draw(now) {
    frame = 0; erase();
    const tip = points.at(-1);
    if (!tip || now - tip.t >= (points.length === 1 ? 120 : life) || inkDisabled() || document.hidden) { points.length = 0; return; }
    while (points.length > 1 && (points[1].t <= now - life || points[1].s < tip.s - span)) points.shift();
    const xs = points.map(p=>p.x), ys = points.map(p=>p.y);
    const x = Math.floor(Math.min(...xs)) - 10, y = Math.floor(Math.min(...ys)) - 10;
    dirty = [x, y, Math.ceil(Math.max(...xs)) - x + 10, Math.ceil(Math.max(...ys)) - y + 10];
    brush.save();
    if (canvas.parentElement.matches('dialog')) {
      const r = canvas.parentElement.getBoundingClientRect();
      brush.beginPath(); brush.rect(r.left + 1, r.top + 1, Math.max(0, r.width - 2), Math.max(0, r.height - 2)); brush.clip();
    }
    if (points.length === 1) {
      brush.globalAlpha = .36 * Math.max(0, 1 - (now - tip.t) / 120) ** 2;
      brush.beginPath(); brush.ellipse(tip.x, tip.y, 1.7, 1.05, -.35, 0, 2 * Math.PI); brush.fill();
    } else for (let i = 0; i < points.length; i++) {
      const b = points[i], a = points[i-1] || b, c = points[i+1] || b;
      const age = Math.min(1, Math.max(0, 1 - (now - b.t) / life));
      const tail = Math.min(1, Math.max(0, (span - tip.s + b.s) / 34));
      const alpha = age ** 1.7 * tail;
      const width = b.w * (.28 + .72 * age) * (.88 + .12 * Math.sin(b.s * .23));
      const d = Math.hypot(c.x - a.x, c.y - a.y) || 1;
      const nx = (a.y - c.y) / d, ny = (c.x - a.x) / d;
      stroke(a,b,c,nx,ny,0,width*1.38,.14*alpha,'round');
      stroke(a,b,c,nx,ny,0,width*.93,.72*alpha,i === points.length-1 ? 'round' : 'butt');
      if (Math.sin(b.s * .13) > -.42) stroke(a,b,c,nx,ny,width*.69,.73,.35*alpha,'round');
      if (Math.cos(b.s * .095) > .43) stroke(a,b,c,nx,ny,-width*.72,.55,.24*alpha,'round');
    }
    brush.restore();
    frame = requestAnimationFrame(draw);
  }
  function move(event) {
    if (event.pointerType !== 'mouse' || event.buttons || inkDisabled() || document.hidden ||
        !(event.target instanceof Element) || event.target.closest(field)) { stop(); return; }
    const x = event.clientX, y = event.clientY, t = performance.now();
    const dialog = event.target.closest('dialog[open]');
    if (dialog) {
      const r = dialog.getBoundingClientRect();
      if (x < r.left || x >= r.right || y < r.top || y >= r.bottom) { stop(); return; }
    }
    const surface = dialog || document.body;
    if (canvas.parentElement !== surface) { stop(); surface.appendChild(canvas); fitNeeded = true; }
    if (fitNeeded && !fit()) return;
    let a = points.at(-1), length = a ? Math.hypot(x-a.x,y-a.y) : 0;
    if (a && (t - a.t > 140 || length > 245)) { stop(); a = null; }
    if (!a) points.push({x,y,t,s:0,w:3});
    else {
      if (length < 1.4) return;
      const w = 2.1 + 4.8 / (1 + length / Math.max(6, t - a.t));
      const cuts = Math.ceil(length / 6);
      for (let j = 1; j <= cuts; j++) {
        const f = j / cuts;
        points.push({x:a.x+(x-a.x)*f,y:a.y+(y-a.y)*f,t:a.t+(t-a.t)*f,s:a.s+length*f,w:a.w+(w-a.w)*f});
      }
      if (points.length > 90) points.splice(0, points.length - 90);
    }
    if (!frame) frame = requestAnimationFrame(draw);
  }
  window.addEventListener('pointermove', move, {passive:true});
  window.addEventListener('pointerout', e=>{if (!e.relatedTarget) stop();}, {passive:true});
  window.addEventListener('resize', ()=>{stop(); fitNeeded = true;}, {passive:true});
  for (const type of ['pointerdown','pointercancel','blur','pagehide']) window.addEventListener(type, stop, {passive:true});
  for (const type of ['scroll','focusin','input','visibilitychange']) document.addEventListener(type, stop, {capture:true,passive:true});
  document.addEventListener('close', event=>{
    stop();
    if (event.target === canvas.parentElement) { document.body.appendChild(canvas); fitNeeded = true; }
  }, {capture:true,passive:true});
  const syncInkPreference = ()=>{stop(); fitNeeded = true;};
  document.addEventListener('fox:effect:ink',syncInkPreference);
  reduced.addEventListener('change', syncInkPreference);
  contrast.addEventListener('change', syncInkPreference);
})();
