import {$,$$,esc,fmtBytes,fmtUp,clamp} from '../core/utils.js';
import {icon,tileHtml} from '../core/icons.js';
import {settings,setSetting,ACCENTS,WALL_NAMES} from '../core/settings.js';
import {bus} from '../core/bus.js';
import {store} from '../core/store.js';
import {session} from '../core/session.js';
import {Audio} from '../core/audio.js';
import {notify} from '../core/notifications.js';
import {confirmDlg} from '../core/dialogs.js';
import {storageInfo,requestPersist,wipeVfs} from '../core/vfs.js';
import {paintScene,Wall} from '../core/wallpaper.js';
import {FS,isHandheld} from '../core/fullscreen.js';
import {DevBuild} from '../core/devbuild.js';
import {WM} from '../wm.js';
import {BUILD_LINE,KERNEL,CHANNEL_LABEL,IN_DEV,RUNNING_BUILD,SERVER_BUILD} from '../core/version.js';

export default {name:'Настройки',icon:'sliders',g:['#8a93c9','#4a5382'],w:730,h:560,minW:480,minH:400,single:true,
mount(body,win,params){
  let section=params.section||'look',stTimer=null;
  const running=RUNNING_BUILD.indexOf('__')===0?'':RUNNING_BUILD;
  body.innerHTML=`<div class="set"><div class="set-nav"></div><div class="set-body"></div></div>`;
  const nav=$('.set-nav',body),sb=$('.set-body',body);
  const SECTIONS=[['look','brush','Оформление'],['sound','vol','Звук'],['system','cpu','Система'],['about','info','О системе']];
  function renderNav(){nav.innerHTML=SECTIONS.map(([id,i,n])=>`<button data-s="${id}" class="${id===section?'on':''}">${icon(i,16)}<span>${n}</span></button>`).join('');}
  nav.addEventListener('click',e=>{const b=e.target.closest('button');if(b){section=b.dataset.s;render();}});

  function paintStorage(s){
    if(!$('.st-used',sb))return;
    const used=s.usage||s.treeSize;
    $('.st-used',sb).textContent=fmtBytes(used);
    $('.st-mode',sb).textContent=s.mode==='indexeddb'?'IndexedDB':'память';
    $('.st-bar',sb).style.width=(s.quota?clamp(used/s.quota*100,1,100):1)+'%';
    $('.st-meta',sb).innerHTML=
      `<span>Квота <b>${s.quota?fmtBytes(s.quota):'—'}</b></span>`+
      `<span>Файлы <b>${fmtBytes(s.treeSize)}</b></span>`+
      `<span>Узлов <b>${s.nodes}</b></span>`+
      `<span>Постоянное <b style="color:${s.persisted?'var(--green)':'var(--amber)'}">${s.persisted?'да':'нет'}</b></span>`;
    const pb=$('.st-persist',sb);
    pb.disabled=s.persisted||s.mode!=='indexeddb';
    pb.innerHTML=s.persisted?icon('check',13)+' Хранилище постоянно':icon('lock',13)+' Сделать постоянным';
  }
  function refreshStorage(){storageInfo().then(s=>{if(sb.isConnected&&!win.closing)paintStorage(s);}).catch(()=>{});}
  function queueStorage(){clearTimeout(stTimer);stTimer=setTimeout(()=>{if(!win.closing&&!win.minimized)refreshStorage();},400);}
  function syncFsRow(){
    const t=$('.fs-toggle',sb);if(!t)return;
    t.checked=FS.active();t.disabled=FS.standalone();
    $('.fs-status',sb).textContent=FS.statusText();
    const b=$('.fs-now',sb);
    if(b){b.innerHTML=icon(FS.active()?'compress':'expand',13)+(FS.active()?' Выйти из полного экрана':' Включить сейчас');
      b.disabled=FS.standalone();}
  }

  function render(){renderNav();
    if(section==='look'){
      sb.innerHTML=`<div class="set-h">Оформление</div><div class="set-sub">Сделайте космос своим — всё применяется мгновенно.</div>
      <div class="set-row"><div class="sr-t"><b>Акцент системы</b><span>Кнопки, окна, подсветка и терминал</span></div>
        <div class="acc-swatches">${Object.entries(ACCENTS).map(([k,a])=>`<button class="acc-sw ${settings.accent===k?'on':''}" data-a="${k}" style="background:linear-gradient(135deg,${a.c},${a.b})" title="${a.name}">${settings.accent===k?icon('check',15):''}</button>`).join('')}</div></div>
      <div class="set-row"><div class="sr-t"><b>Тема окон</b><span>Тёмная — родная для туманностей</span></div>
        <div class="seg theme-seg"><button data-t="dark" class="${settings.theme==='dark'?'on':''}">${icon('moon',13)} Тёмная</button><button data-t="light" class="${settings.theme==='light'?'on':''}">${icon('sun',13)} Светлая</button></div></div>
      <div style="padding:12px 0"><div class="sr-t" style="margin-bottom:10px"><b style="font-size:13px">Живые обои</b><span style="font-size:11.5px;color:var(--faint);display:block">Рендерятся на Canvas в реальном времени</span></div>
        <div class="wp-grid">${Object.entries(WALL_NAMES).map(([k,n])=>`<button class="wp-card ${settings.wallpaper===k?'on':''}" data-w="${k}"><canvas width="128" height="72"></canvas><span>${n}</span></button>`).join('')}</div></div>
      <div class="set-row"><div class="sr-t"><b>Анимации интерфейса</b><span>Полёты окон, каскады иконок, дрейф туманностей</span></div>
        <label class="tgl"><input type="checkbox" data-set="animations" ${settings.animations?'checked':''}><i></i></label></div>`;
      $$('.acc-sw',sb).forEach(b=>b.addEventListener('click',()=>{setSetting('accent',b.dataset.a);render();}));
      $$('.theme-seg button',sb).forEach(b=>b.addEventListener('click',()=>{setSetting('theme',b.dataset.t);render();}));
      $$('.wp-card',sb).forEach(c=>{const x=$('canvas',c).getContext('2d');
        const stars=Array.from({length:40},()=>({x:Math.random(),y:Math.random(),r:Math.random()*1.2+.3,ph:Math.random()*7,sp:1}));
        paintScene(x,128,72,c.dataset.w,5,stars,Wall.blobs);
        c.addEventListener('click',()=>{setSetting('wallpaper',c.dataset.w);render();});});
      $('[data-set="animations"]',sb).addEventListener('change',e=>setSetting('animations',e.target.checked));
    }
    else if(section==='sound'){
      sb.innerHTML=`<div class="set-h">Звук</div><div class="set-sub">Система звучит: загрузка, окна, уведомления и генеративная музыка.</div>
      <div class="set-row"><div class="sr-t"><b>Звук системы</b><span>Главный выключатель — глушит вообще всё</span></div>
        <label class="tgl"><input type="checkbox" data-set="sound" ${settings.sound?'checked':''}><i></i></label></div>
      <div class="set-row"><div class="sr-t"><b>Громкость</b><span class="vol-label">${settings.volume}%</span></div>
        <input type="range" class="vol-range" min="0" max="100" value="${settings.volume}" style="width:170px"></div>
      <div class="set-row"><div class="sr-t"><b>Звуки интерфейса</b><span>Щелчки, открытие окон, клавиши</span></div>
        <label class="tgl"><input type="checkbox" data-set="uiSounds" ${settings.uiSounds?'checked':''}><i></i></label></div>
      <div class="set-row"><div class="sr-t"><b>Громкость Волны FM</b><span>Отдельный канал генеративного эфира</span></div>
        <input type="range" class="mvol-range" min="0" max="100" value="${settings.musicVol}" style="width:170px"></div>
      <div style="padding:14px 0"><button class="btn test-snd">${icon('vol',14)} Проверить звук</button></div>`;
      $('[data-set="sound"]',sb).addEventListener('change',e=>setSetting('sound',e.target.checked));
      $('[data-set="uiSounds"]',sb).addEventListener('change',e=>setSetting('uiSounds',e.target.checked));
      const vr=$('.vol-range',sb);const upd=()=>vr.style.setProperty('--val',vr.value+'%');upd();
      vr.addEventListener('input',()=>{setSetting('volume',+vr.value);$('.vol-label',sb).textContent=vr.value+'%';upd();});
      const mr=$('.mvol-range',sb);const upd2=()=>mr.style.setProperty('--val',mr.value+'%');upd2();
      mr.addEventListener('input',()=>{setSetting('musicVol',+mr.value);Audio.setMusicVol(+mr.value);upd2();});
      $('.test-snd',sb).addEventListener('click',()=>{Audio.init();Audio.resume();Audio.sfx('chime');});
    }
    else if(section==='system'){
      sb.innerHTML=`<div class="set-h">Система</div><div class="set-sub">Экран, ресурсы и обслуживание.</div>
      <div class="mon-card" style="margin:0 0 14px">
        <div class="mc-l"><span>Полноэкранный режим</span><span>${FS.standalone()?'PWA':FS.supported()?'Fullscreen API':'компактный'}</span></div>
        <div class="set-row" style="border-bottom:0;padding-bottom:4px"><div class="sr-t"><b>Во весь экран</b><span class="fs-status">${esc(FS.statusText())}</span></div>
          <label class="tgl"><input type="checkbox" class="fs-toggle" ${FS.active()?'checked':''} ${FS.standalone()?'disabled':''}><i></i></label></div>
        <div class="set-row" style="border-bottom:0"><div class="sr-t"><b>Входить автоматически</b><span>Полный экран включается сразу после входа в систему</span></div>
          <label class="tgl"><input type="checkbox" class="fs-auto" ${settings.fsAuto?'checked':''}><i></i></label></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:6px">
          <button class="btn sm fs-now">${icon('expand',13)} Включить сейчас</button>
          <button class="btn sm fs-home">${icon('phone',13)} На экран «Домой»</button>
        </div>
        <p style="font-size:11px;color:var(--faint);margin-top:10px;line-height:1.55">На телефоне полный экран прячет адресную строку и панели браузера. В Safari страница не получает полный экран — там включается компактный режим, а настоящий полный экран даёт запуск с экрана «Домой». Горячая клавиша: <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>F</kbd>.</p>
      </div>
      <div class="set-row"><div class="sr-t"><b>Имя пользователя</b><span>Отображается на экране входа и в терминале</span></div>
        <input class="inp user-inp" value="${esc(settings.username)}" maxlength="24" style="width:170px"></div>
      <div class="set-row"><div class="sr-t"><b>Качество рендера</b><span>Экономный режим: 30 FPS, меньше звёзд, без стекла</span></div>
        <select class="sel q-sel"><option value="high">Высокое</option><option value="med">Среднее</option><option value="eco">Экономное</option></select></div>
      <div class="mon-card" style="margin:14px 0">
        <div class="mc-l"><span>Хранилище nebulaFS</span><span class="st-mode">…</span></div>
        <div class="mc-v st-used">…</div>
        <div class="storage-bar"><i class="st-bar" style="width:1%"></i></div>
        <div class="mon-meta st-meta"><span>запрос к IndexedDB…</span></div>
        <div style="display:flex;gap:8px;margin-top:11px;flex-wrap:wrap">
          <button class="btn sm st-refresh">${icon('restart',13)} Обновить</button>
          <button class="btn sm st-persist">${icon('lock',13)} Сделать постоянным</button>
        </div>
        <p style="font-size:11px;color:var(--faint);margin-top:10px;line-height:1.55">Файлы хранятся в IndexedDB — квота зависит от свободного места на диске (обычно десятки гигабайт). Постоянное хранилище запрещает браузеру вытеснять данные при нехватке места.</p>
      </div>
      <div style="padding:4px 0 16px;display:flex;gap:9px;flex-wrap:wrap">
        <button class="btn open-mon">${icon('activity',14)} Монитор системы</button>
        <button class="btn danger reset-os">${icon('alert',14)} Сбросить NEBULA OS</button></div>`;
      $('.fs-toggle',sb).addEventListener('change',async e=>{const want=e.target.checked;e.target.disabled=true;await FS.set(want);syncFsRow();});
      $('.fs-auto',sb).addEventListener('change',e=>{setSetting('fsAuto',e.target.checked);
        if(e.target.checked&&isHandheld()&&!FS.active())FS.enter({silent:true});
        notify('info','Автополный экран',e.target.checked?'При следующем входе NEBULA сразу займёт весь экран.':'Автоматический вход в полный экран выключен.');});
      $('.fs-now',sb).addEventListener('click',async()=>{await FS.toggle();syncFsRow();});
      $('.fs-home',sb).addEventListener('click',()=>notify('info','На экран «Домой»','Меню браузера → «Установить приложение» / «На экран Домой». Запуск с иконки открывает NEBULA без адресной строки — настоящий полный экран.',null,11000));
      $('.q-sel',sb).value=settings.quality;
      $('.q-sel',sb).addEventListener('change',e=>setSetting('quality',e.target.value));
      $('.user-inp',sb).addEventListener('change',e=>{const v=e.target.value.trim()||'Космонавт';setSetting('username',v);notify('success','Имя обновлено',`Теперь вы — ${v}.`);});
      $('.open-mon',sb).addEventListener('click',()=>WM.open('monitor'));
      $('.st-refresh',sb).addEventListener('click',refreshStorage);
      $('.st-persist',sb).addEventListener('click',async e=>{
        const b=e.currentTarget;b.disabled=true;b.innerHTML=`<span class="spin">${icon('restart',13)}</span> Запрос…`;
        const ok=await requestPersist();
        notify(ok?'success':'warn','Постоянное хранилище',ok?'Браузер больше не вытеснит файлы NEBULA OS.':'Браузер отклонил запрос. Данные всё равно сохранятся, но могут быть вытеснены при нехватке места.');
        refreshStorage();});
      $('.reset-os',sb).addEventListener('click',async()=>{
        const yes=await confirmDlg({title:'Сбросить систему?',msg:'Все файлы, рисунки, настройки и рекорды будут удалены безвозвратно. База IndexedDB будет очищена, NEBULA перезагрузится с заводским содержимым.',ok:'Стереть всё',danger:true});
        if(yes){try{await wipeVfs();}catch(e){}
          store.del('nebula.settings.v1');store.del('nebula.best.v1');location.reload();}});
      syncFsRow();refreshStorage();
    }
    else{
      const stale=SERVER_BUILD&&running&&SERVER_BUILD!==running;
      sb.innerHTML=`<div class="set-h">О системе</div><div class="set-sub">Паспорт космического аппарата.</div>
      ${DevBuild.bannerHtml()}
      <div class="about-logo">${tileHtml({icon:'logo',g:['#7c6bff','#22d3ee']},58)}<div><b>NEBULA OS</b><span>${BUILD_LINE}</span></div></div>
      <dl class="about-grid">
        <dt>Канал</dt><dd>${IN_DEV?`<span style="color:var(--amber);font-weight:800">${esc(CHANNEL_LABEL)}</span>`:'стабильный'}</dd>
        <dt>Публикация</dt><dd>${running?esc(running):'локальная сборка'}</dd>
        ${stale?`<dt>На сервере</dt><dd><span style="color:var(--acc-text)">${esc(SERVER_BUILD)}</span> — обновите страницу</dd>`:''}
        <dt>Ядро</dt><dd>${KERNEL}</dd>
        <dt>Оболочка</dt><dd>NebulaShell 1.0</dd>
        <dt>Движок</dt><dd>Vanilla JS · Canvas 2D · Web Audio</dd>
        <dt>Файловая система</dt><dd>nebulaFS (IndexedDB)</dd>
        <dt>Режим экрана</dt><dd>${FS.standalone()?'установленное приложение':FS.native()?'нативный полный экран':FS.isPseudo()?'компактный':'окно браузера'}</dd>
        <dt>Экран</dt><dd>${innerWidth} × ${innerHeight}</dd>
        <dt>Платформа</dt><dd>${esc(navigator.userAgentData?.platform||navigator.platform||'космос')}</dd>
        <dt>Аптайм</dt><dd class="about-up">${fmtUp((Date.now()-session.bootTime)/1000)}</dd></dl>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn primary about-dev">${icon('alert',14)} Что меняется в 1.1</button>
        <button class="btn about-help">${icon('help',14)} Справка</button>
      </div>
      <p style="font-size:11.5px;color:var(--faint);margin-top:16px;line-height:1.6">Сделано с любовью к космосу ✦<br>Каждая нота Волны FM синтезируется заново — записей не существует.<br>Обновления приходят сами: новая сборка загружается в фоне и предлагает перезагрузку.</p>`;
      DevBuild.wireBanner(sb);
      $('.about-dev',sb).addEventListener('click',()=>bus.emit('dev:open'));
      $('.about-help',sb).addEventListener('click',()=>WM.open('help'));
    }}
  const off=bus.on('settings',k=>{
    if(k==='volume'){const r=$('.vol-range',sb);if(r){r.value=settings.volume;r.style.setProperty('--val',r.value+'%');$('.vol-label',sb)?.replaceChildren(settings.volume+'%');}}
    if(k==='sound'){const t=$('[data-set="sound"]',sb);if(t)t.checked=settings.sound;}
    if(k==='musicVol'){const r=$('.mvol-range',sb);if(r){r.value=settings.musicVol;r.style.setProperty('--val',r.value+'%');}}
    if(k==='fsAuto'){const t=$('.fs-auto',sb);if(t)t.checked=settings.fsAuto;}
    if(k==='devBadge'){const t=$('.dev-badge-tgl',sb);if(t)t.checked=settings.devBadge!==false;}});
  const offVfs=bus.on('vfs',()=>{if(section==='system')queueStorage();});
  const offFs=bus.on('fullscreen',()=>{if(section==='system')syncFsRow();});
  render();
  return{onClose(){off();offVfs();offFs();clearTimeout(stTimer);},remount(p){if(p.section){section=p.section;render();}}};
}};