(function(global){
'use strict';
// owner: 0=先手(下), 1=後手(上). board[y][x], y=0 is gote side.
var NAMES={P:'歩',L:'香',N:'桂',S:'銀',G:'金',B:'角',R:'飛',K:'王'};
var PROMOTED_NAMES={P:'と',L:'成香',N:'成桂',S:'成銀',B:'馬',R:'龍'};
var VALUES={P:100,L:300,N:320,S:450,G:500,B:800,R:1000,K:100000};
function cloneState(s){
 return {
  board:s.board.map(function(row){return row.map(function(p){return p?{type:p.type,owner:p.owner,promoted:p.promoted}:null;});}),
  hands:[Object.assign({},s.hands[0]),Object.assign({},s.hands[1])],
  turn:s.turn
 };
}
function initialState(){
 var board=Array.from({length:9},function(){return Array(9).fill(null);});
 var back=['L','N','S','G','K','G','S','N','L'];
 back.forEach(function(t,x){board[0][x]={type:t,owner:1,promoted:false};board[8][x]={type:t,owner:0,promoted:false};});
 board[1][1]={type:'R',owner:1,promoted:false};board[1][7]={type:'B',owner:1,promoted:false};
 board[7][1]={type:'B',owner:0,promoted:false};board[7][7]={type:'R',owner:0,promoted:false};
 for(var x=0;x<9;x++){board[2][x]={type:'P',owner:1,promoted:false};board[6][x]={type:'P',owner:0,promoted:false};}
 return {board:board,hands:[{},{}],turn:0};
}
function inside(x,y){return x>=0&&x<9&&y>=0&&y<9;}
function dirsFor(piece){
 var f=piece.owner===0?-1:1;
 var gold=[[0,f],[-1,f],[1,f],[-1,0],[1,0],[0,-f]];
 if(piece.promoted&&(piece.type==='P'||piece.type==='L'||piece.type==='N'||piece.type==='S'))return {steps:gold,slides:[]};
 switch(piece.type){
  case 'P':return {steps:[[0,f]],slides:[]};
  case 'L':return {steps:[],slides:[[0,f]]};
  case 'N':return {steps:[[-1,2*f],[1,2*f]],slides:[]};
  case 'S':return {steps:[[0,f],[-1,f],[1,f],[-1,-f],[1,-f]],slides:[]};
  case 'G':return {steps:gold,slides:[]};
  case 'K':return {steps:[[0,1],[0,-1],[1,0],[-1,0],[1,1],[1,-1],[-1,1],[-1,-1]],slides:[]};
  case 'B':return {steps:piece.promoted?[[0,1],[0,-1],[1,0],[-1,0]]:[],slides:[[1,1],[1,-1],[-1,1],[-1,-1]]};
  case 'R':return {steps:piece.promoted?[[1,1],[1,-1],[-1,1],[-1,-1]]:[],slides:[[0,1],[0,-1],[1,0],[-1,0]]};
 }
 return {steps:[],slides:[]};
}
function canPromote(piece,fromY,toY){
 if(piece.promoted||piece.type==='G'||piece.type==='K')return false;
 return piece.owner===0?(fromY<=2||toY<=2):(fromY>=6||toY>=6);
}
function mustPromote(piece,toY){
 if(piece.promoted)return false;
 if(piece.type==='P'||piece.type==='L')return piece.owner===0?toY===0:toY===8;
 if(piece.type==='N')return piece.owner===0?toY<=1:toY>=7;
 return false;
}
function pseudoMoves(state,owner){
 var moves=[];
 for(var y=0;y<9;y++)for(var x=0;x<9;x++){
  var piece=state.board[y][x];
  if(!piece||piece.owner!==owner)continue;
  var d=dirsFor(piece);
  var add=function(tx,ty){
   var target=state.board[ty][tx];
   if(target&&target.owner===owner)return false;
   var base={kind:'move',from:{x:x,y:y},to:{x:tx,y:ty},piece:piece.type,capture:target?target.type:null};
   if(canPromote(piece,y,ty)){
    if(mustPromote(piece,ty)){base.promote=true;moves.push(base);}
    else{moves.push(Object.assign({},base,{promote:false}));moves.push(Object.assign({},base,{promote:true}));}
   }else moves.push(base);
   return !target;
  };
  d.steps.forEach(function(v){var tx=x+v[0],ty=y+v[1];if(inside(tx,ty))add(tx,ty);});
  d.slides.forEach(function(v){var tx=x+v[0],ty=y+v[1];while(inside(tx,ty)&&add(tx,ty)){tx+=v[0];ty+=v[1];}});
 }
 // drops
 Object.keys(state.hands[owner]).forEach(function(type){
  if(!state.hands[owner][type])return;
  for(var yy=0;yy<9;yy++)for(var xx=0;xx<9;xx++){
   if(state.board[yy][xx])continue;
   if(type==='P'||type==='L'){if(owner===0&&yy===0)continue;if(owner===1&&yy===8)continue;}
   if(type==='N'){if(owner===0&&yy<=1)continue;if(owner===1&&yy>=7)continue;}
   if(type==='P'){
    var nifu=false;
    for(var ry=0;ry<9;ry++){var q=state.board[ry][xx];if(q&&q.owner===owner&&q.type==='P'&&!q.promoted)nifu=true;}
    if(nifu)continue;
   }
   moves.push({kind:'drop',piece:type,to:{x:xx,y:yy}});
  }
 });
 return moves;
}
function applyMove(state,move){
 var s=cloneState(state);
 if(move.kind==='drop'){
  s.hands[s.turn][move.piece]--;
  s.board[move.to.y][move.to.x]={type:move.piece,owner:s.turn,promoted:false};
 }else{
  var piece=s.board[move.from.y][move.from.x];
  var target=s.board[move.to.y][move.to.x];
  if(target)s.hands[s.turn][target.type]=(s.hands[s.turn][target.type]||0)+1;
  s.board[move.from.y][move.from.x]=null;
  piece.promoted=piece.promoted||!!move.promote;
  s.board[move.to.y][move.to.x]=piece;
 }
 s.turn=1-s.turn;
 return s;
}
function findKing(state,owner){
 for(var y=0;y<9;y++)for(var x=0;x<9;x++){var p=state.board[y][x];if(p&&p.owner===owner&&p.type==='K')return {x:x,y:y};}
 return null;
}
function isAttacked(state,x,y,byOwner){
 for(var py=0;py<9;py++)for(var px=0;px<9;px++){
  var piece=state.board[py][px];
  if(!piece||piece.owner!==byOwner)continue;
  var d=dirsFor(piece),i,tx,ty;
  for(i=0;i<d.steps.length;i++){
   if(px+d.steps[i][0]===x&&py+d.steps[i][1]===y)return true;
  }
  for(i=0;i<d.slides.length;i++){
   tx=px+d.slides[i][0];ty=py+d.slides[i][1];
   while(inside(tx,ty)){
    if(tx===x&&ty===y)return true;
    if(state.board[ty][tx])break;
    tx+=d.slides[i][0];ty+=d.slides[i][1];
   }
  }
 }
 return false;
}
function inCheck(state,owner){
 var k=findKing(state,owner);if(!k)return true;
 return isAttacked(state,k.x,k.y,1-owner);
}
function legalMoves(state,owner){
 owner=owner==null?state.turn:owner;
 var saved=state.turn;state.turn=owner;
 var moves=pseudoMoves(state,owner).filter(function(m){
  var next=applyMove(state,m);
  if(inCheck(next,owner))return false;
  // uchifuzume: pawn drop delivering checkmate is illegal
  if(m.kind==='drop'&&m.piece==='P'&&inCheck(next,1-owner)){
   if(legalMovesRaw(next,1-owner).length===0)return false;
  }
  return true;
 });
 state.turn=saved;
 return moves;
}
function legalMovesRaw(state,owner){
 var saved=state.turn;state.turn=owner;
 var moves=pseudoMoves(state,owner).filter(function(m){return !inCheck(applyMove(state,m),owner);});
 state.turn=saved;return moves;
}
function evaluate(state,owner){
 var score=0;
 for(var y=0;y<9;y++)for(var x=0;x<9;x++){
  var p=state.board[y][x];if(!p)continue;
  var v=VALUES[p.type]+(p.promoted?(p.type==='B'||p.type==='R'?350:250):0);
  var advance=p.owner===0?(8-y):y;
  v+=advance*4;
  score+=p.owner===owner?v:-v;
 }
 [0,1].forEach(function(o){Object.keys(state.hands[o]).forEach(function(t){var v=(VALUES[t]*1.15)*(state.hands[o][t]||0);score+=o===owner?v:-v;});});
 return score;
}
function search(state,depth,alpha,beta,rootOwner){
 var moves=legalMoves(state,state.turn);
 if(moves.length===0)return state.turn===rootOwner?-100000-depth:100000+depth;
 if(depth===0)return evaluate(state,rootOwner);
 moves.sort(function(a,b){return (b.capture?VALUES[b.capture]:0)-(a.capture?VALUES[a.capture]:0);});
 var maximizing=state.turn===rootOwner;
 var best=maximizing?-Infinity:Infinity;
 for(var i=0;i<moves.length;i++){
  var v=search(applyMove(state,moves[i]),depth-1,alpha,beta,rootOwner);
  if(maximizing){best=Math.max(best,v);alpha=Math.max(alpha,v);}else{best=Math.min(best,v);beta=Math.min(beta,v);}
  if(beta<=alpha)break;
 }
 return best;
}
function cpuMove(state){
 var moves=legalMoves(state,state.turn);
 if(!moves.length)return null;
 var best=null,bestScore=-Infinity;
 moves.sort(function(a,b){return (b.capture?VALUES[b.capture]:0)-(a.capture?VALUES[a.capture]:0);});
 // limit width for speed on phones, keep captures and promotions
 var candidates=moves.slice(0,70);
 candidates.forEach(function(m){
  var v=search(applyMove(state,m),1,-Infinity,Infinity,state.turn)+Math.random()*18;
  if(v>bestScore){bestScore=v;best=m;}
 });
 return best;
}
global.Shogi={NAMES:NAMES,PROMOTED_NAMES:PROMOTED_NAMES,initialState:initialState,legalMoves:legalMoves,applyMove:applyMove,inCheck:inCheck,cpuMove:cpuMove};
})(typeof window!=='undefined'?window:globalThis);
