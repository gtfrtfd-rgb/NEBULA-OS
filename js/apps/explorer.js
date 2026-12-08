import {$,$$,esc,el,clamp,fmtBytes,relTime,isCoarse} from '../core/utils.js';
import {icon} from '../core/icons.js';
import {settings,setSetting} from '../core/settings.js';
import {bus} from '../core/bus.js';
import {Audio} from '../core/audio.js';
import {notify} from '../core/notifications.js';
import {openContext} from '../core/context.js';
import {promptDlg} from '../core/dialogs.js';
import {openFileNode} from '../core/launch.js';
import {normPath,parentPath,baseName,nodeAt,nodeSize,addNode,removeNode,restoreNode,renameNode,moveNodes,undoMoves,canMove,findPathById,recentFiles,mkDir,mkText} from '../core/vfs.js';

/* кэш уменьшенных превью: большие PNG не декодируются на каждый рендер */
const thumbCache=new Map();
const thumbPending=new Set();
const HOLD_MS=320, DRAG_SLOP=5, TOUCH_SLOP=10, EDGE=46;

export default {name:'Файлы',icon:'folder',g:['#ffb454','#ff6a3d'],w:780,h:520,minW:420,minH:300,
mount(body,win,params){
  let path=params.path&&nodeAt(params.path)?params.path:'/';
  let view=settings.explorerView,sort=settings.explorerSort,asc=settings.explorerAsc,query='',recent=path==='@recent';
  if(recent)path='/';
  let dirId=recent?null:(nodeAt(path)?.id||null);
  let sel=new Set(),pending=false,vfsTimer=null,listed=[];
  let drag=null,suppressUntil=0,scrollVel=0,rafId=0;

  body.innerHTML=`
  <div class="toolbar">
    <button class="ibtn nav-up" title="Вверх">${icon('up',16)}</button>
    <div class="crumbs"></div>
    <button class="ibtn new-dir" title="Новая папка">${icon('folderplus',16)}</button>
    <button class="ibtn new-file" title="Новый файл">${icon('fileplus',16)}</button>
    <button class="ibtn ren" title="Переименовать (F2)" disabled>${icon('edit',15)}</button>
    <button class="ibtn del" title="Удалить (Delete)" disabled>${icon('trash',15)}</button>
    <select class="sel sort-sel" title="Сортировка"><option value="name">Имя</option><option value="mtime">Дата</option><option value="type">Тип</option></select>
    <button class="ibtn asc-btn" title="Порядок">${icon('sort',15)}</button>
    <div class="seg view-seg"><button data-v="grid" title="Плитка">${icon('grid',14)}</button><button data-v="list" title="Список">${icon('list',14)}</button></div>
    <input class="inp exp-search" placeholder="Поиск…" style="width:110px">
  </div>
  <div class="exp">
    <div class="exp-side"></div>
    <div class="exp-main"><div class="exp-items"></div>
      <div class="statusbar"><span class="st-count"></span><span class="grow"></span><span class="st-sel"></span></div>
    </div>
  </div>`;
  const items=$('.exp-items',body),crumbs=$('.crumbs',body),side=$('.exp-side',body),upBtn=$('.nav-up',body);
  $('.sort-sel',body).value=sort;
  const NAV=[['/','home','Обзор'],['/Документы','file','Документы'],['/Изображения','image','Изображения'],['/Музыка','music','Музыка'],['/Система','hdd','Система'],['@recent','clock','Недавние']];

  const nameOf=n=>(n&&typeof n.name==='string'&&n.name.trim())?n.name:'Без имени';
  const labelOf=p=>p==='/'?'Обзор':baseName(p);

  function thumbSrc(n){
    const key=n.id+':'+n.mtime;
    if(thumbCache.has(key))return thumbCache.get(key);
    if(!thumbPending.has(key)){
      thumbPending.add(key);
      const im=new Image();
      im.onload=()=>{
        thumbPending.delete(key);
        try{
          const tw=128,th=Math.max(1,Math.round(im.height/im.width*tw));
          const c=document.createElement('canvas');c.width=tw;c.height=th;
          c.getContext('2d').drawImage(im,0,0,tw,th);
          const url=c.toDataURL('image/png');
          if(thumbCache.size>80)thumbCache.delete(thumbCache.keys().next().value);
          thumbCache.set(key,url);
          $$(`img[data-thumb="${key}"]`,items).forEach(el2=>{el2.src=url;});
        }catch(e){}
      };
      im.onerror=()=>thumbPending.delete(key);
      im.src=n.content;
    }
    return n.content;
  }
  function renderSide(){side.innerHTML=NAV.map(([p,i,n])=>`<button class="exp-nav ${(recent?p==='@recent':(!recent&&path===p))?'on':''}" data-p="${esc(p)}">${icon(i,15)}<span>${n}</span></button>`).join('');}
  side.addEventListener('click',e=>{const b=e.target.closest('.exp-nav');if(!b)return;go(b.dataset.p);});
  function go(p){
    if(p==='@recent'){recent=true;dirId=null;}
    else{recent=false;path=nodeAt(p)?p:'/';dirId=nodeAt(path)?.id||null;}
    sel.clear();render();
  }
  function currentItems(){
    let list;
    if(recent)list=recentFiles(14).map(x=>x.node);
    else{const dir=nodeAt(path);if(!dir||dir.type!=='dir'){path='/';dirId=nodeAt('/')?.id||null;return currentItems();}list=[...dir.children];}
    if(query)list=list.filter(n=>nameOf(n).toLowerCase().includes(query.toLowerCase()));
    list.sort((a,b)=>{const da=a.type==='dir'?0:1,db=b.type==='dir'?0:1;if(da!==db)return da-db;
      let r=0;if(sort==='name')r=nameOf(a).localeCompare(nameOf(b),'ru');else if(sort==='mtime')r=a.mtime-b.mtime;else r=(a.type===b.type?nameOf(a).localeCompare(nameOf(b),'ru'):a.type.localeCompare(b.type));
      return asc?r:-r;});
    return list;}
  function fileIcon(n){
    if(n.type==='dir')return`<span class="fi" style="background:linear-gradient(135deg,#ffb454,#ff6a3d)">${icon('folder',22)}</span>`;
    if(n.type==='image'){const key=n.id+':'+n.mtime;
      return`<span class="fi thumb"><img data-thumb="${key}" src="${thumbSrc(n)}" alt="${esc(nameOf(n))}" loading="lazy" decoding="async"></span>`;}
    return`<span class="fi" style="background:linear-gradient(135deg,#4f8dff,#7c6bff)">${icon('file',20)}</span>`;}
  function paintSelection(){
    $$('.fitem',items).forEach(e2=>e2.classList.toggle('sel',sel.has(e2.dataset.id)));
    if(!(drag&&drag.active))$('.st-sel',body).textContent=sel.size?`выбрано: ${sel.size}`:'';
    $('.ren',body).disabled=sel.size!==1;
    $('.del',body).disabled=sel.size===0;
  }
  function render(){
    pending=false;
    renderSide();
    crumbs.innerHTML='';
    if(recent){crumbs.appendChild(el(`<button class="crumb" data-path="@recent">${icon('clock',12)} Недавние</button>`));}
    else{const parts=path.split('/').filter(Boolean);let acc='';
      const root=el(`<button class="crumb" data-path="/">nebula</button>`);root.onclick=()=>go('/');crumbs.appendChild(root);
      parts.forEach(p=>{acc+='/'+p;const pp=acc;crumbs.appendChild(el(`<span class="crumb-sep">›</span>`));
        const b=el(`<button class="crumb" data-path="${esc(pp)}">${esc(p)}</button>`);b.onclick=()=>go(pp);crumbs.appendChild(b);});}
    upBtn.disabled=recent||path==='/';
    $('.new-dir',body).disabled=recent;$('.new-file',body).disabled=recent;
    $$('.view-seg button',body).forEach(b=>b.classList.toggle('on',b.dataset.v===view));
    items.className='exp-items '+view;
    listed=currentItems();
    items.innerHTML='';
    if(!listed.length){items.appendChild(el(`<div class="exp-empty"><span class="big">${query?'🔭':'🌌'}</span><b>${query?'Ничего не найдено':'Здесь пока пусто'}</b><span>${query?'Попробуйте другой запрос — туманность большая.':'Создайте папку или файл кнопками сверху, через терминал (touch идея.txt) или перетащите сюда файл из другой папки.'}</span></div>`));}
    const frag=document.createDocumentFragment();
    listed.forEach(n=>{
      const nm=nameOf(n);
      frag.appendChild(el(`<div class="fitem ${sel.has(n.id)?'sel':''}" data-id="${n.id}" tabindex="0" title="${esc(nm)}">
        ${fileIcon(n)}<span class="fname">${esc(nm)}</span>
        ${view==='list'?`<span class="fmeta">${n.type==='dir'?n.children.length+' эл.':fmtBytes(nodeSize(n))} · ${relTime(n.mtime)}</span>`:''}</div>`));});
    items.appendChild(frag);
    const cnt=listed.length;
    $('.st-count',body).textContent=`${cnt} объект${cnt%10===1&&cnt%100!==11?'':cnt%10>=2&&cnt%10<=4&&(cnt%100<10||cnt%100>=20)?'а':'ов'}`;
    paintSelection();
    win.setTitle(recent?'Файлы — Недавние':(path==='/'?'Файлы':'Файлы — '+baseName(path)));
  }
  function pathOf(n){return recent?findPathById(n.id):normPath(path+'/'+n.name);}
  function openNode(n){const p=pathOf(n);if(p)openFileNode(n,p);}
  function startRename(it,n){
    const nameEl=$('.fname',it);
    if(!nameEl)return;
    const inp=el(`<input class="rename-inp" value="${esc(nameOf(n))}" spellcheck="false">`);
    nameEl.replaceWith(inp);inp.focus();
    const dot=n.name.lastIndexOf('.');inp.setSelectionRange(0,dot>0?dot:n.name.length);
    let done=false;
    const commit=()=>{if(done)return;done=true;const p=pathOf(n);if(inp.value.trim()&&inp.value!==n.name&&p)renameNode(p,inp.value);render();};
    inp.addEventListener('keydown',e=>{e.stopPropagation();if(e.key==='Enter')commit();if(e.key==='Escape'){done=true;render();}});
    inp.addEventListener('blur',commit);
    ['pointerdown','click','dblclick'].forEach(ev=>inp.addEventListener(ev,e=>e.stopPropagation()));
  }
  function downloadNode(n){const a=document.createElement('a');
    if(n.type==='image'){a.href=n.content;}else{a.href=URL.createObjectURL(new Blob([n.content],{type:'text/plain;charset=utf-8'}));}
    a.download=nameOf(n);a.click();notify('success','Скачивание',`«${nameOf(n)}» отправлен в загрузки браузера.`);}
  function deleteSel(){
    const recs=[];sel.forEach(id=>{const n=listed.find(x=>x.id===id);if(!n)return;const p=pathOf(n);if(p){const r=removeNode(p);if(r)recs.push(r);}});
    if(!recs.length)return;sel.clear();render();
    notify('warn',recs.length>1?`Удалено объектов: ${recs.length}`:'Удалено',`«${nameOf(recs[0].node)}»${recs.length>1?' и ещё '+(recs.length-1):''} перемещён в пустоту.`,
      {label:'Отменить',fn:()=>{recs.forEach(restoreNode);notify('success','Восстановлено','Файлы вернулись на свои места.');}},7000);}
  function createDir(){const n=addNode(path,mkDir('Новая папка'));if(!n)return;render();
    const it=$(`.fitem[data-id="${n.id}"]`,items);if(it)startRename(it,n);}
  function createFile(){const n=addNode(path,mkText('новый файл.txt',''));if(!n)return;render();
    const it=$(`.fitem[data-id="${n.id}"]`,items);if(it)startRename(it,n);}

  /* ================= перетаскивание ================= */
  /* один обход дерева на операцию вместо обхода на каждый выделенный объект */
  function indexByIds(ids){
    const want=new Set(ids),map=new Map();
    const root=nodeAt('/');
    const scan=n=>{if(want.has(n.id))map.set(n.id,n);if(n.type==='dir'&&map.size<want.size)n.children.forEach(scan);};
    if(root)scan(root);
    return map;
  }
  function pathsFor(ids){
    const byId=indexByIds(ids),out=[];
    ids.forEach(id=>{const n=listed.find(x=>x.id===id)||byId.get(id);if(!n)return;const p=pathOf(n);if(p)out.push(p);});
    return out;
  }
  function targetAt(x,y){
    const under=document.elementFromPoint(x,y);
    if(!under)return null;
    let el2=under.closest('.fitem');
    if(el2&&items.contains(el2)){
      const n=listed.find(z=>z.id===el2.dataset.id);
      if(!n||n.type!=='dir')return null;
      return mkTarget(pathOf(n),nameOf(n),el2);
    }
    el2=under.closest('.exp-nav');
    if(el2&&side.contains(el2)){
      const p=el2.dataset.p;
      if(!p||p==='@recent')return null;
      return mkTarget(p,$('span',el2)?.textContent||labelOf(p),el2);
    }
    el2=under.closest('.crumb');
    if(el2&&crumbs.contains(el2)){
      const p=el2.dataset.path;
      if(!p||p==='@recent')return null;
      return mkTarget(p,p==='/'?'nebula':baseName(p),el2);
    }
    el2=under.closest('.nav-up');
    if(el2&&body.contains(el2)&&!recent&&path!=='/')return mkTarget(parentPath(path),labelOf(parentPath(path)),el2);
    return null;
  }
  function mkTarget(p,label,el2){
    const d=normPath(p);
    const ok=drag?drag.paths.some(sp=>canMove(sp,d)):false;
    return {path:d,label,el:el2,ok};
  }
  function moveGhost(){
    if(!drag||!drag.ghost)return;
    drag.ghost.style.left=drag.x+'px';
    drag.ghost.style.top=(drag.y-26)+'px';
  }
  function setTarget(t){
    if(!drag)return;
    if(drag.target&&drag.target.el)drag.target.el.classList.remove('drop-ok','drop-no');
    drag.target=t;
    if(t&&t.el)t.el.classList.add(t.ok?'drop-ok':'drop-no');
    if(drag.ghost){
      drag.ghost.classList.toggle('bad',!!(t&&!t.ok));
      const to=$('.dg-to',drag.ghost);
      if(to)to.textContent=t?(t.ok?'→ '+t.label:'сюда нельзя'):'';
    }
  }
  function autoScrollStep(){
    rafId=0;
    if(!drag||!drag.active)return;
    if(scrollVel)items.scrollTop=clamp(items.scrollTop+scrollVel,0,Math.max(0,items.scrollHeight-items.clientHeight));
    rafId=requestAnimationFrame(autoScrollStep);
  }
  function autoScroll(y){
    const r=items.getBoundingClientRect();
    let v=0;
    if(y<r.top+EDGE)v=-Math.ceil((r.top+EDGE-y)/4);
    else if(y>r.bottom-EDGE)v=Math.ceil((y-(r.bottom-EDGE))/4);
    scrollVel=clamp(v,-20,20);
  }
  function beginDrag(){
    if(!drag||drag.active)return;
    clearTimeout(drag.timer);
    drag.el.classList.remove('pressing');
    drag.paths=pathsFor(drag.ids);
    if(!drag.paths.length){drag=null;return;}
    drag.active=true;
    document.body.classList.add('dnd-active');
    const first=listed.find(x=>x.id===drag.ids[0]);
    const g=document.createElement('div');
    g.className='dnd-ghost';
    const fi=$('.fi',drag.el);
    if(fi)g.appendChild(fi.cloneNode(true));
    const txt=document.createElement('div');
    txt.className='dg-txt';
    txt.innerHTML=`<span class="dg-label">${esc(first?nameOf(first):'Файл')}</span><span class="dg-to"></span>`;
    g.appendChild(txt);
    if(drag.ids.length>1){const c=document.createElement('span');c.className='dg-count';c.textContent=String(drag.ids.length);g.appendChild(c);}
    document.body.appendChild(g);
    drag.ghost=g;
    drag.ids.forEach(id=>{const e2=$(`.fitem[data-id="${id}"]`,items);if(e2)e2.classList.add('dragging-src');});
    $('.st-sel',body).textContent=isCoarse?'Отпустите на папке или разделе':'Перетащите на папку, раздел слева или крошку пути';
    moveGhost();
    if(!rafId)rafId=requestAnimationFrame(autoScrollStep);
    Audio.sfx('tick');
  }
  function endDrag(commit){
    if(!drag)return;
    const d=drag;drag=null;
    clearTimeout(d.timer);
    scrollVel=0;
    if(rafId){cancelAnimationFrame(rafId);rafId=0;}
    document.body.classList.remove('dnd-active');
    if(d.ghost)d.ghost.remove();
    $$('.dragging-src',items).forEach(e2=>e2.classList.remove('dragging-src'));
    $$('.pressing',items).forEach(e2=>e2.classList.remove('pressing'));
    if(d.target&&d.target.el)d.target.el.classList.remove('drop-ok','drop-no');
    if(d.active)suppressUntil=performance.now()+340;
    paintSelection();
    if(commit&&d.active&&d.target&&d.target.ok){
      const recs=moveNodes(d.paths,d.target.path);
      if(recs.length){
        sel.clear();
        const renamed=recs.some(r=>r.oldName!==r.newName);
        notify('success',recs.length>1?`Перемещено объектов: ${recs.length}`:'Перемещено',
          `«${nameOf(recs[0].node)}» → ${d.target.label}${renamed?' · имя изменено, чтобы избежать конфликта':''}`,
          {label:'Отменить',fn:()=>{const n=undoMoves(recs);notify(n?'info':'warn',n?'Перемещение отменено':'Отменить не удалось',n?'Файлы вернулись на прежние места.':'Исходная папка больше не существует.');}},8000);
        Audio.sfx('open');
      }
    }
    if(pending&&!win.closing){pending=false;render();}
  }
  function onPointerDown(e){
    if(e.button!==undefined&&e.button!==0)return;
    const it=e.target.closest('.fitem');
    if(!it||e.target.closest('.rename-inp'))return;
    const n=listed.find(x=>x.id===it.dataset.id);
    if(!n)return;
    if(!sel.has(n.id)){sel=new Set([n.id]);paintSelection();}
    drag={ids:[...sel],paths:[],startX:e.clientX,startY:e.clientY,x:e.clientX,y:e.clientY,
      active:false,pointerId:e.pointerId,el:it,touch:e.pointerType!=='mouse',target:null,timer:null,ghost:null};
    if(drag.touch){
      it.classList.add('pressing');
      drag.timer=setTimeout(()=>{if(drag)beginDrag();},HOLD_MS);
    }
  }
  function onPointerMove(e){
    if(!drag||e.pointerId!==drag.pointerId)return;
    drag.x=e.clientX;drag.y=e.clientY;
    const dist=Math.hypot(e.clientX-drag.startX,e.clientY-drag.startY);
    if(!drag.active){
      if(drag.touch){
        if(dist>TOUCH_SLOP){clearTimeout(drag.timer);drag.el.classList.remove('pressing');drag=null;}
        return;
      }
      if(dist>DRAG_SLOP)beginDrag();else return;
    }
    if(!drag)return;
    if(e.cancelable)e.preventDefault();
    moveGhost();
    setTarget(targetAt(e.clientX,e.clientY));
    autoScroll(e.clientY);
  }
  function onPointerUp(e){
    if(!drag||e.pointerId!==drag.pointerId)return;
    const wasActive=drag.active;
    if(wasActive)setTarget(targetAt(e.clientX,e.clientY));
    endDrag(wasActive);
  }
  function onPointerCancel(e){if(drag&&e.pointerId===drag.pointerId)endDrag(false);}
  function blockTouch(e){if(drag&&drag.active&&e.cancelable)e.preventDefault();}
  function onDocKey(e){if(e.key==='Escape'&&drag){e.stopPropagation();endDrag(false);}}
  function onBlur(){if(drag)endDrag(false);}

  items.addEventListener('pointerdown',onPointerDown);
  addEventListener('pointermove',onPointerMove,{passive:false});
  addEventListener('pointerup',onPointerUp);
  addEventListener('pointercancel',onPointerCancel);
  document.addEventListener('touchmove',blockTouch,{passive:false});
  document.addEventListener('keydown',onDocKey,true);
  addEventListener('blur',onBlur);

  /* ================= обычные действия ================= */
  items.addEventListener('click',e=>{
    if(performance.now()<suppressUntil)return;
    const it=e.target.closest('.fitem');if(!it)return;
    const n=listed.find(x=>x.id===it.dataset.id);if(!n)return;
    if(e.ctrlKey||e.metaKey){sel.has(n.id)?sel.delete(n.id):sel.add(n.id);paintSelection();return;}
    sel=new Set([n.id]);
    if((isCoarse&&e.detail===1)||e.detail===0){openNode(n);return;}
    paintSelection();});
  items.addEventListener('dblclick',e=>{
    if(performance.now()<suppressUntil)return;
    const it=e.target.closest('.fitem');if(!it)return;
    const n=listed.find(x=>x.id===it.dataset.id);if(n)openNode(n);});
  items.addEventListener('contextmenu',e=>{
    const it=e.target.closest('.fitem');
    if(!it){openContext(e.clientX,e.clientY,[
      {icon:'folderplus',label:'Новая папка',dis:recent,fn:createDir},
      {icon:'fileplus',label:'Новый файл',dis:recent,fn:createFile},'sep',
      {icon:'restart',label:'Обновить',fn:render}]);return;}
    const n=listed.find(x=>x.id===it.dataset.id);if(!n)return;
    if(!sel.has(n.id)){sel=new Set([n.id]);paintSelection();}
    const one=sel.size===1?n:null;
    const dests=NAV.filter(([p])=>p!=='@recent'&&p!==path).slice(0,4);
    openContext(e.clientX,e.clientY,[
      {icon:n.type==='dir'?'folder':'eye',label:'Открыть',fn:()=>openNode(n)},
      {icon:'edit',label:'Переименовать',kbd:'F2',dis:!one,fn:()=>{const e2=$(`.fitem[data-id="${n.id}"]`,items);if(e2)startRename(e2,n);}},
      {icon:'up',label:'Переместить в…',dis:sel.size===0,fn:()=>askMove()},
      {icon:'download',label:'Скачать',dis:n.type==='dir',fn:()=>downloadNode(n)},'sep',
      ...dests.map(([p,,lbl])=>({icon:'folder',label:'Переместить → '+lbl,fn:()=>doMoveTo(p,lbl)})),
      'sep',
      {icon:'trash',label:sel.size>1?`Удалить (${sel.size})`:'Удалить',kbd:'Del',danger:true,fn:deleteSel}]);
  });
  function doMoveTo(dest,label){
    const paths=pathsFor([...sel]);
    const recs=moveNodes(paths,dest);
    if(!recs.length){notify('warn','Не перемещено','Файлы уже там или перенос невозможен.');return;}
    sel.clear();paintSelection();
    notify('success',recs.length>1?`Перемещено объектов: ${recs.length}`:'Перемещено',`→ ${label}`,
      {label:'Отменить',fn:()=>{undoMoves(recs);notify('info','Перемещение отменено','Файлы вернулись на прежние места.');}},8000);
  }
  async function askMove(){
    const paths=pathsFor([...sel]);
    if(!paths.length)return;
    const dirs=[];
    const collect=(node,p)=>{
      if(node.type!=='dir')return;
      if(paths.every(sp=>canMove(sp,p)))dirs.push(p);
      node.children.forEach(c=>collect(c,normPath(p+'/'+c.name)));
    };
    const root=nodeAt('/');if(root)collect(root,'/');
    if(!dirs.length){notify('warn','Некуда перемещать','Нет подходящей папки.');return;}
    const p=await promptDlg({title:'Переместить в папку',label:'Доступны: '+dirs.slice(0,6).join(', ')+(dirs.length>6?' …':''),value:dirs[0],ok:'Переместить'});
    if(!p)return;
    const d=normPath(p);
    if(!dirs.includes(d)){notify('error','Папка не подходит','Укажите существующую папку вне перемещаемых объектов.');return;}
    doMoveTo(d,labelOf(d));
  }

  upBtn.addEventListener('click',()=>{if(!recent&&path!=='/')go(parentPath(path));});
  $('.new-dir',body).addEventListener('click',createDir);
  $('.new-file',body).addEventListener('click',createFile);
  $('.ren',body).addEventListener('click',()=>{if(sel.size!==1)return;const n=listed.find(x=>sel.has(x.id));const it=$(`.fitem[data-id="${n.id}"]`,items);if(n&&it)startRename(it,n);});
  $('.del',body).addEventListener('click',deleteSel);
  $('.sort-sel',body).addEventListener('change',e=>{sort=e.target.value;setSetting('explorerSort',sort);render();});
  $('.asc-btn',body).addEventListener('click',()=>{asc=!asc;setSetting('explorerAsc',asc);$('.asc-btn',body).style.transform=asc?'':'scaleY(-1)';render();});
  $('.asc-btn',body).style.transform=asc?'':'scaleY(-1)';
  $$('.view-seg button',body).forEach(b=>b.addEventListener('click',()=>{view=b.dataset.v;setSetting('explorerView',view);render();}));
  $('.exp-search',body).addEventListener('input',e=>{query=e.target.value;render();});
  win.keyHandler=e=>{
    if(e.target.matches('input,textarea'))return;
    if(e.key==='Delete'&&sel.size){e.preventDefault();deleteSel();}
    else if(e.key==='F2'&&sel.size===1){e.preventDefault();$('.ren',body).click();}
    else if(e.key==='Enter'&&sel.size===1){e.preventDefault();const n=listed.find(x=>sel.has(x.id));if(n)openNode(n);}
    else if(e.key==='Backspace'){e.preventDefault();upBtn.click();}};

  const offVfs=bus.on('vfs',()=>{
    if(win.minimized||(drag&&drag.active)){pending=true;return;}
    clearTimeout(vfsTimer);
    vfsTimer=setTimeout(()=>{
      if(win.closing)return;
      if(win.minimized||(drag&&drag.active)){pending=true;return;}
      if(!recent){
        const byId=dirId?findPathById(dirId):null;
        if(byId){path=byId;}
        else if(!nodeAt(path)){path='/';}
        dirId=nodeAt(path)?.id||null;
      }
      sel=new Set([...sel].filter(id=>findPathById(id)));
      render();
    },70);
  });
  const offWins=bus.on('wins',()=>{if(pending&&!win.minimized&&!win.closing&&!(drag&&drag.active)){pending=false;render();}});
  render();
  return{
    onClose(){
      endDrag(false);
      offVfs();offWins();clearTimeout(vfsTimer);
      items.removeEventListener('pointerdown',onPointerDown);
      removeEventListener('pointermove',onPointerMove);
      removeEventListener('pointerup',onPointerUp);
      removeEventListener('pointercancel',onPointerCancel);
      document.removeEventListener('touchmove',blockTouch);
      document.removeEventListener('keydown',onDocKey,true);
      removeEventListener('blur',onBlur);
    },
    remount(p){if(p.path){recent=false;path=nodeAt(p.path)?p.path:'/';dirId=nodeAt(path)?.id||null;sel.clear();render();}}};
}};