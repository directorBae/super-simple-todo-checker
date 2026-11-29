const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { wallpaperHtml } = require('../electron/wallpaper.cjs');
const dir = path.resolve(__dirname, '../../artifacts/focus-qa');
fs.mkdirSync(dir, { recursive: true }); app.setPath('userData', path.join(dir, 'profile'));
const now = Date.now(), d = new Date(), today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const plus = (n) => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
// The target day must be in the same month as the to-do (the drag calendar opens on that month).
const later = plus(3), later2 = plus(5).slice(0, 7) === plus(3).slice(0, 7) ? plus(5) : plus(1).slice(0, 7) === plus(3).slice(0, 7) ? plus(1) : plus(4);
const original = '이번 주 금요일까지 새 홈페이지의 디자인 시안과 접근성 점검 결과를 정리해서 담당자에게 전달하고 다음 회의에서 검토할 사항을 기록하기';
const db = { todos: [
  { id: 'a', title: original, teamId: 'team', kind: 'todo', status: 'todo', date: today, startTime: '09:00', endTime: '10:00', endDate: today, createdAt: now, timeZone: 'Asia/Seoul' },
  { id: 'b', title: '오후 산책하고 좋아하는 음악 듣기', kind: 'todo', status: 'todo', date: today, createdAt: now + 1 },
  { id: 'c', title: '다음 주 읽을 책 고르기', kind: 'todo', status: 'todo', date: null, createdAt: now + 2 },
  { id: 'later', title: '사흘 뒤 할 일', kind: 'todo', status: 'todo', date: later, createdAt: now + 3 },
], teams: [{ id: 'team', name: 'Studio', color: '#bc9f85' }], projects: [], gcalEvents: [], tombstones: [], notifLog: [{ key: 'k1', todoId: 'a', type: 'start', due: now - 3600000, firedAt: now, missed: true }], settings: { theme: 'light', onboardingDone: true, sync: {}, music: [{ id: 'lofi-study', videoId: '7NOSDKb0HlU', listId: null, title: 'lofi' }, { id: 'mine', videoId: '5yx6BWlEVcY', listId: null, title: '내 링크' }] } };
const emit = () => { for (const w of BrowserWindow.getAllWindows()) w.webContents.send('smoke:db', db); return db; };
ipcMain.handle('smoke:state', () => db);
ipcMain.handle('smoke:settings', (e, p) => { Object.assign(db.settings, p); return emit(e); });
ipcMain.handle('smoke:delete', (e, id) => { db.todos = db.todos.filter(t => t.id !== id); return emit(e); });
ipcMain.handle('smoke:todo', (e, p) => { Object.assign(db.todos.find(t => t.id === p.id), p.patch); return emit(e); });
let aiFails = false;
ipcMain.handle('smoke:integrations', (_, p) => {
  if (aiFails) return { ok: false, error: '테스트: 서버 연결을 확인해 주세요.' };
  if (p?.action === 'compress-title') return { ok: true, title: '금요일까지 홈페이지 시안·접근성 결과 전달 및 회의 안건 정리' };
  if (p?.action === 'create-pet') return { ok: true, name: '구름', species: 'bunny', color: 'lavender', personality: '조용한 응원 친구', greeting: '오늘도 한 걸음씩.' };
  return { ok: true, configured: { openai: true, model: 'test-model' }, connections: [], targets: [], jobs: [] };
});
// The account playlist starts empty; savePlaylist calls are kept for the checks.
let playlist = []; const playlistSaves = [];
ipcMain.handle('smoke:tools', (_, { action, payload = {} } = {}) => {
  if (action === 'playlist') return { ok: true, playlist };
  if (action === 'savePlaylist') { playlist = payload.list; playlistSaves.push(payload.list); return { ok: true }; }
  if (action === 'musicTitle') return { ok: true, title: payload.url.includes('n61ULEU7CO0') ? 'Best of lofi 2021' : '' };
  return { ok: true, connections: [], subscriptions: [], jobs: [], links: [], grants: [] };
});
ipcMain.handle('smoke:open', () => ({ ok: true }));
ipcMain.handle('smoke:wallpaper', (_, p) => { fs.writeFileSync(path.join(dir, 'checker-wallpaper.html'), wallpaperHtml(p)); return { ok: true }; });
const pause = ms => new Promise(r => setTimeout(r, ms));
let clockWindow;
ipcMain.handle('smoke:clock', async (_, id) => {
  if (!clockWindow) clockWindow = new BrowserWindow({ show:false,width:420,height:700,webPreferences:{offscreen:true,backgroundThrottling:false,preload:path.join(__dirname,'ui-smoke-preload.cjs')} });
  await clockWindow.loadFile(path.join(__dirname,'../dist/index.html'),{query:{view:'clock',...(id?{todo:id}:{})}});
  return {ok:true};
});
app.whenReady().then(async () => {
  const win = new BrowserWindow({show:false,width:1080,height:800,webPreferences:{offscreen:true,backgroundThrottling:false,preload:path.join(__dirname,'ui-smoke-preload.cjs')}});
  win.webContents.setAudioMuted(true);
  const errors=[]; const observe=w=>w.webContents.on('console-message',(_,level,msg)=>{if(level>=3)errors.push(msg);}); observe(win);
  const js = code => win.webContents.executeJavaScript(code,true).catch(e=>{console.error('Failed in renderer:',code.slice(0,240),errors.slice(-3));throw e;});
  const cjs = code => clockWindow.webContents.executeJavaScript(code,true);
  const click = async text => { await js(`[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(text)}).click()`); await pause(100); };
  const set = async(selector,value)=>{await js(`{const el=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event('change',{bubbles:true}));}`);await pause(100);};
  const snap = async(name,target=win)=>fs.writeFileSync(path.join(dir,name+'.png'),(await target.webContents.capturePage()).toPNG());
  try {
    await win.loadFile(path.join(__dirname,'../dist/index.html')); await pause(250);
    assert.equal(BrowserWindow.getAllWindows().length,1);
    assert.ok(await js(`!!document.querySelector('.notebook-content')&&!document.querySelector('.focus-pane,.clock-dock.is-open,.pet-card,.arcade-card')`));
    assert.ok(await js(`!document.body.innerText.includes('1,000점마다 다른 세계')&&!document.body.innerText.includes('모모와 함께')`));
    assert.equal(await js(`getComputedStyle(document.querySelector('.popup-overlay[hidden]')).display`),'none');
    await pause(500);await snap('main-clean');
    const petInstance=await js(`document.querySelector('.roaming-pet').dataset.petInstance`);
    assert.ok(await js(`!!document.querySelector('.pet-world .pixel-pet-sprite rect')&&!document.querySelector('.clock-pet')`));
    await js(`window.dispatchEvent(new Event('offline'))`);await pause(80);
    assert.ok(await js(`!!document.querySelector('.offline-egg')&&!document.querySelector('.arcade-card')`));
    await js(`document.querySelector('.offline-egg').click()`);await pause(80);
    assert.ok(await js(`!!document.querySelector('.offline-game .arcade-card')`)); await pause(400); await snap('offline-easter-egg');
    // Just the game: no captions or mode names (the small controls hint — ↑ 점프 — is meant to be there); Space starts the run and the runner is the pet.
    assert.ok(await js(`{const t=document.querySelector('.offline-game').innerText;!/공룡 달리기|수고했어요|작은 모험|장르|1,000점/.test(t)&&getComputedStyle(document.querySelector('.offline-game')).position==='fixed'}`));
    await js(`{const c=document.querySelector('.offline-game canvas');c.dispatchEvent(new KeyboardEvent('keydown',{code:'Space',bubbles:true,cancelable:true}));}`);await pause(900);
    assert.ok(await js(`!document.querySelector('.arcade-start')`)); await snap('game-running');
    await js(`window.dispatchEvent(new Event('online'))`);
    // Back online the game leaves with a short exit (the pet walks off, the curtain), so it is gone a moment later.
    for (let i = 0; i < 30 && await js(`!!document.querySelector('.offline-egg,.arcade-card')`); i++) await pause(100);
    assert.ok(await js(`!document.querySelector('.offline-egg,.arcade-card')`));
    assert.equal(await js(`getComputedStyle(document.querySelector('.memo-toolbar')).backgroundColor`),'rgba(0, 0, 0, 0)');
    await js(`window.dispatchEvent(new KeyboardEvent('keydown',{key:'c',bubbles:true}))`);await pause(50);assert.ok(await js(`!document.querySelector('.clock-dock.is-open')`));
    // Park the pet in the main room first: it must stay there, off camera, while the clock room is shown.
    await js(`{const pet=document.querySelector('.roaming-pet'),r=pet.getBoundingClientRect();pet.dispatchEvent(new PointerEvent('pointerdown',{pointerId:21,button:0,clientX:r.left+5,clientY:r.top+5,bubbles:true}));pet.dispatchEvent(new PointerEvent('pointermove',{pointerId:21,clientX:305,clientY:305,bubbles:true,cancelable:true}));}`);
    await js(`window.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',ctrlKey:true,bubbles:true,cancelable:true}))`);await pause(700);
    assert.equal(BrowserWindow.getAllWindows().length,1);assert.ok(await js(`!!document.querySelector('.clock-dock.is-open .clock-dial')`));
    // The clock is a full-window glass sheet over the main screen: the main stays put underneath, and the pet left there sits under the frosted sheet.
    assert.ok(await js(`{const pet=document.querySelector('.roaming-pet'),r=pet.getBoundingClientRect();pet.dataset.room==='main'&&r.left>200&&Number(getComputedStyle(pet).zIndex)<Number(getComputedStyle(document.querySelector('.clock-dock')).zIndex)&&getComputedStyle(document.querySelector('.clock-popup')).backdropFilter.includes('blur')}`),'main-room pet must stay behind the frosted sheet');
    assert.ok(await js(`{const c=document.querySelector('.clock-popup'),r=c.getBoundingClientRect(),bg=getComputedStyle(c).backgroundImage;getComputedStyle(c).backdropFilter.includes('blur')&&Math.abs(r.left)<2&&r.top===0&&Math.abs(r.width-innerWidth)<2&&Math.abs(r.height-innerHeight)<2&&bg.includes('rgba')&&document.querySelector('.content').getBoundingClientRect().left>=0}`),'clock must be a translucent glass sheet covering the whole window');
    assert.ok(await js(`{const r=document.querySelector('.clock-dock.is-open').getBoundingClientRect();r.left===0&&r.top===0&&Math.abs(r.width-innerWidth)<2&&Math.abs(r.height-innerHeight)<2}`));
    // Two dials share the room: 오전 on the left, 오후 on the right; hands only on the half we are in.
    assert.ok(await js(`{const [am,pm]=[...document.querySelectorAll('.clock-dock .clock-dial')].map(e=>e.getBoundingClientRect()),now=new Date().getHours()>=12?1:0,hands=[...document.querySelectorAll('.clock-dock .clock-dial')].map(e=>!!e.querySelector('.clock-hands'));!!am&&!!pm&&am.right<pm.left&&am.height>=innerHeight*0.45&&Math.abs((am.left+pm.right)/2-innerWidth/2)<4&&hands[now]&&!hands[1-now]}`),'Two dials (AM left, PM right), hands only on the current half');
    // No digital text in the dial; metallic hands; the app font is Pretendard.
    assert.ok(await js(`!document.querySelector('.clock-dock .digital-clock')&&document.querySelector('.clock-dock .hand-hour').getAttribute('fill')==='url(#hand-steel)'&&document.fonts.check('16px "Pretendard Variable"')&&getComputedStyle(document.body).fontFamily.startsWith('"Pretendard Variable"')`));
    assert.ok(await js(`!document.querySelector('.clock-schedule')&&![...document.querySelectorAll('.clock-dock button,.clock-dock summary')].some(b=>b.textContent.trim()==='일정')`));
    assert.equal(await js(`document.querySelector('.roaming-pet').dataset.petInstance`),petInstance);
    assert.equal(await js(`document.documentElement.dataset.clock`),undefined);
    await snap('clock-slide-out');
    // The day in the clock's head is one line inside its pill (it once got the head's 34px round-button size and spilled out).
    assert.ok(await js(`{const b=document.querySelector('.clock-dock .clock-day-label'),r=b.getBoundingClientRect(),n=b.closest('.clock-day-nav').getBoundingClientRect();b.scrollWidth<=b.clientWidth+1&&r.height<=34&&r.width>90&&n.height<=40&&r.left>=n.left&&r.right<=n.right}`),'the clock day label must fit on one line: '+await js(`JSON.stringify(document.querySelector('.clock-dock .clock-day-label').getBoundingClientRect())`));
    // Hovering the dial shows a 70° torus lens that magnifies the dial and lists to-dos in that time window. The first
    // dial is always 오전, so at its 9 o'clock the lens reads 08:25 – 09:35 and shows the 09:00 to-do, morning or evening.
    // Both halves are always shown: 오전 12·3·6·9 and 오후 24·15·18·21, no AM/PM switch.
    assert.deepEqual(await js(`[...document.querySelectorAll('.clock-dock .dial-num')].map(t=>t.textContent)`),['12','3','6','9','24','15','18','21']);assert.ok(await js(`!document.querySelector('.half-switch')`));
    await js(`{const d=document.querySelector('.clock-dock .clock-dial'),r=d.getBoundingClientRect();d.dispatchEvent(new MouseEvent('mousemove',{bubbles:true,clientX:r.left+r.width/2-r.width*0.33,clientY:r.top+r.height/2}));}`);await pause(300);
    assert.ok(await js(`{const l=document.querySelector('.clock-lens'),layer=document.querySelector('.clock-lens-layer').getBoundingClientRect(),d=document.querySelector('.clock-dock .clock-dial').getBoundingClientRect();!!l&&getComputedStyle(l).clipPath.startsWith('path(')&&getComputedStyle(l).backdropFilter.includes('blur')&&layer.width>d.width*1.5&&document.querySelector('.lens-range').textContent==='08:25 – 09:35'&&document.querySelectorAll('.lens-tick').length>=14&&[...document.querySelectorAll('.clock-lens-task')].some(t=>t.textContent.includes('09:00')&&t.textContent.length>20)&&!!document.querySelector('.lens-dot')}`),'hover lens must reach past the dial and show the 9-o-clock window with its to-do');
    await snap('clock-hover-lens');
    await js(`document.querySelector('.clock-dock .clock-dial').dispatchEvent(new MouseEvent('mouseout',{bubbles:true,relatedTarget:document.querySelector('.clock-window-head')}))`);await pause(100);
    // The 오후 dial has its own lens, with afternoon times on its ruler.
    await js(`{const d=document.querySelector('.clock-dock .clock-dial[data-half="1"]'),r=d.getBoundingClientRect();d.dispatchEvent(new MouseEvent('mousemove',{bubbles:true,clientX:r.left+r.width/2+r.width*0.33,clientY:r.top+r.height/2}));}`);await pause(150);
    assert.ok(await js(`{const half=document.querySelectorAll('.clock-dock .clock-half')[1],t=[...half.querySelectorAll('.lens-time')].map(e=>e.textContent);!!half.querySelector('.clock-lens-layer')&&t.length>0&&t.every(x=>Number(x.slice(0,2))>=12)&&!document.querySelectorAll('.clock-dock .clock-half')[0].querySelector('.clock-lens-layer')}`),'The 오후 dial shows its own lens with afternoon times');
    await js(`document.querySelector('.clock-dock .clock-dial[data-half="1"]').dispatchEvent(new MouseEvent('mouseout',{bubbles:true,relatedTarget:document.querySelector('.clock-window-head')}))`);await pause(100);
    assert.ok(await js(`!document.querySelector('.clock-lens')`));
    await js(`window.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',ctrlKey:true,bubbles:true,cancelable:true}))`);await pause(700);
    assert.ok(await js(`!document.querySelector('.clock-dock.is-open')&&getComputedStyle(document.querySelector('.clock-dock')).visibility==='hidden'`));
    assert.ok(await js(`{const r=document.querySelector('.roaming-pet').getBoundingClientRect();r.left>200&&r.right<innerWidth}`),'pet is back in view with the main room');
    await js(`document.querySelector('.roaming-pet').dispatchEvent(new PointerEvent('pointerup',{pointerId:21,bubbles:true}))`);
    await js(`document.querySelector('.roaming-pet').click()`);await pause(100);assert.equal(await js(`document.querySelector('.roaming-pet').dataset.phase`),'jump');
    await js(`document.body.dispatchEvent(new MouseEvent('contextmenu',{ctrlKey:true,bubbles:true,cancelable:true}))`);await pause(250);assert.ok(await js(`!!document.querySelector('.clock-dock.is-open')`));
    // Called while the clock is up, the pet comes into the clock room and shows on the popup card, above it.
    await js(`document.querySelector('.roaming-pet').click()`);await pause(2200);
    assert.ok(await js(`{const pet=document.querySelector('.roaming-pet'),r=pet.getBoundingClientRect(),c=document.querySelector('.clock-popup').getBoundingClientRect();pet.dataset.room==='clock'&&getComputedStyle(pet).visibility==='visible'&&Number(getComputedStyle(pet).zIndex)>80&&r.left>=c.left-2&&r.right<=c.right+2&&r.top>=c.top-30&&r.bottom<=c.bottom+2}`),'summoned pet must be on the clock card');
    await snap('clock-pet-on-card');
    // Grabbing the arc's body and turning it moves the whole to-do, its length kept: 09:00–10:00 turned by 30° (= 1 h) → 10:00–11:00.
    await js(`{const d=document.querySelector('.clock-dial[data-half="0"]'),r=d.getBoundingClientRect(),cx=r.left+r.width/2,cy=r.top+r.height/2,R=r.width/280*91;window.__clockAt=a=>({clientX:cx+Math.sin(a*Math.PI/180)*R,clientY:cy-Math.cos(a*Math.PI/180)*R});document.querySelector('.clock-dial[data-half="0"] .dial-arc .torus').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,cancelable:true,button:0,pointerId:5,...window.__clockAt(285)}));}`);await pause(80);
    assert.ok(await js(`(document.querySelector('.clock-stretch-label')?.textContent||'').includes('통째로')`),'grabbing the body says the whole to-do moves');
    for (const a of [295, 305, 315]) { await js(`window.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,pointerId:5,...window.__clockAt(${a})}))`); await pause(40); }
    assert.ok(await js(`(document.querySelector('.clock-stretch-label')?.textContent||'').includes('10:00–11:00')`),'the label follows the whole span');
    assert.ok(await js(`{const l=document.querySelector('.clock-stretch-label'),t=l.querySelector('.clock-stretch-title');!!t&&t.textContent.includes('홈페이지')&&t.textContent.includes('Studio')&&!!t.querySelector('i')&&l.textContent.includes('1시간')&&l.getBoundingClientRect().width<innerWidth}`),'while moving, the label also shows which to-do (title, team) and its length: '+await js(`document.querySelector('.clock-stretch-label').textContent`));
    await js(`window.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,pointerId:5,...window.__clockAt(315)}))`);await pause(150);
    assert.deepEqual([db.todos[0].startTime,db.todos[0].endTime],['10:00','11:00'],'the body drag moves start and end together');
    // The dot at the start moves only the start: 10:00–11:00, the start turned by 10° (= 20 min) → 10:20–11:00.
    await js(`document.querySelector('.clock-dial[data-half="0"] .dial-arc .torus-start.grip').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,cancelable:true,button:0,pointerId:6,...window.__clockAt(300)}))`);await pause(80);
    assert.ok(await js(`(document.querySelector('.clock-stretch-label')?.textContent||'').includes('시작만')`),'grabbing the start dot says only the start moves');
    for (const a of [305, 310]) { await js(`window.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,pointerId:6,...window.__clockAt(${a})}))`); await pause(40); }
    await js(`window.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,pointerId:6,...window.__clockAt(310)}))`);await pause(150);
    assert.deepEqual([db.todos[0].startTime,db.todos[0].endTime],['10:20','11:00'],'the start dot moves the start only');
    // A start-only dot: moved at once it moves (still start only); held still it sprouts a 30-minute bar with two dots, and
    // the pointer then pulls the END (the start stays): 04:00 held, turned +20° (= 40 min) → 04:00–05:10.
    await js(`window.api.updateTodo('b',{startTime:'04:00',endTime:null,endDate:null})`);await pause(120);
    const dotDown=id=>js(`document.querySelector('.clock-dial[data-half="0"] .torus-dot').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,cancelable:true,button:0,pointerId:${id},...window.__clockAt(120)}))`);
    await dotDown(7);await pause(40);
    for (const a of [125, 130]) { await js(`window.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,pointerId:7,...window.__clockAt(${a})}))`); await pause(40); }
    await pause(600);assert.ok(await js(`!document.querySelector('.dial-arc.sprouted')`),'a dot moved at once does not sprout');
    await js(`window.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,pointerId:7,...window.__clockAt(130)}))`);await pause(150);
    const b=()=>db.todos.find(t=>t.id==='b');
    assert.deepEqual([b().startTime,b().endTime||null],['04:20',null],'a dot moved at once moves, and stays start-only');
    await js(`window.api.updateTodo('b',{startTime:'04:00',endTime:null,endDate:null})`);await pause(120);
    await js(`window.__dialTop=document.querySelector('.clock-dial[data-half="0"]').getBoundingClientRect().top`);
    await dotDown(8);await pause(250);
    assert.ok(await js(`!!document.querySelector('.torus-dot.holding')&&!document.querySelector('.dial-arc.sprouted')`),'while held the dot shows the hold ring');
    await pause(400);
    assert.ok(await js(`!!document.querySelector('.clock-dial[data-half="0"] .dial-arc.sprouted .torus-knob')&&!!document.querySelector('.dial-arc.sprouted .torus-start.grip')&&(document.querySelector('.clock-stretch-label')?.textContent||'').includes('04:00–04:30')`),'held: a bar with two dots, 04:00–04:30: '+await js(`document.querySelector('.clock-stretch-label')?.textContent`));
    await snap('clock-dot-sprout');
    assert.ok(await js(`{const l=document.querySelector('.clock-stretch-label').getBoundingClientRect(),n=document.querySelector('.clock-dock .clock-day-nav').getBoundingClientRect();Math.abs(document.querySelector('.clock-dial[data-half="0"]').getBoundingClientRect().top-window.__dialTop)<8&&l.top>=n.bottom}`),'the grip label floats under the day pill and the dials do not shift');
    for (const a of [125, 130, 140]) { await js(`window.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,pointerId:8,...window.__clockAt(${a})}))`); await pause(40); }
    assert.ok(await js(`(document.querySelector('.clock-stretch-label')?.textContent||'').includes('04:00–05:10')`),'the end follows, the start stays: '+await js(`document.querySelector('.clock-stretch-label')?.textContent`));
    assert.ok(await js(`{const l=document.querySelector('.clock-stretch-label').textContent;l.includes('오후 산책')&&l.includes('1시간 10분')}`),'the sprouted bar shows its to-do and length');
    await js(`window.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,pointerId:8,...window.__clockAt(140)}))`);await pause(150);
    assert.deepEqual([b().startTime,b().endTime],['04:00','05:10'],'held and pulled: start kept, end set');
    await js(`window.api.updateTodo('b',{startTime:null,endTime:null,endDate:null})`);await pause(120);
    await js(`window.api.updateTodo('a',{startTime:'09:00',endTime:'10:00'})`);await pause(80);
    // A scheduled to-do dragged in from the list previews its whole span at the pointer (length kept), like grabbing the body.
    await js(`{const d=document.querySelector('.clock-dial[data-half="0"]'),r=d.getBoundingClientRect();window.dispatchEvent(new CustomEvent('checker:clock-pointer-move',{detail:{x:r.right-2,y:r.top+r.height/2,ids:['a']}}));}`);await pause(120);
    assert.ok(await js(`(document.querySelector('.drop-time')?.textContent||'').includes('03:00–04:00')`),'the drop preview shows the whole span: '+await js(`document.querySelector('.drop-time')?.textContent`));
    await js(`window.dispatchEvent(new CustomEvent('checker:clock-pointer-move',{detail:null}))`);await pause(80);
    assert.ok(await js(`!document.querySelector('.drop-time')`));
    // Either half can be picked at any hour: a drop on the 오전 dial gives a morning time, on the 오후 dial an afternoon one.
    // The to-do keeps its length (09:00–10:00 → 03:00–04:00), like grabbing the arc's body.
    const nativeDrop=half=>js(`{const el=document.querySelector('.clock-dial[data-half="${half}"]'),r=el.getBoundingClientRect(),dt=new DataTransfer();dt.setData('application/x-checker-todo','a');el.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:dt,clientX:r.right,clientY:r.top+r.height/2}));}`);
    await nativeDrop(0);await pause(100);assert.equal(db.todos[0].startTime,'03:00');assert.equal(db.todos[0].endTime,'04:00','a dropped to-do keeps its length');
    await nativeDrop(1);await pause(100);assert.deepEqual([db.todos[0].startTime,db.todos[0].endTime],['15:00','16:00'],'A drop on the 오후 dial sets an afternoon time');
    // The clock's notice has no 되돌리기 button (Ctrl+Z undoes it like any other change).
    assert.ok(await js(`!!document.querySelector('.clock-toast')&&!document.querySelector('.clock-toast button')`),'No undo button on the clock');
    await js(`window.api.updateTodo('a',{startTime:'09:00',endTime:'10:00'})`);await pause(80);assert.equal(db.todos[0].startTime,'09:00');
    await js(`window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))`);await pause(50);
    // Day view: zooming out (Ctrl+wheel down / pinch in) returns to the month, wherever the pointer is.
    for(const where of ['row','left-margin','right-margin']){
      await js(`[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='일').click()`);await pause(400);
      assert.ok(await js(`!document.querySelector('.cal-grid')`));
      await js(`{const day=document.querySelector('.memo-day.is-today')||document.querySelector('.memo-day'),r=day.getBoundingClientRect(),where=${JSON.stringify(where)};
        const p=where==='row'?[r.left+r.width/2,r.top+20]:where==='left-margin'?[40,innerHeight/2]:[innerWidth-60,innerHeight/2];
        document.elementFromPoint(p[0],p[1]).dispatchEvent(new WheelEvent('wheel',{deltaY:120,ctrlKey:true,clientX:p[0],clientY:p[1],bubbles:true,cancelable:true}));}`);
      await pause(400);assert.ok(await js(`!!document.querySelector('.week-view')`),'Ctrl+wheel zoom-out over '+where+' must step from the day to the week');
      // One more step out: week → month.
      await js(`{const x=innerWidth/2,y=innerHeight/2;document.elementFromPoint(x,y).dispatchEvent(new WheelEvent('wheel',{deltaY:120,ctrlKey:true,clientX:x,clientY:y,bubbles:true,cancelable:true}));}`);
      await pause(400);assert.ok(await js(`!!document.querySelector('.month-grid')`),'Ctrl+wheel zoom-out from the week must reach the month');
    }
    await js(`[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='일').click()`);await pause(100);
    // A row dragged (from anywhere but its text) to the right edge slides the clock in; dropping it on the dial sets the time.
    await js(`(async()=>{const el=document.querySelector('.memo-line[data-todo-id="b"] .memo-line-main');el.scrollIntoView({block:'center'});await new Promise(r=>setTimeout(r,60));const r=el.getBoundingClientRect(),P=(t,x,y,n=document.body)=>n.dispatchEvent(new PointerEvent(t,{bubbles:true,cancelable:true,pointerId:5,pointerType:'mouse',button:0,clientX:x,clientY:y}));
      P('pointerdown',r.right-30,r.top+5,el);P('pointermove',r.right,r.top+5);P('pointermove',innerWidth-10,r.top+5);await new Promise(r=>setTimeout(r,1000));
      const d=document.querySelector('.clock-dial[data-half="'+(new Date().getHours()>=12?1:0)+'"]').getBoundingClientRect();P('pointermove',d.left+d.width/2,d.bottom-2);await new Promise(r=>setTimeout(r,80));window.__dropTime=document.querySelector('.clock-dial[data-half="'+(new Date().getHours()>=12?1:0)+'"] .drop-time')?.textContent||'';P('pointerup',d.left+d.width/2,d.bottom-2);})()`);await pause(200);
    assert.ok(await js(`!!document.querySelector('.clock-dock.is-open')`));assert.ok((await js('window.__dropTime')).includes(new Date().getHours()>=12?'18:00':'06:00'),'Dragging over the dial must preview the time');
    assert.equal(db.todos.find(t=>t.id==='b').startTime,new Date().getHours()>=12?'18:00':'06:00');assert.ok(await js(`!!document.querySelector('.clock-toast')`));
    await js(`window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))`);await pause(50);
    // A to-do from another day: the clock shows that day, a drop on the dial sets only the time and keeps the day;
    // dragging onto the date opens a calendar, and a drop on a day moves the to-do there.
    const dragLater = async (finish) => js(`(async()=>{const el=document.querySelector('.memo-line[data-todo-id="later"] .memo-grab');el.scrollIntoView({block:'center'});await new Promise(r=>setTimeout(r,60));const r=el.getBoundingClientRect(),P=(t,x,y,n=window)=>n.dispatchEvent(new PointerEvent(t,{bubbles:true,cancelable:true,pointerId:7,pointerType:'mouse',button:0,clientX:x,clientY:y}));
      P('pointerdown',r.left+r.width/2,r.top+4,el);P('pointermove',r.right,r.top+8);P('pointermove',innerWidth-10,r.top+8);await new Promise(r=>setTimeout(r,1000));
      const pill=document.querySelector('.clock-date-pill');window.__pill=pill?.innerText||'';${finish}})()`);
    await dragLater(`const d=document.querySelector('.clock-dial[data-half="'+(new Date().getHours()>=12?1:0)+'"]').getBoundingClientRect();P('pointermove',d.left+d.width/2,d.bottom-4);await new Promise(r=>setTimeout(r,80));P('pointerup',d.left+d.width/2,d.bottom-4);`);await pause(250);
    {const [,mo,da]=later.split('-').map(Number);assert.ok((await js('window.__pill')).includes(`${mo}월 ${da}일`),'The clock must show the dragged to-do\'s own date: '+await js('window.__pill'));}
    assert.equal(db.todos.find(t=>t.id==='later').date,later,'A drop on the dial keeps the day');assert.equal(db.todos.find(t=>t.id==='later').startTime,new Date().getHours()>=12?'18:00':'06:00');
    await dragLater(`const d=document.querySelector('.clock-dial[data-half="1"]').getBoundingClientRect();P('pointermove',d.left+d.width/2,d.bottom-4);await new Promise(r=>setTimeout(r,80));P('pointerup',d.left+d.width/2,d.bottom-4);`);await pause(250);
    assert.equal(db.todos.find(t=>t.id==='later').startTime,'18:00','A drag onto the 오후 dial sets an afternoon time at any hour');
    await js(`window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))`);await pause(500);
    await dragLater(`const p=document.querySelector('.clock-date-pill').getBoundingClientRect();P('pointermove',p.left+p.width/2,p.top+p.height/2);await new Promise(r=>setTimeout(r,120));window.__cal=!!document.querySelector('.clock-drag-cal');
      const day=document.querySelector('.clock-drag-cal [data-clock-day="${later2}"]');if(!day){window.__cal='no day';P('pointercancel',0,0);return;}const c=day.getBoundingClientRect();P('pointermove',c.left+c.width/2,c.top+c.height/2);await new Promise(r=>setTimeout(r,80));window.__hover=day.classList.contains('hover');P('pointerup',c.left+c.width/2,c.top+c.height/2);`);await pause(250);
    assert.equal(await js('window.__cal'),true,'Dragging onto the date must open the calendar');assert.ok(await js('window.__hover'),'The day under the pointer is highlighted');
    assert.equal(db.todos.find(t=>t.id==='later').date,later2,'A drop on a calendar day moves the to-do there');
    await dragLater(`const p=document.querySelector('.clock-date-pill').getBoundingClientRect();P('pointermove',p.left+p.width/2,p.top+p.height/2);await new Promise(r=>setTimeout(r,150));const day=document.querySelector('.clock-drag-cal [data-clock-day]:not(.current)');const c=day.getBoundingClientRect();P('pointermove',c.left+c.width/2,c.top+c.height/2);await new Promise(r=>setTimeout(r,120));`);
await snap('clock-drag-calendar');await js(`window.dispatchEvent(new PointerEvent('pointercancel',{pointerId:7,pointerType:'mouse'}))`);await pause(150);
    assert.ok(await js(`!document.querySelector('.clock-drag-cal,.clock-date-pill')`),'The date UI goes away when the drag ends');
    // A real mouse moves a few pixels at a time: crossing the gap between the date and the calendar must not close it.
    await dragLater(`const p=document.querySelector('.clock-date-pill').getBoundingClientRect();P('pointermove',p.left+p.width/2,p.top+p.height/2);await new Promise(r=>setTimeout(r,120));
      const day=document.querySelector('.clock-drag-cal [data-clock-day="${later}"]').getBoundingClientRect(),x0=p.left+p.width/2,y0=p.top+p.height/2,x1=day.left+day.width/2,y1=day.top+day.height/2;
      for(let i=1;i<=60;i++){P('pointermove',x0+(x1-x0)*i/60,y0+(y1-y0)*i/60);await new Promise(r=>setTimeout(r,8));}
      window.__slowHover=document.querySelector('.clock-drag-cal .hover')?.dataset.clockDay||'closed';P('pointerup',x1,y1);`);await pause(250);
    assert.equal(await js('window.__slowHover'),later,'The calendar must stay open while the pointer moves slowly from the date to a day');
    assert.equal(await js(`document.querySelectorAll('.todo-drag-ghost').length`),0,'The drag ends cleanly');
    assert.equal(db.todos.find(t=>t.id==='later').date,later);
        await js(`window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))`);await pause(500);
    await js(`{const input=document.querySelector('.memo-input');input.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',ctrlKey:true,bubbles:true,cancelable:true}));}`);await pause(50);assert.ok(await js(`!document.querySelector('.clock-dock.is-open')`));
    await js(`{const dt=new DataTransfer();dt.setData('application/x-checker-todo','a');document.querySelector('.memo-line').dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer:dt}));window.dispatchEvent(new DragEvent('dragover',{clientX:innerWidth-10,clientY:220,cancelable:true,dataTransfer:dt}));}`);await pause(250);assert.ok(await js(`!!document.querySelector('.clock-dock.is-open')`));
    await js(`window.dispatchEvent(new Event('dragend'));window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))`);await pause(50);
    // Touch (mobile web): a tap or a quick move on a row does nothing (it scrolls); holding still, then moving, drags it with the bin shown.
    await js(`(async()=>{const g=document.querySelector('.memo-day .memo-line .memo-grab');g.scrollIntoView({block:'center'});await new Promise(r=>setTimeout(r,60));window.__T=(t,el,dx=0,dy=0)=>{const r=el.getBoundingClientRect();(t==='pointerdown'?el:window).dispatchEvent(new PointerEvent(t,{bubbles:true,cancelable:true,pointerId:11,pointerType:'touch',button:0,clientX:r.left+r.width/2+dx,clientY:r.top+r.height/2+dy}));};
      __T('pointerdown',g);__T('pointermove',g,0,30);__T('pointerup',g,0,30);})()`);await pause(150);
    assert.ok(await js(`!document.querySelector('.memo-edit,.todo-drag-ghost')`),'A quick move scrolls: no drag, no editing');
    // A plain tap anywhere on the row edits its text, as in the app.
    await js(`{const g=document.querySelector('.memo-day .memo-line .memo-grab');__T('pointerdown',g);__T('pointerup',g);}`);await pause(150);
    assert.ok(await js(`document.activeElement?.classList.contains('memo-edit')`),'A tap on the row must open its text for editing');
    await js(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);await pause(100);
    await js(`{const g=document.querySelector('.memo-day .memo-line .memo-grab');__T('pointerdown',g);}`);await pause(450);
    await js(`{const g=document.querySelector('.memo-day .memo-line .memo-grab');__T('pointermove',g,-4,14);}`);await pause(80);
    assert.ok(await js(`document.body.classList.contains('todo-dragging')&&!!document.querySelector('.todo-drag-ghost')&&!!document.querySelector('.todo-drop-strip [data-drop-trash]')`),'Hold then move must drag, with the bin shown');
    await js(`window.dispatchEvent(new PointerEvent('pointercancel',{pointerId:11,pointerType:'touch'}))`);await pause(80);
    assert.ok(await js(`!document.querySelector('.todo-drag-ghost,.todo-drop-strip')`));
    // Mouse: dragging to the right edge brings the clock; dragging back left takes it away again.
    await js(`(async()=>{const el=document.querySelector('.memo-day .memo-line .memo-grab'),r=el.getBoundingClientRect(),P=(t,x,y,n=window)=>n.dispatchEvent(new PointerEvent(t,{bubbles:true,cancelable:true,pointerId:6,pointerType:'mouse',button:0,clientX:x,clientY:y}));
      P('pointerdown',r.left+r.width/2,r.top+4,el);P('pointermove',r.right,r.top+8);P('pointermove',innerWidth-10,r.top+8);await new Promise(r=>setTimeout(r,900));window.__clockOpened=!!document.querySelector('.clock-dock.is-open');
      P('pointermove',innerWidth/2,r.top+8);P('pointermove',20,r.top+8);await new Promise(r=>setTimeout(r,200));window.__clockClosed=!document.querySelector('.clock-dock.is-open');P('pointercancel',20,r.top+8);})()`);await pause(1300);
    assert.ok(await js('window.__clockOpened'),'Dragging to the right edge must open the clock');assert.ok(await js('window.__clockClosed'),'Dragging back to the left must close the clock');
    // A sideways swipe that starts in the middle of the screen (not the edge) opens the clock.
    await js(`{const h=document.querySelector('.memo-day .memo-head'),r=h.getBoundingClientRect(),x=innerWidth/2,y=r.top+r.height/2;h.dispatchEvent(new PointerEvent('pointerdown',{pointerType:'touch',pointerId:8,button:0,clientX:x,clientY:y,bubbles:true}));window.dispatchEvent(new PointerEvent('pointermove',{pointerType:'touch',pointerId:8,clientX:x-110,clientY:y+6}));window.dispatchEvent(new PointerEvent('pointerup',{pointerType:'touch',pointerId:8,clientX:x-110,clientY:y+6}));}`);await pause(250);assert.ok(await js(`!!document.querySelector('.clock-dock.is-open')`),'A swipe from the middle must open the clock');
    await js(`{const t=document.querySelector('.clock-dock .clock-window-head span'),r=t.getBoundingClientRect();t.dispatchEvent(new PointerEvent('pointerdown',{pointerType:'touch',pointerId:9,button:0,clientX:r.left,clientY:r.top,bubbles:true}));window.dispatchEvent(new PointerEvent('pointerup',{pointerType:'touch',pointerId:9,clientX:r.left+100,clientY:r.top}));}`);await pause(100);assert.ok(await js(`!document.querySelector('.clock-dock.is-open')`));
    // Left room: Ctrl+← from the main screen shows teams (left half) and buckets (right half); Ctrl+→ comes back.
    await js(`window.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',ctrlKey:true,bubbles:true,cancelable:true}))`);await pause(700);
    assert.ok(await js(`{const d=document.querySelector('.manage-dock.is-open'),cols=[...document.querySelectorAll('.manage-col')].map(c=>c.getBoundingClientRect());!!d&&document.querySelector('.manage-col[aria-label="팀"]').innerText.includes('Studio')&&!!document.querySelector('.manage-col[aria-label="버킷"]')&&cols[0].left<cols[1].left&&Math.abs(document.querySelector('.manage-popup').getBoundingClientRect().left)<2}`));
    await snap('manage-room');
    await js(`window.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',ctrlKey:true,bubbles:true,cancelable:true}))`);await pause(700);
    assert.ok(await js(`!document.querySelector('.manage-dock.is-open')&&!document.querySelector('.clock-dock.is-open')`));
    await js(`document.querySelector('[aria-label="메뉴"]').click()`);await click('음악');
    assert.equal(await js(`getComputedStyle(document.querySelector('.popup-overlay[aria-label="unused"]')||document.querySelector('[aria-label="음악"]').parentElement).display`),'flex');
    // Playlist: this device's own link seeded the empty account list once (the built-in pick stays out).
    await pause(700);
    assert.deepEqual(playlistSaves.at(-1)?.map(x=>x.title),['내 링크']);assert.equal(db.settings.musicSeeded,true);
    assert.deepEqual(await js(`[...document.querySelectorAll('.music-list li')].map(li=>li.innerText.replace('✕','').trim())`),['내 링크']);
    // A pasted link is added as a row (titled from oEmbed) and saved to the account; nothing else on screen.
    await click('음악 링크 넣기');
    await js(`{const el=document.querySelector('[aria-label="YouTube 링크"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'https://youtu.be/n61ULEU7CO0');el.dispatchEvent(new Event('input',{bubbles:true}));}`);await pause(50);
    await js(`document.querySelector('.music-add').requestSubmit()`);await pause(800);
    assert.deepEqual(await js(`[...document.querySelectorAll('.music-list .music-row')].map(b=>b.textContent)`),['내 링크','Best of lofi 2021']);
    assert.deepEqual(playlistSaves.at(-1).map(x=>[x.url,x.title]),[['https://www.youtube.com/watch?v=5yx6BWlEVcY','내 링크'],['https://www.youtube.com/watch?v=n61ULEU7CO0','Best of lofi 2021']]);
    await snap('music-playlist');
    // Alt+↑ moves a row up; ✕ removes one — each saved.
    await js(`document.querySelectorAll('.music-list .music-row')[1].dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp',altKey:true,bubbles:true}))`);await pause(700);
    assert.deepEqual(playlistSaves.at(-1).map(x=>x.title),['Best of lofi 2021','내 링크']);
    await js(`document.querySelectorAll('.music-list .music-remove')[1].click()`);await pause(700);
    assert.deepEqual(playlistSaves.at(-1).map(x=>x.title),['Best of lofi 2021']);
    assert.equal(await js(`document.querySelectorAll('.music-list li').length`),1);
    await js(`document.querySelector('[aria-label="음악 창 닫기"]').click()`);await pause(50);
    // Top bar: just the bell and the menu; the menu holds only music and settings.
    assert.ok(await js(`!document.querySelector('.sync-indicator,.connect-nav,.main-tabs')&&!!document.querySelector('.bell-btn')`));
    assert.equal(await js(`document.querySelector('.bell-badge').textContent`),'1');
    await js(`document.querySelector('.bell-btn').click()`);await pause(80);await snap('bell-open');assert.ok(await js(`!!document.querySelector('.bell-pop')&&document.querySelector('.bell-pop').innerText.includes('모두 확인')`));
    await js(`document.querySelector('.bell-btn').click()`);await pause(50);
    await js(`document.querySelector('[aria-label="메뉴"]').click()`);await pause(50);
    assert.deepEqual(await js(`[...document.querySelectorAll('.menu-pop button')].map(b=>b.textContent)`),['음악','설정']);
    await js(`document.querySelector('[aria-label="메뉴"]').click()`);await pause(50);
    // On a computer Ctrl+G opens the game any time (online too); Esc closes it.
    await js(`window.dispatchEvent(new KeyboardEvent('keydown',{key:'g',code:'KeyG',ctrlKey:true,bubbles:true,cancelable:true}))`);await pause(100);assert.ok(await js(`!!document.querySelector('.offline-game .arcade-card')&&!document.querySelector('.offline-egg')`));await pause(800);await snap('menu-game');
    await js(`window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))`);
    for (let i = 0; i < 30 && await js(`!!document.querySelector('.offline-game')`); i++) await pause(100); // it leaves with a short exit
    assert.ok(await js(`!document.querySelector('.offline-game')`));
    await js(`document.querySelector('[aria-label="메뉴"]').click()`);await pause(50);
    await click('설정');
    assert.deepEqual(await js(`[...document.querySelectorAll('.settings-tab')].map(b=>b.textContent)`),['일반','배경 화면','도구 연결','정보']);
    assert.ok(await js(`!/펫|LLM/.test(document.querySelector('.settings-panel').innerText)`),'pet/LLM settings are gone');
    await snap('settings-popup');
    await click('도구 연결');await pause(300);assert.ok(await js(`!!document.querySelector('.settings-pane')`),'the tools pane opens (its cards are checked by ui-smoke, with a configured server) — '+errors.slice(-3).join(' / '));
    assert.ok(await js(`!/휴대폰 연결|연결 코드/.test(document.querySelector('.settings-panel').innerText)`),'phone pairing is gone (login replaces it)');
    await click('배경 화면');
    await js(`document.querySelector('[aria-label="협곡 배경"]').click()`);await pause(150);
    assert.equal(db.settings.wallpaper.id,'canyon');assert.ok(await js(`document.body.style.getPropertyValue('--wallpaper').includes('canyon')`));
    // Uploading a photo stores a shrunk JPEG and selects it.
    await js(`new Promise(done=>{const c=document.createElement('canvas');c.width=64;c.height=40;const g=c.getContext('2d');g.fillStyle='#3a7';g.fillRect(0,0,64,40);c.toBlob(b=>{const input=document.querySelector('[aria-label="배경 사진 올리기"]'),dt=new DataTransfer();dt.items.add(new File([b],'me.png',{type:'image/png'}));input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}));setTimeout(done,600);},'image/png');})`);
    assert.equal(db.settings.wallpaper.id,'custom');assert.ok(db.settings.wallpaper.src.startsWith('data:image/jpeg'));
    await snap('settings-wallpaper');
    await click('월페이퍼 저장');await pause(150);
    {const wall=new BrowserWindow({show:false,width:1080,height:800,webPreferences:{offscreen:true}});await wall.loadFile(path.join(dir,'checker-wallpaper.html'));await pause(400);
     assert.ok(await wall.webContents.executeJavaScript(`document.querySelectorAll('#pet rect').length>100&&getComputedStyle(document.getElementById('time')).backgroundClip==='text'`,true));
     fs.writeFileSync(path.join(dir,'wallpaper.png'),(await wall.webContents.capturePage()).toPNG());wall.destroy();}
    await js(`document.querySelector('[aria-label="닫기"]').click()`);await pause(100);
    await js(`{const pet=document.querySelector('.roaming-pet'),r=pet.getBoundingClientRect();pet.dispatchEvent(new PointerEvent('pointerdown',{pointerId:22,button:0,clientX:r.left+5,clientY:r.top+5,bubbles:true}));pet.dispatchEvent(new PointerEvent('pointermove',{pointerId:22,clientX:125,clientY:135,bubbles:true,cancelable:true}));pet.dispatchEvent(new PointerEvent('pointerup',{pointerId:22,clientX:125,clientY:135,bubbles:true}));}`);await pause(750);
    const origin=await js(`({x:Number(document.querySelector('.roaming-pet').dataset.x),y:Number(document.querySelector('.roaming-pet').dataset.y)})`);
    // The click right after a drag is ignored on purpose (it is the drag's release); the next one calls the pet over —
    // a jump when it is far, a plain summon when it is near.
    await js(`document.querySelector('.roaming-pet').click()`);await pause(80);
    if((await js(`document.querySelector('.roaming-pet').dataset.phase`))==='idle'){await js(`document.querySelector('.roaming-pet').click()`);}
    let called=null;for(let i=0;i<10;i++){called=await js(`({x:Number(document.querySelector('.roaming-pet').dataset.x),y:Number(document.querySelector('.roaming-pet').dataset.y),phase:document.querySelector('.roaming-pet').dataset.phase})`);if(called.phase!=='idle')break;await pause(80);}
    assert.equal(called.x,origin.x);assert.equal(called.y,origin.y);assert.ok(['jump','summon'].includes(called.phase),'the pet comes when called: '+called.phase);
    await snap('pet-summoned');
    assert.deepEqual(errors,[]);console.log('Focus smoke passed: transparent aligned title, Ctrl+Right/Ctrl+Left/Ctrl+right-click, two-room pet, input guards, edge handle, hold-to-drag on touch + bin + clock closes on drag back + middle swipe, touch swipe open/close, scheduling + undo, clock keeps the dragged day + drag calendar, offline egg and settings.');app.exit(0);
  } catch(e) { console.error(e);await snap('failure');app.exit(1); }
});
setTimeout(()=>app.exit(1),60000).unref();
