(function(global){
'use strict';
function woodTexture(base,dark){
 var c=document.createElement('canvas');c.width=c.height=512;var x=c.getContext('2d');
 x.fillStyle=base;x.fillRect(0,0,512,512);
 for(var i=0;i<130;i++){
  x.strokeStyle='rgba('+dark+','+(0.05+Math.random()*0.16)+')';
  x.lineWidth=1+Math.random()*2;x.beginPath();
  var y=Math.random()*512;x.moveTo(0,y);
  x.bezierCurveTo(150,y+14*(Math.random()-.5),350,y+18*(Math.random()-.5),512,y);x.stroke();
 }
 var t=new THREE.CanvasTexture(c);t.wrapS=t.wrapT=THREE.RepeatWrapping;t.anisotropy=4;return t;
}
function pieceTexture(label,promoted){
 var c=document.createElement('canvas');c.width=256;c.height=300;var x=c.getContext('2d');
 x.fillStyle=promoted?'#b3261e':'#241a12';x.textAlign='center';x.textBaseline='middle';
 if(label.length===1){x.font='700 150px "Hiragino Mincho ProN","Yu Mincho",serif';x.fillText(label,128,158);}
 else{x.font='700 92px "Hiragino Mincho ProN","Yu Mincho",serif';x.fillText(label[0],128,105);x.fillText(label[1],128,205);}
 var t=new THREE.CanvasTexture(c);t.anisotropy=8;return t;
}
function Scene(mount,onCell){
 this.mount=mount;this.onCell=onCell;
 this.renderer=new THREE.WebGLRenderer({antialias:true,alpha:true});
 this.renderer.setPixelRatio(Math.min(devicePixelRatio,2));
 this.renderer.shadowMap.enabled=true;this.renderer.shadowMap.type=THREE.PCFSoftShadowMap;
 mount.appendChild(this.renderer.domElement);
 this.scene=new THREE.Scene();
 this.camera=new THREE.PerspectiveCamera(46,1,.1,100);
 this.baseCam=new THREE.Vector3(0,7.6,6.2);this.parallax={x:0,y:0};
 this.scene.add(new THREE.HemisphereLight(0xfff3da,0x2c3a33,1.25));
 var sun=new THREE.DirectionalLight(0xffe3b0,1.7);
 sun.position.set(3.5,7,4);sun.castShadow=true;
 sun.shadow.mapSize.set(1024,1024);this.scene.add(sun);
 this.root=new THREE.Group();this.root.position.set(0,-2.2,.4);this.root.scale.setScalar(.9);this.scene.add(this.root);
 this.shogiGroup=new THREE.Group();this.reversiGroup=new THREE.Group();
 this.root.add(this.shogiGroup);this.root.add(this.reversiGroup);
 this.buildShogi();this.buildReversi();
 this.animations=[];this.game='shogi';
 this.resize();addEventListener('resize',this.resize.bind(this));
 var self=this;
 this.renderer.domElement.addEventListener('pointerdown',function(e){self.pick(e);});
 this.loop=this.loop.bind(this);requestAnimationFrame(this.loop);
}
Scene.prototype.resize=function(){
 this.renderer.setSize(innerWidth,innerHeight);
 this.camera.aspect=innerWidth/innerHeight;
 this.camera.fov=this.camera.aspect<1?66:46;
 this.camera.updateProjectionMatrix();
};
Scene.prototype.cellPos=function(game,x,y){
 var n=game==='shogi'?9:8,cell=4.5/n;
 return new THREE.Vector3((x-(n-1)/2)*cell,0,(y-(n-1)/2)*cell);
};
Scene.prototype.buildBoardBase=function(group,n,surfaceColor,woodBase,woodDark){
 var size=4.5,cell=size/n;
 var frame=new THREE.Mesh(new THREE.BoxGeometry(size+.42,.3,size+.42),
  new THREE.MeshStandardMaterial({map:woodTexture(woodBase,woodDark),roughness:.62}));
 frame.position.y=-.16;frame.receiveShadow=true;frame.castShadow=true;group.add(frame);
 var surface=new THREE.Mesh(new THREE.BoxGeometry(size,.08,size),
  new THREE.MeshStandardMaterial({color:surfaceColor,roughness:.5}));
 surface.position.y=.0;surface.receiveShadow=true;group.add(surface);
 var lineMat=new THREE.MeshBasicMaterial({color:0x2b2118});
 for(var i=0;i<=n;i++){
  var p=-size/2+i*cell;
  var v=new THREE.Mesh(new THREE.BoxGeometry(.018,.012,size),lineMat);v.position.set(p,.05,0);group.add(v);
  var h=new THREE.Mesh(new THREE.BoxGeometry(size,.012,.018),lineMat);h.position.set(0,.05,p);group.add(h);
 }
 this['cells_'+(n===9?'shogi':'reversi')]=[];
 for(var y=0;y<n;y++)for(var x=0;x<n;x++){
  var hit=new THREE.Mesh(new THREE.PlaneGeometry(cell,cell),new THREE.MeshBasicMaterial({visible:false}));
  var pos=this.cellPos(n===9?'shogi':'reversi',x,y);
  hit.position.set(pos.x,.09,pos.z);hit.rotation.x=-Math.PI/2;
  hit.userData={x:x,y:y};group.add(hit);
  this['cells_'+(n===9?'shogi':'reversi')].push(hit);
 }
};
Scene.prototype.buildShogi=function(){
 this.buildBoardBase(this.shogiGroup,9,0xe8c98f,'#9a6a38','70,42,16');
 // hoshi points
 var self=this;
 [[2,2],[6,2],[2,6],[6,6]].forEach(function(p){
  var pos=self.cellPos('shogi',p[0],p[1]);
  var dot=new THREE.Mesh(new THREE.CylinderGeometry(.035,.035,.02,16),new THREE.MeshBasicMaterial({color:0x2b2118}));
  dot.position.set(pos.x+.25,.06,pos.z+.25);self.shogiGroup.add(dot);
 });
 this.pieceLayer=new THREE.Group();this.shogiGroup.add(this.pieceLayer);
 this.highlightLayer=new THREE.Group();this.shogiGroup.add(this.highlightLayer);
};
Scene.prototype.makePiece=function(piece){
 var label=piece.promoted?(global.Shogi.PROMOTED_NAMES[piece.type]||global.Shogi.NAMES[piece.type]):global.Shogi.NAMES[piece.type];
 var scale={K:1.08,R:1.04,B:1.04,G:1,S:.97,N:.93,L:.93,P:.86}[piece.type]||1;
 var w=.4*scale,h=.46*scale;
 var shape=new THREE.Shape();
 shape.moveTo(0,h/2);shape.lineTo(w/2,h*.18);shape.lineTo(w*.42,-h/2);shape.lineTo(-w*.42,-h/2);shape.lineTo(-w/2,h*.18);shape.closePath();
 var geo=new THREE.ExtrudeGeometry(shape,{depth:.09,bevelEnabled:true,bevelThickness:.012,bevelSize:.012,bevelSegments:1});
 var side=new THREE.MeshStandardMaterial({color:0xe3bd82,roughness:.55});
 var mesh=new THREE.Mesh(geo,side);
 mesh.rotation.x=-Math.PI/2;
 var g=new THREE.Group();g.add(mesh);
 mesh.position.z=.045;mesh.castShadow=true;
 var labelPlane=new THREE.Mesh(new THREE.PlaneGeometry(w*.92,h*.92),
  new THREE.MeshBasicMaterial({map:pieceTexture(label,piece.promoted),transparent:true}));
 labelPlane.rotation.x=-Math.PI/2;labelPlane.position.y=.112;g.add(labelPlane);
 if(piece.owner===1)g.rotation.y=Math.PI;
 return g;
};
Scene.prototype.renderShogi=function(state,selected,legalTargets){
 while(this.pieceLayer.children.length)this.pieceLayer.remove(this.pieceLayer.children[0]);
 while(this.highlightLayer.children.length)this.highlightLayer.remove(this.highlightLayer.children[0]);
 for(var y=0;y<9;y++)for(var x=0;x<9;x++){
  var p=state.board[y][x];if(!p)continue;
  var mesh=this.makePiece(p),pos=this.cellPos('shogi',x,y);
  mesh.position.set(pos.x,.07,pos.z);
  this.pieceLayer.add(mesh);
 }
 var self=this;
 function highlight(x,y,color,opacity){
  var m=new THREE.Mesh(new THREE.PlaneGeometry(.46,.46),
   new THREE.MeshBasicMaterial({color:color,transparent:true,opacity:opacity,depthWrite:false}));
  var pos=self.cellPos('shogi',x,y);m.position.set(pos.x,.065,pos.z);m.rotation.x=-Math.PI/2;
  self.highlightLayer.add(m);
 }
 if(selected&&selected.kind==='board')highlight(selected.x,selected.y,0xffb020,.55);
 (legalTargets||[]).forEach(function(t){highlight(t.x,t.y,0x2e8b57,.45);});
};
Scene.prototype.buildReversi=function(){
 this.buildBoardBase(this.reversiGroup,8,0x1f7a4d,'#5d3d22','40,24,10');
 this.discLayer=new THREE.Group();this.reversiGroup.add(this.discLayer);
 this.reversiHighlights=new THREE.Group();this.reversiGroup.add(this.reversiHighlights);
 this.discs={};
};
Scene.prototype.makeDisc=function(color){
 var black=new THREE.MeshStandardMaterial({color:0x15181c,roughness:.32});
 var white=new THREE.MeshStandardMaterial({color:0xf7f3ea,roughness:.32});
 var side=new THREE.MeshStandardMaterial({color:0x8b8f94,roughness:.45});
 var top=color===1?black:white,bottom=color===1?white:black;
 var mesh=new THREE.Mesh(new THREE.CylinderGeometry(.235,.235,.09,36),[side,top,bottom]);
 mesh.castShadow=true;mesh.receiveShadow=true;
 var g=new THREE.Group();g.add(mesh);return g;
};
Scene.prototype.renderReversi=function(state,legal,flipCells,placed){
 var self=this,seen={};
 for(var y=0;y<8;y++)for(var x=0;x<8;x++){
  var v=state.board[y][x];if(!v)continue;
  var key=x+','+y;seen[key]=true;
  var pos=this.cellPos('reversi',x,y);
  if(!this.discs[key]){
   var d=this.makeDisc(v);d.position.set(pos.x,.1,pos.z);d.userData.color=v;
   this.discLayer.add(d);this.discs[key]=d;
   if(placed&&placed.x===x&&placed.y===y)this.animateDrop(d);
  }else if(this.discs[key].userData.color!==v){
   this.discs[key].userData.color=v;
   this.animateFlip(this.discs[key],v);
  }
 }
 Object.keys(this.discs).forEach(function(key){
  if(!seen[key]){self.discLayer.remove(self.discs[key]);delete self.discs[key];}
 });
 while(this.reversiHighlights.children.length)this.reversiHighlights.remove(this.reversiHighlights.children[0]);
 (legal||[]).forEach(function(m){
  var ring=new THREE.Mesh(new THREE.RingGeometry(.13,.18,28),
   new THREE.MeshBasicMaterial({color:0xffe08a,transparent:true,opacity:.9,side:THREE.DoubleSide,depthWrite:false}));
  var pos=self.cellPos('reversi',m.x,m.y);
  ring.position.set(pos.x,.065,pos.z);ring.rotation.x=-Math.PI/2;
  self.reversiHighlights.add(ring);
 });
};
Scene.prototype.animateDrop=function(disc){
 var start=performance.now();
 this.animations.push(function(now){
  var t=Math.min(1,(now-start)/420);
  disc.position.y=.1+Math.sin(t*Math.PI)*.35*(1-t)+ (1-t)*.25;
  if(t>=1)disc.position.y=.1;
  return t<1;
 });
};
Scene.prototype.animateFlip=function(disc,newColor){
 var start=performance.now(),self=this;
 this.animations.push(function(now){
  var t=Math.min(1,(now-start)/480);
  disc.rotation.x=t*Math.PI;
  disc.position.y=.1+Math.sin(t*Math.PI)*.3;
  if(t>=1){
   disc.rotation.x=0;disc.position.y=.1;
   var fresh=self.makeDisc(newColor);
   disc.clear();disc.add(fresh.children[0]);
  }
  return t<1;
 });
};
Scene.prototype.setGame=function(game){
 this.game=game;
 this.shogiGroup.visible=game==='shogi';
 this.reversiGroup.visible=game==='reversi';
};
Scene.prototype.pick=function(e){
 var cells=this.game==='shogi'?this.cells_shogi:this.cells_reversi;
 var rect=this.renderer.domElement.getBoundingClientRect();
 var mouse=new THREE.Vector2(((e.clientX-rect.left)/rect.width)*2-1,-((e.clientY-rect.top)/rect.height)*2+1);
 var ray=new THREE.Raycaster();ray.setFromCamera(mouse,this.camera);
 var hits=ray.intersectObjects(cells,false);
 if(hits.length&&this.onCell)this.onCell(hits[0].object.userData.x,hits[0].object.userData.y);
};
Scene.prototype.setParallax=function(x,y){this.parallax.x=x;this.parallax.y=y;};
Scene.prototype.loop=function(now){
 requestAnimationFrame(this.loop);
 this.animations=this.animations.filter(function(fn){return fn(now);});
 this.camera.position.set(this.baseCam.x+this.parallax.x,this.baseCam.y+this.parallax.y,this.baseCam.z);
 this.camera.lookAt(0,0,.15);
 this.renderer.render(this.scene,this.camera);
};
global.BoardScene=Scene;
})(window);
