(function(){
'use strict';
var $=function(id){return document.getElementById(id);};
var game='shogi',mode='cpu',busy=false,over=false,stream=null;
var shogi=null,reversi=null,selected=null,pendingPromote=null;
var scene=new BoardScene($('stage'),onCell);

function isCpuTurn(){
 if(mode!=='cpu'||over)return false;
 return game==='shogi'?shogi.turn===1:reversi.turn===2;
}
function setMessage(t){$('message').textContent=t||'';}
function handHtml(owner){
 var hand=shogi.hands[owner],types=Object.keys(hand).filter(function(t){return hand[t]>0;});
 if(!types.length)return '<span class="empty">なし</span>';
 return types.map(function(t){
  var sel=selected&&selected.kind==='hand'&&selected.piece===t&&shogi.turn===owner;
  return '<button data-hand="'+owner+':'+t+'" class="'+(sel?'selected':'')+'">'+Shogi.NAMES[t]+(hand[t]>1?'×'+hand[t]:'')+'</button>';
 }).join('');
}
function renderShogi(message){
 var legal=over?[]:Shogi.legalMoves(shogi,shogi.turn);
 var targets=[];
 if(selected&&!isCpuTurn()){
  legal.forEach(function(m){
   if(selected.kind==='board'&&m.kind==='move'&&m.from.x===selected.x&&m.from.y===selected.y)targets.push(m.to);
   if(selected.kind==='hand'&&m.kind==='drop'&&m.piece===selected.piece)targets.push(m.to);
  });
 }
 scene.renderShogi(shogi,selected,targets);
 $('handSente').innerHTML=handHtml(0);
 $('handGote').innerHTML=handHtml(1);
 document.querySelectorAll('[data-hand]').forEach(function(b){
  b.onclick=function(){
   if(busy||isCpuTurn()||over)return;
   var parts=b.getAttribute('data-hand').split(':'),owner=+parts[0];
   if(owner!==shogi.turn)return;
   selected={kind:'hand',piece:parts[1]};
   renderShogi(Shogi.NAMES[parts[1]]+'を打つ場所を選んでください。');
  };
 });
 var check=!over&&Shogi.inCheck(shogi,shogi.turn);
 $('turnLabel').textContent=over?'対局終了':(shogi.turn===0?'先手':'後手')+'の番'+(check?'（王手）':'');
 $('score').textContent=mode==='cpu'?'あなた：先手 ／ CPU：後手':'同じ端末で交代して指します';
 if(message!=null)setMessage(message);
}
function renderReversi(message,placed){
 var legal=over?[]:Reversi.legalMoves(reversi,reversi.turn);
 scene.renderReversi(reversi,isCpuTurn()?[]:legal,null,placed);
 var c=Reversi.counts(reversi);
 $('turnLabel').textContent=over?'対局終了':(reversi.turn===1?'黒':'白')+'の番';
 $('score').textContent='黒 '+c.black+' ／ 白 '+c.white+(mode==='cpu'?'（あなた：黒）':'');
 if(message!=null)setMessage(message);
}
function render(message,placed){
 $('tabShogi').classList.toggle('active',game==='shogi');
 $('tabReversi').classList.toggle('active',game==='reversi');
 $('handPanel').hidden=game!=='shogi';
 $('ruleText').textContent=game==='shogi'
  ?'駒をタップして、緑のマスへ動かします。取った駒は持ち駒として打てます。相手陣地では成れます。王を詰ませたら勝ちです。'
  :'黄色い丸の場所に石を置くと、挟んだ相手の石が反転します。置ける場所がないときはパスになります。最後に石が多い方の勝ちです。';
 if(game==='shogi')renderShogi(message);else renderReversi(message,placed);
}
function start(newGame,newMode){
 if(newGame)game=newGame;
 if(newMode)mode=newMode;
 busy=false;over=false;selected=null;pendingPromote=null;
 $('result').hidden=true;$('promote').hidden=true;
 scene.setGame(game);
 if(game==='shogi'){shogi=Shogi.initialState();render(mode==='cpu'?'あなたの番です。駒をタップしてください。':'先手の番です。');}
 else{reversi=Reversi.initialState();scene.discs={};while(scene.discLayer.children.length)scene.discLayer.remove(scene.discLayer.children[0]);render(mode==='cpu'?'あなたの番です。黄色い丸をタップしてください。':'黒の番です。');}
}
function finish(title,body){
 over=true;busy=false;selected=null;
 render('');
 $('resultTitle').textContent=title;$('resultBody').textContent=body;
 $('result').hidden=false;
}
function afterShogiMove(){
 selected=null;
 var legal=Shogi.legalMoves(shogi,shogi.turn);
 if(!legal.length){
  var winner=shogi.turn===0?'後手':'先手';
  finish(winner+'の勝ち！',Shogi.inCheck(shogi,shogi.turn)?'詰みです。':'指せる手がありません。');
  return;
 }
 render(Shogi.inCheck(shogi,shogi.turn)?'王手！':'');
 maybeCpu();
}
function doShogiMove(move){
 shogi=Shogi.applyMove(shogi,move);
 afterShogiMove();
}
function onShogiCell(x,y){
 if(busy||over||isCpuTurn())return;
 var legal=Shogi.legalMoves(shogi,shogi.turn);
 if(selected){
  var candidates=legal.filter(function(m){
   if(m.to.x!==x||m.to.y!==y)return false;
   if(selected.kind==='board')return m.kind==='move'&&m.from.x===selected.x&&m.from.y===selected.y;
   return m.kind==='drop'&&m.piece===selected.piece;
  });
  if(candidates.length===1){doShogiMove(candidates[0]);return;}
  if(candidates.length>1){
   pendingPromote=candidates;
   $('promote').hidden=false;
   return;
  }
 }
 var piece=shogi.board[y][x];
 if(piece&&piece.owner===shogi.turn){
  selected={kind:'board',x:x,y:y};
  renderShogi(Shogi.NAMES[piece.type]+'を選択中。緑のマスへ動かせます。');
 }else{
  selected=null;renderShogi('自分の駒をタップしてください。');
 }
}
function afterReversiMove(placed){
 var legal=Reversi.legalMoves(reversi,reversi.turn);
 if(!legal.length){
  var opp=reversi.turn===1?2:1;
  if(!Reversi.legalMoves(reversi,opp).length){
   var c=Reversi.counts(reversi);
   var title=c.black===c.white?'引き分け':(c.black>c.white?'黒の勝ち！':'白の勝ち！');
   renderReversi('',placed);
   finish(title,'黒 '+c.black+' ／ 白 '+c.white);
   return;
  }
  var passed=reversi.turn===1?'黒':'白';
  reversi={board:reversi.board,turn:opp};
  render(passed+'は置ける場所がないのでパスです。',placed);
  maybeCpu();
  return;
 }
 render('',placed);
 maybeCpu();
}
function onReversiCell(x,y){
 if(busy||over||isCpuTurn())return;
 var move=Reversi.legalMoves(reversi,reversi.turn).filter(function(m){return m.x===x&&m.y===y;})[0];
 if(!move){renderReversi('黄色い丸の場所に置けます。');return;}
 reversi=Reversi.applyMove(reversi,move);
 afterReversiMove({x:x,y:y});
}
function onCell(x,y){
 if(game==='shogi')onShogiCell(x,y);else onReversiCell(x,y);
}
function maybeCpu(){
 if(!isCpuTurn()||busy)return;
 busy=true;render('CPUが考えています…');
 setTimeout(function(){
  busy=false;
  if(game==='shogi'){
   var m=Shogi.cpuMove(shogi);
   if(m)doShogiMove(m);
  }else{
   var rm=Reversi.cpuMove(reversi);
   if(rm){reversi=Reversi.applyMove(reversi,rm);afterReversiMove({x:rm.x,y:rm.y});}
   else afterReversiMove(null);
  }
 },550);
}
async function startCamera(){
 try{
  if(typeof DeviceOrientationEvent!=='undefined'&&DeviceOrientationEvent.requestPermission){
   await DeviceOrientationEvent.requestPermission().catch(function(){});
  }
  stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:'environment'},audio:false});
  var v=$('cameraVideo');v.srcObject=stream;v.hidden=false;
  document.body.classList.add('camera');
  $('exitCameraBtn').hidden=false;$('cameraBtn').hidden=true;
  render('カメラ表示中。スマホの向きで見え方が変わります。');
 }catch(e){render('カメラを使えませんでした。通常表示で遊べます。');}
}
function stopCamera(){
 if(stream)stream.getTracks().forEach(function(t){t.stop();});
 stream=null;$('cameraVideo').hidden=true;document.body.classList.remove('camera');
 $('exitCameraBtn').hidden=true;$('cameraBtn').hidden=false;scene.setParallax(0,0);
}
addEventListener('deviceorientation',function(e){
 if(!stream||e.gamma==null||e.beta==null)return;
 scene.setParallax(Math.max(-1,Math.min(1,e.gamma/45))*.9,Math.max(-.6,Math.min(.6,(e.beta-45)/60))*.6);
});
$('tabShogi').onclick=function(){start('shogi');};
$('tabReversi').onclick=function(){start('reversi');};
$('cpuMode').onclick=function(){start(null,'cpu');};
$('duoMode').onclick=function(){start(null,'duo');};
$('restartBtn').onclick=function(){start();};
$('againBtn').onclick=function(){start();};
$('resignBtn').onclick=function(){
 if(over)return;
 if(game==='shogi')finish((shogi.turn===0?'後手':'先手')+'の勝ち！','投了です。');
 else finish((reversi.turn===1?'白':'黒')+'の勝ち！','投了です。');
};
$('promoteYes').onclick=function(){
 $('promote').hidden=true;
 var m=pendingPromote.filter(function(c){return c.promote;})[0];pendingPromote=null;
 if(m)doShogiMove(m);
};
$('promoteNo').onclick=function(){
 $('promote').hidden=true;
 var m=pendingPromote.filter(function(c){return !c.promote;})[0];pendingPromote=null;
 if(m)doShogiMove(m);
};
$('cameraBtn').onclick=startCamera;
$('exitCameraBtn').onclick=stopCamera;
start('shogi','cpu');
})();
