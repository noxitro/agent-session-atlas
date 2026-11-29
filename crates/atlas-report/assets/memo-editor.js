(function(){
var d=document,sec=d.getElementById('memo');if(!sec)return;
var mt=d.querySelector('meta[name="atlas-token"]'),token=mt?mt.content:'',base='../api/memos/'+encodeURIComponent(sec.dataset.session);
// 本文の見た目(.memo-body)は assets/memo.css と同じ規則(メモの無いページには memo.css を埋め込まないので、ここで足す。ずれは cargo test が検出する)。
// 編集の部品は DESIGN.md の部品にそろえる: 項目名は薄墨の小さな字、テキスト欄は control の枠と角 8px、主ボタンは「保存」だけ、注意の枠は base.css の .callout.warn
var st=d.createElement('style');st.textContent="\n.memo-body{padding:var(--pad-card);background:var(--surface);border:1px solid var(--rule);border-radius:var(--r-card);overflow-wrap:anywhere;font-size:.875rem;line-height:1.7}\n.memo-body>:first-child{margin-top:0}\n.memo-body>:last-child{margin-bottom:0}\n.memo-body :is(p,ul,ol,blockquote){max-width:75ch}\n.memo-body p,.memo-body ul,.memo-body ol{margin:8px 0}\n.memo-body ul,.memo-body ol{padding-left:1.6em}\n.memo-body h3,.memo-body h4,.memo-body h5,.memo-body h6{margin:20px 0 6px;font-size:.875rem;line-height:1.4}\n.memo-body h3{font-size:.9375rem}\n.memo-body img{display:block;max-width:100%;height:auto;margin:8px 0;border:1px solid var(--rule);border-radius:var(--r-ctl)}\n.memo-body pre{overflow:auto;margin:8px 0;padding:8px 12px;background:var(--surface-2);border:1px solid var(--rule);border-radius:var(--r-ctl);font-family:var(--mono);font-size:.75rem;line-height:1.5}\n.memo-body code{font-family:var(--mono);font-size:.8125rem}\n.memo-body pre code{font-size:inherit}\n.memo-body blockquote{margin:8px 0;padding-left:12px;border-left:2px solid var(--rule-strong);color:var(--ink-2)}\n.memo-body table{display:block;max-width:100%;overflow-x:auto;border-collapse:collapse;margin:8px 0;font-size:.8125rem}\n.memo-body th,.memo-body td{padding:6px 12px;border-bottom:1px solid var(--rule);vertical-align:top}\n.memo-body th:not([align]){text-align:left}\n.memo-body thead th{background:var(--surface-2);color:var(--ink-2);font-size:.75rem;font-weight:600;border-bottom-color:var(--rule-strong)}\n.memo-body hr{border:0;border-top:1px solid var(--rule);margin:16px 0}\n.memo-actions{margin-top:12px;display:flex;flex-wrap:wrap;gap:8px;align-items:center}\n.memo-actions[hidden]{display:none}\n.memo-empty{margin:0}\n.memo-form{padding:var(--pad-card);background:var(--surface);border:1px solid var(--rule);border-radius:var(--r-card)}\n.memo-form textarea{display:block;width:100%;min-height:14em;resize:vertical;font-family:var(--mono);font-size:.8125rem;line-height:1.6;color:var(--ink);background:var(--surface);border:1px solid var(--control);border-radius:var(--r-ctl);padding:8px 12px}\n.memo-form textarea:hover{border-color:var(--accent)}\n.memo-form.drop textarea{border-color:var(--accent);background:var(--accent-wash)}\n.memo-form .k{display:block;font-size:.75rem;color:var(--ink-2);margin-bottom:4px}\n.memo-hint{margin:6px 0 0;font-size:.75rem;color:var(--ink-3)}\n.memo-status{margin:8px 0 0;min-height:1.5em;font-size:.8125rem;color:var(--ink-2)}\n.memo-status:empty{min-height:0}\n.memo-err{margin:8px 0 0;max-width:75ch}\n";d.head.appendChild(st);
// 注意の印(crates/atlas-report/src/icons.rs の WARN と同じ形。中身は決まった文字列だけ)
var WARN='<svg class="icon" width="1em" height="1em" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M8 1.8 15 14H1z"/><path d="M8 6.2v3.6"/><circle cx="8" cy="11.8" r="0.9" fill="currentColor" stroke="none"/></svg>';
// 注意の枠(base.css の .callout.warn): 印と言葉(文は .callout-body)。文を入れると見せる
function warnBox(){var p=d.createElement('p');p.className='callout warn memo-err';p.setAttribute('role','alert');p.innerHTML=WARN;var m=d.createElement('span');m.className='callout-body';p.appendChild(m);p.hidden=true;return p}
function warnSay(p,t){p.querySelector('.callout-body').textContent=t;p.hidden=false}
var head=sec.querySelector('.section-head'),when=head.querySelector('p');
if(!when){when=d.createElement('p');head.appendChild(when)}
var view=sec.querySelector('.memo-body');
if(!view){view=d.createElement('div');view.className='memo-body';sec.appendChild(view)}
var memo={text:'',rev:'',html:'',updatedAt:null},editing=null,dirty=false,busy=false,uploads=0,down=false,ready=false;
function el(tag,cls,text){var e=d.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;return e}
function btn(text,fn){var b=el('button','btn',text);b.type='button';b.addEventListener('click',fn);return b}
var empty=el('p','note memo-empty','メモはまだありません。');empty.hidden=true;sec.appendChild(empty);
var problem=warnBox();sec.appendChild(problem);
var actions=el('div','memo-actions'),open=btn('編集',begin);actions.hidden=true;actions.appendChild(open);sec.appendChild(actions);
// 更新日時は静的に描いた節(detail.rs の memo_section。format.rs の date_time)と同じ「2026-11-05 13:15」の形(ローカル時刻、分まで)
function stamp(s){if(!s)return '';var t=new Date(s);if(isNaN(t))return '';var p=function(n){return String(n).padStart(2,'0')};return '更新 '+t.getFullYear()+'-'+p(t.getMonth()+1)+'-'+p(t.getDate())+' '+p(t.getHours())+':'+p(t.getMinutes())}
function paint(){sec.hidden=false;var has=!!memo.text.trim();view.innerHTML=memo.html;view.hidden=!has||!!editing;empty.hidden=has||!!editing;actions.hidden=!ready||!!editing||down;open.textContent=has?'編集':'メモを書く';when.textContent=has?stamp(memo.updatedAt):''}
function call(path,init){return fetch(base+path,init).then(function(r){return r.json().catch(function(){return{}}).then(function(b){return{ok:r.ok,status:r.status,body:b}})},function(){throw new Error('サーバに接続できません(atlas.bat を実行し直してください)')})}
function load(){return call('',{cache:'no-store'}).then(function(r){if(r.ok&&!editing){memo=r.body;ready=true;paint()}})}
function begin(){
  if(editing||open.disabled)return;
  open.disabled=true;problem.hidden=true;
  call('',{cache:'no-store'}).then(function(r){if(!r.ok)throw new Error(r.body.error||('サーバの応答 '+r.status));memo=r.body;start()})
    .catch(function(e){warnSay(problem,e.message)}).finally(function(){open.disabled=false});
}
function start(){
  var f=el('form','memo-form'),lab=el('label'),ta=el('textarea'),row=el('div','memo-actions'),status=el('p','memo-status'),err=warnBox(),pick=el('input');
  f.setAttribute('aria-label','メモの編集');lab.appendChild(el('span','k','本文(Markdown)'));ta.value=memo.text;ta.setAttribute('data-testid','memo-text');lab.appendChild(ta);f.appendChild(lab);
  f.appendChild(el('p','memo-hint','Ctrl+S で保存。画像は貼り付けかドロップで追加できます。'));
  status.setAttribute('role','status');err.id='memo-err';
  pick.type='file';pick.accept='image/png,image/jpeg,image/gif,image/webp';pick.multiple=true;pick.hidden=true;
  var save=el('button','btn primary','保存'),cancel=btn('取消',leave),img=btn('画像を追加',function(){pick.click()}),extra=el('span');
  save.type='submit';row.append(save,cancel,img,extra);f.append(row,pick,status,err);sec.insertBefore(f,actions);
  editing={save:save,img:img};dirty=false;paint();ta.focus();
  function fail(m){warnSay(err,m);status.textContent='';ta.setAttribute('aria-describedby','memo-err');if(!down)ta.focus()}
  function clearMsg(){err.hidden=true;err.querySelector('.callout-body').textContent='';status.textContent='';extra.textContent='';ta.removeAttribute('aria-describedby')}
  function ask(msg,ok,fn){clearMsg();status.textContent=msg;var y=btn(ok,function(){extra.textContent='';fn()}),n=btn('やめる',function(){clearMsg();ta.focus()});extra.append(y,' ',n);n.focus()}
  editing.fail=fail;
  function finish(){editing=null;dirty=false;f.remove();paint();open.focus()}
  function reload(){finish();load().catch(function(){})}
  function leave(){if(uploads){fail('画像の追加が終わるまでお待ちください。');return}if(!dirty){reload();return}ask('入力した内容を破棄しますか。','破棄する',reload)}
  function submit(force){
    if(busy||down)return;
    if(uploads){fail('画像の追加が終わってから保存してください。');return}
    if(!ta.value.trim()&&memo.text.trim()&&!force){ask('本文が空なのでメモを削除します(画像は残ります)。','削除する',function(){submit(true)});return}
    busy=true;clearMsg();save.textContent='保存中…';f.setAttribute('aria-busy','true');
    call('',{method:'PUT',headers:{'content-type':'application/json','x-atlas-token':token},body:JSON.stringify({text:ta.value,rev:memo.rev})}).then(function(r){
      if(r.ok){memo=r.body;finish();return}
      if(r.status===409&&r.body.rev!=null){var rev=r.body.rev;fail('別の場所でメモが更新されました。入力はそのまま残しています。');extra.append(btn('上書きして保存',function(){memo.rev=rev;extra.textContent='';submit(true)}));return}
      fail(r.body.error||('サーバの応答 '+r.status));
    }).catch(function(e){fail(e.message)}).finally(function(){busy=false;save.textContent='保存';f.removeAttribute('aria-busy')});
  }
  function insert(md){var s=ta.selectionStart,e=ta.selectionEnd,v=ta.value,before=s>0&&v[s-1]!=='\n'?'\n':'',t=before+md+'\n';ta.value=v.slice(0,s)+t+v.slice(e);ta.selectionStart=ta.selectionEnd=s+t.length;dirty=true}
  function upload(files){
    var list=[].filter.call(files,function(x){return /^image\//.test(x.type)});if(!list.length||down)return false;
    clearMsg();status.textContent='画像を追加しています…';uploads++;
    list.reduce(function(p,file){return p.then(function(){return call('/images',{method:'POST',headers:{'content-type':file.type,'x-atlas-token':token},body:file}).then(function(r){if(!r.ok)throw new Error(r.body.error||('サーバの応答 '+r.status));insert(r.body.markdown)})})},Promise.resolve())
      .then(function(){status.textContent=list.length+' 枚の画像を追加しました。保存すると反映されます。';ta.focus()}).catch(function(e){fail(e.message)}).finally(function(){uploads--});
    return true;
  }
  f.addEventListener('submit',function(e){e.preventDefault();submit()});
  f.addEventListener('keydown',function(e){if((e.ctrlKey||e.metaKey)&&(e.key==='s'||e.key==='Enter')){e.preventDefault();submit()}});
  ta.addEventListener('input',function(){dirty=true});
  ta.addEventListener('keydown',function(e){if(e.key==='Escape'&&!dirty)leave()});
  ta.addEventListener('paste',function(e){if(e.clipboardData&&upload(e.clipboardData.files))e.preventDefault()});
  ['dragenter','dragover'].forEach(function(n){f.addEventListener(n,function(e){if(e.dataTransfer&&[].indexOf.call(e.dataTransfer.types,'Files')>=0){e.preventDefault();f.classList.add('drop')}})});
  f.addEventListener('dragleave',function(e){if(!f.contains(e.relatedTarget))f.classList.remove('drop')});
  f.addEventListener('drop',function(e){f.classList.remove('drop');if(e.dataTransfer&&e.dataTransfer.files.length){e.preventDefault();upload(e.dataTransfer.files)}});
  pick.addEventListener('change',function(){upload(pick.files);pick.value=''});
}
addEventListener('beforeunload',function(e){if(editing&&dirty){e.preventDefault();e.returnValue=''}});
d.addEventListener('atlas-down',function(){down=true;if(editing){editing.save.disabled=true;editing.img.disabled=true;editing.fail('サーバが止まっているため保存できません。入力した内容は控えてから atlas.bat を実行し直してください。')}paint()});
load().catch(function(e){warnSay(problem,e.message)});
})();