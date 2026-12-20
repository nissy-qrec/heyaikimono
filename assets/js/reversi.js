(function(global){
'use strict';
// 0=empty, 1=black, 2=white
var DIRS=[[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]];
function initialState(){
 var board=Array.from({length:8},function(){return Array(8).fill(0);});
 board[3][3]=2;board[3][4]=1;board[4][3]=1;board[4][4]=2;
 return {board:board,turn:1};
}
function flipsFor(state,x,y,color){
 if(state.board[y][x]!==0)return [];
 var opp=color===1?2:1,all=[];
 DIRS.forEach(function(d){
  var line=[],cx=x+d[0],cy=y+d[1];
  while(cx>=0&&cx<8&&cy>=0&&cy<8&&state.board[cy][cx]===opp){line.push({x:cx,y:cy});cx+=d[0];cy+=d[1];}
  if(line.length&&cx>=0&&cx<8&&cy>=0&&cy<8&&state.board[cy][cx]===color)all=all.concat(line);
 });
 return all;
}
function legalMoves(state,color){
 color=color||state.turn;var moves=[];
 for(var y=0;y<8;y++)for(var x=0;x<8;x++){var f=flipsFor(state,x,y,color);if(f.length)moves.push({x:x,y:y,flips:f});}
 return moves;
}
function applyMove(state,move){
 var board=state.board.map(function(r){return r.slice();});
 board[move.y][move.x]=state.turn;
 move.flips.forEach(function(f){board[f.y][f.x]=state.turn;});
 return {board:board,turn:state.turn===1?2:1};
}
function counts(state){
 var b=0,w=0;
 state.board.forEach(function(r){r.forEach(function(v){if(v===1)b++;if(v===2)w++;});});
 return {black:b,white:w};
}
var WEIGHTS=[
 [120,-20,20,5,5,20,-20,120],[-20,-40,-5,-5,-5,-5,-40,-20],
 [20,-5,15,3,3,15,-5,20],[5,-5,3,3,3,3,-5,5],
 [5,-5,3,3,3,3,-5,5],[20,-5,15,3,3,15,-5,20],
 [-20,-40,-5,-5,-5,-5,-40,-20],[120,-20,20,5,5,20,-20,120]
];
function evaluate(state,color){
 var opp=color===1?2:1,score=0;
 for(var y=0;y<8;y++)for(var x=0;x<8;x++){
  if(state.board[y][x]===color)score+=WEIGHTS[y][x];
  else if(state.board[y][x]===opp)score-=WEIGHTS[y][x];
 }
 score+=(legalMoves(state,color).length-legalMoves(state,opp).length)*6;
 var c=counts(state);score+=(color===1?c.black-c.white:c.white-c.black)*2;
 return score;
}
function search(state,depth,alpha,beta,root){
 var moves=legalMoves(state,state.turn);
 if(depth===0)return evaluate(state,root);
 if(!moves.length){
  var opp=state.turn===1?2:1;
  if(!legalMoves(state,opp).length){
   var c=counts(state),diff=root===1?c.black-c.white:c.white-c.black;
   return diff*100+(diff>0?10000:diff<0?-10000:0);
  }
  return search({board:state.board,turn:opp},depth-1,alpha,beta,root);
 }
 var maximizing=state.turn===root,best=maximizing?-Infinity:Infinity;
 moves.sort(function(a,b){return WEIGHTS[b.y][b.x]-WEIGHTS[a.y][a.x];});
 for(var i=0;i<moves.length;i++){
  var v=search(applyMove(state,moves[i]),depth-1,alpha,beta,root);
  if(maximizing){best=Math.max(best,v);alpha=Math.max(alpha,v);}else{best=Math.min(best,v);beta=Math.min(beta,v);}
  if(beta<=alpha)break;
 }
 return best;
}
function cpuMove(state){
 var moves=legalMoves(state,state.turn);if(!moves.length)return null;
 var empties=64-counts(state).black-counts(state).white;
 var depth=empties<=10?10:4;
 var best=null,bestScore=-Infinity;
 moves.forEach(function(m){
  var v=search(applyMove(state,m),depth-1,-Infinity,Infinity,state.turn)+Math.random()*3;
  if(v>bestScore){bestScore=v;best=m;}
 });
 return best;
}
global.Reversi={initialState:initialState,legalMoves:legalMoves,applyMove:applyMove,counts:counts,cpuMove:cpuMove};
})(typeof window!=='undefined'?window:globalThis);
